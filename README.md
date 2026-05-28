# Writing Lens

![Runtime plugin install demo](public/plugin-demo.gif)

**Live:** https://writing-lens.steventsao.workers.dev

Demo of writing lenses that can be plugged dynamically. This is inspired by Amelia
Wattenberger's [Getting creative with embeddings](https://wattenberger.com/thoughts/yay-embeddings-math/)
and dynamic plugins from [Rhys Sullivan](https://github.com/RhysSullivan/dynamic-software/).

## What Is Here

- PDF.js + editable text rendering through one plugin interface.
- Zod-validated `writing-lens.pdf-lens.v1` render contract.
- Runtime plugin install via API: client compiles TSX with `esbuild-wasm`,
  POSTs to `/api/plugins`, server stores in R2 + DurableObject SQLite, and each
  call runs in its own Cloudflare WorkerLoader isolate.
- Built-in lenses: sentence length, concrete abstractness, punctuation density,
  Gemini embedding axis.
- Scope: one plugin primitive (`analyzeDocument`), no capability grants, no
  npm deps in plugins. For the richer pattern (per-plugin grants, UI iframes,
  npm-resolved bundles) see [Rhys's reference repo](https://github.com/RhysSullivan/dynamic-software/tree/main/dynamic-software-demo).
- **MCP App server (stdio):** the same lens engine, exposed as a Model Context
  Protocol server with an interactive viewer — see below.

## MCP server (stdio)

The lens engine is also published as a stdio [MCP App](https://modelcontextprotocol.io)
server (`writing-lens-mcp`). It reuses this repo's lens engine (`plugins/`, `src/`) — no
duplication — and renders results as an interactive highlight overlay inside MCP hosts
like Claude Desktop.

- **Tools:** `analyze_writing` (`{ text, lens?, settings? }` → overlay + text summary,
  linked to the `ui://writing-lens/viewer.html` resource) and `list_lenses`.
- **Lenses:** `sentence-length`, `abstractness`, `punctuation-density` (no key), and
  `gemini-embedding` (needs `OPENROUTER_API_KEY`).

```bash
npm install
npm run build:mcp
node dist/mcp/index.js          # stdio
```

Claude Desktop:

```json
{
  "mcpServers": {
    "writing-lens": {
      "command": "npx",
      "args": ["-y", "writing-lens-mcp"],
      "env": { "OPENROUTER_API_KEY": "sk-or-..." }
    }
  }
}
```

`npm run build:mcpb` produces a one-click `.mcpb` bundle. MCP source lives in `mcp/`
(server + stdio entry) and `mcp-app/` (the single-file React viewer).

## Install

```bash
pnpm install
pnpm dev
```

Gemini lens needs `OPENROUTER_API_KEY` set as a Worker secret:

```bash
pnpm exec wrangler secret put OPENROUTER_API_KEY
```

## Add a Lens

Click **Install plugin** in the sidebar, paste a module that default-exports
`definePlugin({ ... })`, and hit **Install** — no redeploy needed, anyone can
install. The browser compiles the source with `esbuild-wasm` (TSX → ESM),
POSTs the compiled JS to `/api/plugins`, and the Cloudflare Worker:
1. Boots a one-shot WorkerLoader isolate to read the plugin's manifest.
2. Validates the manifest against the static manifest schema.
3. Writes the compiled source to R2 (`sessions/{sessionId}/plugins/{uuid}/0.js`).
4. Inserts a row into the SessionDurableObject's SQLite plugins table.

Each `analyzeDocument` call hits `/api/plugins/{uuid}/analyze-document`, which
loads the artifact from R2, boots a `LOADER.get(uuid, ...)` isolate, and routes
the call through the entry module's `fetch` handler. Plugins survive across
sessions for the lifetime of the cookie (`wl_session`, 30 days).

Runtime plugins may import only `../interface`; the import is rewritten at
compile time to a virtual `./host.js` module supplied to the isolate. Network,
dynamic `import()`, `require()`, browser storage, and DOM access are not
available inside the isolate.

### Example: install the punctuation-density lens

Paste this into the **Install plugin** textarea:

<details>
<summary>Plugin source (expand)</summary>

```ts
import { api, buildSentenceUnits, colorForPercent, definePlugin } from '../interface';

const COLOR_STOPS = [
  { at: 0, rgb: [120, 144, 156] },
  { at: 0.5, rgb: [255, 167, 38] },
  { at: 1, rgb: [216, 27, 96] },
];

const PUNCTUATION = /[,;:—–\-(){}\[\]"'`]/g;

export default definePlugin({
  manifest: {
    id: 'runtime.punctuation-density',
    version: '0.1.0',
    displayName: 'Punctuation Density (runtime)',
    summary: 'Highlights sentences by internal punctuation marks per word.',
    capabilities: [
      { kind: 'api', name: 'analyzeDocument' },
      { kind: 'ui', id: 'viewer' },
      { kind: 'contribution', id: 'punctuation-density.nav' },
    ],
  },
  activate: () => ({
    ui: [{ id: 'viewer', title: 'Punctuation Density' }],
    contributions: [
      {
        kind: 'nav.item',
        id: 'punctuation-density.nav',
        label: 'Punctuation',
        placement: 'sidebar.primary',
        target: { kind: 'ui', resourceId: 'viewer' },
        order: 40,
      },
    ],
  }),
  api: () => ({
    analyzeDocument: api.query({
      description: 'Score each sentence by internal punctuation marks per word.',
      handler: async (input) => {
        const sentences = buildSentenceUnits(input.runs, 'words');
        const densities = sentences.map((sentence) => {
          const matches = sentence.text.match(PUNCTUATION);
          const words = Math.max(1, sentence.text.split(/\s+/).filter(Boolean).length);
          return (matches?.length ?? 0) / words;
        });
        const max = Math.max(0.0001, ...densities);

        const items = sentences.map((sentence, index) => {
          const density = densities[index];
          const percent = density / max;
          const colors = colorForPercent(percent, COLOR_STOPS, 0.5);
          const score = Math.round(density * 100) / 100;

          return {
            id: sentence.id,
            source: sentence.source,
            label: 'Punctuation',
            value: score,
            valueText: score + ' marks/word',
            sortValue: density,
            rankPercent: percent,
            pageNumber: sentence.pageNumber,
            excerpt: sentence.excerpt,
            tooltip: score + ' punctuation marks per word',
            style: {
              fill: colors.fill,
              stroke: colors.solid,
              opacity: 0.7,
              zIndex: 10,
            },
            anchors: sentence.anchors,
            metadata: { metric: 'runtime-punctuation-density' },
          };
        });

        return {
          schemaVersion: 'writing-lens.pdf-lens.v1',
          coordinateSpace: 'viewport-px',
          title: 'Punctuation Density',
          description: 'Sentences colored by internal punctuation marks per word.',
          layers: [
            {
              id: 'punctuation-density',
              title: 'Punctuation density',
              kind: 'highlight',
              items,
              legend: {
                type: 'continuous',
                label: 'Marks per word',
                stops: [
                  { value: 0, color: 'rgb(120, 144, 156)', label: 'Sparse' },
                  { value: 0.5, color: 'rgb(255, 167, 38)', label: 'Medium' },
                  { value: 1, color: 'rgb(216, 27, 96)', label: 'Dense' },
                ],
              },
              interactions: { hover: 'sync-list', click: 'select' },
            },
          ],
          stats: [
            { id: 'sentences', label: 'Sentences', value: sentences.length },
            { id: 'max', label: 'Max marks/word', value: Math.round(max * 100) / 100 },
          ],
          panels: [
            {
              id: 'ranked-punctuation',
              title: 'Punctuation-Heavy Sentences',
              valueLabel: 'marks/word',
              sort: 'descending',
            },
          ],
        };
      },
    }),
  }),
});
```

</details>

After install the lens shows up under **Plugins** in the sidebar and runs in
its own Cloudflare WorkerLoader isolate on every analyze.

End-to-end install via API (no browser):

```bash
BASE=https://writing-lens.steventsao.workers.dev ./scripts/test-runtime-install.sh
```

## Contracts

`writing-lens.pdf-lens.v1` payload: `layers`, `items`, `anchors`, `style`,
`legend`, `stats`, `panels`. Items carry `documentCharRange` and `runIds`;
anchors carry `sourceRunId`, so repeated text resolves by run identity.

## Deploy

```bash
pnpm run deploy
```

Builds the Vite SPA and runs `wrangler deploy`. Worker URL is
`https://writing-lens.<account>.workers.dev`.

## References

- Wattenberger, [Getting creative with embeddings](https://wattenberger.com/thoughts/yay-embeddings-math/)
- Rhys Sullivan, [dynamic-software-demo](https://github.com/RhysSullivan/dynamic-software/tree/main/dynamic-software-demo)
  — reference impl of the WorkerLoader + DurableObject + R2 runtime-plugin pattern.
