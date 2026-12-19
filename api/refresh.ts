import { timingSafeEqual, createHash } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { buckets, cutoff, type Video } from "../src/config.js";
import { rules, uniqueDeals } from "../src/rules.js";
import { uploads } from "../src/youtube.js";

// The public OAuth scope never grants access to this job.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const token = Buffer.from(request.headers.get("authorization") || "");
  const expected = Buffer.from("Bearer " + secret);
  if (!secret || token.length !== expected.length || !timingSafeEqual(token, expected))
    return new Response("Unauthorized", { status: 401 });

  const sql = neon(process.env.DATABASE_URL!);
  try {
    const since = cutoff({ months_back: 6 });
    const channels = Object.entries(buckets).flatMap(([bucket, group]) =>
      group.channels.map(({ id, name }) => ({ id, name, bucket })),
    );
    // Bound simultaneous playlist requests as the catalog grows.
    const videos: (Video & { bucket: string })[] = [];
    const batchSize = 6;
    for (let i = 0; i < channels.length; i += batchSize) {
      const batch = await Promise.all(
        channels
          .slice(i, i + batchSize)
          .map(async ({ bucket, id }) => (await uploads(id, since)).map((v) => ({ ...v, bucket }))),
      );
      videos.push(...batch.flat());
    }
    if (!videos.length) throw Error("No uploads returned");
    videos.sort((a, b) => b.published.localeCompare(a.published));
    const deals = videos.flatMap((v) => {
      const unique = uniqueDeals(rules(v.description, "description"));
      return unique.map((d) => ({
        ...d,
        source: "description",
        bucket: v.bucket,
        channel_id: v.channelId,
        channel_name: v.channel,
        video_id: v.id,
        video_title: v.title,
        published_at: v.published,
        video_url: "https://www.youtube.com/watch?v=" + v.id,
      }));
    });
    const status = {
      state: "complete",
      finished: new Date().toISOString(),
      channels: channels.length,
      videos: videos.length,
      offers: deals.length,
      months: 6,
      // Include inactive channels so clients can distinguish zero uploads from zero matches.
      coverage: channels.map(({ id, name, bucket }) => ({
        channel_id: id,
        channel_name: name,
        bucket,
        videos: videos.filter((video) => video.channelId === id).length,
        offers: deals.filter((deal) => deal.channel_id === id).length,
      })),
    };
    const key = createHash("sha256").update("public").digest("hex");
    await sql.transaction([
      sql`CREATE TABLE IF NOT EXISTS clip_state(kind text, id text, payload jsonb NOT NULL,
          expires timestamptz, PRIMARY KEY(kind,id))`,
      sql`DELETE FROM clip_state WHERE expires<=now()`,
      sql`INSERT INTO clip_state(kind,id,payload) VALUES('index',${key},${JSON.stringify({ status, deals })}::jsonb)
          ON CONFLICT(kind,id) DO UPDATE SET payload=excluded.payload`,
    ]);
    return Response.json(status);
  } catch {
    return Response.json({ error: "Refresh failed. Previous index retained." }, { status: 502 });
  }
}
