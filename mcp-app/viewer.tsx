/**
 * @file MCP App viewer for Writing Lens.
 *
 * Renders the result of the `analyze_writing` tool: text pages laid out by the
 * worker, the lens highlight overlay, a ranked sentence list, a minimap, stats,
 * and the lens legend. Data arrives via `ontoolresult`'s `structuredContent`.
 */
import {
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  useApp,
} from '@modelcontextprotocol/ext-apps/react';
import type { McpUiHostContext } from '@modelcontextprotocol/ext-apps';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { CSSProperties } from 'react';
import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  anchorsByPage,
  type PdfLensAnchor,
  type PdfLensItem,
  type PdfLensLayer,
  type PdfLensResult,
} from '../plugins/interface';
import type { RenderedTextPage } from '../src/text-renderer';
import '../src/styles.css';
import './viewer.css';

type PageAnchor = {
  readonly item: PdfLensItem;
  readonly layer: PdfLensLayer;
  readonly anchor: PdfLensAnchor;
};

type ViewerPayload = {
  readonly pages: readonly RenderedTextPage[];
  readonly analysis: PdfLensResult;
};

function readPayload(result: CallToolResult | null): ViewerPayload | null {
  const structured = result?.structuredContent as Partial<ViewerPayload> | undefined;
  if (!structured?.pages || !structured.analysis) return null;
  return { pages: structured.pages, analysis: structured.analysis };
}

function WritingLensViewer() {
  const [payload, setPayload] = useState<ViewerPayload | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [hostContext, setHostContext] = useState<McpUiHostContext | undefined>();
  const [activeItemId, setActiveItemId] = useState<string | null>(null);

  const { app, error } = useApp({
    appInfo: { name: 'Writing Lens Viewer', version: '0.1.0' },
    capabilities: {},
    autoResize: true,
    onAppCreated: (app) => {
      app.ontoolinput = () => {
        setIsAnalyzing(true);
      };
      app.ontoolresult = (result) => {
        setIsAnalyzing(false);
        setActiveItemId(null);
        setPayload(readPayload(result));
      };
      app.onhostcontextchanged = (ctx) => {
        setHostContext((prev) => ({ ...prev, ...ctx }));
      };
      app.onerror = console.error;
    },
  });

  useEffect(() => {
    if (app) setHostContext(app.getHostContext());
  }, [app]);

  useEffect(() => {
    if (hostContext?.theme) applyDocumentTheme(hostContext.theme);
    if (hostContext?.styles?.variables) applyHostStyleVariables(hostContext.styles.variables);
    if (hostContext?.styles?.css?.fonts) applyHostFonts(hostContext.styles.css.fonts);
  }, [hostContext]);

  const analysis = payload?.analysis ?? null;
  const anchors = useMemo(
    () => (analysis ? anchorsByPage(analysis) : new Map<number, readonly PageAnchor[]>()),
    [analysis],
  );

  if (error) {
    return <div className="viewer-status error-box">{error.message}</div>;
  }
  if (!payload) {
    return (
      <div className="viewer-status">
        {isAnalyzing ? 'Analyzing text…' : 'Run the analyze_writing tool to see a lens overlay.'}
      </div>
    );
  }

  return (
    <div
      className="mcp-app-shell"
      style={{
        paddingTop: hostContext?.safeAreaInsets?.top,
        paddingRight: hostContext?.safeAreaInsets?.right,
        paddingBottom: hostContext?.safeAreaInsets?.bottom,
        paddingLeft: hostContext?.safeAreaInsets?.left,
      }}
    >
      <header className="mcp-app-head">
        <div className="title-block">
          <h1>{analysis?.title ?? 'Writing Lens'}</h1>
          <p>{analysis?.description}</p>
        </div>
        {analysis ? <StatBar analysis={analysis} /> : null}
      </header>

      <main className="workspace">
        <section className="viewer-panel" aria-label="Highlighted document pages">
          <div className="page-scroll" onMouseLeave={() => setActiveItemId(null)}>
            {payload.pages.map((page) => (
              <TextPageView
                activeItemId={activeItemId}
                anchors={anchors.get(page.pageNumber) ?? []}
                key={page.pageNumber}
                onActiveItemChange={setActiveItemId}
                page={page}
              />
            ))}
          </div>
        </section>

        <aside className="plugin-rail" aria-label="Lens results">
          {analysis ? <Legend analysis={analysis} /> : null}
          <div className="rail-section lens-results-section">
            <SectionTitle eyebrow="Lens map" title={analysis?.panels[0]?.title ?? 'Ranked Runs'} />
            {analysis ? (
              <>
                <LensMiniMap activeItemId={activeItemId} analysis={analysis} onActiveItemChange={setActiveItemId} />
                <LensItemList activeItemId={activeItemId} analysis={analysis} onActiveItemChange={setActiveItemId} />
              </>
            ) : null}
          </div>
        </aside>
      </main>
    </div>
  );
}

