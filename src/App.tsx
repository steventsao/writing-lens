import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { FaGithub } from 'react-icons/fa';
import {
  anchorsByPage,
  type LensSettingValue,
  type PdfLensAnchor,
  type PdfLensItem,
  type PdfLensLayer,
  type PdfLensResult,
  validatePdfLensResult,
} from '../plugins/interface';
import {
  DEFAULT_LENS_PLUGIN_ID,
  LENS_PLUGINS,
  createLensPluginMap,
  initialLensSettings,
} from '../plugins/registry';
import {
  RUNTIME_PLUGIN_EXAMPLE_SOURCE,
  deleteRuntimePlugin,
  installRuntimePluginSource,
  listRuntimePlugins,
  runtimePluginEntryFromRecord,
} from '../plugins/runtime/install';
import {
  removeRuntimePlugin,
  runtimeLensId,
  type RuntimePluginRecord,
  upsertRuntimePlugin,
} from '../plugins/runtime/session-store';
import { DEFAULT_TEXT, DEFAULT_TEXT_DETAIL, DEFAULT_TEXT_TITLE } from './sample-texts';
import { renderPdfPages, type RenderedPdfPage } from './pdf-renderer';
import { renderTextPages, type RenderedTextPage } from './text-renderer';

type LensId = string;
type SourceMode = 'text' | 'pdf';
type RenderedDocumentPage = RenderedPdfPage | RenderedTextPage;

type PageAnchor = {
  readonly item: PdfLensItem;
  readonly layer: PdfLensLayer;
  readonly anchor: PdfLensAnchor;
};

type DemoState =
  | { readonly status: 'loading'; readonly pages: readonly RenderedDocumentPage[]; readonly pageCount: number }
  | {
      readonly status: 'ready';
      readonly pages: readonly RenderedDocumentPage[];
      readonly pageCount: number;
      readonly analysis: PdfLensResult;
    }
  | {
      readonly status: 'error';
      readonly pages: readonly RenderedDocumentPage[];
      readonly pageCount: number;
      readonly error: string;
    };

type DocumentSource = {
  readonly id: string;
  readonly title: string;
  readonly fileName: string;
  readonly detail: string;
  readonly url: string;
  readonly kind: 'bundled' | 'session';
};

const DEFAULT_DOCUMENT: DocumentSource = {
  id: 'sample-pdf',
  title: 'Attention Is All You Need',
  fileName: 'attention-is-all-you-need.pdf',
  detail: '1706.03762v7',
  url: '/attention-is-all-you-need.pdf',
  kind: 'bundled',
} as const;

const EMPTY_SETTINGS: Record<string, LensSettingValue> = {};

