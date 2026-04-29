import { getDocument, GlobalWorkerOptions, Util } from 'pdfjs-dist';
import type { PDFDocumentProxy, TextItem } from 'pdfjs-dist/types/src/display/api';
import type { PageViewport } from 'pdfjs-dist/types/src/display/display_utils';
import workerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';
import type { TextRunInput } from '../plugins/interface';

GlobalWorkerOptions.workerSrc = workerUrl;

export type RenderedPdfPage = {
  readonly kind: 'pdf';
  readonly pageNumber: number;
  readonly width: number;
  readonly height: number;
  readonly imageUrl: string;
  readonly runs: readonly TextRunInput[];
};

export type RenderedPdf = {
  readonly pageCount: number;
  readonly renderedPages: readonly RenderedPdfPage[];
};

const DEFAULT_SCALE = 1;
const MAX_DEVICE_SCALE = 2;

export async function renderPdfPages(
  pdfUrl: string,
  pageLimit: number,
  signal: AbortSignal,
): Promise<RenderedPdf> {
  const loadingTask = getDocument({ url: pdfUrl });
  const pdf = await loadingTask.promise;

  if (signal.aborted) {
    await loadingTask.destroy();
    throw new DOMException('PDF render cancelled', 'AbortError');
  }

  try {
    return await renderPages(pdf, Math.min(pageLimit, pdf.numPages), signal);
  } finally {
    await loadingTask.destroy();
  }
}

async function renderPages(
  pdf: PDFDocumentProxy,
  count: number,
  signal: AbortSignal,
): Promise<RenderedPdf> {
  const renderedPages: RenderedPdfPage[] = [];

  for (let pageNumber = 1; pageNumber <= count; pageNumber += 1) {
    if (signal.aborted) throw new DOMException('PDF render cancelled', 'AbortError');

    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: DEFAULT_SCALE });
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D context is unavailable');

    const deviceScale = Math.min(window.devicePixelRatio || 1, MAX_DEVICE_SCALE);
    canvas.width = Math.ceil(viewport.width * deviceScale);
    canvas.height = Math.ceil(viewport.height * deviceScale);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    context.scale(deviceScale, deviceScale);

    await page.render({ canvas, canvasContext: context, viewport }).promise;
    const textContent = await page.getTextContent();
    const runs = textContent.items.filter(isTextItem).map((item, index) =>
      textItemToRun(item, pageNumber, index, viewport),
    );

    renderedPages.push({
      kind: 'pdf',
      pageNumber,
      width: viewport.width,
      height: viewport.height,
      imageUrl: canvas.toDataURL('image/png'),
      runs,
    });
  }

  return {
    pageCount: pdf.numPages,
    renderedPages,
  };
}

function textItemToRun(
  item: TextItem,
  pageNumber: number,
  index: number,
  viewport: PageViewport,
): TextRunInput {
  const transform = Util.transform(viewport.transform, item.transform);
  const fontHeight = Math.max(Math.hypot(transform[2], transform[3]), item.height * viewport.scale, 6);
  const rawWidth = Math.max(item.width * viewport.scale, item.str.length * fontHeight * 0.32, 2);
  const left = clamp(transform[4], 0, viewport.width);
  const top = clamp(transform[5] - fontHeight, 0, viewport.height);
  const width = clamp(rawWidth, 2, viewport.width - left);
  const height = clamp(fontHeight * 1.08, 4, viewport.height - top);

  return {
    id: `p${pageNumber}-r${index}`,
    pageNumber,
    text: item.str,
    left,
    top,
    width,
    height,
    fontSize: fontHeight,
    rotation: Math.atan2(transform[1], transform[0]),
  };
}

function isTextItem(item: unknown): item is TextItem {
  return typeof item === 'object' && item !== null && 'str' in item && typeof item.str === 'string';
}

function clamp(value: number, min: number, max: number): number {
  if (max <= min) return min;
  return Math.min(max, Math.max(min, value));
}
