import { z } from 'zod';
import {
  api,
  buildSentenceUnits,
  clamp,
  colorForPercent,
  defineWritingLensPlugin,
  type AnalyzeDocumentInput,
  type LensSettingValue,
  type PdfLensItem,
  type PdfLensResult,
  type SentenceUnit,
} from '../interface';

export const GEMINI_EMBEDDING_MODEL = 'google/gemini-embedding-2-preview';
export const DEFAULT_EMBEDDING_DIMENSIONS = 768;

const COLOR_STOPS = [
  { at: 0, rgb: [45, 138, 112] as const },
  { at: 0.38, rgb: [215, 177, 70] as const },
  { at: 0.72, rgb: [202, 94, 99] as const },
  { at: 1, rgb: [81, 105, 180] as const },
] as const;

export type EmbeddingAxisId = 'concrete-abstract' | 'sad-happy';

export type EmbeddingAxisPreset = {
  readonly id: EmbeddingAxisId;
  readonly title: string;
  readonly summary: string;
  readonly valueLabel: string;
  readonly panelTitle: string;
  readonly lowLabel: string;
  readonly highLabel: string;
  readonly lowExamples: readonly string[];
  readonly highExamples: readonly string[];
};

export const EMBEDDING_AXIS_PRESETS: Record<EmbeddingAxisId, EmbeddingAxisPreset> = {
  'concrete-abstract': {
    id: 'concrete-abstract',
    title: 'Gemini Concrete to Abstract',
    summary: 'Scores sentence spans by projecting Gemini embeddings onto a concrete-to-abstract example axis.',
    valueLabel: 'abstract',
    panelTitle: 'Most Abstract Runs',
    lowLabel: 'Concrete',
    highLabel: 'Abstract',
    lowExamples: [
      'bloody knives',
      'rosary beads',
      'wedding rings',
      'baseball cards',
      'page numbers and table cells',
      'a matrix with rows and columns',
    ],
    highExamples: [
      'freedom',
      'literacy',
      'higher meaning',
      'shared understanding',
      'conceptual representation',
      'general intelligence',
    ],
  },
  'sad-happy': {
    id: 'sad-happy',
    title: 'Gemini Sad to Happy',
    summary: 'Scores sentence spans by projecting Gemini embeddings onto a sad-to-happy example axis.',
    valueLabel: 'happy',
    panelTitle: 'Most Positive Runs',
    lowLabel: 'Sad',
    highLabel: 'Happy',
    lowExamples: [
      'grief',
      'loss',
      'failure',
      'loneliness',
      'a painful mistake',
      'a difficult setback',
    ],
    highExamples: [
      'joy',
      'delight',
      'success',
      'relief',
      'a hopeful result',
      'a satisfying breakthrough',
    ],
  },
};

export type EmbeddingAxisScore = {
  readonly index: number;
  readonly score: number;
  readonly projection: number;
};

export type EmbeddingAxisUsage = {
  readonly prompt_tokens?: number;
  readonly total_tokens?: number;
  readonly cost?: number;
};

export type EmbeddingAxisResponse = {
  readonly schemaVersion: 'writing-lens.embedding-axis.v1';
  readonly provider: 'openrouter';
  readonly model: typeof GEMINI_EMBEDDING_MODEL;
  readonly axis: EmbeddingAxisId;
  readonly dimensions: number;
  readonly scores: readonly EmbeddingAxisScore[];
  readonly usage?: EmbeddingAxisUsage;
};

export const embeddingAxisRequestSchema = z.object({
  axis: z.enum(['concrete-abstract', 'sad-happy']).default('concrete-abstract'),
  dimensions: z.union([z.literal(768), z.literal(1536), z.literal(3072)]).default(DEFAULT_EMBEDDING_DIMENSIONS),
  sentences: z.array(z.string().trim().min(1).max(4000)).min(1).max(512),
}).strict();

export const embeddingAxisResponseSchema = z.object({
  schemaVersion: z.literal('writing-lens.embedding-axis.v1'),
  provider: z.literal('openrouter'),
  model: z.literal(GEMINI_EMBEDDING_MODEL),
  axis: z.enum(['concrete-abstract', 'sad-happy']),
  dimensions: z.number().int().positive(),
  scores: z.array(z.object({
    index: z.number().int().min(0),
    score: z.number().min(0).max(1),
    projection: z.number().finite(),
  }).strict()),
  usage: z.object({
    prompt_tokens: z.number().optional(),
    total_tokens: z.number().optional(),
    cost: z.number().optional(),
  }).strict().optional(),
}).strict();

