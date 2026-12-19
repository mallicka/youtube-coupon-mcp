import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { openIndex } from "./db";
import { createMcp } from "./mcp";

const index = openIndex();
await createMcp(index).connect(new StdioServerTransport());
