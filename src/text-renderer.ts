import type { TextRunInput } from '../plugins/interface';

export type RenderedTextPage = {
  readonly kind: 'text';
  readonly pageNumber: number;
  readonly width: number;
  readonly height: number;
  readonly runs: readonly TextRunInput[];
};

export type RenderedTextDocument = {
  readonly pageCount: number;
  readonly renderedPages: readonly RenderedTextPage[];
};

const PAGE_WIDTH = 720;
const PAGE_HEIGHT = 960;
const MARGIN_X = 72;
const MARGIN_Y = 70;
const FONT_SIZE = 16;
const LINE_HEIGHT = 24;
const AVERAGE_CHAR_WIDTH = 8.2;
const MAX_LINE_CHARS = Math.floor((PAGE_WIDTH - MARGIN_X * 2) / AVERAGE_CHAR_WIDTH);

export function renderTextPages(text: string, pageLimit: number): RenderedTextDocument {
  const sourceLines = text.replace(/\r\n?/g, '\n').split('\n');
  const visualLines = sourceLines.flatMap(wrapSourceLine);
  const pages: RenderedTextPage[] = [];
  let pageNumber = 1;
  let runIndex = 0;
  let top = MARGIN_Y;
  let runs: TextRunInput[] = [];

  for (const line of visualLines) {
    if (top + LINE_HEIGHT > PAGE_HEIGHT - MARGIN_Y) {
      pages.push(createPage(pageNumber, runs));
      if (pages.length >= pageLimit) return { pageCount: estimatePageCount(visualLines), renderedPages: pages };
      pageNumber += 1;
      runIndex = 0;
      top = MARGIN_Y;
      runs = [];
    }

    if (line.trim()) {
      const left = line.startsWith('  ') ? MARGIN_X + 24 : MARGIN_X;
      runs.push({
        id: `t${pageNumber}-r${runIndex}`,
        pageNumber,
        text: line.trimEnd(),
        left,
        top,
        width: Math.max(16, line.trimEnd().length * AVERAGE_CHAR_WIDTH),
        height: LINE_HEIGHT,
        fontSize: FONT_SIZE,
        rotation: 0,
      });
      runIndex += 1;
    }

    top += LINE_HEIGHT;
  }

  if (runs.length > 0 || pages.length === 0) {
    pages.push(createPage(pageNumber, runs));
  }

  return {
    pageCount: estimatePageCount(visualLines),
    renderedPages: pages.slice(0, pageLimit),
  };
}

function createPage(pageNumber: number, runs: readonly TextRunInput[]): RenderedTextPage {
  return {
    kind: 'text',
    pageNumber,
    width: PAGE_WIDTH,
    height: PAGE_HEIGHT,
    runs,
  };
}

function wrapSourceLine(line: string): readonly string[] {
  if (line.length <= MAX_LINE_CHARS) return [line];

  const wrapped: string[] = [];
  const words = line.trim().split(/\s+/);
  let current = '';

  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > MAX_LINE_CHARS && current) {
      wrapped.push(current);
      current = word;
    } else {
      current = next;
    }
  }

  if (current) wrapped.push(current);
  return wrapped.length > 0 ? wrapped : [''];
}

function estimatePageCount(visualLines: readonly string[]): number {
  const linesPerPage = Math.floor((PAGE_HEIGHT - MARGIN_Y * 2) / LINE_HEIGHT);
  return Math.max(1, Math.ceil(visualLines.length / linesPerPage));
}
