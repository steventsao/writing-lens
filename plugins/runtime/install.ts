import * as esbuild from 'esbuild-wasm';
import esbuildWasmUrl from 'esbuild-wasm/esbuild.wasm?url';
import type { LensPluginEntry } from '../registry';
import { type StaticPluginManifest, validateStaticPluginManifest } from '../interface';
import { runtimeLensId, type RuntimePluginRecord } from './session-store';
import { createRuntimeLensPlugin } from './worker';

let esbuildInitialized: Promise<void> | null = null;

export const RUNTIME_PLUGIN_EXAMPLE_SOURCE = `import { api, buildSentenceUnits, colorForPercent, definePlugin } from '../interface';

const COLOR_STOPS = [
  { at: 0, rgb: [56, 142, 60] },
  { at: 0.55, rgb: [251, 140, 0] },
  { at: 1, rgb: [198, 40, 40] },
];

export default definePlugin({
  manifest: {
    id: 'runtime.adverb-density',
    version: '0.1.0',
    displayName: 'Adverb Density',
    summary: 'Highlights sentences by the number of -ly adverbs per word.',
    capabilities: [
      { kind: 'api', name: 'analyzeDocument' },
      { kind: 'ui', id: 'viewer' },
      { kind: 'contribution', id: 'adverb-density.nav' },
    ],
  },
  activate: () => ({
    ui: [{ id: 'viewer', title: 'Adverb Density' }],
    contributions: [
      {
        kind: 'nav.item',
        id: 'adverb-density.nav',
        label: 'Adverbs',
        placement: 'sidebar.primary',
        target: { kind: 'ui', resourceId: 'viewer' },
        order: 90,
      },
    ],
  }),
  api: () => ({
    analyzeDocument: api.query({
      description: 'Score each sentence by -ly adverb density.',
      handler: async (input) => {
        const sentences = buildSentenceUnits(input.runs, 'words');
        const scores = sentences.map((sentence) => {
          const adverbs = sentence.text.match(/\\b[a-z]+ly\\b/gi) ?? [];
          const words = Math.max(1, sentence.text.split(/\\s+/).filter(Boolean).length);
          return adverbs.length / words;
        });
        const maxScore = Math.max(0.01, ...scores);

        const items = sentences.map((sentence, index) => {
          const score = scores[index];
          const percent = score / maxScore;
          const colors = colorForPercent(percent, COLOR_STOPS, 0.48);
          const value = Math.round(score * 100) / 100;

          return {
            id: sentence.id,
            source: sentence.source,
            label: 'Adverb density',
            value,
            valueText: value + ' adverbs/word',
            sortValue: score,
            rankPercent: percent,
            pageNumber: sentence.pageNumber,
            excerpt: sentence.excerpt,
            tooltip: value + ' -ly adverbs per word',
            style: {
              fill: colors.fill,
              stroke: colors.solid,
              opacity: 0.72,
              zIndex: 10,
            },
            anchors: sentence.anchors,
            metadata: { metric: 'runtime-adverb-density' },
          };
        });

        return {
          schemaVersion: 'writing-lens.pdf-lens.v1',
          coordinateSpace: 'viewport-px',
          title: 'Adverb Density',
          description: 'Sentences colored by -ly adverb density.',
          layers: [
            {
              id: 'adverb-density',
              title: 'Adverb density',
              kind: 'highlight',
              items,
              legend: {
                type: 'continuous',
                label: 'Adverbs per word',
                stops: [
                  { value: 0, color: 'rgb(56, 142, 60)', label: 'Sparse' },
                  { value: 0.55, color: 'rgb(251, 140, 0)', label: 'Medium' },
                  { value: 1, color: 'rgb(198, 40, 40)', label: 'Dense' },
                ],
              },
              interactions: { hover: 'sync-list', click: 'select' },
            },
          ],
          stats: [
            { id: 'sentences', label: 'Sentences', value: sentences.length },
            { id: 'max', label: 'Max adverbs/word', value: Math.round(maxScore * 100) / 100 },
          ],
          panels: [
            {
              id: 'ranked-adverbs',
              title: 'Adverb-Heavy Sentences',
              valueLabel: 'adverbs/word',
              sort: 'descending',
            },
          ],
        };
      },
    }),
  }),
});
`;

const HOST_SPECIFIERS = new Set(['../interface', './interface', 'writing-lens/interface']);

export type InstallResult = {
  readonly uuid: string;
  readonly manifest: StaticPluginManifest;
  readonly installedAt: number;
};

type InstallApiResponse = {
  readonly plugin?: { readonly uuid: string; readonly manifest: unknown; readonly installedAt: number };
  readonly error?: string;
};

type ListApiResponse = {
  readonly plugins?: readonly { readonly uuid: string; readonly manifest: unknown; readonly installedAt: number }[];
  readonly error?: string;
};

