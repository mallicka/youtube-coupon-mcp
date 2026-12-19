import { channelIds, cutoff, env, type Sync, type Video } from "./config";
import type { Index } from "./db";
import { extract } from "./extractor";
import { captions } from "./transcripts";
import { uploads } from "./youtube";

const stale = 180_000;
export function status(index: Index) {
  const row = index.db
    .query<{ updated: number; status: string }, []>("SELECT updated,status FROM sync_state WHERE id=1")
    .get();
  if (!row) return { state: "idle" };
  const result = JSON.parse(row.status);
  if (result.state === "running" && Date.now() - row.updated > stale) result.state = "interrupted";
  return result;
}

function reason(error: unknown) {
  if (error instanceof Error && !(error instanceof SyntaxError) && error.name !== "ZodError") {
    return error.message.replaceAll(env("YOUTUBE_API_KEY") || "\0", "[redacted]").slice(0, 200);
  }
  return "Invalid extraction response";
}

const defaults = { uploads, captions, extract };
export function startSync(index: Index, options: Sync, services = defaults) {
  if (
    options.channel &&
    options.bucket !== "all" &&
    !channelIds(options.bucket).includes(options.channel)
  )
    throw new Error("Channel is outside the selected bucket");
  if (options.provider.endsWith("-cli") && env("ENABLE_CLI_EXTRACTORS") !== "1")
    throw new Error("Cloud CLI extraction is disabled. See README.");
  const token = crypto.randomUUID();
  const progress = {
    state: "running",
    started: new Date().toISOString(),
    finished: null as string | null,
    bucket: options.bucket,
    provider: options.provider,
    total: 0,
    scanned: 0,
    cached: 0,
    transcripts: 0,
    attempts: 0,
    extracted: 0,
    errors: [] as string[],
    failures: 0,
  };
  // A single lease coordinates independent stdio, web and CLI processes.
  const lease = index.db.run(
    "INSERT INTO sync_state VALUES (1,?,?,?) ON CONFLICT(id) DO UPDATE SET token=excluded.token,updated=excluded.updated,status=excluded.status WHERE updated < ? OR json_extract(status,'$.state')!='running'",
    [token, Date.now(), JSON.stringify(progress), Date.now() - stale],
  );
  if (!lease.changes) throw new Error("A sync is already running");
  function publish() {
    index.db.run("UPDATE sync_state SET updated=?,status=? WHERE token=?", [
      Date.now(),
      JSON.stringify(progress),
      token,
    ]);
  }
  const heartbeat = setInterval(publish, 15000);
  function fail(label: string, error: unknown) {
    progress.failures++;
    if (progress.errors.length < 10) progress.errors.push(label + " — " + reason(error));
  }
  async function perform() {
    const videos: Video[] = [];
    const since = cutoff(options);
    const version =
      "v4:" + options.provider + (options.provider === "ollama" ? ":" + env("OLLAMA_MODEL") : "");
    const ids = options.channel ? [options.channel] : channelIds(options.bucket);
    for (const id of ids) {
      try {
        videos.push(...(await services.uploads(id, since)));
      } catch (e) {
        fail(id, e);
      }
      progress.total = videos.length;
      publish();
    }
    videos.sort((a, b) => b.published.localeCompare(a.published));
    let cursor = 0;
    async function worker() {
      while (cursor < videos.length) {
        const v = videos[cursor++];
        const hash = new Bun.CryptoHasher("sha256")
          .update(v.description + "\n" + v.title + "\n" + v.channel)
          .digest("hex");
        const key = version + ":" + hash;
        if (!options.force && index.seen(v.id, "description", key)) {
          progress.cached++;
          continue;
        }
        try {
          const deals = await services.extract(v.description, "description", options.provider);
          index.save(v, "description", key, deals);
          progress.scanned++;
          progress.extracted += deals.length;
        } catch (e) {
          fail(v.id + " description", e);
        }
        publish();
      }
    }
    await Promise.all([worker(), worker()]);
    if (!options.transcripts) return;
    for (const v of videos) {
      if (progress.attempts >= options.transcript_limit) break;
      if (!options.force && index.seen(v.id, "transcript", version)) continue;
      progress.attempts++;
      publish();
      try {
        const text = await services.captions(v.id);
        const deals = await services.extract(text, "transcript", options.provider);
        index.save(v, "transcript", version, deals);
        progress.transcripts++;
        progress.extracted += deals.length;
      } catch (e) {
        fail(v.id + " captions", e);
        if (/429|sign-in/.test(reason(e))) break;
      }
    }
  }
  const done = perform()
    .catch((e) => fail("Sync", e))
    .then(() => {
      progress.state = !progress.failures
        ? "complete"
        : progress.cached + progress.scanned + progress.transcripts
          ? "partial"
          : "failed";
      progress.finished = new Date().toISOString();
      clearInterval(heartbeat);
      publish();
      return progress;
    });
  return { progress, done };
}
