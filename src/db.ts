import { Database } from "bun:sqlite";
import { channelIds, cutoff, env, root, type Search, type Source, type Video } from "./config";
import type { Deal } from "./rules";

export function openIndex(path = env("COUPON_DB") || root + "/deals.db") {
  const db = new Database(path, { create: true, strict: true });
  db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS processed_videos (
      video_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, channel_name TEXT NOT NULL,
      title TEXT NOT NULL, published_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS scans (
      video_id TEXT REFERENCES processed_videos, source TEXT NOT NULL,
      version TEXT NOT NULL, scanned_at TEXT NOT NULL, PRIMARY KEY(video_id,source)
    );
    CREATE TABLE IF NOT EXISTS deals (
      id INTEGER PRIMARY KEY, video_id TEXT REFERENCES processed_videos, source TEXT NOT NULL,
      brand TEXT NOT NULL, code TEXT, discount TEXT NOT NULL, url TEXT, evidence TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS by_video ON deals(video_id,source);
    CREATE VIRTUAL TABLE IF NOT EXISTS deals_fts USING fts5(brand,code,discount,url,evidence,channel_name,title);
    CREATE TRIGGER IF NOT EXISTS add_fts AFTER INSERT ON deals BEGIN
      INSERT INTO deals_fts(rowid,brand,code,discount,url,evidence,channel_name,title)
        SELECT new.id,new.brand,new.code,new.discount,new.url,new.evidence,channel_name,title
        FROM processed_videos WHERE video_id=new.video_id;
    END;
    CREATE TRIGGER IF NOT EXISTS remove_fts AFTER DELETE ON deals BEGIN
      DELETE FROM deals_fts WHERE rowid=old.id;
    END;
    CREATE TRIGGER IF NOT EXISTS update_fts AFTER UPDATE ON processed_videos BEGIN
      UPDATE deals_fts SET title=new.title,channel_name=new.channel_name
        WHERE rowid IN (SELECT id FROM deals WHERE video_id=new.video_id);
    END;
    CREATE TABLE IF NOT EXISTS sync_state (id INTEGER PRIMARY KEY, token TEXT, updated INTEGER, status TEXT);
  `);

  const save = db.transaction((v: Video, source: Source, version: string, deals: Deal[]) => {
    db.run(
      "INSERT INTO processed_videos VALUES (?,?,?,?,?) ON CONFLICT(video_id) DO UPDATE SET title=excluded.title,channel_name=excluded.channel_name,published_at=excluded.published_at",
      [v.id, v.channelId, v.channel, v.title, v.published],
    );
    db.run("DELETE FROM deals WHERE video_id=? AND source=?", [v.id, source]);
    for (const d of deals)
      db.run(
        "INSERT INTO deals(video_id,source,brand,code,discount,url,evidence) VALUES (?,?,?,?,?,?,?)",
        [v.id, source, d.brand, d.code, d.discount, d.url, d.evidence],
      );
    db.run("INSERT OR REPLACE INTO scans VALUES (?,?,?,?)", [
      v.id,
      source,
      version,
      new Date().toISOString(),
    ]);
  });

  function seen(id: string, source: Source, version: string) {
    return !!db
      .query("SELECT 1 FROM scans WHERE video_id=? AND source=? AND version=?")
      .get(id, source, version);
  }
  function search(input: Search) {
    const params: (string | number)[] = [cutoff(input)];
    const conditions = [
      "v.published_at >= ?",
      "(d.source='description' OR NOT EXISTS (SELECT 1 FROM deals x WHERE x.video_id=d.video_id AND x.source='description' AND (x.code=d.code COLLATE NOCASE OR x.url=d.url OR (x.brand=d.brand COLLATE NOCASE AND x.brand!='Unidentified offer'))))",
    ];
    if (input.bucket !== "all") {
      const ids = channelIds(input.bucket);
      conditions.push("v.channel_id IN (" + ids.map(() => "?").join(",") + ")");
      params.push(...ids);
    }
    if (input.channel) {
      conditions.push("v.channel_id=?");
      params.push(input.channel);
    }
    if (input.source) {
      conditions.push("d.source=?");
      params.push(input.source);
    }
    if (input.codes_only) conditions.push("d.code IS NOT NULL");
    if (input.query) {
      const tokens = input.query.match(/[\p{L}\p{N}]+/gu);
      if (!tokens) return { total: 0, deals: [] };
      conditions.push("d.id IN (SELECT rowid FROM deals_fts WHERE deals_fts MATCH ?)");
      params.push(tokens.map((t) => '"' + t + '"*').join(" AND "));
    }
    const from =
      " FROM deals d JOIN processed_videos v USING(video_id) WHERE " + conditions.join(" AND ");
    const { total } = db
      .query<{ total: number }, (string | number)[]>("SELECT count(*) total" + from)
      .get(...params)!;
    const deals = db
      .query(
        "SELECT d.*,v.channel_id,v.channel_name,v.title video_title,v.published_at,'https://www.youtube.com/watch?v='||v.video_id video_url" +
          from +
          " ORDER BY v.published_at DESC,d.id LIMIT ? OFFSET ?",
      )
      .all(...params, input.limit, input.offset);
    return { total, deals };
  }
  return { db, save, seen, search };
}
export type Index = ReturnType<typeof openIndex>;
if (import.meta.main) openIndex().db.close();
