// The open document: the loaded WorkspaceSnapshot, undo and redo, saving a moment after a change, and what the canvas,
// the panels and the blocks have to know of each other (the view, the filter, what is picked, where to go).
//
// Rules for callers
// - Every change of the content is one undo step unless called with { history: false }. Which view is open, how much
//   text it shows and where its window stands are saved with the document but are nothing to undo.
// - What comes from the server (sections and cards of an import, what the model wrote) is nothing to undo either, and is
//   still there when something from before it is undone.
// - How the boxes of 嵌套框 stand is kept with the document as they are drawn (keepArrangement), which is no step of its
//   own; a step back brings back how they stood before it.
// - Before calling qa/interactive endpoints, await flushSave() so the server reads the latest canvas.
import { create } from 'zustand';
import { addLinks, removeBoxes } from '../../shared/framework';
import type { FilterKind } from '../../shared/outline';
import type {
  Arrangement,
  BoxOfType,
  BoxPayloadMap,
  BoxType,
  CanvasBox,
  CanvasEdge,
  KnowledgeTreeNode,
  LectureView,
  Quote,
  SourceDocument,
  TextLevel,
  Viewport,
  ViewState,
  WorkspaceSnapshot,
} from '../../shared/types';
import { saveOpen } from './courseSave';
import { courseOf, settleOpen } from './courseState';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** The undoable part of the document. */
interface HistoryEntry {
  treeNodes: KnowledgeTreeNode[];
  boxes: CanvasBox[];
  edges: CanvasEdge[];
  arranged: Arrangement | null;
}

/** A place in the lecture the view that is open goes to. */
export type Place =
  | { kind: 'box'; id: string }
  | { kind: 'section'; id: string }
  | { kind: 'page'; sourceId: string; page: number }
  /** Words of the lecture, which light up there; `within` is the paragraph to look for them in, on a page where it is not
   * known yet where they are. */
  | { kind: 'words'; quote: Quote; within?: string };

/** `nonce` changes with every request, so that asking for the same place again goes there again. */
export type GoTo = Place & { nonce: number };

/** `on`: the card where it was pressed; `isNew`: nothing was said about it yet. */
export interface PickedLink { id: string; on: string | null; isNew: boolean }

export interface UiState {
  pdfPreview: { sourceId: string; page: number } | null;
  goTo: GoTo | null;
  selectedBoxIds: string[];
  /** The link from card to card that is picked; then no box is. */
  link: PickedLink | null;
  /** The block that is open large, over the canvas. */
  openBoxId: string | null;
  /** The filter: the kinds of marks turned off, and 'unmarked' for the cards with none; nothing hidden when it is empty. */
  hidden: FilterKind[];
  /** Only this section of the framework and what is in it; null for the whole lecture. */
  branchId: string | null;
  /** In each view, the sections and cards shown in full where the rest is folded to less text. */
  opened: Record<LectureView, string[]>;
  /** Whether the knowledge framework is shown beside the tree as well; null: as beside the other views (see frameworkSidebar). */
  frameworkInTree: boolean | null;
}

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

export interface ActionOptions {
  history?: boolean;
  /** What the server has stored already (an import): it is saved, but the document is not said to be unsaved. */
  quiet?: boolean;
}

export interface WorkspaceState {
  snapshot: WorkspaceSnapshot | null;
  past: HistoryEntry[];
  future: HistoryEntry[];
  saveStatus: SaveStatus;
  saveError: string | null;
  ui: UiState;

  loadSnapshot(snapshot: WorkspaceSnapshot): void;
  reset(): void;

