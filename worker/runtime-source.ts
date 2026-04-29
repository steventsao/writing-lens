// Source code injected as virtual modules into each runtime plugin's isolate.
// Plugins import from "../interface" (matching the in-page plugin API). We rewrite
// the import specifier at compile time to "writing-lens:host" and resolve it from
// the WorkerLoader module map below.

export const HOST_SHIM_SOURCE = String.raw`
const api = {
  query(definition) {
    return Object.assign({}, definition, { kind: 'query' });
  },
};

function defineWritingLensPlugin(definition) {
  return definition;
}

const definePlugin = defineWritingLensPlugin;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalizeText(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function excerpt(value) {
  return value.length > 150 ? value.slice(0, 147).trim() + '...' : value;
}

function colorForPercent(percent, stops, alpha) {
  const clamped = clamp(percent, 0, 1);
  const rightIndex = stops.findIndex((stop) => stop.at >= clamped);
  const right = stops[Math.max(0, rightIndex)] || stops[stops.length - 1];
  const left = stops[Math.max(0, rightIndex - 1)] || right;
  const localRange = Math.max(0.001, right.at - left.at);
  const localPercent = (clamped - left.at) / localRange;
  const rgb = left.rgb.map((value, index) =>
    Math.round(value + (right.rgb[index] - value) * localPercent),
  );

  return {
    fill: 'rgba(' + rgb[0] + ', ' + rgb[1] + ', ' + rgb[2] + ', ' + alpha + ')',
    solid: 'rgb(' + rgb[0] + ', ' + rgb[1] + ', ' + rgb[2] + ')',
  };
}

function midpoint(start, end) {
  return start + (end - start) / 2;
}

function sentenceLength(text, metric) {
  if (metric === 'words') return text.split(/\s+/).filter(Boolean).length;
  return text.replace(/\s+/g, ' ').trim().length;
}

function splitSentences(text, metric) {
  const sentences = [];
  const pattern = /[^.!?]+(?:[.!?]+["')\]]*)?(?=\s+|$)/g;
  let match;

  while ((match = pattern.exec(text)) !== null) {
    const raw = match[0];
    const leading = raw.search(/\S/);
    if (leading < 0) continue;

    const sentenceText = raw.trim();
    const start = match.index + leading;
    const end = start + sentenceText.length;
    const length = sentenceLength(sentenceText, metric);

    if (sentenceText.length > 1) {
      sentences.push({ start, end, text: sentenceText, length });
    }
  }

  return sentences.length > 0
    ? sentences
    : text.trim()
      ? [{ start: 0, end: text.length, text: text.trim(), length: sentenceLength(text, metric) }]
      : [];
}

function runForOffset(offsets, offset) {
  return (offsets.find((item) => offset >= item.start && offset <= item.end) || offsets[0] || { run: null }).run;
}

function runToAnchor(run, itemId) {
  return {
    id: itemId + '-' + run.id,
    sourceRunId: run.id,
    pageNumber: run.pageNumber,
    bbox: { x: run.left, y: run.top, w: run.width, h: run.height },
    rotation: run.rotation,
    text: run.text,
  };
}

function buildSentenceUnits(runs, metric) {
  const selectedMetric = metric || 'characters';
  const orderedRuns = runs
    .map((run) => Object.assign({}, run, { text: normalizeText(run.text) }))
    .filter((run) => run.text.length > 0)
    .sort((left, right) =>
      left.pageNumber - right.pageNumber || left.top - right.top || left.left - right.left,
    );
  const textParts = [];
  const offsets = [];
  let cursor = 0;

  for (const run of orderedRuns) {
    if (textParts.length > 0) {
      textParts.push(' ');
      cursor += 1;
    }
    const start = cursor;
    textParts.push(run.text);
    cursor += run.text.length;
    offsets.push({ run, start, end: cursor });
  }

  const documentText = textParts.join('');
  const rawSentences = splitSentences(documentText, selectedMetric);

  return rawSentences.map((sentence, index) => {
    const sourceOffsets = offsets.filter(({ start, end }) =>
      midpoint(start, end) >= sentence.start && midpoint(start, end) <= sentence.end,
    );
    const anchors = sourceOffsets.map(({ run }) => runToAnchor(run, 's-' + (index + 1)));
    const fallbackRun = runForOffset(offsets, sentence.start);
    const finalAnchors = anchors.length > 0 || !fallbackRun
      ? anchors
      : [runToAnchor(fallbackRun, 's-' + (index + 1))];
    const sourceRunIds = finalAnchors.map((anchor) => anchor.sourceRunId);

    return {
      id: 's-' + (index + 1),
      source: {
        documentCharRange: { start: sentence.start, end: sentence.end },
        runIds: sourceRunIds,
      },
      pageNumber: (finalAnchors[0] && finalAnchors[0].pageNumber) || (fallbackRun && fallbackRun.pageNumber) || 1,
      text: sentence.text,
      excerpt: excerpt(sentence.text),
      length: sentence.length,
      anchors: finalAnchors,
    };
  });
}

export { api, definePlugin, defineWritingLensPlugin, buildSentenceUnits, colorForPercent, clamp, normalizeText, excerpt };
`;

// Entry module: WorkerLoader expects an ES module that exports a default object
// with a fetch handler. We dispatch by URL pathname to the user plugin.
export const ENTRY_MODULE_SOURCE = String.raw`
import plugin from './plugin.js';

function isPluginLike(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    value.manifest &&
    typeof value.activate === 'function' &&
    typeof value.api === 'function',
  );
}

function pickPlugin(mod) {
  if (isPluginLike(mod && mod.default)) return mod.default;
  if (isPluginLike(mod)) return mod;
  for (const key of Object.keys(mod || {})) {
    if (isPluginLike(mod[key])) return mod[key];
  }
  throw new Error('Runtime plugin must export default definePlugin({ ... }).');
}

const resolvedPlugin = pickPlugin(plugin && plugin.default ? plugin : { default: plugin });

export default {
  async fetch(request) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/manifest') {
        return Response.json(resolvedPlugin.manifest);
      }
      if (url.pathname === '/analyze') {
        const input = await request.json();
        const pluginApi = resolvedPlugin.api();
        if (!pluginApi || !pluginApi.analyzeDocument || typeof pluginApi.analyzeDocument.handler !== 'function') {
          throw new Error('Runtime plugin must expose api().analyzeDocument.handler.');
        }
        const result = await pluginApi.analyzeDocument.handler(input);
        return Response.json(result);
      }
      return new Response('Not found', { status: 404 });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return Response.json({ error: message }, { status: 500 });
    }
  },
};
`;
