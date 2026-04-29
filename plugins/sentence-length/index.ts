import {
  api,
  buildSentenceUnits,
  colorForPercent,
  defineWritingLensPlugin,
  type AnalyzeDocumentInput,
  type PdfLensItem,
  type PdfLensResult,
} from '../interface';

export type LengthMetric = 'characters' | 'words';

type SentenceBand = 'short' | 'medium' | 'long' | 'dense';

const COLOR_STOPS = [
  { at: 0, rgb: [78, 171, 160] as const },
  { at: 0.35, rgb: [231, 186, 82] as const },
  { at: 0.68, rgb: [219, 116, 76] as const },
  { at: 1, rgb: [122, 86, 190] as const },
] as const;

export const sentenceLengthPlugin = defineWritingLensPlugin({
  manifest: {
    id: 'writing-lens.sentence-length-lens',
    version: '0.1.0',
    displayName: 'Sentence Length Lens',
    summary: 'Ranks each sentence by length and returns generic PDF highlight items.',
    controls: [
      {
        id: 'metric',
        label: 'Metric',
        kind: 'segmented',
        defaultValue: 'characters',
        options: [
          { label: 'Characters', value: 'characters' },
          { label: 'Words', value: 'words' },
        ],
      },
    ],
    capabilities: [
      { kind: 'api', name: 'analyzeDocument' },
      { kind: 'ui', id: 'viewer' },
      { kind: 'contribution', id: 'sentence-length-lens.nav' },
    ],
  },
  activate: () => ({
    ui: [{ id: 'viewer', title: 'Sentence Length Lens' }],
    contributions: [
      {
        kind: 'nav.item',
        id: 'sentence-length-lens.nav',
        label: 'Sentence Length',
        placement: 'sidebar.primary',
        target: { kind: 'ui', resourceId: 'viewer' },
        order: 20,
      },
    ],
  }),
  api: () => ({
    analyzeDocument: api.query({
      description: 'Split PDF text runs into sentences and map each sentence length to a generic highlight layer.',
      handler: async (input) => analyzeSentenceLength(input),
    }),
  }),
});

export function analyzeSentenceLength(input: AnalyzeDocumentInput): PdfLensResult {
  const metric = lengthMetricFromSettings(input.settings.metric);
  const sentences = buildSentenceUnits(input.runs, metric);
  const minLength = sentences.length > 0 ? Math.min(...sentences.map((sentence) => sentence.length)) : 0;
  const maxLength = sentences.length > 0 ? Math.max(...sentences.map((sentence) => sentence.length)) : 0;
  const range = Math.max(1, maxLength - minLength);
  const items = sentences.map((sentence): PdfLensItem => {
    const percent = (sentence.length - minLength) / range;
    const colors = colorForPercent(percent, COLOR_STOPS, 0.46);
    const band = bandForPercent(percent);

    return {
      id: sentence.id,
      source: sentence.source,
      label: labelForBand(band),
      value: sentence.length,
      valueText: `${sentence.length} ${metric}`,
      sortValue: sentence.length,
      rankPercent: percent,
      pageNumber: sentence.pageNumber,
      excerpt: sentence.excerpt,
      tooltip: `${labelForBand(band)} sentence · ${sentence.length} ${metric}`,
      style: {
        fill: colors.fill,
        stroke: colors.solid,
        opacity: 0.74,
        zIndex: 10,
      },
      anchors: sentence.anchors,
      metadata: {
        metric: 'sentence-length',
        lengthMetric: metric,
        band,
      },
    };
  });

  return {
    schemaVersion: 'writing-lens.pdf-lens.v1',
    coordinateSpace: 'viewport-px',
    title: 'Sentence Length',
    description: 'Sentence spans colored by relative length.',
    layers: [
      {
        id: 'sentence-length',
        title: 'Sentence length',
        kind: 'highlight',
        items,
        legend: {
          type: 'continuous',
          label: `Relative ${metric}`,
          stops: [
            { value: 0, color: 'rgb(78, 171, 160)', label: 'Short' },
            { value: 0.35, color: 'rgb(231, 186, 82)', label: 'Medium' },
            { value: 0.68, color: 'rgb(219, 116, 76)', label: 'Long' },
            { value: 1, color: 'rgb(122, 86, 190)', label: 'Dense' },
          ],
        },
        interactions: {
          hover: 'sync-list',
          click: 'select',
        },
        metadata: {
          metric: 'sentence-length',
          lengthMetric: metric,
        },
      },
    ],
    stats: [
      { id: 'sentences', label: 'Sentences', value: sentences.length },
      { id: 'average', label: `Avg ${metric}`, value: averageLength(sentences.map((sentence) => sentence.length)) },
      { id: 'max', label: `Max ${metric}`, value: maxLength },
    ],
    panels: [
      {
        id: 'ranked-sentences',
        title: 'Length Ranked Runs',
        valueLabel: metric,
        sort: 'descending',
      },
    ],
    metadata: {
      metric: 'sentence-length',
      lengthMetric: metric,
    },
  };
}

function lengthMetricFromSettings(value: unknown): LengthMetric {
  return value === 'words' ? 'words' : 'characters';
}

function averageLength(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function bandForPercent(percent: number): SentenceBand {
  if (percent < 0.22) return 'short';
  if (percent < 0.5) return 'medium';
  if (percent < 0.76) return 'long';
  return 'dense';
}

function labelForBand(band: SentenceBand): string {
  switch (band) {
    case 'short':
      return 'Short';
    case 'medium':
      return 'Medium';
    case 'long':
      return 'Long';
    case 'dense':
      return 'Dense';
  }
}
