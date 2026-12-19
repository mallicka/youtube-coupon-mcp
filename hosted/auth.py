"""FastMCP handles OAuth discovery, DCR, redirect validation, PKCE and client auth."""

import os
import secrets
import time
from urllib.parse import urlsplit

from fastmcp.server.auth import AccessToken, OAuthProvider
from mcp.server.auth.provider import (
    AuthorizationCode,
    AuthorizationParams,
    AuthorizeError,
    RefreshToken,
    RegistrationError,
    TokenError,
    construct_redirect_uri,
)
from mcp.server.auth.settings import ClientRegistrationOptions, RevocationOptions
from mcp.shared.auth import OAuthClientInformationFull, OAuthToken

from .store import connection, lookup, put, read

HOST = os.getenv("VERCEL_PROJECT_PRODUCTION_URL", "")
ORIGIN = os.getenv("MCP_ORIGIN") or ("https://" + HOST if HOST else "")
parsed = urlsplit(ORIGIN)
if (
    not parsed.hostname
    or parsed.path
    or parsed.query
    or parsed.fragment
    or (parsed.scheme != "https" and parsed.hostname != "localhost")
):
    raise RuntimeError("Set MCP_ORIGIN to the canonical HTTPS origin without a trailing slash")
RP = parsed.hostname
RESOURCE = ORIGIN + "/mcp"
SCOPE = "coupons:read"
ACCESS_SECONDS = 3600
REFRESH_SECONDS = 30 * 86400


def random_id():
    return secrets.token_urlsafe(32)


class CouponOAuth(OAuthProvider):
    def __init__(self):
        super().__init__(
            base_url=ORIGIN,
            required_scopes=[SCOPE],
            client_registration_options=ClientRegistrationOptions(
                enabled=True,
                valid_scopes=[SCOPE],
                default_scopes=[SCOPE],
            ),
            revocation_options=RevocationOptions(enabled=True),
        )

    async def register_client(self, client_info):
        if not 1 <= len(client_info.redirect_uris) <= 10:
            raise RegistrationError("invalid_redirect_uri")
        for url in client_info.redirect_uris:
            local = url.scheme == "http" and url.host in ("127.0.0.1", "[::1]", "localhost")
            if (
                (url.scheme != "https" and not local)
                or not url.host
                or url.username
                or url.password
                or url.fragment
            ):
                raise RegistrationError("invalid_redirect_uri")
        async with connection() as db:
            await put(
                db, "client", client_info.client_id, client_info.model_dump(mode="json"), 365 * 86400
            )

    async def get_client(self, client_id):
        data = await lookup("client", client_id)
        return OAuthClientInformationFull.model_validate(data) if data else None

    async def authorize(self, client, params: AuthorizationParams):
        if params.resource and params.resource.rstrip("/") != RESOURCE:
            raise AuthorizeError("invalid_target")
        if params.scopes and set(params.scopes) != {SCOPE}:
            raise AuthorizeError("invalid_scope")
        ticket = random_id()
        async with connection() as db:
            await put(
                db,
                "flow",
                ticket,
                {
                    "params": params.model_dump(mode="json"),
                    "client_id": client.client_id,
                    "challenge": random_id(),
                    "subject": random_id(),
                },
                300,
            )
        return ORIGIN + "/connect?ticket=" + ticket

    async def load_authorization_code(self, client, authorization_code):
        data = await lookup("code", authorization_code)
        if data and data["client_id"] == client.client_id:
            return AuthorizationCode(code=authorization_code, **data)

    async def load_refresh_token(self, client, refresh_token):
        data = await lookup("refresh", refresh_token)
        if data and data["client_id"] == client.client_id:
            return RefreshToken(token=refresh_token, **data)

    async def load_access_token(self, token):
        if len(token) != 43:
            return None
        data = await lookup("access", token)
        if data and data["resource"] == RESOURCE:
            return AccessToken(token=token, **data)

    async def _exchange(self, kind, key, client):
        async with connection() as db:
            grant = await read(db, kind, key, consume=True)
            if not grant or grant["client_id"] != client.client_id or grant["resource"] != RESOURCE:
                raise TokenError("invalid_grant")
            common = {
                "client_id": client.client_id,
                "subject": grant["subject"],
                "resource": RESOURCE,
                "scopes": [SCOPE],
            }
            access = random_id()
            now = int(time.time())
            await put(
                db, "access", access, dict(common, expires_at=now + ACCESS_SECONDS), ACCESS_SECONDS
            )
            refresh = None
            if "refresh_token" in client.grant_types:
                refresh = random_id()
                await put(
                    db,
                    "refresh",
                    refresh,
                    dict(common, expires_at=now + REFRESH_SECONDS),
                    REFRESH_SECONDS,
                )
            return OAuthToken(
                access_token=access, refresh_token=refresh, expires_in=ACCESS_SECONDS, scope=SCOPE
            )

    async def exchange_authorization_code(self, client, authorization_code):
        return await self._exchange("code", authorization_code.code, client)

    async def exchange_refresh_token(self, client, refresh_token, scopes):
        return await self._exchange("refresh", refresh_token.token, client)

    async def revoke_token(self, token):
        async with connection() as db:
            await db.execute(
                """DELETE FROM clip_state WHERE kind IN ('access','refresh')
                AND payload->>'client_id'=%s AND payload->>'subject'=%s""",
                (token.client_id, token.subject),
            )


async def grant_code(db, flow, subject):
    params = flow["params"]
    code = random_id()
    await put(
        db,
        "code",
        code,
        {
            "client_id": flow["client_id"],
            "subject": subject,
            "resource": RESOURCE,
            "scopes": [SCOPE],
            "expires_at": time.time() + 90,
            "code_challenge": params["code_challenge"],
            "redirect_uri": params["redirect_uri"],
            "redirect_uri_provided_explicitly": params["redirect_uri_provided_explicitly"],
        },
        90,
    )
    return construct_redirect_uri(params["redirect_uri"], code=code, state=params["state"])
