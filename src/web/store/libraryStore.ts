// The document sidebar's tree: folders and documents in the order the user arranged them.
//
// - Arrangement changes (move, new folder, rename folder) show at once and are saved in the background by sending
//   the whole arrangement. A save sends the tree as it is when the request starts, so several quick changes may
//   go out as one save.
// - Creating, renaming and deleting documents, and deleting a folder, change things on the server, so they wait
//   for its answer. A deleted row stays until the server confirms. What is deleted goes to the trash, which is read
//   when it is opened (TrashPanel) and from which an item comes back to where it was.
// - All requests go out one after another, in the order the user acted. When one fails, the ones waiting behind it
//   are dropped (they were decided on a list that did not get saved), the tree is read again from the server, and
//   `error` says what happened.
import { create } from 'zustand';
import { t } from '../../shared/i18n';
import { defaultDocumentTitle, findNode, insertNode, moveNode, removeNode, renameFolder, siblingNames, toLayout, uniqueName, type Placement } from '../../shared/library';
import { api } from '../api/client';
import { newId } from '../../shared/factories';
import type { TrashItem } from '../../shared/safety';
import type { ExamInfo, LibraryNode, Workspace } from '../../shared/types';

/** What a folder is called until it is given a name, in the language of the moment it is made. */
export const defaultFolderName = (): string => t('未命名文件夹');

export interface LibraryState {
  nodes: LibraryNode[];
  /** idle: not read yet. error: the list could not be read at all. */
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** What went wrong last, in words for the user. Stays until cleared. */
  error: string | null;

  load(): Promise<LibraryNode[]>;

  /** Returns whether anything changed. */
  move(id: string, to: Placement): boolean;
  /** Adds a folder with a free default name at the end of `parentFolderId` (null: the top level); returns its id. */
  createFolder(parentFolderId: string | null): string;
  renameFolder(id: string, name: string): void;

  /** Whether a document is a past paper, as its import says (kept by the server). */
  setExam(id: string, exam: ExamInfo | null): void;

  /** `title` defaults to a free 「未命名文档」 among the folder's entries. */
  createDocument(parentFolderId: string | null, title?: string): Promise<Workspace>;
  renameDocument(id: string, title: string): Promise<void>;
  deleteDocument(id: string): Promise<void>;
  /** Resolves to the ids of the documents that were deleted with the folder. */
  deleteFolder(id: string): Promise<string[]>;
  /**
   * Runs a request that adds documents (and folders) on the server, in turn with the other requests, and shows what it
   * added where it put them. When it fails nothing was added, and saying so is the caller's.
   */
  addImported<T extends { library: LibraryNode[]; placed: { parentId: string | null; node: LibraryNode }[] }>(work: () => Promise<T>): Promise<T>;

  /** What the trash holds, most recently deleted first; null until it is read. */
  trash: TrashItem[] | null;
  /** Reads the trash, after every request made before. A failure is the caller's to show. */
  loadTrash(): Promise<TrashItem[]>;
  /** Puts an item of the trash back where it was (the end of the top level when its folder is gone). */
  restoreFromTrash(itemId: string): Promise<void>;
  /** Deletes everything in the trash for good. */
  emptyTrash(): Promise<void>;

  /** Resolves when every request made so far has been answered. */
  settled(): Promise<void>;
  setError(message: string): void;
  clearError(): void;
  reset(): void;
}

const END = Number.MAX_SAFE_INTEGER;
const causeOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

class Superseded extends Error {
  constructor() {
    super(t('没有执行：前一步没有保存成功'));
    this.name = 'Superseded';
  }
}

