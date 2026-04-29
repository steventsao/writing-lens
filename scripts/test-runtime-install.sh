#!/usr/bin/env bash
set -euo pipefail

BASE="${BASE:-https://writing-lens.steventsao.workers.dev}"
COOKIES="$(mktemp)"
trap 'rm -f "$COOKIES"' EXIT

echo "== 1. List plugins (empty) =="
curl -sS -c "$COOKIES" -b "$COOKIES" "$BASE/api/plugins"
echo

# A minimal precompiled ESM plugin matching current ENTRY_MODULE_SOURCE +
# HOST_SHIM_SOURCE contract. Plugin imports api/definePlugin from ./host.js
# (the in-isolate shim) and exports default { manifest, activate, api }.
COMPILED_CODE=$(cat <<'JS'
import { api, definePlugin } from './host.js';

export default definePlugin({
  manifest: {
    id: 'runtime.test-echo',
    version: '0.0.1',
    displayName: 'Test Echo',
    summary: 'Roundtrip test plugin that echoes one synthetic item per run.',
    capabilities: [
      { kind: 'api', name: 'analyzeDocument' },
      { kind: 'ui', id: 'viewer' },
      { kind: 'contribution', id: 'test-echo.nav' },
    ],
  },
  activate: () => ({
    ui: [{ id: 'viewer', title: 'Test Echo' }],
    contributions: [{
      kind: 'nav.item',
      id: 'test-echo.nav',
      label: 'Echo',
      placement: 'sidebar.primary',
      target: { kind: 'ui', resourceId: 'viewer' },
      order: 99,
    }],
  }),
  api: () => ({
    analyzeDocument: api.query({
      description: 'Echo synthetic items so we can verify isolate execution.',
      handler: async (input) => {
        const runs = input.runs ?? [];
        const items = runs.slice(0, 1).map((run, index) => ({
          id: 's-' + (index + 1),
          source: {
            documentCharRange: { start: 0, end: Math.max(1, run.text.length) },
            runIds: [run.id],
          },
          label: 'Echo',
          value: run.text.length,
          valueText: run.text.length + ' chars',
          sortValue: run.text.length,
          rankPercent: 1,
          pageNumber: run.pageNumber,
          excerpt: run.text.slice(0, 60),
          tooltip: 'echo',
          style: { fill: 'rgba(56,142,60,0.5)', stroke: 'rgb(56,142,60)', opacity: 0.7, zIndex: 10 },
          anchors: [{
            id: 's-1-' + run.id,
            sourceRunId: run.id,
            pageNumber: run.pageNumber,
            bbox: { x: run.left, y: run.top, w: run.width, h: run.height },
            rotation: run.rotation,
            text: run.text,
          }],
        }));
        return {
          schemaVersion: 'writing-lens.pdf-lens.v1',
          coordinateSpace: 'viewport-px',
          title: 'Test Echo',
          description: 'Echo plugin output.',
          layers: [{
            id: 'echo',
            title: 'Echo',
            kind: 'highlight',
            items,
            interactions: { hover: 'sync-list', click: 'select' },
          }],
          stats: [{ id: 'count', label: 'Items', value: items.length }],
          panels: [{ id: 'echo-panel', title: 'Echoed Runs', valueLabel: 'chars', sort: 'descending' }],
        };
      },
    }),
  }),
});
JS
)

PAYLOAD=$(jq -n --arg c "$COMPILED_CODE" '{compiledCode: $c}')

echo "== 2. Install plugin =="
INSTALL_RESPONSE=$(curl -sS -c "$COOKIES" -b "$COOKIES" \
  -H 'content-type: application/json' \
  -X POST -d "$PAYLOAD" \
  "$BASE/api/plugins")
echo "$INSTALL_RESPONSE" | jq .
UUID=$(echo "$INSTALL_RESPONSE" | jq -r '.plugin.uuid // empty')
if [ -z "$UUID" ]; then
  echo "Install failed."
  exit 1
fi
echo "uuid=$UUID"
echo

echo "== 3. List plugins (one) =="
curl -sS -c "$COOKIES" -b "$COOKIES" "$BASE/api/plugins" | jq .
echo

echo "== 4. Call analyze-document on the plugin =="
ANALYZE_INPUT='{
  "runs": [
    { "id": "r1", "pageNumber": 1, "text": "Hello world", "left": 10, "top": 20, "width": 80, "height": 16, "fontSize": 12, "rotation": 0 }
  ],
  "settings": {}
}'
curl -sS -c "$COOKIES" -b "$COOKIES" \
  -H 'content-type: application/json' \
  -X POST -d "$ANALYZE_INPUT" \
  "$BASE/api/plugins/$UUID/analyze-document" | jq .
echo

echo "== 5. Delete plugin =="
curl -sS -c "$COOKIES" -b "$COOKIES" -X DELETE "$BASE/api/plugins/$UUID" | jq .

echo "== Done =="
