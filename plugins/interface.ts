import { z } from 'zod';

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonRecord = { readonly [key: string]: JsonValue };

export type LensSettingValue = string | number | boolean;

export type TextRunInput = {
  readonly id: string;
  readonly pageNumber: number;
  readonly text: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly fontSize: number;
  readonly rotation: number;
};

export type PdfLensBBox = {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
};

export type PdfLensAnchor = {
  readonly id: string;
  readonly sourceRunId: string;
  readonly pageNumber: number;
  readonly bbox: PdfLensBBox;
  readonly rotation: number;
  readonly text?: string;
};

export type PdfLensItemStyle = {
  readonly fill?: string;
  readonly stroke?: string;
  readonly opacity?: number;
  readonly strokeWidth?: number;
  readonly zIndex?: number;
};

export type PdfLensItem = {
  readonly id: string;
  readonly source: {
    readonly documentCharRange: {
      readonly start: number;
      readonly end: number;
    };
    readonly runIds: readonly string[];
  };
  readonly label: string;
  readonly value: number | string;
  readonly valueText: string;
  readonly sortValue: number;
  readonly rankPercent: number;
  readonly pageNumber: number;
  readonly excerpt: string;
  readonly tooltip: string;
  readonly style: PdfLensItemStyle;
  readonly anchors: readonly PdfLensAnchor[];
  readonly metadata?: JsonRecord;
};

export type PdfLensLayer = {
  readonly id: string;
  readonly title: string;
  readonly kind: 'highlight' | 'outline' | 'connector' | 'badge';
  readonly items: readonly PdfLensItem[];
  readonly legend?: {
    readonly type: 'continuous' | 'categorical';
    readonly label: string;
    readonly stops: readonly {
      readonly value: number | string;
      readonly color: string;
      readonly label: string;
    }[];
  };
  readonly interactions?: {
    readonly hover?: 'tooltip' | 'sync-list';
    readonly click?: 'select' | 'inspect';
  };
  readonly metadata?: JsonRecord;
};

export type PdfLensStat = {
  readonly id: string;
  readonly label: string;
  readonly value: number | string;
};

export type PdfLensPanel = {
  readonly id: string;
  readonly title: string;
  readonly valueLabel: string;
  readonly sort: 'ascending' | 'descending';
};

export type PdfLensResult = {
  readonly schemaVersion: 'writing-lens.pdf-lens.v1';
  readonly coordinateSpace: 'viewport-px';
  readonly title: string;
  readonly description: string;
  readonly layers: readonly PdfLensLayer[];
  readonly stats: readonly PdfLensStat[];
  readonly panels: readonly PdfLensPanel[];
  readonly metadata?: JsonRecord;
};

export type LensControl = {
  readonly id: string;
  readonly label: string;
  readonly kind: 'segmented';
  readonly defaultValue: LensSettingValue;
  readonly options: readonly {
    readonly label: string;
    readonly value: LensSettingValue;
  }[];
};

export type ApiOperationDefinition<Input, Output> = {
  readonly kind: 'query' | 'mutation';
  readonly description: string;
  readonly handler: (input: Input) => Promise<Output>;
};

export type StaticPluginManifest = {
  readonly id: string;
  readonly version: string;
  readonly displayName: string;
  readonly summary: string;
  readonly controls?: readonly LensControl[];
  readonly capabilities: readonly (
    | { readonly kind: 'api'; readonly name: string }
    | { readonly kind: 'ui'; readonly id: string }
    | { readonly kind: 'contribution'; readonly id: string }
    | { readonly kind: 'host'; readonly name: string; readonly optional?: boolean }
    | { readonly kind: 'workspace'; readonly mode: string }
  )[];
};

export type AnalyzeDocumentInput = {
  readonly runs: readonly TextRunInput[];
  readonly settings: Readonly<Record<string, LensSettingValue>>;
};

export type StaticLensPlugin = {
  readonly manifest: StaticPluginManifest;
  readonly activate: () => {
    readonly ui: readonly { readonly id: string; readonly title: string }[];
    readonly contributions: readonly {
      readonly kind: 'nav.item';
      readonly id: string;
      readonly label: string;
      readonly placement: string;
      readonly target: { readonly kind: 'ui'; readonly resourceId: string };
      readonly order: number;
    }[];
  };
  readonly api: () => {
    readonly analyzeDocument: ApiOperationDefinition<AnalyzeDocumentInput, PdfLensResult>;
  };
};

