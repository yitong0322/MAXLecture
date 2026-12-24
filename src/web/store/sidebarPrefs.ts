// How the three sidebars are set up on this computer: on the left the documents (shown or hidden, its width, which
// folders are collapsed, the document that was open last) and beside them the knowledge framework (shown or hidden, its
// width); on the right the chat with the AI (问 AI: shown or hidden, its width); and which of them was opened last, which
// is the one that keeps its room first in a small window (utils/chromeLayout). Kept in the browser's storage, not on the
// server: it is about this window, not about the documents.
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const SIDEBAR_WIDTH = { min: 200, max: 480, default: 260 } as const;
/** The chat on the right: answers with their pages need a little more room than a list of names. */
export const CHAT_WIDTH = { min: 280, max: 560, default: 360 } as const;

export type SidebarId = 'documents' | 'framework' | 'chat';
/** The order of importance before anything was opened: the chat, the documents, the framework (which the tree has too). */
export const DEFAULT_RECENT: readonly SidebarId[] = ['chat', 'documents', 'framework'];
const SIDEBAR_IDS: readonly SidebarId[] = ['documents', 'framework', 'chat'];

export interface SidebarPrefsValues {
  open: boolean;
  width: number;
  collapsedFolderIds: string[];
  lastDocumentId: string | null;
  /** The knowledge framework, the second sidebar on the left, is shown. */
  frameworkOpen: boolean;
  frameworkWidth: number;
  /** The chat on the right is shown. */
  chatOpen: boolean;
  chatWidth: number;
  /** The sidebars, the one opened last first. */
  recent: SidebarId[];
}

export interface SidebarPrefs extends SidebarPrefsValues {
  setOpen(open: boolean): void;
  setWidth(width: number): void;
  setFolderCollapsed(folderId: string, collapsed: boolean): void;
  setLastDocumentId(id: string | null): void;
  setFrameworkOpen(open: boolean): void;
  setFrameworkWidth(width: number): void;
  setChatOpen(open: boolean): void;
  setChatWidth(width: number): void;
  /** A sidebar was opened: it is the most important one now. */
  bump(id: SidebarId): void;
}

export const SIDEBAR_DEFAULTS: SidebarPrefsValues = {
  open: true,
  width: SIDEBAR_WIDTH.default,
  collapsedFolderIds: [],
  lastDocumentId: null,
  frameworkOpen: true,
  frameworkWidth: SIDEBAR_WIDTH.default,
  chatOpen: true,
  chatWidth: CHAT_WIDTH.default,
  recent: [...DEFAULT_RECENT],
};

const clampTo =
  (sizes: { min: number; max: number; default: number }) =>
  (width: unknown): number =>
    typeof width === 'number' && Number.isFinite(width) ? Math.min(sizes.max, Math.max(sizes.min, Math.round(width))) : sizes.default;
const clampWidth = clampTo(SIDEBAR_WIDTH);
const clampChat = clampTo(CHAT_WIDTH);

/** Every sidebar once, those named first in their order, the others after them as by default. */
export function recentOf(stored: unknown): SidebarId[] {
  const named = Array.isArray(stored) ? stored.filter((id): id is SidebarId => SIDEBAR_IDS.includes(id as SidebarId)) : [];
  return [...new Set([...named, ...DEFAULT_RECENT])];
}

const bumped = (recent: SidebarId[], id: SidebarId): SidebarId[] => (recent[0] === id ? recent : [id, ...recent.filter((x) => x !== id)]);

/** Whatever was stored (an older version, a hand-edited value, nothing), turned into usable settings. */
function sanitize(stored: unknown): SidebarPrefsValues {
  const v = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  return {
    open: typeof v.open === 'boolean' ? v.open : SIDEBAR_DEFAULTS.open,
    width: clampWidth(v.width),
    collapsedFolderIds: Array.isArray(v.collapsedFolderIds) ? [...new Set(v.collapsedFolderIds.filter((id): id is string => typeof id === 'string'))] : [],
    lastDocumentId: typeof v.lastDocumentId === 'string' ? v.lastDocumentId : null,
    frameworkOpen: typeof v.frameworkOpen === 'boolean' ? v.frameworkOpen : SIDEBAR_DEFAULTS.frameworkOpen,
    frameworkWidth: clampWidth(v.frameworkWidth),
    chatOpen: typeof v.chatOpen === 'boolean' ? v.chatOpen : SIDEBAR_DEFAULTS.chatOpen,
    chatWidth: clampChat(v.chatWidth),
    recent: recentOf(v.recent),
  };
}

export const useSidebarPrefs = create<SidebarPrefs>()(
  persist(
    (set) => ({
      ...SIDEBAR_DEFAULTS,
      setOpen: (open) => set((s) => ({ open, recent: open ? bumped(s.recent, 'documents') : s.recent })),
      setWidth: (width) => set({ width: clampWidth(width) }),
      setFolderCollapsed: (folderId, collapsed) =>
        set((s) => {
          const rest = s.collapsedFolderIds.filter((id) => id !== folderId);
          return { collapsedFolderIds: collapsed ? [...rest, folderId] : rest };
        }),
      setLastDocumentId: (lastDocumentId) => set({ lastDocumentId }),
      setFrameworkOpen: (frameworkOpen) => set((s) => ({ frameworkOpen, recent: frameworkOpen ? bumped(s.recent, 'framework') : s.recent })),
      setFrameworkWidth: (width) => set({ frameworkWidth: clampWidth(width) }),
      setChatOpen: (chatOpen) => set((s) => ({ chatOpen, recent: chatOpen ? bumped(s.recent, 'chat') : s.recent })),
      setChatWidth: (width) => set({ chatWidth: clampChat(width) }),
      bump: (id) => set((s) => (s.recent[0] === id ? s : { recent: bumped(s.recent, id) })),
    }),
    {
      name: 'maxlec.sidebar.v1',
      partialize: ({ open, width, collapsedFolderIds, lastDocumentId, frameworkOpen, frameworkWidth, chatOpen, chatWidth, recent }): SidebarPrefsValues => ({
        open,
        width,
        collapsedFolderIds,
        lastDocumentId,
        frameworkOpen,
        frameworkWidth,
        chatOpen,
        chatWidth,
        recent,
      }),
      merge: (stored, current) => ({ ...current, ...sanitize(stored) }),
    },
  ),
);
