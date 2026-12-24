// The layout rules of chromeLayout fed with what is true right now: the window's width, the three sidebars, the
// drawer.
import { useMemo, useSyncExternalStore } from 'react';
import { isFrameworkShown, useFrameworkShown } from '../store/frameworkSidebar';
import { useSidebarPrefs, type SidebarId, type SidebarPrefsValues } from '../store/sidebarPrefs';
import { useWorkspaceStore } from '../store/workspaceStore';
import type { Stage } from '../views/stage';
import { canvasChrome, sidebarLimits, type CanvasChrome, type ChromeInput, type FrameworkState } from './chromeLayout';

function onResize(changed: () => void): () => void {
  window.addEventListener('resize', changed);
  return () => window.removeEventListener('resize', changed);
}

const viewportWidth = (): number => window.innerWidth;
const viewportHeight = (): number => window.innerHeight;

/** The window's width, kept up to date. */
export function useViewportWidth(): number {
  return useSyncExternalStore(onResize, viewportWidth, viewportWidth);
}

/** The knowledge framework is there only while a document is open; then it is shown or hidden as last left. */
const frameworkState = (hasDocument: boolean, open: boolean): FrameworkState => (!hasDocument ? 'none' : open ? 'shown' : 'hidden');

type Prefs = Pick<SidebarPrefsValues, 'open' | 'width' | 'frameworkOpen' | 'frameworkWidth' | 'chatOpen' | 'chatWidth' | 'recent'>;

function chromeInput(width: number, prefs: Prefs, hasDocument: boolean, drawerOpen: boolean): ChromeInput {
  return {
    viewportWidth: width,
    sidebarOpen: prefs.open,
    sidebarWidth: prefs.width,
    framework: frameworkState(hasDocument, prefs.frameworkOpen),
    frameworkWidth: prefs.frameworkWidth,
    chat: frameworkState(hasDocument, prefs.chatOpen),
    chatWidth: prefs.chatWidth,
    recent: prefs.recent,
    drawerOpen,
  };
}

function useChromeInput(): ChromeInput {
  const width = useViewportWidth();
  const open = useSidebarPrefs((s) => s.open);
  const sidebarWidth = useSidebarPrefs((s) => s.width);
  const frameworkOpen = useFrameworkShown();
  const frameworkWidth = useSidebarPrefs((s) => s.frameworkWidth);
  const hasDocument = useWorkspaceStore((s) => s.snapshot !== null);
  const drawerOpen = useWorkspaceStore((s) => s.ui.pdfPreview !== null);
  const chatOpen = useSidebarPrefs((s) => s.chatOpen);
  const chatWidth = useSidebarPrefs((s) => s.chatWidth);
  const recent = useSidebarPrefs((s) => s.recent);
  return useMemo(
    () => chromeInput(width, { open, width: sidebarWidth, frameworkOpen, frameworkWidth, chatOpen, chatWidth, recent }, hasDocument, drawerOpen),
    [width, open, sidebarWidth, frameworkOpen, frameworkWidth, chatOpen, chatWidth, recent, hasDocument, drawerOpen],
  );
}

function readChromeInput(): ChromeInput {
  const ws = useWorkspaceStore.getState();
  return chromeInput(viewportWidth(), { ...useSidebarPrefs.getState(), frameworkOpen: isFrameworkShown() }, ws.snapshot !== null, ws.ui.pdfPreview !== null);
}

export function useCanvasChrome(): CanvasChrome {
  const input = useChromeInput();
  return useMemo(() => canvasChrome(input), [input]);
}

/** The same, read once: for a click or a request that needs to know where things are at that moment. */
export function readCanvasChrome(): CanvasChrome {
  return canvasChrome(readChromeInput());
}

/** The canvas area for the views (see views/stage): as high as the window. A drawer that would leave too little beside it
 * lies over what is there. */
const stageOf = ({ canvasWidth, fitCover }: CanvasChrome, h: number): Stage => ({ w: canvasWidth - fitCover, h, cover: fitCover });

export function useStage(): Stage {
  const chrome = useCanvasChrome();
  const h = useSyncExternalStore(onResize, viewportHeight, viewportHeight);
  return useMemo(() => stageOf(chrome, h), [chrome, h]);
}

export const readStage = (): Stage => stageOf(readCanvasChrome(), viewportHeight());

/** The widest each sidebar may be dragged right now. */
export function useSidebarLimits(): Record<SidebarId, number> {
  const input = useChromeInput();
  return useMemo(() => sidebarLimits(input), [input]);
}

/** The same, read once, at the moment of a drag or a key. */
export function readSidebarLimits(): Record<SidebarId, number> {
  return sidebarLimits(readChromeInput());
}