export const geminiEmbeddingAxisPlugin = defineWritingLensPlugin({
  manifest: {
    id: 'writing-lens.gemini-embedding-axis-lens',
    version: '0.1.0',
    displayName: 'Gemini Embedding',
    summary: 'Uses OpenRouter-hosted Gemini embeddings to score sentences against example-defined writing axes.',
    controls: [
      {
        id: 'axis',
        label: 'Axis',
        kind: 'segmented',
        defaultValue: 'concrete-abstract',
        options: [
          { label: 'Abstract', value: 'concrete-abstract' },
          { label: 'Happy', value: 'sad-happy' },
        ],
      },
      {
        id: 'dimensions',
        label: 'Dims',
        kind: 'segmented',
        defaultValue: DEFAULT_EMBEDDING_DIMENSIONS,
        options: [
          { label: '768', value: 768 },
          { label: '1536', value: 1536 },
        ],
      },
    ],
    capabilities: [
      { kind: 'api', name: 'analyzeDocument' },
      { kind: 'ui', id: 'viewer' },
      { kind: 'contribution', id: 'gemini-embedding-axis.nav' },
      { kind: 'host', name: 'openrouter:embeddings' },
    ],
  },
  activate: () => ({
    ui: [{ id: 'viewer', title: 'Gemini Embedding' }],
    contributions: [
      {
        kind: 'nav.item',
        id: 'gemini-embedding-axis.nav',
        label: 'Gemini Embedding',
        placement: 'sidebar.primary',
        target: { kind: 'ui', resourceId: 'viewer' },
        order: 22,
      },
    ],
  }),
  api: () => ({
    analyzeDocument: api.query({
      description: 'Score sentence spans by projecting Gemini embedding vectors onto a configured semantic axis.',
      handler: async (input) => analyzeGeminiEmbeddingAxis(input),
    }),
  }),
});

export function scoreEmbeddingAxis(
  embeddings: readonly (readonly number[])[],
  lowCount: number,
  highCount: number,
): readonly EmbeddingAxisScore[] {
  if (embeddings.length < lowCount + highCount + 1) return [];

  const normalized = embeddings.map(normalizeVector);
  const lowMean = meanVector(normalized.slice(0, lowCount));
  const highMean = meanVector(normalized.slice(lowCount, lowCount + highCount));
  const axis = subtractVectors(highMean, lowMean);
  const axisMagnitudeSquared = dot(axis, axis);

  if (axisMagnitudeSquared === 0) {
    return normalized.slice(lowCount + highCount).map((_, index) => ({
      index,
      score: 0.5,
      projection: 0.5,
    }));
  }

  return normalized.slice(lowCount + highCount).map((embedding, index) => {
    const projection = dot(subtractVectors(embedding, lowMean), axis) / axisMagnitudeSquared;
    return {
      index,
      score: clamp(projection, 0, 1),
      projection,
    };
  });
}