export default function App() {
  const [lensId, setLensId] = useState<LensId>(DEFAULT_LENS_PLUGIN_ID);
  const [runtimePlugins, setRuntimePlugins] = useState<readonly RuntimePluginRecord[]>([]);
  const [isInstallerOpen, setIsInstallerOpen] = useState(false);
  const [pluginSource, setPluginSource] = useState(RUNTIME_PLUGIN_EXAMPLE_SOURCE);
  const [installError, setInstallError] = useState<string | null>(null);
  const [isInstallingPlugin, setIsInstallingPlugin] = useState(false);
  const runtimePluginEntries = useMemo(() => runtimePlugins.map(runtimePluginEntryFromRecord), [runtimePlugins]);
  const lensPlugins = useMemo(() => [...LENS_PLUGINS, ...runtimePluginEntries], [runtimePluginEntries]);
  const lensPluginMap = useMemo(() => createLensPluginMap(lensPlugins), [lensPlugins]);
  const settingsByLens = useMemo<Record<LensId, Record<string, LensSettingValue>>>(
    () => initialLensSettings(lensPlugins),
    [lensPlugins],
  );
  const [sourceMode, setSourceMode] = useState<SourceMode>('text');
  const [draftText, setDraftText] = useState(DEFAULT_TEXT);
  const [analysisText, setAnalysisText] = useState(DEFAULT_TEXT);
  const [isEditingText, setIsEditingText] = useState(false);
  const [documentSource] = useState<DocumentSource>(DEFAULT_DOCUMENT);
  const [pageLimit] = useState<number>(5);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [demo, setDemo] = useState<DemoState>({ status: 'loading', pages: [], pageCount: 0 });
  const activePlugin = lensPluginMap[lensId] ?? lensPluginMap[DEFAULT_LENS_PLUGIN_ID];
  const settings = settingsByLens[lensId] ?? EMPTY_SETTINGS;
  const sourceTitle = sourceMode === 'text' ? DEFAULT_TEXT_TITLE : documentSource.title;
  const sourceDetail = sourceMode === 'text' ? DEFAULT_TEXT_DETAIL : documentSource.detail;

  useEffect(() => {
    if (!lensPluginMap[lensId]) setLensId(DEFAULT_LENS_PLUGIN_ID);
  }, [lensId, lensPluginMap]);

  useEffect(() => {
    let cancelled = false;
    void listRuntimePlugins().then((plugins) => {
      if (!cancelled) setRuntimePlugins(plugins);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    setActiveItemId(null);
  }, [lensId]);

  useEffect(() => {
    if (documentSource.kind !== 'session') return;
    const objectUrl = documentSource.url;
    return () => URL.revokeObjectURL(objectUrl);
  }, [documentSource.kind, documentSource.url]);

  useEffect(() => {
    if (!isInstallerOpen) return;
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setIsInstallerOpen(false);
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isInstallerOpen]);

  useEffect(() => {
    const controller = new AbortController();
    const api = activePlugin.api();
    setDemo((current) => ({ status: 'loading', pages: current.pages, pageCount: current.pageCount }));

    async function loadPdfLens() {
      const rendered = sourceMode === 'text'
        ? renderTextPages(analysisText, pageLimit)
        : await renderPdfPages(documentSource.url, pageLimit, controller.signal);
      const runs = rendered.renderedPages.flatMap((page) => page.runs);
      const analysis = await api.analyzeDocument.handler({
        settings,
        runs,
      });
      const validatedAnalysis = validatePdfLensResult(analysis, runs);

      if (!controller.signal.aborted) {
        setDemo({ status: 'ready', pages: rendered.renderedPages, pageCount: rendered.pageCount, analysis: validatedAnalysis });
      }
    }

    void loadPdfLens().catch((error: unknown) => {
      if (controller.signal.aborted) return;
      setDemo({
        status: 'error',
        pages: [],
        pageCount: 0,
        error: error instanceof Error ? error.message : String(error),
      });
    });

    return () => controller.abort();
  }, [activePlugin, analysisText, documentSource.url, pageLimit, settings, sourceMode]);

  const analysis = demo.status === 'ready' ? demo.analysis : null;
  const anchors = useMemo(() => (analysis ? anchorsByPage(analysis) : new Map<number, readonly PageAnchor[]>()), [analysis]);

  function runTextAnalysis() {
    setActiveItemId(null);
    setSourceMode('text');
    setAnalysisText(draftText);
    setIsEditingText(false);
  }

  function cancelTextEdit() {
    setDraftText(analysisText);
    setIsEditingText(false);
  }

  function resetText() {
    setActiveItemId(null);
    setSourceMode('text');
    setDraftText(DEFAULT_TEXT);
    setAnalysisText(DEFAULT_TEXT);
    setIsEditingText(false);
  }

  async function installRuntimePlugin() {
    setIsInstallingPlugin(true);
    setInstallError(null);

    try {
      const plugin = await installRuntimePluginSource(pluginSource);
      setRuntimePlugins((current) => upsertRuntimePlugin(current, plugin));
      setLensId(runtimeLensId(plugin.uuid));
      setIsInstallerOpen(false);
    } catch (error: unknown) {
      setInstallError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsInstallingPlugin(false);
    }
  }

  function removeInstalledPlugin(uuid: string) {
    const removedLensId = runtimeLensId(uuid);
    setRuntimePlugins((current) => removeRuntimePlugin(current, uuid));
    void deleteRuntimePlugin(uuid).catch(() => undefined);
    if (lensId === removedLensId) {
      setLensId(DEFAULT_LENS_PLUGIN_ID);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="title-block">
          <h1>Writing Lens</h1>
          <p>{sourceTitle} · {sourceDetail}</p>
        </div>
        <div className="topbar-actions">
          <div className="segmented mode-switch" aria-label="Source mode">
            <button className={sourceMode === 'text' ? 'active' : ''} type="button" onClick={() => setSourceMode('text')}>
              Text
            </button>
            <button className={sourceMode === 'pdf' ? 'active' : ''} type="button" onClick={() => setSourceMode('pdf')}>
              PDF
            </button>
          </div>
          <div className="document-actions" aria-label="Document actions">
            {sourceMode === 'text' ? (
              <button className="ghost-action" type="button" onClick={resetText}>
                Reset text
              </button>
            ) : null}
          </div>
          <div className="top-meta">
            <a className="github-link" href="https://github.com/steventsao/writing-lens" aria-label="GitHub repository">
              <FaGithub aria-hidden="true" size={18} />
            </a>
          </div>
        </div>
      </header>

      <main className="workspace">
        <section className="viewer-panel" aria-label="Highlighted document pages">
          {demo.status === 'error' ? <div className="error-box">{demo.error}</div> : null}
          {demo.status === 'loading' && demo.pages.length === 0 ? <LoadingState /> : null}

          <div className="page-scroll" onMouseLeave={() => setActiveItemId(null)}>
            {demo.pages.map((page) => (
              <DocumentPageView
                activeItemId={activeItemId}
                anchors={anchors.get(page.pageNumber) ?? []}
                key={page.pageNumber}
                page={page}
                onActiveItemChange={setActiveItemId}
                onTextEditRequest={sourceMode === 'text' ? () => setIsEditingText(true) : undefined}
              />
            ))}
          </div>

          {sourceMode === 'text' && isEditingText ? (
            <div className="text-editor-overlay" role="dialog" aria-modal="true" aria-label="Edit source text">
              <div className="text-editor-modal">
                <textarea
                  aria-label="Editable source text"
                  value={draftText}
                  onChange={(event) => setDraftText(event.target.value)}
                  spellCheck={false}
                />
                <div className="text-editor-actions">
                  <span>{draftText.length.toLocaleString()} chars</span>
                  <div>
                    <button className="ghost-action" type="button" onClick={cancelTextEdit}>
                      Cancel
                    </button>
                    <button className="upload-button" type="button" onClick={runTextAnalysis}>
                      Run text
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </section>

        <aside className="plugin-rail" aria-label="PDF lens plugins">
          <div className="rail-section lens-picker-section">
            <div className="plugin-list" aria-label="Lens plugin">
              {lensPlugins.map((entry) => (
                <div className="plugin-choice-wrap" key={entry.id}>
                  <button
                    className={`plugin-choice ${lensId === entry.id ? 'active' : ''}`}
                    type="button"
                    onClick={() => setLensId(entry.id)}
                  >
                    <span>{entry.plugin.manifest.displayName}</span>
                    <small>{entry.plugin.manifest.summary}</small>
                  </button>
                  {entry.source === 'runtime' && entry.runtimeId ? (
                    <button
                      aria-label={`Remove ${entry.plugin.manifest.displayName}`}
                      className="plugin-remove"
                      onClick={() => removeInstalledPlugin(entry.runtimeId ?? '')}
                      title="Remove plugin"
                      type="button"
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
            <button
              className="upload-button install-plugin-button"
              type="button"
              onClick={() => {
                setInstallError(null);
                setIsInstallerOpen(true);
              }}
            >
              Install plugin
            </button>
          </div>

          <div className="rail-section lens-results-section">
            <SectionTitle eyebrow="Lens map" title={analysis?.panels[0]?.title ?? 'Ranked Runs'} />
            {analysis ? (
              <>
                <LensMiniMap activeItemId={activeItemId} analysis={analysis} onActiveItemChange={setActiveItemId} />
                <LensItemList
                  activeItemId={activeItemId}
                  analysis={analysis}
                  onActiveItemChange={setActiveItemId}
                />
              </>
            ) : (
              <div className="empty-panel">Waiting for text runs.</div>
            )}
          </div>
        </aside>
      </main>

      {isInstallerOpen ? (
        <InstallerModal
          error={installError}
          isInstalling={isInstallingPlugin}
          onClose={() => setIsInstallerOpen(false)}
          onInstall={installRuntimePlugin}
          onResetExample={() => {
            setInstallError(null);
            setPluginSource(RUNTIME_PLUGIN_EXAMPLE_SOURCE);
          }}
          onSourceChange={setPluginSource}
          source={pluginSource}
        />
      ) : null}
    </div>
  );
}

function InstallerModal({
  error,
  isInstalling,
  onClose,
  onInstall,
  onResetExample,
  onSourceChange,
  source,
}: {
  readonly error: string | null;
  readonly isInstalling: boolean;
  readonly onClose: () => void;
  readonly onInstall: () => void;
  readonly onResetExample: () => void;
  readonly onSourceChange: (next: string) => void;
  readonly source: string;
}) {
  const lineCount = useMemo(() => Math.max(source.split('\n').length, 1), [source]);
  const gutterDigits = useMemo(() => Array.from({ length: lineCount }, (_unused, index) => index + 1), [lineCount]);

  return (
    <div
      className="installer-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Install runtime plugin"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="installer-modal">
        <header className="installer-header">
          <div>
            <p className="eyebrow">Plugin installer</p>
            <h2>Install runtime plugin</h2>
            <p className="installer-subtitle">
              Paste a plugin module below, then install it to add a new lens.
            </p>
          </div>
          <button
            aria-label="Close installer"
            className="installer-close"
            onClick={onClose}
            type="button"
          >
            ×
          </button>
        </header>

        <div className="installer-editor">
          <div className="installer-editor-tabs">
            <span className="installer-editor-tab">plugin.ts</span>
          </div>
          <div className="installer-editor-body">
            <div aria-hidden="true" className="installer-editor-gutter">
              {gutterDigits.map((line) => (
                <span key={line}>{line}</span>
              ))}
            </div>
            <textarea
              aria-label="Runtime plugin source"
              autoFocus
              className="installer-editor-textarea"
              onChange={(event) => onSourceChange(event.target.value)}
              spellCheck={false}
              value={source}
            />
          </div>
          <div className="installer-editor-status">
            <span>TypeScript</span>
            <span>{source.length.toLocaleString()} chars · {lineCount} lines</span>
          </div>
        </div>

        {error ? <div className="runtime-install-error">{error}</div> : null}

        <div className="installer-actions">
          <button className="ghost-action" type="button" onClick={onResetExample}>
            Load example
          </button>
          <div>
            <button className="ghost-action" type="button" onClick={onClose}>
              Cancel
            </button>
            <button
              className="upload-button"
              disabled={isInstalling}
              onClick={onInstall}
              type="button"
            >
              {isInstalling ? 'Installing…' : 'Install plugin'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function DocumentPageView({
  activeItemId,
  anchors,
  page,
  onActiveItemChange,
  onTextEditRequest,
}: {
  readonly activeItemId: string | null;
  readonly anchors: readonly PageAnchor[];
  readonly page: RenderedDocumentPage;
  readonly onActiveItemChange: (itemId: string | null) => void;
  readonly onTextEditRequest?: () => void;
}) {
  return (
    <article className="page-card">
      <div className="page-label">Page {page.pageNumber}</div>
      {page.kind === 'pdf' ? (
        <div className="pdf-page" style={{ width: page.width, height: page.height }}>
          <img alt={`Rendered page ${page.pageNumber}`} src={page.imageUrl} />
          <HighlightLayer activeItemId={activeItemId} anchors={anchors} onActiveItemChange={onActiveItemChange} />
        </div>
      ) : (
        <div
          className="text-page"
          onClick={onTextEditRequest}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') onTextEditRequest?.();
          }}
          role="button"
          tabIndex={0}
          style={{ width: page.width, height: page.height }}
        >
          {page.runs.map((run) => (
            <span
              className="source-text-run"
              key={run.id}
              style={{
                left: run.left,
                top: run.top,
                width: run.width,
                height: run.height,
                fontSize: run.fontSize,
              }}
            >
              {run.text}
            </span>
          ))}
          <HighlightLayer activeItemId={activeItemId} anchors={anchors} onActiveItemChange={onActiveItemChange} />
        </div>
      )}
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
        items: [...items].sort((left, right) => left.source.documentCharRange.start - right.source.documentCharRange.start),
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

function LoadingState() {
  return (
    <div className="loading-state">
      <span />
      <p>Rendering PDF text runs.</p>
    </div>
  );
}