export type WritingLensPluginDefinition = StaticLensPlugin;

export function defineWritingLensPlugin(definition: WritingLensPluginDefinition): StaticLensPlugin {
  return definition;
}

export const definePlugin = defineWritingLensPlugin;

export type SentenceUnit = {
  readonly id: string;
  readonly source: {
    readonly documentCharRange: {
      readonly start: number;
      readonly end: number;
    };
    readonly runIds: readonly string[];
  };
  readonly pageNumber: number;
  readonly text: string;
  readonly excerpt: string;
  readonly length: number;
  readonly anchors: readonly PdfLensAnchor[];
};

type SentenceLengthMetric = 'characters' | 'words';

export const api = {
  query: <Input, Output>(definition: {
    readonly description: string;
    readonly handler: (input: Input) => Promise<Output>;
  }): ApiOperationDefinition<Input, Output> => ({ ...definition, kind: 'query' }),
};

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

const metadataSchema = z.record(z.string(), jsonValueSchema);
const lensIdSchema = z.string().min(1);
const finiteNumberSchema = z.number().finite();
const lensSettingValueSchema = z.union([z.string(), z.number(), z.boolean()]);

export const lensControlSchema = z.object({
  id: lensIdSchema,
  label: z.string(),
  kind: z.literal('segmented'),
  defaultValue: lensSettingValueSchema,
  options: z.array(z.object({
    label: z.string(),
    value: lensSettingValueSchema,
  }).strict()).min(1),
}).strict().refine(
  (control) => control.options.some((option) => option.value === control.defaultValue),
  { message: 'defaultValue must match one of the control options', path: ['defaultValue'] },
);

const pluginCapabilitySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('api'),
    name: z.string().min(1),
  }).strict(),
  z.object({
    kind: z.literal('ui'),
    id: z.string().min(1),
  }).strict(),
  z.object({
    kind: z.literal('contribution'),
    id: z.string().min(1),
  }).strict(),
  z.object({
    kind: z.literal('host'),
    name: z.string().min(1),
    optional: z.boolean().optional(),
  }).strict(),
  z.object({
    kind: z.literal('workspace'),
    mode: z.string().min(1),
  }).strict(),
]);

export const staticPluginManifestSchema = z.object({
  id: lensIdSchema,
  version: z.string().min(1),
  displayName: z.string().min(1),
  summary: z.string().min(1),
  controls: z.array(lensControlSchema).optional(),
  capabilities: z.array(pluginCapabilitySchema).min(1),
}).strict();

export function validateStaticPluginManifest(payload: unknown): StaticPluginManifest {
  const manifest = staticPluginManifestSchema.parse(payload) as StaticPluginManifest;

  if (!manifest.capabilities.some((capability) => capability.kind === 'api' && capability.name === 'analyzeDocument')) {
    throw new Error('Runtime plugin manifest must declare the analyzeDocument API capability.');
  }

  return manifest;
}

export const pdfLensAnchorSchema = z.object({
  id: lensIdSchema,
  sourceRunId: lensIdSchema,
  pageNumber: z.number().int().positive(),
  bbox: z.object({
    x: finiteNumberSchema.min(0),
    y: finiteNumberSchema.min(0),
    w: finiteNumberSchema.positive(),
    h: finiteNumberSchema.positive(),
  }).strict(),
  rotation: finiteNumberSchema,
  text: z.string().optional(),
}).strict();

export const pdfLensItemSchema = z.object({
  id: lensIdSchema,
  source: z.object({
    documentCharRange: z.object({
      start: z.number().int().min(0),
      end: z.number().int().min(0),
    }).strict(),
    runIds: z.array(lensIdSchema).min(1),
  }).strict(),
  label: z.string(),
  value: z.union([z.number(), z.string()]),
  valueText: z.string(),
  sortValue: finiteNumberSchema,
  rankPercent: finiteNumberSchema.min(0).max(1),
  pageNumber: z.number().int().positive(),
  excerpt: z.string(),
  tooltip: z.string(),
  style: z.object({
    fill: z.string().optional(),
    stroke: z.string().optional(),
    opacity: finiteNumberSchema.min(0).max(1).optional(),
    strokeWidth: finiteNumberSchema.min(0).optional(),
    zIndex: z.number().int().optional(),
  }).strict(),
  anchors: z.array(pdfLensAnchorSchema).min(1),
  metadata: metadataSchema.optional(),
}).strict().refine(
  (item) => item.source.documentCharRange.end > item.source.documentCharRange.start,
  { message: 'documentCharRange.end must be greater than start', path: ['source', 'documentCharRange', 'end'] },
);

