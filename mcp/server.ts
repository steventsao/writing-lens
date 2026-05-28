/**
 * Writing Lens MCP server (stdio).
 *
 * Reuses the repo's lens engine (../plugins, ../src/text-renderer) — the same
 * code the web SPA runs — and exposes it as an MCP App:
 *   - tool `analyze_writing` (+ `list_lenses`)
 *   - resource `ui://writing-lens/viewer.html` (the bundled single-file viewer)
 *
 * Lays out text into positioned runs, scores each sentence with the chosen lens,
 * and returns an interactive highlight overlay (structuredContent) plus a
 * plain-text summary for non-UI hosts.
 */
import fs from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult, ReadResourceResult } from "@modelcontextprotocol/sdk/types.js";
import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import {
  type AnalyzeDocumentInput,
  type LensSettingValue,
  type PdfLensResult,
  validatePdfLensResult,
} from "../plugins/interface";
import { LENS_PLUGINS, LENS_PLUGIN_MAP } from "../plugins/registry";
import { renderTextPages, type RenderedTextPage } from "../src/text-renderer";
import { geminiLensAvailable, runGeminiEmbeddingAxisLens } from "./gemini-node";

export const RESOURCE_URI = "ui://writing-lens/viewer.html";
const PAGE_LIMIT = 8;

/** Lens ids exposed over MCP — must match ../plugins/registry. */
export const LENS_IDS = ["sentence-length", "abstractness", "gemini-embedding", "punctuation-density"] as const;
type LensId = (typeof LENS_IDS)[number];

const lensSettingSchema = z.union([z.string(), z.number(), z.boolean()]);

// Locate the built viewer. Prod: alongside the bundle at dist/mcp/viewer.html.
// Dev (tsx mcp/main.ts): repo dist/mcp/viewer.html relative to this source file.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIEWER_CANDIDATES = [
  path.join(HERE, "viewer.html"), // prod: dist/mcp/viewer.html (next to the bundle)
  path.join(HERE, "..", "dist", "mcp", "viewer.html"), // dev after `build:mcp`
  path.join(HERE, "..", "dist", "mcp-app", "viewer.html"), // dev after just `build:viewer`
];

export function createServer(): McpServer {
  const server = new McpServer({ name: "Writing Lens", version: "0.1.0" });

  registerAppTool(
    server,
    "analyze_writing",
    {
      title: "Analyze writing with a lens",
      description:
        "Lay out a block of text as document pages and run a writing lens over it. Returns an " +
        "interactive overlay (colored highlights + a ranked sentence list) plus a text summary. " +
        "Lenses: sentence-length (length per sentence), abstractness (concrete↔abstract word mix), " +
        "punctuation-density (marks per word), gemini-embedding (semantic axis via embeddings; needs " +
        "OPENROUTER_API_KEY). Call list_lenses for the controls each lens accepts.",
      inputSchema: {
        text: z.string().min(1).max(60000).describe("The writing to analyze. Plain text; paragraphs separated by newlines."),
        lens: z.enum(LENS_IDS).default("sentence-length").describe("Which lens to apply."),
        settings: z
          .record(z.string(), lensSettingSchema)
          .optional()
          .describe('Optional lens controls, e.g. { "axis": "sad-happy", "dimensions": 768 } for gemini-embedding.'),
      },
      _meta: { ui: { resourceUri: RESOURCE_URI } },
    },
    async ({ text, lens, settings }): Promise<CallToolResult> => {
      const resolvedSettings: Record<string, LensSettingValue> = settings ?? {};
      const rendered = renderTextPages(text, PAGE_LIMIT);
      const pages: readonly RenderedTextPage[] = rendered.renderedPages;
      const runs = pages.flatMap((page) => page.runs);

      if (runs.length === 0) {
        return {
          content: [{ type: "text", text: "No text runs were produced from the input — nothing to analyze." }],
          isError: true,
        };
      }

      let analysis: PdfLensResult;
      try {
        analysis = await runLens(lens, { runs, settings: resolvedSettings });
      } catch (error) {
        return {
          content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
          isError: true,
        };
      }

      const validated = validatePdfLensResult(analysis, runs);
      return {
        content: [{ type: "text", text: summarizeAnalysis(validated, pages.length) }],
        structuredContent: { pages, analysis: validated },
      };
    },
  );

  server.registerTool(
    "list_lenses",
    {
      title: "List writing lenses",
      description: "List the available writing lenses, their summaries, and the controls each accepts.",
      inputSchema: {},
    },
    async (): Promise<CallToolResult> => {
      const lines = LENS_PLUGINS.map((entry) => {
        const controls = (entry.plugin.manifest.controls ?? [])
          .map((control) => `${control.id} (${control.options.map((o) => o.value).join("|")})`)
          .join(", ");
        const needsKey = entry.id === "gemini-embedding" && !geminiLensAvailable() ? " [needs OPENROUTER_API_KEY]" : "";
        return `- ${entry.id}: ${entry.plugin.manifest.summary}${controls ? ` · controls: ${controls}` : ""}${needsKey}`;
      });
      return { content: [{ type: "text", text: `Available lenses:\n${lines.join("\n")}` }] };
    },
  );

  registerAppResource(
    server,
    "Writing Lens Viewer",
    RESOURCE_URI,
    { mimeType: RESOURCE_MIME_TYPE },
    async (): Promise<ReadResourceResult> => {
      const file = VIEWER_CANDIDATES.find((candidate) => fs.existsSync(candidate)) ?? VIEWER_CANDIDATES[0];
      const html = await readFile(file, "utf-8");
      // Fully self-contained single-file UI: omitting csp domains is the secure
      // default (no connect/resource/frame origins allowed).
      return { contents: [{ uri: RESOURCE_URI, mimeType: RESOURCE_MIME_TYPE, text: html }] };
    },
  );

  return server;
}

async function runLens(lens: LensId, input: AnalyzeDocumentInput): Promise<PdfLensResult> {
  // The gemini lens plugin issues a relative HTTP fetch that only resolves in
  // the browser; run it directly against OpenRouter instead.
  if (lens === "gemini-embedding") {
    return runGeminiEmbeddingAxisLens(input);
  }
  return LENS_PLUGIN_MAP[lens].api().analyzeDocument.handler(input);
}

function summarizeAnalysis(analysis: PdfLensResult, pageCount: number): string {
  const items = analysis.layers.flatMap((layer) => layer.items);
  const panel = analysis.panels[0];
  const direction = panel?.sort === "ascending" ? 1 : -1;
  const top = [...items].sort((a, b) => (a.sortValue - b.sortValue) * direction).slice(0, 5);
  const stats = analysis.stats.map((stat) => `${stat.label}: ${stat.value}`).join(" · ");
  const ranked = top
    .map((item, i) => `${i + 1}. [p${item.pageNumber} · ${item.valueText}] ${item.excerpt}`)
    .join("\n");

  return [
    `${analysis.title} — ${analysis.description}`,
    `${pageCount} page(s) · ${items.length} sentence runs.${stats ? ` ${stats}.` : ""}`,
    panel ? `\n${panel.title}:` : "",
    ranked,
  ]
    .filter(Boolean)
    .join("\n");
}