  /** Any change of the content, as one undo step; none when `fn` gives back what it got. */
  change(fn: (snapshot: WorkspaceSnapshot) => WorkspaceSnapshot, options?: ActionOptions): void;
  addBox(box: CanvasBox, options?: ActionOptions): void;
  updateBoxPayload<T extends BoxType>(
    boxId: string,
    patch: Partial<BoxPayloadMap[T]> | ((payload: BoxPayloadMap[T]) => BoxPayloadMap[T]),
    options?: ActionOptions,
  ): void;
  /** With a card goes the section that is nothing but it. What the user wrote to the card stays. */
  removeBoxes(boxIds: string[], options?: ActionOptions): void;
  addEdge(edge: CanvasEdge, options?: ActionOptions): void;
  updateEdge(edgeId: string, patch: Partial<Omit<CanvasEdge, 'id' | 'workspaceId'>>, options?: ActionOptions): void;
  removeEdges(edgeIds: string[], options?: ActionOptions): void;

  setView(view: LectureView): void;
  /** How much text the open view shows. */
  setLevel(level: TextLevel): void;
  saveViewport(view: LectureView, viewport: Viewport): void;
  /** How the boxes of 嵌套框 stand now. Not undoable. */
  keepArrangement(arranged: Arrangement): void;

  /** The document's name (it is renamed from the sidebar). Not undoable; triggers a save. */
  setWorkspaceTitle(title: string): void;
  /** Adds what the server made (an import). What is there already stays as it is. Not undoable; triggers a save. */
  addFromServer(
    made: {
    boxes?: CanvasBox[];
    treeNodes?: KnowledgeTreeNode[];
    edges?: CanvasEdge[];
    sources?: SourceDocument[];
    },
    options?: Pick<ActionOptions, 'quiet'>,
  ): void;

  /** The sentences an import wrote for sections, where the section still says what it said before. Not undoable. */
  sectionsWritten(sections: ReadonlyArray<{ nodeId: string; takeaway: string; was: string | null }>): void;

  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;

  flushSave(): Promise<void>;

  openPdfPreview(sourceId: string, page: number): void;
  closePdfPreview(): void;
  goTo(place: Place): void;
  focusBox(boxId: string): void;
  setSelectedBoxIds(ids: string[]): void;
  setLink(link: PickedLink | null): void;
  openBox(boxId: string | null): void;
  setHidden(hidden: FilterKind[]): void;
  setBranch(treeNodeId: string | null): void;
  toggleOpened(id: string): void;
  setFrameworkInTree(open: boolean): void;
}

// ---------------------------------------------------------------------------
// Autosave configuration (injectable for tests)
// ---------------------------------------------------------------------------

export interface StoreConfig {
  saveDebounceMs: number;
  save: (snapshot: WorkspaceSnapshot) => Promise<unknown>;
  historyLimit: number;
}

const storeConfig: StoreConfig = {
  saveDebounceMs: 800,
  save: (snapshot) => saveOpen(snapshot),
  historyLimit: 100,
};