function StatBar({ analysis }: { readonly analysis: PdfLensResult }) {
  if (analysis.stats.length === 0) return null;
  return (
    <div className="mcp-statbar" aria-label="Lens statistics">
      {analysis.stats.map((stat) => (
        <div className="mcp-stat" key={stat.id}>
          <span className="mcp-stat-value">{stat.value}</span>
          <span className="mcp-stat-label">{stat.label}</span>
        </div>
      ))}
    </div>
  );
}

function Legend({ analysis }: { readonly analysis: PdfLensResult }) {
  const legend = analysis.layers.find((layer) => layer.legend)?.legend;
  if (!legend) return null;
  return (
    <div className="rail-section mcp-legend" aria-label={`Legend: ${legend.label}`}>
      <p className="eyebrow">{legend.label}</p>
      <div className="mcp-legend-stops">
        {legend.stops.map((stop) => (
          <span className="mcp-legend-stop" key={`${stop.label}-${stop.value}`}>
            <span className="mcp-legend-swatch" style={{ backgroundColor: stop.color }} />
            {stop.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function TextPageView({
  activeItemId,
  anchors,
  onActiveItemChange,
  page,
}: {
  readonly activeItemId: string | null;
  readonly anchors: readonly PageAnchor[];
  readonly onActiveItemChange: (itemId: string | null) => void;
  readonly page: RenderedTextPage;
}) {
  return (
    <article className="page-card">
      <div className="page-label">Page {page.pageNumber}</div>
      <div className="text-page" style={{ width: page.width, height: page.height }}>
        {page.runs.map((run) => (
          <span
            className="source-text-run"
            key={run.id}
            style={{ left: run.left, top: run.top, width: run.width, height: run.height, fontSize: run.fontSize }}
          >
            {run.text}
          </span>
        ))}
        <HighlightLayer activeItemId={activeItemId} anchors={anchors} onActiveItemChange={onActiveItemChange} />
      </div>
    </article>
  );
}

function HighlightLayer({
  activeItemId,
  anchors,
  onActiveItemChange,
}: {
  readonly activeItemId: string | null;
  readonly anchors: readonly PageAnchor[];
  readonly onActiveItemChange: (itemId: string | null) => void;
}) {
  return (
    <div className="highlight-layer" aria-hidden="true">
      {anchors.map(({ item, layer, anchor }) => {
        const isActive = activeItemId === item.id;
        const isDimmed = activeItemId !== null && !isActive;
        const style: CSSProperties = {
          left: anchor.bbox.x,
          top: anchor.bbox.y,
          width: anchor.bbox.w,
          height: anchor.bbox.h,
          backgroundColor: item.style.fill,
          borderColor: item.style.stroke,
          opacity: item.style.opacity,
          zIndex: item.style.zIndex,
          transform: `rotate(${anchor.rotation}rad)`,
        };
        return (
          <button
            className={`text-highlight ${layer.kind} ${isActive ? 'active' : ''} ${isDimmed ? 'dimmed' : ''}`}
            key={`${layer.id}-${anchor.id}`}
            onClick={(event) => {
              event.stopPropagation();
              onActiveItemChange(item.id);
            }}
            onFocus={() => onActiveItemChange(item.id)}
            onMouseEnter={() => onActiveItemChange(item.id)}
            style={style}
            title={item.tooltip}
            type="button"
          />
        );
      })}
    </div>
  );
}

function LensMiniMap({
  activeItemId,
  analysis,
  onActiveItemChange,
}: {
  readonly activeItemId: string | null;
  readonly analysis: PdfLensResult;
  readonly onActiveItemChange: (itemId: string | null) => void;
}) {
  const pageGroups = useMemo(() => {
    const grouped = new Map<number, PdfLensItem[]>();
    for (const item of analysis.layers.flatMap((layer) => layer.items)) {
      const items = grouped.get(item.pageNumber) ?? [];
      items.push(item);
      grouped.set(item.pageNumber, items);
    }
    return [...grouped.entries()]
      .sort(([leftPage], [rightPage]) => leftPage - rightPage)
      .map(([pageNumber, items]) => ({
        pageNumber,
        items: [...items].sort(
          (left, right) => left.source.documentCharRange.start - right.source.documentCharRange.start,
        ),
      }));
  }, [analysis.layers]);

  return (
    <div className="lens-minimap" onMouseLeave={() => onActiveItemChange(null)}>
      {pageGroups.map(({ pageNumber, items }) => (
        <div className="minimap-page" key={pageNumber}>
          <span className="minimap-page-label">p{pageNumber}</span>
          <div className="minimap-bars" aria-label={`Page ${pageNumber} lens overview`}>
            {items.slice(0, 18).map((item) => {
              const isActive = activeItemId === item.id;
              return (
                <button
                  aria-label={`${item.tooltip} on page ${pageNumber}`}
                  className={`minimap-bar ${isActive ? 'active' : ''}`}
                  key={item.id}
                  onClick={() => onActiveItemChange(item.id)}
                  onFocus={() => onActiveItemChange(item.id)}
                  onMouseEnter={() => onActiveItemChange(item.id)}
                  style={{
                    backgroundColor: item.style.fill,
                    borderColor: item.style.stroke ?? item.style.fill,
                    flexGrow: Math.max(1, Math.round(item.rankPercent * 8)),
                  }}
                  type="button"
                />
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function LensItemList({
  activeItemId,
  analysis,
  onActiveItemChange,
}: {
  readonly activeItemId: string | null;
  readonly analysis: PdfLensResult;
  readonly onActiveItemChange: (itemId: string | null) => void;
}) {
  const panel = analysis.panels[0];
  const items = useMemo(() => {
    const allItems = analysis.layers.flatMap((layer) => layer.items);
    const direction = panel?.sort === 'ascending' ? 1 : -1;
    return [...allItems].sort((left, right) => (left.sortValue - right.sortValue) * direction).slice(0, 36);
  }, [analysis.layers, panel?.sort]);

  return (
    <div className="lens-list" onMouseLeave={() => onActiveItemChange(null)}>
      {items.map((item) => {
        const isActive = activeItemId === item.id;
        const width = `${Math.max(8, item.rankPercent * 100)}%`;
        return (
          <button
            className={`lens-row ${isActive ? 'active' : ''}`}
            key={item.id}
            onClick={() => onActiveItemChange(item.id)}
            onFocus={() => onActiveItemChange(item.id)}
            onMouseEnter={() => onActiveItemChange(item.id)}
            style={{ borderLeftColor: item.style.stroke ?? item.style.fill }}
            type="button"
          >
            <span className="lens-row-head">
              <strong>p{item.pageNumber}</strong>
              <span>{item.valueText}</span>
            </span>
            <span className="lens-meter" aria-hidden="true">
              <span style={{ backgroundColor: item.style.stroke ?? item.style.fill, width }} />
            </span>
            <span className="lens-excerpt">{item.excerpt}</span>
          </button>
        );
      })}
    </div>
  );
}

function SectionTitle({ eyebrow, title }: { readonly eyebrow: string; readonly title: string }) {
  return (
    <div className="section-title">
      <p className="eyebrow">{eyebrow}</p>
      <h2>{title}</h2>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WritingLensViewer />
  </StrictMode>,
);
