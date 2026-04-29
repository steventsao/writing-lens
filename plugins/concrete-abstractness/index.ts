import {
  api,
  buildSentenceUnits,
  clamp,
  colorForPercent,
  defineWritingLensPlugin,
  type AnalyzeDocumentInput,
  type PdfLensItem,
  type PdfLensResult,
} from '../interface';

type AbstractnessBand = 'concrete' | 'grounded' | 'abstract' | 'highly-abstract';

const COLOR_STOPS = [
  { at: 0, rgb: [45, 138, 112] as const },
  { at: 0.38, rgb: [215, 177, 70] as const },
  { at: 0.72, rgb: [202, 94, 99] as const },
  { at: 1, rgb: [81, 105, 180] as const },
] as const;

const ABSTRACT_TERMS = new Set([
  'abstraction',
  'activation',
  'algorithm',
  'architecture',
  'attention',
  'concept',
  'context',
  'dependency',
  'distribution',
  'embedding',
  'function',
  'generalization',
  'gradient',
  'information',
  'learning',
  'mapping',
  'model',
  'objective',
  'optimization',
  'probability',
  'representation',
  'semantic',
  'sequence',
  'structure',
  'transformation',
]);

const CONCRETE_TERMS = new Set([
  'batch',
  'byte',
  'case',
  'character',
  'column',
  'dataset',
  'example',
  'figure',
  'gpu',
  'graph',
  'head',
  'layer',
  'matrix',
  'page',
  'row',
  'score',
  'sentence',
  'table',
  'token',
  'training',
  'translation',
  'vector',
  'word',
]);

const ABSTRACT_SUFFIXES = ['ability', 'ance', 'ence', 'icity', 'ism', 'ity', 'ment', 'ness', 'sion', 'tion'];

export const concreteAbstractnessPlugin = defineWritingLensPlugin({
  manifest: {
    id: 'writing-lens.concrete-abstractness-lens',
    version: '0.1.0',
    displayName: 'Concrete Abstractness Lens',
    summary: 'Scores sentence spans from grounded/concrete language toward abstract language.',
    capabilities: [
      { kind: 'api', name: 'analyzeDocument' },
      { kind: 'ui', id: 'viewer' },
      { kind: 'contribution', id: 'concrete-abstractness-lens.nav' },
    ],
  },
  activate: () => ({
    ui: [{ id: 'viewer', title: 'Concrete Abstractness Lens' }],
    contributions: [
      {
        kind: 'nav.item',
        id: 'concrete-abstractness-lens.nav',
        label: 'Concrete Abstractness',
        placement: 'sidebar.primary',
        target: { kind: 'ui', resourceId: 'viewer' },
        order: 21,
      },
    ],
  }),
  api: () => ({
    analyzeDocument: api.query({
      description: 'Score sentence spans along a concrete-to-abstract language axis and return a generic highlight layer.',
      handler: async (input) => analyzeConcreteAbstractness(input),
    }),
  }),
});

