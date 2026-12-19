// Run explicitly with the dashboard running. Performs a small real YouTube sync.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { strict as assert } from "node:assert";
import { env, root } from "../src/config";
const client = new Client({ name: "smoke", version: "1" });
const transport = new StreamableHTTPClientTransport(
  new URL("http://127.0.0.1:" + (env("PORT") || 3000) + "/mcp"),
);
const stdio = new Client({ name: "smoke", version: "1" });
try {
  await stdio.connect(
    new StdioClientTransport({ command: process.execPath, args: [root + "/src/stdio.ts"], cwd: "/tmp" }),
  );
  const sync = await stdio.callTool({
    name: "sync_bucket",
    arguments: { channel: "UCsBjURrPoezykLs9EqgamOA", days: 30 },
  });
  console.log("stdio sync", sync.structuredContent);
  assert.equal((sync.structuredContent as { state: string }).state, "complete");
  await client.connect(transport);
  console.log(
    "HTTP tools",
    (await client.listTools()).tools.map((t) => t.name),
  );
  const query = { name: "search_deals", arguments: { months_back: 6, codes_only: true } };
  const http = await client.callTool(query),
    piped = await stdio.callTool(query);
  assert.ok(http.structuredContent && !http.isError);
  assert.deepEqual(http.structuredContent, piped.structuredContent);
  console.log(
    "Same code-bearing video count over HTTP and stdio:",
    (http.structuredContent as { total: number }).total,
  );
} finally {
  await client.close();
  await stdio.close();
}
