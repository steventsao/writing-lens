// Spawn the built stdio MCP server and exercise the MCP surface end-to-end.
// Run after `npm run build:mcp`. Exits non-zero on any failure.
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({ command: "node", args: ["dist/mcp/index.js"] });
const client = new Client({ name: "smoke", version: "0" });
await client.connect(transport);

const tools = await client.listTools();
const names = tools.tools.map((t) => t.name);
assert.ok(names.includes("analyze_writing"), "analyze_writing tool missing");
assert.ok(names.includes("list_lenses"), "list_lenses tool missing");
const analyze = tools.tools.find((t) => t.name === "analyze_writing");
assert.equal(analyze?._meta?.ui?.resourceUri, "ui://writing-lens/viewer.html", "analyze_writing missing UI resourceUri");

const res = await client.callTool({
  name: "analyze_writing",
  arguments: {
    text: "The cat sat. It was a very long, winding, comma-laden sentence that simply would not end, sprawling across the page. Short again.",
    lens: "sentence-length",
  },
});
assert.ok(!res.isError, "analyze_writing returned isError");
assert.ok(res.content?.[0]?.text?.includes("Sentence Length"), "missing text fallback");
const sc = res.structuredContent ?? {};
assert.ok(Array.isArray(sc.pages) && sc.pages.length >= 1, "no pages in structuredContent");
const items = (sc.analysis?.layers ?? []).reduce((n, l) => n + l.items.length, 0);
assert.ok(items >= 1, "no lens items");

const read = await client.readResource({ uri: "ui://writing-lens/viewer.html" });
const html = read.contents[0];
assert.equal(html.mimeType, "text/html;profile=mcp-app", "wrong viewer mime");
assert.ok(html.text.includes('id="root"'), "viewer html missing #root");

await client.close();
console.log(`OK — tools: ${names.join(", ")} | pages: ${sc.pages.length} | items: ${items} | viewer: ${html.text.length}b`);