export function analyzeConcreteAbstractness(input: AnalyzeDocumentInput): PdfLensResult {
  const sentences = buildSentenceUnits(input.runs, 'words');
  const scored = sentences.map((sentence) => ({ sentence, score: scoreAbstractness(sentence.text) }));
  const items = scored.map(({ sentence, score }): PdfLensItem => {
    const colors = colorForPercent(score.value, COLOR_STOPS, 0.44);
    const band = bandForScore(score.value);
    const percent = Math.round(score.value * 100);

    return {
      id: sentence.id,
      source: sentence.source,
      label: labelForBand(band),
      value: score.value,
      valueText: `${percent}% abstract`,
      sortValue: score.value,
      rankPercent: score.value,
      pageNumber: sentence.pageNumber,
      excerpt: sentence.excerpt,
      tooltip: `${labelForBand(band)} · ${percent}% abstract`,
      style: {
        fill: colors.fill,
        stroke: colors.solid,
        opacity: 0.74,
        zIndex: 10,
      },
      anchors: sentence.anchors,
      metadata: {
        metric: 'concrete-abstractness',
        method: 'static-lexical-heuristic',
        band,
        abstractHits: score.abstractHits,
        concreteHits: score.concreteHits,
        nominalizations: score.nominalizations,
        numericTerms: score.numericTerms,
      },
    };
  });
  const average = items.length === 0 ? 0 : items.reduce((sum, item) => sum + Number(item.value), 0) / items.length;
  const mostConcrete = items.reduce((lowest, item) => (item.sortValue < lowest.sortValue ? item : lowest), items[0]);
  const mostAbstract = items.reduce((highest, item) => (item.sortValue > highest.sortValue ? item : highest), items[0]);

  return {
    schemaVersion: 'writing-lens.pdf-lens.v1',
    coordinateSpace: 'viewport-px',
    title: 'Concrete to Abstract',
    description: 'Sentence spans colored by a static concrete-to-abstract lexical score.',
    layers: [
      {
        id: 'concrete-abstractness',
        title: 'Concrete to abstract',
        kind: 'highlight',
        items,
        legend: {
          type: 'continuous',
          label: 'Language axis',
          stops: [
            { value: 0, color: 'rgb(45, 138, 112)', label: 'Concrete' },
            { value: 0.38, color: 'rgb(215, 177, 70)', label: 'Grounded' },
            { value: 0.72, color: 'rgb(202, 94, 99)', label: 'Abstract' },
            { value: 1, color: 'rgb(81, 105, 180)', label: 'Highly abstract' },
          ],
        },
        interactions: {
          hover: 'sync-list',
          click: 'select',
        },
        metadata: {
          metric: 'concrete-abstractness',
          method: 'static-lexical-heuristic',
        },
      },
    ],
    stats: [
      { id: 'sentences', label: 'Sentences', value: sentences.length },
      { id: 'average', label: 'Avg abstract', value: `${Math.round(average * 100)}%` },
      { id: 'max', label: 'Most abstract', value: mostAbstract ? `${Math.round(mostAbstract.sortValue * 100)}%` : '0%' },
      { id: 'min', label: 'Most concrete', value: mostConcrete ? `${Math.round(mostConcrete.sortValue * 100)}%` : '0%' },
    ],
    panels: [
      {
        id: 'abstractness-ranking',
        title: 'Most Abstract Runs',
        valueLabel: 'abstractness',
        sort: 'descending',
      },
    ],
    metadata: {
      metric: 'concrete-abstractness',
      method: 'static-lexical-heuristic',
    },
  };
}

function scoreAbstractness(text: string): {
  readonly value: number;
  readonly abstractHits: number;
  readonly concreteHits: number;
  readonly nominalizations: number;
  readonly numericTerms: number;
} {
  const tokens = tokenize(text);
  if (tokens.length === 0) {
    return { value: 0.5, abstractHits: 0, concreteHits: 0, nominalizations: 0, numericTerms: 0 };
  }

  const abstractHits = tokens.filter((token) => ABSTRACT_TERMS.has(token)).length;
  const concreteHits = tokens.filter((token) => CONCRETE_TERMS.has(token)).length;
  const nominalizations = tokens.filter((token) => ABSTRACT_SUFFIXES.some((suffix) => token.endsWith(suffix))).length;
  const numericTerms = tokens.filter((token) => /\d/.test(token)).length;
  const longTerms = tokens.filter((token) => token.length >= 11).length;
  const citationMarkers = (text.match(/\[[0-9,\s]+\]|\([A-Z][A-Za-z]+ et al\./g) ?? []).length;
  const symbolMarkers = (text.match(/[=<>]|\\sum|\\alpha|\\beta|\\gamma|\\theta/g) ?? []).length;

  const tokenCount = Math.max(1, tokens.length);
  const abstractRate = abstractHits / tokenCount;
  const concreteRate = concreteHits / tokenCount;
  const nominalRate = nominalizations / tokenCount;
  const numericRate = numericTerms / tokenCount;
  const longRate = longTerms / tokenCount;
  const citationPenalty = Math.min(0.1, citationMarkers * 0.025);
  const symbolPenalty = Math.min(0.12, symbolMarkers * 0.03);
  const rawValue = clamp(
    0.48 +
      abstractRate * 1.35 +
      nominalRate * 0.85 +
      longRate * 0.45 -
      concreteRate * 1.35 -
      numericRate * 0.8 -
      citationPenalty -
      symbolPenalty,
    0.03,
    0.97,
  );
  const confidence = clamp((tokens.length - 4) / 12, 0.25, 1);
  const value = clamp(0.5 + (rawValue - 0.5) * confidence, 0.03, 0.97);

  return {
    value,
    abstractHits,
    concreteHits,
    nominalizations,
    numericTerms,
  };
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, ' ')
    .split(/\s+/)
    .map((token) => token.replace(/^-+|-+$/g, ''))
    .filter((token) => token.length > 2);
}

function bandForScore(score: number): AbstractnessBand {
  if (score < 0.32) return 'concrete';
  if (score < 0.56) return 'grounded';
  if (score < 0.76) return 'abstract';
  return 'highly-abstract';
}

function labelForBand(band: AbstractnessBand): string {
  switch (band) {
    case 'concrete':
      return 'Concrete';
    case 'grounded':
      return 'Grounded';
    case 'abstract':
      return 'Abstract';
    case 'highly-abstract':
      return 'Highly abstract';
  }
}