export const useLibraryStore = create<LibraryState>()((set, get) => {
  let tail: Promise<unknown> = Promise.resolve();
  /** Grows with every local change of the tree, so an answer to an older request does not overwrite a newer change. */
  let version = 0;
  /** Grows when a request fails or the store is reset: requests queued before that are not sent. */
  let epoch = 0;
  let layoutSaveWaiting = false;

  const change = (nodes: LibraryNode[]) => {
    version += 1;
    set({ nodes });
  };

  async function readFromServer(): Promise<LibraryNode[]> {
    const { library } = await api.getLibrary();
    change(library);
    set({ status: 'ready' });
    return library;
  }

  /** Run `work` after everything queued before it. `failed` is the message for the user when it throws. */
  function enqueue<T>(failed: string, work: () => Promise<T>): Promise<T> {
    const queuedIn = epoch;
    const run = async (): Promise<T> => {
      if (queuedIn !== epoch) throw new Superseded();
      try {
        return await work();
      } catch (e) {
        epoch += 1;
        layoutSaveWaiting = false;
        set({ error: t('{failed}（{cause}）', { failed, cause: causeOf(e) }) });
        // show what the server really has; if even that fails the list stays as it is and the message stands
        await readFromServer().catch(() => undefined);
        throw e;
      }
    };
    const result = tail.then(run, run);
    tail = result.catch(() => undefined);
    return result;
  }

  function saveLayoutSoon() {
    if (layoutSaveWaiting) return;
    layoutSaveWaiting = true;
    void enqueue(t('排列没有保存成功，列表已恢复成保存过的样子'), async () => {
      layoutSaveWaiting = false;
      const sent = version;
      const { library } = await api.saveLibrary(toLayout(get().nodes));
      if (sent === version) change(library);
    }).catch(() => undefined);
  }

  const isFolder = (id: string | null) => id !== null && findNode(get().nodes, id)?.node.kind === 'folder';

  return {
    nodes: [],
    status: 'idle',
    error: null,
    trash: null,

    async load() {
      if (get().status === 'idle') set({ status: 'loading' });
      const queuedIn = epoch;
      const run = async () => {
        if (queuedIn !== epoch) throw new Superseded();
        try {
          return await readFromServer();
        } catch (e) {
          set({ status: 'error', error: t('读不到文档列表（{cause}）', { cause: causeOf(e) }) });
          throw e;
        }
      };
      const result = tail.then(run, run);
      tail = result.catch(() => undefined);
      return result;
    },

    move(id, to) {
      const next = moveNode(get().nodes, id, to);
      if (next === get().nodes) return false;
      change(next);
      saveLayoutSoon();
      return true;
    },

    createFolder(parentFolderId) {
      const parentId = isFolder(parentFolderId) ? parentFolderId : null;
      const id = newId('fld');
      const name = uniqueName(defaultFolderName(), siblingNames(get().nodes, parentId));
      change(insertNode(get().nodes, { kind: 'folder', id, name, children: [] }, { parentId, index: END }));
      saveLayoutSoon();
      return id;
    },

    renameFolder(id, name) {
      const trimmed = name.trim();
      if (!trimmed) return;
      const next = renameFolder(get().nodes, id, trimmed);
      if (next === get().nodes) return;
      change(next);
      saveLayoutSoon();
    },

    setExam(id, exam) {
      if (!findNode(get().nodes, id)) return;
      change(mapDocument(get().nodes, id, ({ exam: _was, ...d }) => (exam ? { ...d, exam } : d)));
    },

    createDocument(parentFolderId, title) {
      const parentId = isFolder(parentFolderId) ? parentFolderId : null;
      const name = title ?? uniqueName(defaultDocumentTitle(), siblingNames(get().nodes, parentId));
      return enqueue(t('新建文档没有成功'), async () => {
        const { workspace } = await api.createWorkspace(name, parentId);
        // same place the server put it: the end of the folder, or of the top level when the folder is gone
        const into = isFolder(parentId) ? parentId : null;
        change(insertNode(get().nodes, { kind: 'document', id: workspace.id, title: workspace.title, updatedAt: workspace.updatedAt }, { parentId: into, index: END }));
        return workspace;
      });
    },

    async renameDocument(id, title) {
      const trimmed = title.trim();
      const found = findNode(get().nodes, id);
      if (!trimmed || !found || found.node.kind !== 'document' || found.node.title === trimmed) return;
      const retitle = (patch: { title: string; updatedAt?: string }) =>
        change(mapDocument(get().nodes, id, (d) => ({ ...d, ...patch })));
      retitle({ title: trimmed });
      await enqueue(t('重命名没有成功'), async () => {
        const { workspace } = await api.renameWorkspace(id, trimmed);
        if (findNode(get().nodes, id)) retitle({ title: workspace.title, updatedAt: workspace.updatedAt });
      });
    },

    deleteDocument(id) {
      return enqueue(t('删除没有成功'), async () => {
        await api.deleteWorkspace(id);
        change(removeNode(get().nodes, id));
        set({ trash: null });
      });
    },

    deleteFolder(id) {
      return enqueue(t('删除没有成功'), async () => {
        const sent = version;
        const { library, deletedWorkspaceIds } = await api.deleteFolder(id);
        change(sent === version ? library : removeNode(get().nodes, id));
        set({ trash: null });
        return deletedWorkspaceIds;
      });
    },

    loadTrash() {
      const run = async () => {
        const { items } = await api.getTrash();
        set({ trash: items });
        return items;
      };
      const result = tail.then(run, run);
      tail = result.catch(() => undefined);
      return result;
    },

    addImported(work) {
      const run = async () => {
        const sent = version;
        const result = await work();
        if (sent === version) change(result.library);
        else {
          // the tree was changed here meanwhile: keep that, with what was added, and send it all again
          change(result.placed.reduce((nodes, p) => insertNode(nodes, p.node, { parentId: isFolder(p.parentId) ? p.parentId : null, index: END }), get().nodes));
          saveLayoutSoon();
        }
        return result;
      };
      const result = tail.then(run, run);
      tail = result.catch(() => undefined);
      return result;
    },

    restoreFromTrash(itemId) {
      return enqueue(t('恢复没有成功'), async () => {
        // the server's tree has it in its place (a drag made in the moment this was on its way is undone by it)
        const { library, items } = await api.restoreFromTrash(itemId);
        change(library);
        set({ trash: items });
      });
    },

    emptyTrash() {
      return enqueue(t('清空回收站没有成功'), async () => {
        const { items } = await api.emptyTrash();
        set({ trash: items });
      });
    },

    settled: async () => {
      // requests may queue more requests (a failed one reads the list again), so wait until the tail stops moving
      for (let seen: Promise<unknown> | null = null; seen !== tail; ) {
        seen = tail;
        await seen;
      }
    },

    setError: (message) => set({ error: message }),
    clearError: () => set({ error: null }),

    reset() {
      epoch += 1;
      version += 1;
      layoutSaveWaiting = false;
      tail = Promise.resolve();
      set({ nodes: [], status: 'idle', error: null, trash: null });
    },
  };
});

function mapDocument(nodes: LibraryNode[], id: string, fn: (d: Extract<LibraryNode, { kind: 'document' }>) => LibraryNode): LibraryNode[] {
  let changed = false;
  const out = nodes.map((n) => {
    if (n.kind === 'document') {
      if (n.id !== id) return n;
      changed = true;
      return fn(n);
    }
    const children = mapDocument(n.children, id, fn);
    if (children === n.children) return n;
    changed = true;
    return { ...n, children };
  });
  return changed ? out : nodes;
}
