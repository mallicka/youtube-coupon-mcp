import { Hono } from "hono";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { openIndex, type Index } from "./db";
import { env, root, searchInput, syncInput, buckets } from "./config";
import { createMcp } from "./mcp";
import { startSync, status } from "./sync";

export function appFor(index: Index) {
  const app = new Hono();
  app.use("*", async (c, next) => {
    const host = c.req.header("host") ?? "";
    const origin = c.req.header("origin");
    if (
      !/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(host) ||
      (origin && origin !== "http://" + host) ||
      c.req.header("sec-fetch-site") === "cross-site"
    ) {
      return c.text("Forbidden", 403);
    }
    c.header(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Cache-Control", "no-store");
    await next();
  });
  for (const file of ["index.html", "style.css", "app.js", "mark.svg"]) {
    app.get(
      file === "index.html" ? "/" : "/" + file,
      () => new Response(Bun.file(root + "/public/" + file)),
    );
  }
  app.get("/api/buckets", (c) => c.json({ buckets, cli: env("ENABLE_CLI_EXTRACTORS") === "1" }));
  app.get("/api/status", (c) =>
    c.json({
      ...status(index),
      ...index.db
        .query<{ videos: number; channels: number }, []>(
          "SELECT count(*) videos,count(DISTINCT channel_id) channels FROM processed_videos",
        )
        .get(),
    }),
  );
  app.get("/api/deals", (c) => {
    const q: Record<string, unknown> = c.req.query();
    for (const k of ["days", "months_back", "offset", "limit"]) if (k in q) q[k] = Number(q[k]);
    if (q.codes_only === "true" || q.codes_only === "false") q.codes_only = q.codes_only === "true";
    const args = searchInput.safeParse(q);
    if (!args.success) return c.json({ error: "Invalid search filters" }, 400);
    return c.json(index.search(args.data));
  });
  app.post("/api/sync", async (c) => {
    if (!/^application\/json(?:;|$)/i.test(c.req.header("content-type") || ""))
      return c.json({ error: "Expected JSON" }, 415);
    const args = syncInput.safeParse(await c.req.json().catch(() => null));
    if (!args.success) return c.json({ error: "Invalid sync options" }, 400);
    try {
      return c.json(startSync(index, args.data).progress, 202);
    } catch (e) {
      return c.json({ error: (e as Error).message }, 409);
    }
  });
  app.post("/mcp", async (c) => {
    const mcp = createMcp(index);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await mcp.connect(transport);
    return transport.handleRequest(c.req.raw);
  });
  app.all("/mcp", (c) => c.body(null, 405, { Allow: "POST" }));
  return app;
}
if (import.meta.main) {
  const app = appFor(openIndex());
  const server = Bun.serve({
    port: Number(env("PORT") || 3000),
    hostname: "127.0.0.1",
    fetch: app.fetch,
    idleTimeout: 120,
    maxRequestBodySize: 1024 * 1024,
  });
  console.log("Dashboard " + server.url + "  MCP " + server.url + "mcp");
}