export function configureWorkspaceStore(patch: Partial<StoreConfig>) {
  Object.assign(storeConfig, patch);
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let inFlight: Promise<void> | null = null;
/** A change waits to be saved that the user should hear about (not only what an import put in). */
let loud = false;

const initialUi = (): UiState => ({
  pdfPreview: null,
  goTo: null,
  selectedBoxIds: [],
  link: null,
  openBoxId: null,
  hidden: [],
  branchId: null,
  opened: { read: [], nested: [], tree: [] },
  frameworkInTree: false,
});

const arrangedIn = (s: WorkspaceSnapshot): Arrangement | null => s.workspace.views.nested.arranged ?? null;
/** With the boxes of 嵌套框 standing so; null: as they come out anew. */
export function arrangedSo(s: WorkspaceSnapshot, arranged: Arrangement | null): WorkspaceSnapshot {
  if (arrangedIn(s) === arranged) return s;
  const { views } = s.workspace;
  return { ...s, workspace: { ...s.workspace, views: { ...views, nested: { ...views.nested, arranged } } } };
}
const entryOf = (s: WorkspaceSnapshot): HistoryEntry => ({ treeNodes: s.treeNodes, boxes: s.boxes, edges: s.edges, arranged: arrangedIn(s) });
const restore = (s: WorkspaceSnapshot, { arranged, ...entry }: HistoryEntry): WorkspaceSnapshot => arrangedSo({ ...s, ...entry }, arranged);

/** What is picked, open or looked at alone is let go once it is not there any more. */
function withoutGone(ui: UiState, { boxes, treeNodes, edges }: WorkspaceSnapshot): UiState {
  const left = ui.selectedBoxIds.filter((id) => boxes.some((b) => b.id === id));
  const selectedBoxIds = left.length === ui.selectedBoxIds.length ? ui.selectedBoxIds : left;
  const openBoxId = boxes.some((b) => b.id === ui.openBoxId) ? ui.openBoxId : null;
  const branchId = treeNodes.some((n) => n.id === ui.branchId) ? ui.branchId : null;
  const link = edges.some((e) => e.id === ui.link?.id) ? ui.link : null;
  return selectedBoxIds === ui.selectedBoxIds && openBoxId === ui.openBoxId && branchId === ui.branchId && link === ui.link ? ui : { ...ui, selectedBoxIds, openBoxId, branchId, link };
}

let goToNonce = 0;

export const useWorkspaceStore = create<WorkspaceState>()((set, get) => {
  const scheduleSave = (quiet = false) => {
    if (!get().snapshot) return;
    if (saveTimer) clearTimeout(saveTimer);
    loud ||= !quiet;
    if (!quiet) set({ saveStatus: 'pending' });
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void runSave();
    }, storeConfig.saveDebounceMs);
  };

  const runSave = async (): Promise<void> => {
    if (inFlight) await inFlight;
    const snapshot = get().snapshot;
    if (!snapshot) return;
    const said = loud;
    loud = false;
    if (said) set({ saveStatus: 'saving' });
    inFlight = (async () => {
      try {
        const done = await storeConfig.save(snapshot);
        // a newer change may have been scheduled meanwhile; keep 'pending' in that case. In a course, some of it may
        // wait for an import to be over (courseSave.ts): then it is not saved yet either.
        const waiting = typeof done === 'object' && done !== null && 'waiting' in done && done.waiting === true;
        if (!saveTimer && (said || waiting || get().saveStatus === 'error')) set({ saveStatus: waiting ? 'pending' : 'saved', saveError: null });
      } catch (e) {
        set({ saveStatus: 'error', saveError: e instanceof Error ? e.message : String(e) });
      }
    })();
    await inFlight;
    inFlight = null;
  };

  /** Apply a change to the snapshot, recording history unless disabled, then schedule a save. */
  const mutate = (change: (s: WorkspaceSnapshot) => WorkspaceSnapshot, options: ActionOptions = {}) => {
    const current = get().snapshot;
    if (!current) return;
    // in a course, what was made or moved takes the document it is in now (src/web/store/courseState.ts)
    const fn = (s: WorkspaceSnapshot) => settleOpen(change(s));
    const next = fn(current);
    if (options.history === false) {
      // It goes for the states one can go back to as well, or undoing something from before would undo it, too.
      const along = (entry: HistoryEntry) => {
        const then = restore(current, entry);
        const changed = fn(then);
        return changed === then ? entry : entryOf(changed);
      };
      set((st) => ({ snapshot: next, past: st.past.map(along), future: st.future.map(along), ui: withoutGone(st.ui, next) }));
    }
    if (next === current) return;
    if (options.history !== false) {
      const past = [...get().past, entryOf(current)].slice(-storeConfig.historyLimit);
      set((st) => ({ snapshot: next, past, future: [], ui: withoutGone(st.ui, next) }));
    }
    scheduleSave(options.quiet);
  };

  const mapBoxes = (s: WorkspaceSnapshot, ids: Set<string>, fn: (b: CanvasBox) => CanvasBox): WorkspaceSnapshot => {
    let changed = false;
    const boxes = s.boxes.map((b) => {
      if (!ids.has(b.id)) return b;
      const nb = fn(b);
      if (nb !== b) changed = true;
      return nb;
    });
    return changed ? { ...s, boxes } : s;
  };

  /** Change what a view remembers, which is nothing to undo. */
  const mutateView = (view: LectureView | null, fn: (state: ViewState) => ViewState, quiet = false) =>
    mutate((s) => {
      const which = view ?? s.workspace.view;
      const state = s.workspace.views[which];
      const next = fn(state);
      return next === state ? s : { ...s, workspace: { ...s.workspace, views: { ...s.workspace.views, [which]: next } } };
    }, { history: false, quiet });

  /** Change what is opened in the view that is there. */
  const setOpened = (fn: (ids: string[]) => string[]) =>
    set((st) => {
      const view = st.snapshot?.workspace.view;
      return view ? { ui: { ...st.ui, opened: { ...st.ui.opened, [view]: fn(st.ui.opened[view]) } } } : st;
    });

  return {
    snapshot: null,
    past: [],
    future: [],
    saveStatus: 'idle',
    saveError: null,
    ui: initialUi(),

    loadSnapshot(snapshot) {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = null;
      loud = false;
      set({ snapshot, past: [], future: [], saveStatus: 'idle', saveError: null, ui: initialUi() });
    },

    reset() {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = null;
      loud = false;
      inFlight = null;
      set({ snapshot: null, past: [], future: [], saveStatus: 'idle', saveError: null, ui: initialUi() });
    },

    change: mutate,

    addBox(box, options) {
      mutate((s) => ({ ...s, boxes: [...s.boxes, box] }), options);
    },

    updateBoxPayload(boxId, patch, options) {
      mutate(
        (s) =>
          mapBoxes(s, new Set([boxId]), (b) => {
            const payload =
              typeof patch === 'function'
                ? (patch as (p: unknown) => unknown)(b.payload)
                : { ...b.payload, ...(patch as object) };
            return { ...b, payload } as CanvasBox;
          }),
        options,
      );
    },

    removeBoxes(boxIds, options) {
      mutate((s) => removeBoxes(s, boxIds), options);
    },

    addEdge(edge, options) {
      mutate((s) => (s.edges.some((e) => e.id === edge.id) ? s : { ...s, edges: [...s.edges, edge] }), options);
    },

    updateEdge(edgeId, patch, options) {
      mutate((s) => ({ ...s, edges: s.edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e)) }), options);
    },

    removeEdges(edgeIds, options) {
      const ids = new Set(edgeIds);
      mutate((s) => ({ ...s, edges: s.edges.filter((e) => !ids.has(e.id)) }), options);
    },

    setView(view) {
      // beside only one section of the tree it has all the others, and the way back to them
      if (get().snapshot?.workspace.view !== view) set((st) => ({ ui: { ...st.ui, frameworkInTree: st.ui.branchId ? null : false } }));
      mutate((s) => (s.workspace.view === view ? s : { ...s, workspace: { ...s.workspace, view } }), { history: false });
    },

    setLevel(level) {
      mutateView(null, (state) => (state.level === level ? state : { ...state, level }));
      setOpened(() => []);
    },

    saveViewport(view, viewport) {
      mutateView(view, (state) => ({ ...state, viewport }), true); // where one is looking: no work of one's own
    },

    keepArrangement(arranged) {
      const s = get().snapshot;
      if (!s || JSON.stringify(arrangedIn(s)) === JSON.stringify(arranged)) return;
      set({ snapshot: arrangedSo(s, arranged) });
      scheduleSave();
    },

    setWorkspaceTitle(title) {
      // the library keeps the name (renameWorkspace): this is the canvas's copy of it
      mutate((s) => (s.workspace.title === title ? s : { ...s, workspace: { ...s.workspace, title } }), { history: false, quiet: true });
    },

    addFromServer(made, { quiet } = {}) {
      mutate((s) => {
        // An answer belongs to the document it was asked for. When the user has opened another one meanwhile, it
        // must not land there: ids are unique across documents, so a stray card would also make every later save
        // of this document fail.
        const withNew = <T extends { id: string; workspaceId: string }>(there: T[], list: T[] = []): T[] => {
          const ids = new Set(there.map((x) => x.id));
          const added = list.filter((x) => x.workspaceId === s.workspace.id && !ids.has(x.id));
          return added.length ? [...there, ...added] : there;
        };
        const next = { ...s, boxes: withNew(s.boxes, made.boxes), treeNodes: withNew(s.treeNodes, made.treeNodes), sources: withNew(s.sources, made.sources) };
        const same = next.boxes === s.boxes && next.treeNodes === s.treeNodes && next.sources === s.sources;
        return addLinks(same ? s : next, made.edges ?? []);
      }, { history: false, quiet });
    },

    sectionsWritten(sections) {
      const by = new Map(sections.map((x) => [x.nodeId, x]));
      mutate((s) => {
        const changes = s.treeNodes.filter((n) => by.has(n.id) && (n.takeaway ?? null) === by.get(n.id)!.was);
        if (!changes.length) return s;
        return { ...s, treeNodes: s.treeNodes.map((n) => (changes.includes(n) ? { ...n, takeaway: by.get(n.id)!.takeaway } : n)) };
      }, { history: false, quiet: true });
    },

    undo() {
      const { snapshot, past, future } = get();
      if (!snapshot || past.length === 0) return;
      const then = restore(snapshot, past[past.length - 1]);
      set((st) => ({ snapshot: then, past: past.slice(0, -1), future: [entryOf(snapshot), ...future], ui: withoutGone(st.ui, then) }));
      scheduleSave();
    },

    redo() {
      const { snapshot, past, future } = get();
      if (!snapshot || future.length === 0) return;
      const then = restore(snapshot, future[0]);
      set((st) => ({ snapshot: then, past: [...past, entryOf(snapshot)], future: future.slice(1), ui: withoutGone(st.ui, then) }));
      scheduleSave();
    },

    canUndo: () => get().past.length > 0,
    canRedo: () => get().future.length > 0,

    async flushSave() {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
        await runSave();
      } else if (inFlight) {
        await inFlight;
      } else if (get().saveStatus === 'error') {
        await runSave(); // the last save failed, so what is on the canvas is still unsaved: try again
      }
    },

    openPdfPreview(sourceId, page) {
      set((st) => ({ ui: { ...st.ui, pdfPreview: { sourceId, page } } }));
    },
    closePdfPreview() {
      set((st) => ({ ui: { ...st.ui, pdfPreview: null } }));
    },
    goTo(place) {
      set((st) => ({ ui: { ...st.ui, goTo: { ...place, nonce: ++goToNonce } } }));
    },
    focusBox(boxId) {
      get().goTo({ kind: 'box', id: boxId });
    },
    setSelectedBoxIds(ids) {
      set((st) => ({ ui: { ...st.ui, selectedBoxIds: ids, link: null } }));
    },
    setLink(link) {
      set((st) => ({ ui: { ...st.ui, link } }));
    },
    openBox(openBoxId) {
      set((st) => ({ ui: { ...st.ui, openBoxId } }));
    },
    setHidden(hidden) {
      set((st) => ({ ui: { ...st.ui, hidden } }));
    },
    setBranch(branchId) {
      set((st) => ({ ui: { ...st.ui, branchId } }));
    },
    toggleOpened(id) {
      setOpened((ids) => (ids.includes(id) ? ids.filter((o) => o !== id) : [...ids, id]));
    },
    setFrameworkInTree(frameworkInTree) {
      set((st) => ({ ui: { ...st.ui, frameworkInTree } }));
    },
  };
});

export function findBox<T extends BoxType>(state: Pick<WorkspaceState, 'snapshot'>, boxId: string, type?: T): BoxOfType<T> | undefined {
  const box = state.snapshot?.boxes.find((b) => b.id === boxId);
  if (!box || (type && box.type !== type)) return undefined;
  return box as BoxOfType<T>;
}