export async function installRuntimePluginSource(source: string): Promise<RuntimePluginRecord> {
  const compiledCode = await compileRuntimePluginSource(source);
  const response = await fetch('/api/plugins', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ compiledCode }),
    credentials: 'include',
  });
  const payload = (await response.json().catch(() => ({}))) as InstallApiResponse;
  if (!response.ok || !payload.plugin) {
    throw new Error(payload.error ?? `Install failed (${response.status})`);
  }
  const manifest = validateStaticPluginManifest(payload.plugin.manifest);
  return {
    uuid: payload.plugin.uuid,
    installedAt: payload.plugin.installedAt,
    manifest,
  };
}

export async function listRuntimePlugins(): Promise<readonly RuntimePluginRecord[]> {
  const response = await fetch('/api/plugins', { credentials: 'include' });
  const payload = (await response.json().catch(() => ({}))) as ListApiResponse;
  if (!response.ok || !payload.plugins) return [];
  return payload.plugins.flatMap((entry) => {
    try {
      return [
        {
          uuid: entry.uuid,
          installedAt: entry.installedAt,
          manifest: validateStaticPluginManifest(entry.manifest),
        } satisfies RuntimePluginRecord,
      ];
    } catch {
      return [];
    }
  });
}

export async function deleteRuntimePlugin(uuid: string): Promise<void> {
  await fetch(`/api/plugins/${encodeURIComponent(uuid)}`, {
    method: 'DELETE',
    credentials: 'include',
  });
}

export function runtimePluginEntryFromRecord(record: RuntimePluginRecord): LensPluginEntry {
  return {
    id: runtimeLensId(record.uuid),
    plugin: createRuntimeLensPlugin(record),
    label: record.manifest.displayName,
    source: 'runtime',
    runtimeId: record.uuid,
  };
}

async function compileRuntimePluginSource(source: string): Promise<string> {
  const trimmed = source.trim();
  if (!trimmed) throw new Error('Paste a plugin module before installing.');

  assertAllowedImports(trimmed);
  await ensureEsbuildInitialized();

  try {
    const result = await esbuild.transform(rewriteHostImports(trimmed), {
      format: 'esm',
      loader: 'tsx',
      platform: 'browser',
      sourcefile: 'runtime-plugin.tsx',
      target: 'es2022',
    });
    return result.code;
  } catch (error) {
    throw new Error('Plugin compile failed: ' + formatCompileError(error));
  }
}

function ensureEsbuildInitialized(): Promise<void> {
  if (!esbuildInitialized) {
    esbuildInitialized = esbuild.initialize({
      wasmURL: esbuildWasmUrl,
      worker: true,
    });
  }
  return esbuildInitialized;
}

function assertAllowedImports(source: string): void {
  const imports = findModuleSpecifiers(source);
  const disallowed = imports.filter((specifier) => !HOST_SPECIFIERS.has(specifier));
  if (disallowed.length > 0) {
    throw new Error('Runtime plugins may only import ../interface. Remove: ' + disallowed.join(', '));
  }
  if (/\bimport\s*\(/.test(source)) {
    throw new Error('Runtime plugins cannot use dynamic import() in v1.');
  }
  if (/\brequire\s*\(/.test(source)) {
    throw new Error('Runtime plugins cannot use require() in v1.');
  }
}

function findModuleSpecifiers(source: string): readonly string[] {
  const specifiers: string[] = [];
  const patterns = [
    /(?:^|\n)\s*import\s+(?:type\s+)?[\s\S]*?\s+from\s+['"]([^'"]+)['"]\s*;?/g,
    /(?:^|\n)\s*import\s+['"]([^'"]+)['"]\s*;?/g,
    /(?:^|\n)\s*export\s+(?:\*|\{[\s\S]*?\})\s+from\s+['"]([^'"]+)['"]\s*;?/g,
  ];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source)) !== null) specifiers.push(match[1]);
  }
  return specifiers;
}

function rewriteHostImports(source: string): string {
  return source.replace(
    /(['"])(\.\.\/interface|\.\/interface|writing-lens\/interface)\1/g,
    "'./host.js'",
  );
}

function formatCompileError(error: unknown): string {
  const candidate = error as {
    readonly errors?: readonly {
      readonly text?: string;
      readonly location?: { readonly line?: number; readonly column?: number };
    }[];
    readonly message?: string;
  };
  if (Array.isArray(candidate.errors) && candidate.errors.length > 0) {
    return candidate.errors
      .map((item) => {
        const loc = item.location?.line ? `${item.location.line}:${item.location.column ?? 0}: ` : '';
        return loc + (item.text ?? 'Unknown compile error');
      })
      .join('\n');
  }
  if (candidate.message) return candidate.message;
  return String(error);
}
