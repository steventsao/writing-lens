import {
  api,
  buildSentenceUnits,
  colorForPercent,
  defineWritingLensPlugin,
  type AnalyzeDocumentInput,
  type PdfLensItem,
  type PdfLensResult,
} from '../interface';

const COLOR_STOPS = [
  { at: 0, rgb: [120, 144, 156] as const },
  { at: 0.5, rgb: [255, 167, 38] as const },
  { at: 1, rgb: [216, 27, 96] as const },
] as const;

const PUNCTUATION = /[,;:—–\-(){}\[\]"'`]/g;

export const punctuationDensityPlugin = defineWritingLensPlugin({
  manifest: {
    id: 'writing-lens.punctuation-density',
    version: '0.1.0',
    displayName: 'Punctuation Density',
    summary: 'Highlights sentences by how many internal punctuation marks they pack per word.',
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
      handler: async (input) => analyzePunctuation(input),
    }),
  }),
});

function analyzePunctuation(input: AnalyzeDocumentInput): PdfLensResult {
  const sentences = buildSentenceUnits(input.runs, 'words');
  const densities = sentences.map((sentence) => {
    const matches = sentence.text.match(PUNCTUATION);
    const words = Math.max(1, sentence.text.split(/\s+/).filter(Boolean).length);
    return (matches?.length ?? 0) / words;
  });
  const max = Math.max(0.0001, ...densities);

  const items = sentences.map((sentence, index): PdfLensItem => {
    const density = densities[index];
    const percent = density / max;
    const colors = colorForPercent(percent, COLOR_STOPS, 0.5);
    const score = Math.round(density * 100) / 100;

    return {
      id: sentence.id,
      source: sentence.source,
      label: 'Punctuation',
      value: score,
      valueText: `${score} marks/word`,
      sortValue: density,
      rankPercent: percent,
      pageNumber: sentence.pageNumber,
      excerpt: sentence.excerpt,
      tooltip: `${score} punctuation marks per word`,
      style: {
        fill: colors.fill,
        stroke: colors.solid,
        opacity: 0.7,
        zIndex: 10,
      },
      anchors: sentence.anchors,
      metadata: { metric: 'punctuation-density' },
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
}
