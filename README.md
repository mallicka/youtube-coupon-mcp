# ClipDeals

Find creator coupon codes, free trials, credits and discounted links in YouTube descriptions and optional English captions. The web dashboard, CLI and Model Context Protocol (MCP) tools share one local SQLite index. No hosted database or model is required.

## Run locally

Use Bun with SQLite FTS5 support (tested with Bun 1.4.3). In a new checkout, run `bun install --frozen-lockfile`, copy `.env.example` to `.env` if it does not exist, and set `YOUTUBE_API_KEY` to a YouTube Data API v3 key. The existing local installation already has its own ignored `.env`. Keep it private.

```sh
bun run start
```

Open [the dashboard](http://127.0.0.1:3000). **Sync videos** refreshes the selected period and creators. Use **/** for search, click a code to copy it, a brand to see the original quote, a creator to open the video, or the arrow to visit the offer. The top status opens the most recent sync report. The count beside Offers is per video, so one campaign can appear multiple times.

The default view is three months. Choose **Past 6 months** to see the full initial scan. Dates refer to video publication. An offer may have expired, require a paid plan or have location restrictions. Verify the source, destination and checkout terms. No affiliate links are followed during indexing.

## Connect an MCP client

Choose one transport. Both expose the same tools.

- **Streamable HTTP** uses `http://127.0.0.1:3000/mcp` while the server is running. The endpoint accepts MCP POST requests with SSE responses. A plain browser GET returns 405. Set `PORT` to change the local port. Keep the service on loopback because it has no user authentication.
- **stdio** starts on demand. This folder includes `.mcp.json` for clients that launch from the project directory with Bun on PATH. In a desktop client use absolute paths so the process can start from any directory. The server resolves the database and credentials from its own project folder.

For Codex, the following command registers the stdio server from the project directory. Run it once if you want it available in Codex.

```sh
codex mcp add youtube-coupons -- "$(command -v bun)" "$PWD/src/stdio.ts"
```

For a desktop client, replace both example paths with absolute paths on your system.

```json
{
  "mcpServers": {
    "youtube-coupons": {
      "command": "/absolute/path/to/bun",
      "args": ["/absolute/path/to/youtube-coupon-mcp/src/stdio.ts"]
    }
  }
}
```

Try asking your connected agent “Find Apify promo codes from the last six months. Show one row per code with the discount, source video, and original wording.”

| Tool | Example arguments | Behavior |
| --- | --- | --- |
| `list_buckets` | `{}` | Lists group keys, names and channel IDs. |
| `search_deals` | `{"query":"apify","months_back":6,"codes_only":true}` | Searches local brand, offer, creator, code, quote, link and video title. Defaults to 3 months, 25 items. Use `offset`, `limit` (1–100), or `source` (`description` or `transcript`). |
| `sync_bucket` | `{"bucket":"web-dev","days":7,"transcripts":true,"transcript_limit":2,"background":true}` | Fetches uploads. Defaults to all groups, 1 month, built-in rules, descriptions only. Use background mode for captions, long windows and models. Keep the process alive. |
| `sync_status` | `{}` | Returns the running or most recent job, scanned and cached counts, caption attempts, and errors. |

Search and sync accept `bucket` (all, web-dev, ai-builders), `channel` (a UC channel ID), `months_back` (1–24) and `days` (1–730, overrides months). For an unlisted channel, omit the bucket. Edit [config/buckets.json](config/buckets.json) and restart to change permanent groups. The default creators are Fireship, Traversy Media, Web Dev Simplified, Alex Finn and Nick Saraev.

The dashboard uses `GET /api/buckets`, `GET /api/status`, `GET /api/deals` with search arguments in the query string, and `POST /api/sync` with a JSON body. REST sync always returns immediately with HTTP 202 on acceptance. Only one sync can run per database. An interrupted job releases its lease after three minutes.

## CLI and extractors

```sh
bun run sync --months 6
bun run sync --bucket web-dev --days 7 --transcripts --transcript-limit 2
bun run sync --channel UCsBjURrPoezykLs9EqgamOA --days 30 --provider ollama
```

- **rules** is the default. It matches common English coupon phrases, adjacent links, trials and credits. It can miss unusual formatting or associate a nearby link incorrectly.
- **ollama** sends candidate passages to the local server on 127.0.0.1 port 11434. Set `OLLAMA_MODEL` to an installed model that supports structured output. This installation uses `qwen3.8:27b`.
- **codex-cli** and **claude-cli** are opt-in. Set `ENABLE_CLI_EXTRACTORS=1`, restart, and use an authenticated CLI on PATH. These modes send public text to the corresponding provider and may consume credits. The server validates structured output and checks quoted text, URLs and codes against the input. Model interpretations can still be incorrect.

Sync uses the channel's uploads playlist and 50-item pages. It contacts YouTube on each sync, skips unchanged extraction work including empty results, and retries failed sources on later syncs. Changing providers replaces the prior results for each successfully processed source. Use `--force` or `"force":true` to reprocess. Run with `COUPON_DB=:memory:` to try a provider without changing your persistent results.

Caption mode requires yt-dlp on PATH or `YT_DLP_PATH`. It downloads only English subtitle files to a temporary directory, removes repeated text and scans overlapping passages around offer cues. It tries up to five uncached videos by default, newest first, with a maximum of 50 per sync. Rate limits and sign-in challenges stop the caption pass. A partial result preserves successful descriptions. Wait before retrying. Written offers take precedence over matching caption offers. Spoken codes are particularly error-prone.

SQLite stores video metadata, offer excerpts, source scan versions and the latest job in `deals.db`. It does not retain full caption files. Searches only access this index. Older entries remain until the database is removed, including offers from videos later removed from YouTube. Treat all indexed text and links as untrusted content.

## Verification

```sh
bun run check
bun test
# Optional live check with the local server running, uses YouTube quota
bun tests/live.ts
```

The offline suite uses temporary in-memory indexes. The live test syncs 30 days of Fireship descriptions over stdio, then compares six months of code-bearing results over both MCP transports. The sync CLI returns a nonzero exit code for partial or failed runs and prints the first page of matching offers alongside the report.