export const pdfLensLayerSchema = z.object({
  id: lensIdSchema,
  title: z.string(),
  kind: z.enum(['highlight', 'outline', 'connector', 'badge']),
  items: z.array(pdfLensItemSchema),
  legend: z.object({
    type: z.enum(['continuous', 'categorical']),
    label: z.string(),
    stops: z.array(z.object({
      value: z.union([z.number(), z.string()]),
      color: z.string(),
      label: z.string(),
    }).strict()).min(1),
  }).strict().optional(),
  interactions: z.object({
    hover: z.enum(['tooltip', 'sync-list']).optional(),
    click: z.enum(['select', 'inspect']).optional(),
  }).strict().optional(),
  metadata: metadataSchema.optional(),
}).strict();

export const pdfLensResultSchema = z.object({
  schemaVersion: z.literal('writing-lens.pdf-lens.v1'),
  coordinateSpace: z.literal('viewport-px'),
  title: z.string(),
  description: z.string(),
  layers: z.array(pdfLensLayerSchema).min(1),
  stats: z.array(z.object({
    id: lensIdSchema,
    label: z.string(),
    value: z.union([z.number(), z.string()]),
  }).strict()),
  panels: z.array(z.object({
    id: lensIdSchema,
    title: z.string(),
    valueLabel: z.string(),
    sort: z.enum(['ascending', 'descending']),
  }).strict()),
  metadata: metadataSchema.optional(),
}).strict();

export function validatePdfLensResult(payload: unknown, runs: readonly TextRunInput[]): PdfLensResult {
  const result = pdfLensResultSchema.parse(payload) as PdfLensResult;
  assertAnchorsMatchRenderedRuns(result, runs);
  return result;
}

export function buildSentenceUnits(
  runs: readonly TextRunInput[],
  metric: SentenceLengthMetric = 'characters',
): readonly SentenceUnit[] {
  const orderedRuns = runs
    .map((run) => ({ ...run, text: normalizeText(run.text) }))
    .filter((run) => run.text.length > 0)
    .sort((left, right) => left.pageNumber - right.pageNumber || left.top - right.top || left.left - right.left);
  const textParts: string[] = [];
  const offsets: { readonly run: TextRunInput; readonly start: number; readonly end: number }[] = [];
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
  const rawSentences = splitSentences(documentText, metric);

  return rawSentences.map((sentence, index) => {
    const sourceOffsets = offsets
      .filter(({ start, end }) => midpoint(start, end) >= sentence.start && midpoint(start, end) <= sentence.end);
    const anchors = sourceOffsets.map(({ run }) => runToAnchor(run, `s-${index + 1}`));
    const fallbackRun = runForOffset(offsets, sentence.start);
    const finalAnchors = anchors.length > 0 || !fallbackRun ? anchors : [runToAnchor(fallbackRun, `s-${index + 1}`)];
    const sourceRunIds = finalAnchors.map((anchor) => anchor.sourceRunId);

    return {
      id: `s-${index + 1}`,
      source: {
        documentCharRange: {
          start: sentence.start,
          end: sentence.end,
        },
        runIds: sourceRunIds,
      },
      pageNumber: finalAnchors[0]?.pageNumber ?? fallbackRun?.pageNumber ?? 1,
      text: sentence.text,
      excerpt: excerpt(sentence.text),
      length: sentence.length,
      anchors: finalAnchors,
    } satisfies SentenceUnit;
  });
}

export function anchorsByPage(result: PdfLensResult): Map<number, readonly {
  readonly item: PdfLensItem;
  readonly layer: PdfLensLayer;
  readonly anchor: PdfLensAnchor;
}[]> {
  const grouped = new Map<number, { readonly item: PdfLensItem; readonly layer: PdfLensLayer; readonly anchor: PdfLensAnchor }[]>();

  for (const layer of result.layers) {
    for (const item of layer.items) {
      for (const anchor of item.anchors) {
        const entries = grouped.get(anchor.pageNumber) ?? [];
        entries.push({ item, layer, anchor });
        grouped.set(anchor.pageNumber, entries);
      }
    }
  }

  return grouped;
}

