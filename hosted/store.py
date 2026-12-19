"""Shared, expiring state. All one-time grants are consumed inside a transaction."""

import os
from contextlib import asynccontextmanager
from hashlib import sha256

from psycopg import AsyncConnection
from psycopg.types.json import Jsonb

_ready = False


def digest(value: str) -> str:
    return sha256(value.encode()).hexdigest()


@asynccontextmanager
async def connection():
    global _ready
    async with await AsyncConnection.connect(
        os.environ["DATABASE_URL"], connect_timeout=8, prepare_threshold=None
    ) as db:
        if not _ready:
            # Serialize the first cold starts. No filesystem state on the web workers.
            await db.execute("SELECT pg_advisory_xact_lock(816593)")
            await db.execute("""
                CREATE TABLE IF NOT EXISTS clip_state(
                    kind text, id text, payload jsonb NOT NULL, expires timestamptz,
                    PRIMARY KEY(kind,id)
                )
            """)
            await db.execute("CREATE INDEX IF NOT EXISTS clip_expiry ON clip_state(expires)")
            await db.commit()
            _ready = True
        yield db


async def put(db, kind, key, data, seconds=None):
    await db.execute(
        """INSERT INTO clip_state VALUES (%s,%s,%s,now()+%s*interval '1 second')""",
        (kind, digest(key), Jsonb(data), seconds),
    )


async def read(db, kind, key, *, consume=False):
    query = "DELETE FROM clip_state" if consume else "SELECT payload FROM clip_state"
    query += " WHERE kind=%s AND id=%s AND (expires IS NULL OR expires>now())"
    if consume:
        query += " RETURNING payload"
    row = await (await db.execute(query, (kind, digest(key)))).fetchone()
    return row[0] if row else None


async def lookup(kind, key):
    async with connection() as db:
        return await read(db, kind, key)


async def allowed(key, limit):
    async with connection() as db:
        row = await (
            await db.execute(
                """
            INSERT INTO clip_state VALUES ('limit',%s,'1',now()+interval '1 minute')
            ON CONFLICT(kind,id) DO UPDATE SET
                payload=CASE WHEN clip_state.expires <= now() THEN '1'::jsonb
                    ELSE to_jsonb(clip_state.payload::int+1) END,
                expires=CASE WHEN clip_state.expires <= now() THEN now()+interval '1 minute'
                    ELSE clip_state.expires END
            RETURNING payload""",
                (digest(key),),
            )
        ).fetchone()
        return row[0] <= limit
