// The MaxLec workbench: on the left the documents sidebar, with whether the open
// document is saved beside its title and the settings gear at its foot, and beside it the knowledge framework of the open
// document; in the middle the canvas with, floating over it, one row along the top (the page one is on; import, linking,
// filter, search, export) and one along the bottom (the views), the source drawer between the two on the right, and the
// progress of an import above it; on the right the chat with the AI (问 AI), which also changes the canvas. Each sidebar
// is shown or hidden on its own; a window too small for all of them leaves out the least important (utils/chromeLayout),
// and the button of every one that is not there is on the top row. Global shortcuts (1–3, [ ], ⌘K/⌘F, ⌘Z/⌘⇧Z) are installed here through
// useCanvasShortcuts, which ignores keys typed into text fields; ⌘, opens the settings.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { BotMessageSquare, ListTree, PanelLeftOpen, Search, Settings } from 'lucide-react';
import { createWorkspace, emptySnapshot } from '../shared/factories';
import { t } from '../shared/i18n';
import { documentIds } from '../shared/library';
import { createAndOpenDocument, startSession } from './store/documents';
import { showFramework } from './store/frameworkSidebar';
import { openAsk } from './store/askAi';
import { loadLanguage, useLanguage } from './store/language';
import { useLibraryStore } from './store/libraryStore';
import { useSidebarPrefs } from './store/sidebarPrefs';
import { useSidebarUi } from './store/sidebarUi';
import { useWorkspaceStore } from './store/workspaceStore';
import { LectureCanvas } from './components/lecture/LectureCanvas';
import { CanvasBottomBar } from './components/panels/CanvasBottomBar';
import { FrameworkSidebar } from './components/panels/FrameworkSidebar';
import { LibrarySidebar } from './components/panels/LibrarySidebar';
import { TopNavOverlay } from './components/panels/TopNavOverlay';
import { GlassPillButton, PrimaryButton } from './components/panels/controls';
import { FilterPopover } from './components/panels/FilterPopover';
import { LinkingButton } from './components/panels/LinkingButton';
import { LinksFound } from './components/panels/LinksFound';
import { ChatSidebar } from './components/panels/ChatSidebar';
import { GlobalSearchModal } from './components/panels/GlobalSearchModal';
import { ModelSettingsModal } from './components/panels/ModelSettingsModal';
import { UploadDropzone } from './components/panels/UploadDropzone';
import { PdfPreviewDrawer } from './components/panels/PdfPreviewDrawer';
import { ImportProgress } from './components/panels/ImportProgress';
import { FileDrop } from './components/panels/FileDrop';
import { followImports } from './store/imports';
import { ExportModal } from './components/panels/ExportModal';
import { CONTROL_HEIGHT, OVERLAY_GAP, PANEL_GAP } from './utils/chromeLayout';
import { useElementHeight } from './utils/canvasAreaLayout';
import { useCanvasShortcuts } from './utils/shortcuts';
import { saveAll } from './desktopBridge';
import { useCanvasChrome } from './utils/useCanvasChrome';
import { withKeys } from './utils/platform';
import { useSaveLabel } from './components/panels/saveStatus';
import './components/panels/panels.css';

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function App() {
  // Everything is drawn again in the language chosen in the settings.
  useLanguage();
  const openId = useWorkspaceStore((s) => s.snapshot?.workspace.id ?? null);
  const openTitle = useWorkspaceStore((s) => s.snapshot?.workspace.title ?? null);
  const loaded = openId !== null;
  const hasDocuments = useLibraryStore((s) => documentIds(s.nodes).length > 0);
  const libraryError = useLibraryStore((s) => s.error);
  const view = useWorkspaceStore((s) => s.snapshot?.workspace.view);
  const chrome = useCanvasChrome();
  // as drawn: one that is open but has no room in a small window is not there, and its button is on the top row
  const sidebarOpen = chrome.sidebarWidth > 0;
  const frameworkOpen = loaded && chrome.frameworkWidth > 0;
  const chatOpen = loaded && chrome.chatWidth > 0;
  // The drawer keeps a panel's gap from either row as it is drawn: one line each in the windows the app supports,
  // two in a page narrower than that (a small window zoomed in), where a tool lying on its close button would be
  // pressed in its place.
  const [topRef, topHeight] = useElementHeight<HTMLDivElement>();
  const [bottomRef, bottomHeight] = useElementHeight<HTMLDivElement>();
  // (CONTROL_HEIGHT until a row has been measured)
  const drawerTop = OVERLAY_GAP + (topHeight || CONTROL_HEIGHT) + PANEL_GAP;
  const drawerBottom = OVERLAY_GAP + (bottomHeight || CONTROL_HEIGHT) + PANEL_GAP;
  /** True once the first attempt to read the list and open a document has ended, well or badly. */
  const [started, setStarted] = useState(false);
  /** The id of the local canvas shown when the backend could not be reached at start. */
  const [draftId, setDraftId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  // While the local draft is what is on the canvas, nothing is saved. (Trying again from the sidebar replaces it.)
  const offline = draftId !== null && openId === draftId ? (libraryError ?? t('后端未连接')) : null;

  useEffect(() => {
    let cancelled = false;
    void loadLanguage();
    startSession()
      .catch(() => {
        if (cancelled) return;
        // The sidebar says what went wrong. When not even the list could be read, the backend is not reachable:
        // show an unsaved local canvas so the UI still works.
        if (useLibraryStore.getState().status !== 'error' || useWorkspaceStore.getState().snapshot) return;
        const draft = emptySnapshot(createWorkspace(t('本地草稿（未保存）')));
        setDraftId(draft.workspace.id);
        useWorkspaceStore.getState().loadSnapshot(draft);
      })
      .finally(() => {
        if (!cancelled) setStarted(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The button that hides a sidebar goes away with it, and so does the one that brings it back. When that leaves
  // the keyboard focus nowhere, hand it to the button that undoes what was just done.
  useHandFocusOver(sidebarOpen, `aside [aria-label="${t('收起侧栏')}"]`, `main [aria-label^="${t('展开侧栏')}"]`);
  useHandFocusOver(frameworkOpen, `aside [aria-label="${t('收起知识框架')}"]`, `main [aria-label="${t('展开知识框架')}"]`, `${openId} ${view}`);
  useHandFocusOver(chatOpen, `aside [aria-label="${t('收起问 AI')}"]`, `main [aria-label="${t('展开问 AI')}"]`, `${openId}`);

  // The imports the local service runs, whatever document is open (their cards, and what they make for the open one).
  useEffect(() => followImports(), []);

  // Save before the tab closes.
  useEffect(() => {
    const onHide = () => void saveAll();
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, []);

  const openSearch = useCallback(() => setSearchOpen(true), []);
  const openSettings = useCallback(() => setSettingsOpen(true), []);
  // ⌘, (Ctrl+, elsewhere) opens the settings, as in other Mac apps; the desktop app's menu item sends the same key.
  // Heard before anything on the page (capture), so a field that keeps its keys to itself — the name of a document
  // being renamed — does not swallow it; but not over another dialog that is open (search, export, a question).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== ',' || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      e.preventDefault();
      // nor while the local service that keeps the settings cannot be reached: the gear is switched off then
      if (offline || document.querySelector('[aria-modal="true"]')) return;
      openSettings();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [openSettings, offline]);
  useCanvasShortcuts({ onOpenSearch: loaded ? openSearch : undefined });

  /** From the empty canvas area: make a document, and let it be named at once when the sidebar is there to do it. */
  const newDocument = () =>
    void createAndOpenDocument(null).then(
      (id) => {
        if (useSidebarPrefs.getState().open) useSidebarUi.getState().setRenamingId(id);
      },
      () => useSidebarPrefs.getState().setOpen(true), // the sidebar is where it says what went wrong
    );

  return (
    <div style={{ position: 'fixed', inset: 0, display: 'flex', overflow: 'hidden', background: 'var(--sk-page)', color: 'var(--sk-ink)' }}>
      {sidebarOpen ? <LibrarySidebar onOpenSettings={openSettings} settingsDisabled={offline !== null} /> : null}
      {frameworkOpen ? <FrameworkSidebar /> : null}

      <main style={{ position: 'relative', flex: 1, minWidth: 0, overflow: 'hidden' }}>
        <div style={{ position: 'absolute', inset: 0 }}>
          {/* a canvas per document: each one comes up where it was left */}
          {loaded ? <LectureCanvas key={openId} /> : started ? <NoDocument hasDocuments={hasDocuments} sidebarOpen={sidebarOpen} onCreate={newDocument} /> : null}
        </div>

        {/* What floats over the canvas: one row along the top, one along the bottom, neither
            ever moving; the source drawer lies between them on the right. Stacking: drawer 14 < notices 16 <
            bottom row 20 < top row 21, whose panels (导入, 连线, 筛选) are inside it. All of them are in the canvas area, so none lies over a
            sidebar. */}
        <div data-testid="top-row" ref={topRef} style={{ position: 'absolute', top: OVERLAY_GAP, left: OVERLAY_GAP, right: OVERLAY_GAP, zIndex: 21, pointerEvents: 'none' }}>
          <TopNavOverlay
            onExport={() => setExportOpen(true)}
            exportDisabled={offline !== null}
            leading={
              // with the documents sidebar hidden, its settings button comes to the top row beside the button that
              // brings it back (the row's width rules count it: see TOP_ROW_MIN); then the button of the knowledge
              // framework while that is not there (FRAMEWORK_BUTTON)
              sidebarOpen && (frameworkOpen || !loaded) ? null : (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  {sidebarOpen ? null : (
                    <>
                      <ExpandSidebarButton title={openTitle} maxWidth={chrome.titleMax} />
                      <div style={{ flex: 'none' }}>
                        <ToolbarButton label={t('设置')} hint={withKeys('⌘,')} disabled={offline !== null} onClick={openSettings}>
                          <Settings size={18} />
                        </ToolbarButton>
                      </div>
                    </>
                  )}
                  {loaded && !frameworkOpen ? (
                    <div style={{ flex: 'none' }}>
                      <ToolbarButton label={t('展开知识框架')} onClick={() => showFramework(true)}>
                        <ListTree size={18} />
                      </ToolbarButton>
                    </div>
                  ) : null}
                </div>
              )
            }
            trailing={
              loaded ? (
                <>
                  <UploadDropzone disabled={offline !== null} />
                  <LinkingButton offline={offline !== null} />
                  <FilterPopover />
                  <ToolbarButton label={t('搜索')} hint={withKeys('⌘K')} onClick={openSearch}>
                    <Search size={18} />
                  </ToolbarButton>
                </>
              ) : null
            }
            end={
              // next to where the chat comes back (counted in the top row: see CHAT_BUTTON)
              loaded && !chatOpen ? (
                <ToolbarButton label={t('展开问 AI')} onClick={openAsk}>
                  <BotMessageSquare size={18} />
                </ToolbarButton>
              ) : null
            }
          />
        </div>

        {/* the notices (the progress of the imports, the links that were found), at the right end of the room the drawer
            leaves; the imports also when no document is open */}
        <Notices top={drawerTop} bottom={drawerBottom}>
          <ImportProgress />
          {loaded ? <LinksFound /> : null}
        </Notices>

        {loaded ? <PdfPreviewDrawer top={drawerTop} bottom={drawerBottom} /> : null}

        {loaded ? (
          // also while offline: then its left side says the canvas is not being saved
          <div data-testid="bottom-row" ref={bottomRef} style={{ position: 'absolute', left: OVERLAY_GAP, right: OVERLAY_GAP, bottom: OVERLAY_GAP, zIndex: 20, pointerEvents: 'none' }}>
            <CanvasBottomBar offline={offline} />
          </div>
        ) : null}
      </main>

      {chatOpen ? <ChatSidebar /> : null}

      {/* files and folders dropped anywhere on the window are imported */}
      <FileDrop disabled={offline !== null || !started} />

      <GlobalSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
      <ModelSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} />
    </div>
  );
}

/** When a sidebar comes or goes, the button that was pressed goes with it: if that leaves the keyboard nowhere,
 * put it on the button that undoes it (`shownSelector` while the sidebar is shown, else `hiddenSelector`). Nobody pressed
 * it when something else is looked at now (`beside`). */
function useHandFocusOver(shown: boolean, shownSelector: string, hiddenSelector: string, beside = '') {
  const was = useRef({ shown, beside });
  useEffect(() => {
    const before = was.current;
    was.current = { shown, beside };
    if (before.shown === shown || before.beside !== beside) return;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return; // something else has it
    document.querySelector<HTMLElement>(shown ? shownSelector : hiddenSelector)?.focus();
  }, [shown, shownSelector, hiddenSelector, beside]);
}

// ---------------------------------------------------------------------------
// Pieces of the canvas area
// ---------------------------------------------------------------------------

/** The column of notices: from the left of the canvas area to a panel's gap short of the open drawer (never narrower
 * than NOTICE_COLUMN_MIN), the notices at its right end; above the bottom row, and scrolled when they are more than
 * that room holds (several imports in a small window). It reaches NOTICE_SHADOW further on every side, so that the
 * scrolling does not cut the cards' shadows. The pointer goes through between them. */
function Notices({ top, bottom, children }: { top: number; bottom: number; children: ReactNode }) {
  const { noticesRight } = useCanvasChrome();
  return (
    <div
      data-testid="notices"
      className="mx-scroll-fade"
      style={{
        position: 'absolute',
        top,
        bottom,
        left: OVERLAY_GAP,
        right: noticesRight,
        margin: -NOTICE_SHADOW,
        padding: NOTICE_SHADOW,
        overflowY: 'auto',
        zIndex: 16,
        pointerEvents: 'none',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end' }}>{children}</div>
    </div>
  );
}
/** How far the shadow of a notice card reaches (--sk-shadow-card), kept inside the scrolled column. */
const NOTICE_SHADOW = 12;

/** Shown where the canvas would be when no document is open. */
function NoDocument({ hasDocuments, sidebarOpen, onCreate }: { hasDocuments: boolean; sidebarOpen: boolean; onCreate: () => void }) {
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', padding: 24 }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, textAlign: 'center' }}>
        <p className="sk-text-body" style={{ margin: 0, color: 'var(--sk-ink2)' }}>
          {hasDocuments ? (sidebarOpen ? t('在左边选一份文档打开。') : t('展开侧栏，选一份文档打开。')) : t('还没有文档。')}
        </p>
        {hasDocuments ? null : <PrimaryButton onClick={onCreate}>{t('新建文档')}</PrimaryButton>}
      </div>
    </div>
  );
}

/**
 * Stands in for the sidebar while it is hidden: brings it back, and says which document is open and whether it is
 * saved. `maxWidth` is how much room the name may take; null: none, only the icon is drawn, and
 * then only a failed save is said (未保存 / 已保存 change with every edit and would move the tools). The hover hint
 * always has the name in full.
 */
function ExpandSidebarButton({ title, maxWidth }: { title: string | null; maxWidth: number | null }) {
  const saveLabel = useSaveLabel();
  const saveFailed = useWorkspaceStore((s) => s.saveStatus === 'error');
  const show = () => useSidebarPrefs.getState().setOpen(true);
  const label = title === null ? t('展开侧栏') : t('展开侧栏（当前文档：{title}）', { title });
  if (title === null || maxWidth === null) {
    return (
      <GlassPillButton iconOnly={!saveFailed} aria-label={label} title={label} onClick={show}>
        <PanelLeftOpen size={18} style={{ flex: 'none' }} />
        {title !== null && saveFailed ? (
          <span className="sk-text-mini" style={{ color: 'var(--sk-danger)' }}>
            {saveLabel}
          </span>
        ) : null}
      </GlassPillButton>
    );
  }
  return (
    <GlassPillButton aria-label={label} title={label} onClick={show} style={{ maxWidth, padding: '0 18px 0 14px' }}>
      <PanelLeftOpen size={16} style={{ flex: 'none' }} />
      <span className="sk-text-tag" style={{ color: 'var(--sk-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {title}
      </span>
      {saveLabel ? (
        <span className="sk-text-mini" style={{ flex: 'none', color: saveFailed ? 'var(--sk-danger)' : 'var(--sk-ink3)' }}>
          {saveLabel}
        </span>
      ) : null}
    </GlassPillButton>
  );
}

// ---------------------------------------------------------------------------
// Toolbar pieces
// ---------------------------------------------------------------------------

function ToolbarButton({ label, hint, disabled, onClick, children }: { label: string; hint?: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <GlassPillButton iconOnly aria-label={label} title={hint ? t('{label}（{hint}）', { label, hint }) : label} disabled={disabled} onClick={onClick}>
      {children}
    </GlassPillButton>
  );
}
