/**
 * Entry point for the Writing Lens MCP server (stdio).
 *
 *   npx writing-lens-mcp            # stdio transport (Claude Desktop, .mcpb)
 *
 * The gemini-embedding lens needs OPENROUTER_API_KEY in the environment; the
 * other three lenses run with no configuration.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server";

async function main(): Promise<void> {
  await createServer().connect(new StdioServerTransport());
  console.error("[writing-lens] MCP server ready on stdio");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
