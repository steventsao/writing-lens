import {
  api,
  type AnalyzeDocumentInput,
  type PdfLensResult,
  type StaticLensPlugin,
} from '../interface';
import type { RuntimePluginRecord } from './session-store';

export function createRuntimeLensPlugin(record: RuntimePluginRecord): StaticLensPlugin {
  return {
    manifest: record.manifest,
    activate: () => ({
      ui: [{ id: 'viewer', title: record.manifest.displayName }],
      contributions: [
        {
          kind: 'nav.item',
          id: `${record.uuid}.nav`,
          label: record.manifest.displayName,
          placement: 'sidebar.primary',
          target: { kind: 'ui', resourceId: 'viewer' },
          order: 90,
        },
      ],
    }),
    api: () => ({
      analyzeDocument: api.query({
        description: `Run runtime plugin ${record.manifest.displayName} in a Cloudflare WorkerLoader isolate.`,
        handler: (input) => analyzeRuntimePlugin(record.uuid, input),
      }),
    }),
  };
}

async function analyzeRuntimePlugin(uuid: string, input: AnalyzeDocumentInput): Promise<PdfLensResult> {
  const response = await fetch(`/api/plugins/${encodeURIComponent(uuid)}/analyze-document`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
    credentials: 'include',
  });
  const text = await response.text();
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`Plugin returned non-JSON: ${text.slice(0, 200)}`);
  }
  if (!response.ok) {
    const message =
      payload && typeof payload === 'object' && 'error' in payload && typeof (payload as { error: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : `Plugin call failed (${response.status})`;
    throw new Error(message);
  }
  return payload as PdfLensResult;
}
