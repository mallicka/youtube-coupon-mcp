import { test, expect } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { appFor } from "../src/server";
import { openIndex } from "../src/db";
import { root } from "../src/config";

async function verify(transport: StdioClientTransport | StreamableHTTPClientTransport) {
  const client = new Client({ name: "test", version: "1.0" });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "list_buckets",
      "search_deals",
      "sync_bucket",
      "sync_status",
    ]);
    const buckets = await client.callTool({ name: "list_buckets", arguments: {} });
    expect(buckets.structuredContent).toHaveProperty("buckets.web-dev");
    expect(buckets.structuredContent).toMatchObject({
      buckets: {
        productivity: {
          channels: [{ name: "Jeff Su" }, { name: "Ali Abdaal" }, { name: "Thomas Frank" }],
        },
      },
    });
    const group = await client.callTool({
      name: "search_deals",
      arguments: { bucket: "productivity", months_back: 6 },
    });
    expect(group.structuredContent).toEqual({ total: 0, deals: [] });
    const creator = await client.callTool({
      name: "search_deals",
      arguments: { channel: "@NateHerk", bucket: "automation" },
    });
    expect(creator.structuredContent).toEqual({ total: 0, deals: [] });
    const results = await client.callTool({ name: "search_deals", arguments: { query: "apify" } });
    expect(results.structuredContent).toEqual({ total: 0, deals: [] });
    const invalid = await client.callTool({ name: "sync_bucket", arguments: { months_back: -1 } });
    expect(invalid.isError).toBeTrue();
    const status = await client.callTool({ name: "sync_status", arguments: {} });
    expect(status.structuredContent).toEqual({ state: "idle" });
  } finally {
    await client.close();
  }
}
test("stdio from outside the project", async () => {
  await verify(
    new StdioClientTransport({
      command: process.execPath,
      args: [root + "/src/stdio.ts"],
      cwd: "/tmp",
      env: { COUPON_DB: ":memory:" },
    }),
  );
}, 10000);
test("stateless HTTP MCP over SSE", async () => {
  const index = openIndex(":memory:");
  const app = appFor(index);
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
    fetch: async (url, init) => {
      const req = new Request(url, init);
      req.headers.set("host", "localhost");
      return app.fetch(req);
    },
  });
  try {
    await verify(transport);
  } finally {
    index.db.close();
  }
});
test("HTTP host, origin, parameter and body validation", async () => {
  const index = openIndex(":memory:");
  const app = appFor(index);
  const request = (url: string, headers: Record<string, string> = {}, method = "GET") =>
    app.request(url, { method, headers: { host: "localhost", ...headers } });
  expect((await request("/", { host: "other.example" })).status).toBe(403);
  expect((await request("/mcp", { origin: "https://other.example" }, "POST")).status).toBe(403);
  expect((await request("/api/sync", {}, "POST")).status).toBe(415);
  expect((await request("/api/deals?days=-1")).status).toBe(400);
  expect((await request("/.env")).status).toBe(404);
  expect((await request("/api/deals?codes_only=true&days=7")).status).toBe(200);
  index.db.close();
});
