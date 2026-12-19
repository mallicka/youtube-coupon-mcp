# ClipDeals · YouTube Coupon MCP

Search creator coupon codes, sponsor credits, discounts, and free trials from public YouTube descriptions. Each result links back to the source video and includes the creator’s wording. Offers can expire, and checkout terms are unverified.

## Connect to the hosted server

Copy this **Streamable HTTP** URL into a remote MCP connector.

```text
https://youtube-coupon-mcp.vercel.app/mcp
```

1. In ChatGPT, use the custom app setup available to your workspace. In Claude, add a custom connector. Enter the URL above and select **OAuth**. Choose **Automatic registration (DCR)** if asked. Leave manual client credentials blank.
2. Check that the destination shown on the consent screen belongs to your agent. Choose **Create a passkey and allow** the first time. On subsequent connections choose **Allow with an existing passkey**. Use a current passkey-enabled browser.
3. Ask “Find Fireship offers from the past two months, include link-only deals, and cite the original videos.”

[Connection page](https://youtube-coupon-mcp.vercel.app/) · [ChatGPT OAuth](https://developers.openai.com/apps-sdk/build/auth/) · [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

The public FastMCP server offers three read-only tools, `list_buckets`, `search_deals`, and `sync_status`. Searches accept `query`, `bucket`, `channel` (name, @handle or ID), `months_back` (1–6, default 3), `days` (1–180, overrides months), `codes_only`, `limit` (1–50), and `offset`. The hosted service indexes the channels in [config/buckets.json](config/buckets.json). A daily job updates six months of descriptions. Visitors do not need a YouTube key.

To search Jeff Su, Ali Abdaal, and Thomas Frank together, call `search_deals` with `{"bucket":"productivity","months_back":6}`. The hosted `sync_status` includes video and offer counts for each channel, including those with no recent uploads.

To find Nate Herk’s codes, try `{"channel":"@nateherk","months_back":6,"codes_only":true}`. To include Mikey No Code, Liam Ottley and link-only offers, try `{"bucket":"automation","months_back":6}`. Results count mentions per video, so the same code can appear multiple times. The index includes links with an advertised benefit or code. A generic affiliate disclosure alone does not qualify.

| Group | Channels |
| --- | --- |
| `web-dev` | Fireship, Traversy Media, Web Dev Simplified, Tech With Tim, NetworkChuck |
| `ai-builders` | Alex Finn, Nick Saraev, MattVidPro, Matthew Berman, Wes Roth, Theoretically Media, Aurelius Tjin |
| `productivity` | Jeff Su, Ali Abdaal, Thomas Frank |
| `automation` | Mikey No Code, Nate Herk, Liam Ottley |
| `tech-gear` | Linus Tech Tips, ShortCircuit, Mrwhosetheboss, JerryRigEverything, Unbox Therapy, ThisIsE, Marques Brownlee, Austin Evans |
| `science` | Veritasium, Kurzgesagt – In a Nutshell, Real Engineering, Wendover Productions, Half as Interesting, fern |
| `creators` | Think Media, Peter McKinnon, Better Creating, Kevin Stratvert |

**Privacy and access.** Anyone can enroll a passkey to read the same public data. The server creates a random reader ID and stores passkey verification data, OAuth client registration and authorization state in Postgres. Passkey private keys stay with the authenticator. The app does not store search histories. Your client and hosting providers may log requests. Disconnect through your client to stop access. If the client sends a token revocation request, the server invalidates the grants for that reader and client. Removing a passkey from your device does not revoke previously issued tokens.

## Choose a deployment

| Capability | Hosted FastMCP | Local Bun |
| --- | --- | --- |
| Access | HTTPS with OAuth and a passkey | stdio or loopback HTTP |
| Refresh | Daily scheduled descriptions | On demand, custom channels and periods |
| Tools | Search, creator groups, status | Also `sync_bucket` |
| Extraction | Built-in rules | Rules, optional captions and model providers |
| Storage | Shared Postgres snapshot | Personal SQLite database |

## Run locally

The local dashboard, CLI and MCP tools share a SQLite index. The local server can run independently of the hosted service.

Use Bun with SQLite FTS5 support (tested with Bun 1.4.3). In a new checkout, run `bun install --frozen-lockfile`, copy `.env.example` to `.env` if it does not exist, and set `YOUTUBE_API_KEY` to a YouTube Data API v3 key. Keep this file private.

```sh
bun run start
```

Open [the dashboard](http://127.0.0.1:3000). **Sync videos** refreshes the selected period and creators. Use **/** for search, click a code to copy it, a brand to see the original quote, a creator to open the video, or the arrow to visit the offer. The top status opens the most recent sync report. The count beside Offers is per video, so one campaign can appear multiple times.

The default view is three months. Choose **Past 6 months** to see the full initial scan. Dates refer to video publication. An offer may have expired, require a paid plan or have location restrictions. Verify the source, destination and checkout terms. No affiliate links are followed during indexing.

## Connect an MCP client locally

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
| `list_buckets` | `{}` | Lists group keys, names, handles and channel IDs. |
| `search_deals` | `{"query":"apify","months_back":6,"codes_only":true}` | Searches local brand, offer, creator, code, quote, link and video title. Defaults to 3 months, 25 items. Use `offset`, `limit` (1–100), or `source` (`description` or `transcript`). |
| `sync_bucket` | `{"bucket":"web-dev","days":7,"transcripts":true,"transcript_limit":2,"background":true}` | Fetches uploads. Defaults to all groups, 1 month, built-in rules, descriptions only. Use background mode for captions, long windows and models. Keep the process alive. |
| `sync_status` | `{}` | Returns the running or most recent job, scanned and cached counts, caption attempts, and errors. |

Search and sync accept `bucket` (default `all`), `channel` (configured name, @handle or UC channel ID), `months_back` (1–24) and `days` (1–730, overrides months). For an unlisted channel, supply its UC channel ID and omit the bucket. Edit [config/buckets.json](config/buckets.json) and restart to change permanent groups.

The dashboard uses `GET /api/buckets`, `GET /api/status`, `GET /api/deals` with search arguments in the query string, and `POST /api/sync` with a JSON body. REST sync always returns immediately with HTTP 202 on acceptance. Only one sync can run per database. An interrupted job releases its lease after three minutes.

## CLI and extractors

```sh
bun run sync --months 6
bun run sync --bucket productivity --months 6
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

## Operate your own hosted deployment

The Python [FastMCP entry point](api/index.py) uses stateless Streamable HTTP, OAuth discovery, dynamic client registration, authorization code with S256 PKCE, and WebAuthn with user verification. It grants only `coupons:read`. Codes expire in 90 seconds. Access tokens last one hour and refresh tokens rotate with a 30-day lifetime. The [refresh function](api/refresh.ts) uses the same rule extractor as the local app. It replaces the snapshot only after a successful run and prunes expired OAuth state.

1. Create a Vercel project and connect a dedicated Neon Postgres database. Use the pooled `DATABASE_URL`. The app initializes its own `clip_state` table. Keep the database private.
2. Set `YOUTUBE_API_KEY` and a randomly generated `CRON_SECRET` of at least 32 random bytes as sensitive production variables. The project uses Vercel’s production URL by default. If using a custom domain, set `MCP_ORIGIN` to its HTTPS origin with no trailing slash before enrolling any passkeys. Passkeys are bound to that hostname.
3. Deploy the repository using [vercel.json](vercel.json). The cron expression schedules a refresh at 06:15 UTC daily. To seed immediately, send an authenticated GET to `/api/refresh` with the cron secret as a bearer token from a trusted operator environment. Check `sync_status` for the last successful refresh time. End users cannot trigger a refresh.
4. Verify the OAuth metadata at `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource/mcp`. A POST to `/mcp` without a bearer token should return HTTP 401 and a metadata challenge.

Run the hosted integration test on a machine with Python 3.12, uv and permission to start temporary local Postgres. It exercises OAuth registration, a virtual authenticator, token exchange, tool discovery, search, refresh and revocation without a production key.

```sh
uv venv --python 3.12
uv pip install -r requirements.txt -r requirements-test.txt
.venv/bin/python -m tests.hosted
```