export async function analyzeGeminiEmbeddingAxis(
  input: AnalyzeDocumentInput,
  endpoint = '/api/gemini-embedding-axis',
): Promise<PdfLensResult> {
  const axis = parseAxisSetting(input.settings.axis);
  const dimensions = parseDimensionsSetting(input.settings.dimensions);
  const preset = EMBEDDING_AXIS_PRESETS[axis];
  const sentences = buildSentenceUnits(input.runs, 'words');

  if (sentences.length === 0) {
    return createEmbeddingAxisLensResult(preset, [], [], { dimensions });
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      axis,
      dimensions,
      sentences: sentences.map((sentence) => sentence.text),
    }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Gemini embedding axis failed: ${response.status} ${detail.slice(0, 220)}`);
  }

  const payload = embeddingAxisResponseSchema.parse(await response.json()) as EmbeddingAxisResponse;
  return createEmbeddingAxisLensResult(preset, sentences, payload.scores, {
    dimensions: payload.dimensions,
    usage: payload.usage,
  });
}

export function createEmbeddingAxisLensResult(
  preset: EmbeddingAxisPreset,
  sentences: readonly SentenceUnit[],
  scores: readonly EmbeddingAxisScore[],
  metadata: { readonly dimensions: number; readonly usage?: EmbeddingAxisUsage },
): PdfLensResult {
  const scoreByIndex = new Map(scores.map((score) => [score.index, score]));
  const items = sentences.map((sentence, index): PdfLensItem => {
    const score = scoreByIndex.get(index);
    const value = score?.score ?? 0.5;
    const colors = colorForPercent(value, COLOR_STOPS, 0.44);
    const percent = Math.round(value * 100);
    const label = labelForScore(preset, value);

    return {
      id: sentence.id,
      source: sentence.source,
      label,
      value,
      valueText: `${percent}% ${preset.valueLabel}`,
      sortValue: value,
      rankPercent: value,
      pageNumber: sentence.pageNumber,
      excerpt: sentence.excerpt,
      tooltip: `${label} · ${percent}% ${preset.valueLabel}`,
      style: {
        fill: colors.fill,
        stroke: colors.solid,
        opacity: 0.74,
        zIndex: 10,
      },
      anchors: sentence.anchors,
      metadata: {
        metric: preset.id,
        method: 'gemini-embedding-axis-projection',
        model: GEMINI_EMBEDDING_MODEL,
        dimensions: metadata.dimensions,
        projection: score?.projection ?? 0.5,
      },
    };
  });
  const average = items.length === 0 ? 0 : items.reduce((sum, item) => sum + Number(item.value), 0) / items.length;
  const highest = items.reduce((best, item) => (item.sortValue > best.sortValue ? item : best), items[0]);
  const lowest = items.reduce((best, item) => (item.sortValue < best.sortValue ? item : best), items[0]);

  return {
    schemaVersion: 'writing-lens.pdf-lens.v1',
    coordinateSpace: 'viewport-px',
    title: preset.title,
    description: preset.summary,
    layers: [
      {
        id: `gemini-${preset.id}`,
        title: preset.title,
        kind: 'highlight',
        items,
        legend: {
          type: 'continuous',
          label: preset.valueLabel,
          stops: [
            { value: 0, color: 'rgb(45, 138, 112)', label: preset.lowLabel },
            { value: 0.38, color: 'rgb(215, 177, 70)', label: 'Middle' },
            { value: 0.72, color: 'rgb(202, 94, 99)', label: preset.highLabel },
            { value: 1, color: 'rgb(81, 105, 180)', label: `Very ${preset.highLabel}` },
          ],
        },
        interactions: {
          hover: 'sync-list',
          click: 'select',
        },
        metadata: {
          metric: preset.id,
          method: 'gemini-embedding-axis-projection',
          model: GEMINI_EMBEDDING_MODEL,
          dimensions: metadata.dimensions,
        },
      },
    ],
    stats: [
      { id: 'sentences', label: 'Sentences', value: sentences.length },
      { id: 'average', label: `Avg ${preset.valueLabel}`, value: `${Math.round(average * 100)}%` },
      { id: 'max', label: `Most ${preset.highLabel}`, value: highest ? `${Math.round(highest.sortValue * 100)}%` : '0%' },
      { id: 'min', label: `Most ${preset.lowLabel}`, value: lowest ? `${Math.round((1 - lowest.sortValue) * 100)}%` : '0%' },
      ...(metadata.usage?.cost !== undefined
        ? [{ id: 'cost', label: 'Embed cost', value: `$${metadata.usage.cost.toFixed(6)}` }]
        : []),
    ],
    panels: [
      {
        id: `gemini-${preset.id}-ranking`,
        title: preset.panelTitle,
        valueLabel: preset.valueLabel,
        sort: 'descending',
      },
    ],
    metadata: {
      metric: preset.id,
      method: 'gemini-embedding-axis-projection',
      model: GEMINI_EMBEDDING_MODEL,
      dimensions: metadata.dimensions,
      provider: 'openrouter',
      promptTokens: metadata.usage?.prompt_tokens ?? null,
      totalTokens: metadata.usage?.total_tokens ?? null,
      cost: metadata.usage?.cost ?? null,
    },
  };
}

function parseAxisSetting(value: LensSettingValue | undefined): EmbeddingAxisId {
  return value === 'sad-happy' ? 'sad-happy' : 'concrete-abstract';
}

function parseDimensionsSetting(value: LensSettingValue | undefined): 768 | 1536 | 3072 {
  return value === 1536 || value === 3072 ? value : DEFAULT_EMBEDDING_DIMENSIONS;
}

function labelForScore(preset: EmbeddingAxisPreset, score: number): string {
  if (score < 0.36) return preset.lowLabel;
  if (score < 0.68) return 'Middle';
  return preset.highLabel;
}

function normalizeVector(vector: readonly number[]): readonly number[] {
  const magnitude = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (magnitude === 0) return vector;
  return vector.map((value) => value / magnitude);
}

function meanVector(vectors: readonly (readonly number[])[]): readonly number[] {
  if (vectors.length === 0) return [];
  const dimensions = vectors[0]?.length ?? 0;
  const sums = Array.from({ length: dimensions }, () => 0);

  for (const vector of vectors) {
    for (let index = 0; index < dimensions; index += 1) {
      sums[index] += vector[index] ?? 0;
    }
  }

  return sums.map((value) => value / vectors.length);
}

function subtractVectors(left: readonly number[], right: readonly number[]): readonly number[] {
  const length = Math.min(left.length, right.length);
  return Array.from({ length }, (_, index) => left[index] - right[index]);
}

function dot(left: readonly number[], right: readonly number[]): number {
  const length = Math.min(left.length, right.length);
  let total = 0;

  for (let index = 0; index < length; index += 1) {
    total += left[index] * right[index];
  }

  return total;
}