function assertAnchorsMatchRenderedRuns(result: PdfLensResult, runs: readonly TextRunInput[]): void {
  const renderedRunById = new Map(runs.map((run) => [run.id, run]));
  const failures: string[] = [];

  for (const layer of result.layers) {
    for (const item of layer.items) {
      for (const runId of item.source.runIds) {
        if (!renderedRunById.has(runId)) {
          failures.push(`${layer.id}/${item.id} source run ${runId}`);
        }
      }

      for (const anchor of item.anchors) {
        const renderedRun = renderedRunById.get(anchor.sourceRunId);
        if (!renderedRun) {
          failures.push(`${layer.id}/${item.id} anchor ${anchor.id} run ${anchor.sourceRunId}`);
          continue;
        }

        if (!item.source.runIds.includes(anchor.sourceRunId)) {
          failures.push(`${layer.id}/${item.id} anchor ${anchor.id} is outside item.source.runIds`);
        }

        if (anchor.pageNumber !== renderedRun.pageNumber) {
          failures.push(`${layer.id}/${item.id} anchor ${anchor.id} page does not match run ${anchor.sourceRunId}`);
        }

        if (anchor.text !== undefined && normalizeText(anchor.text) !== normalizeText(renderedRun.text)) {
          failures.push(`${layer.id}/${item.id} anchor ${anchor.id} text does not match run ${anchor.sourceRunId}`);
        }

        if (!bboxMatchesRun(anchor.bbox, renderedRun)) {
          failures.push(`${layer.id}/${item.id} anchor ${anchor.id} bbox does not match run ${anchor.sourceRunId}`);
        }
      }
    }
  }

  if (failures.length > 0) {
    throw new Error(`Lens payload references text runs that were not rendered: ${failures.slice(0, 8).join(', ')}`);
  }
}

function bboxMatchesRun(bbox: PdfLensBBox, run: TextRunInput): boolean {
  const tolerance = 0.75;
  return (
    closeEnough(bbox.x, run.left, tolerance) &&
    closeEnough(bbox.y, run.top, tolerance) &&
    closeEnough(bbox.w, run.width, tolerance) &&
    closeEnough(bbox.h, run.height, tolerance)
  );
}

function closeEnough(left: number, right: number, tolerance: number): boolean {
  return Math.abs(left - right) <= tolerance;
}

export function colorForPercent(
  percent: number,
  stops: readonly { readonly at: number; readonly rgb: readonly [number, number, number] }[],
  alpha: number,
): { readonly fill: string; readonly solid: string } {
  const clamped = clamp(percent, 0, 1);
  const rightIndex = stops.findIndex((stop) => stop.at >= clamped);
  const right = stops[Math.max(0, rightIndex)] ?? stops[stops.length - 1];
  const left = stops[Math.max(0, rightIndex - 1)] ?? right;
  const localRange = Math.max(0.001, right.at - left.at);
  const localPercent = (clamped - left.at) / localRange;
  const [red, green, blue] = left.rgb.map((value, index) =>
    Math.round(value + (right.rgb[index] - value) * localPercent),
  );

  return {
    fill: `rgba(${red}, ${green}, ${blue}, ${alpha})`,
    solid: `rgb(${red}, ${green}, ${blue})`,
  };
}

export function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function excerpt(value: string): string {
  return value.length > 150 ? `${value.slice(0, 147).trim()}...` : value;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function splitSentences(text: string, metric: SentenceLengthMetric): readonly {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly length: number;
}[] {
  const sentences: {
    readonly start: number;
    readonly end: number;
    readonly text: string;
    readonly length: number;
  }[] = [];
  const pattern = /[^.!?]+(?:[.!?]+["')\]]*)?(?=\s+|$)/g;
  let match: RegExpExecArray | null;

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

function sentenceLength(text: string, metric: SentenceLengthMetric): number {
  if (metric === 'words') return text.split(/\s+/).filter(Boolean).length;
  return text.replace(/\s+/g, ' ').trim().length;
}

function runForOffset(
  offsets: readonly { readonly run: TextRunInput; readonly start: number; readonly end: number }[],
  offset: number,
): TextRunInput | null {
  return offsets.find((item) => offset >= item.start && offset <= item.end)?.run ?? offsets[0]?.run ?? null;
}

function runToAnchor(run: TextRunInput, itemId: string): PdfLensAnchor {
  return {
    id: `${itemId}-${run.id}`,
    sourceRunId: run.id,
    pageNumber: run.pageNumber,
    bbox: {
      x: run.left,
      y: run.top,
      w: run.width,
      h: run.height,
    },
    rotation: run.rotation,
    text: run.text,
  };
}

function midpoint(start: number, end: number): number {
  return start + (end - start) / 2;
}
