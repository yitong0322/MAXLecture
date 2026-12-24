// What happens to the open canvas when documents are opened, created, renamed and deleted from the sidebar.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/web/api/client', () => ({
  api: {
    getLibrary: vi.fn(),
    saveLibrary: vi.fn(),
    listWorkspaces: vi.fn(),
    getWorkspace: vi.fn(),
    createWorkspace: vi.fn(),
    renameWorkspace: vi.fn(),
    deleteWorkspace: vi.fn(),
    deleteFolder: vi.fn(),
    saveSnapshot: vi.fn(),
  },
}));

import { api } from '../../src/web/api/client';
import { firstDocumentTitle } from '../../src/shared/library';
import {
  UnsavedChangesError,
  createAndOpenDocument,
  deleteDocument,
  deleteFolder,
  openDocument,
  renameDocument,
  startSession,
} from '../../src/web/store/documents';
import { receive } from '../../src/web/store/imports';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { createBox, createWorkspace, emptySnapshot } from '../../src/shared/factories';
import type { WorkspaceSnapshot } from '../../src/shared/types';
import { deferred, installFakeLibraryServer, layoutDoc as doc, layoutFolder as folder, libraryShape, type FakeLibraryServer } from '../helpers/fakeLibraryServer';

const canvas = () => useWorkspaceStore.getState();
const openId = () => canvas().snapshot?.workspace.id ?? null;
const lib = () => useLibraryStore.getState();
const prefs = () => useSidebarPrefs.getState();
const note = () => createBox({ type: 'note', workspaceId: openId()! });

let server: FakeLibraryServer;
/** Calls in the order they happened: `save:<id>`, `get:<id>`, `delete:<id>`. */
let calls: string[];

/** a (oldest), F1[b, c], d (newest), all empty canvases. */
function serve(documents = ['a', 'b', 'c', 'd'], layout = [doc('a'), folder('F1', '课', [doc('b'), doc('c')]), doc('d')]) {
  server = installFakeLibraryServer(api, { documents: documents.map((id) => ({ id, title: `文档 ${id}` })), layout });
  calls = [];
  const record = (name: string, mock: unknown) => {
    const fn = vi.mocked(mock as typeof api.getWorkspace);
    const answer = fn.getMockImplementation()!;
    fn.mockImplementation(async (arg: unknown) => {
      calls.push(`${name}:${typeof arg === 'string' ? arg : (arg as WorkspaceSnapshot).workspace.id}`);
      return answer(arg as never);
    });
  };
  record('save', api.saveSnapshot);
  record('get', api.getWorkspace);
  record('delete', api.deleteWorkspace);
}

/** The app as it is after start: the list read from the server, and optionally one document open. */
async function ready(open?: string, ...served: Parameters<typeof serve>) {
  serve(...served);
  await lib().load();
  if (open) await openDocument(open);
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useSidebarPrefs.setState(SIDEBAR_DEFAULTS);
  lib().reset();
  configureWorkspaceStore({ save: (snapshot) => api.saveSnapshot(snapshot), saveDebounceMs: 10_000 });
  canvas().reset();
});

describe('starting the app', () => {
  it('makes a first document when there is none, and opens it', async () => {
    serve([], []);
    await startSession();
    expect(firstDocumentTitle()).toBe('我的第一块画布');
    expect(api.createWorkspace).toHaveBeenCalledWith('我的第一块画布', null);
    expect(canvas().snapshot!.workspace.title).toBe('我的第一块画布');
    expect(libraryShape(lib().nodes)).toBe(openId());
    expect(prefs().lastDocumentId).toBe(openId());
  });

  it('opens the document that was open last time', async () => {
    serve();
    prefs().setLastDocumentId('b');
    await startSession();
    expect(openId()).toBe('b');
    expect(api.createWorkspace).not.toHaveBeenCalled();
  });

  it('opens the most recently changed document when the last one is unknown or gone', async () => {
    serve();
    await startSession();
    expect(openId()).toBe('d');

    canvas().reset();
    lib().reset();
    server.snapshots.get('c')!.workspace.updatedAt = '2026-12-01T00:00:00.000Z'; // inside a folder, and the newest
    prefs().setLastDocumentId('gone');
    await startSession();
    expect(openId()).toBe('c');
    expect(prefs().lastDocumentId).toBe('c');
  });

  it('started twice at the same moment (React runs effects twice in development): still one first document', async () => {
    serve([], []);
    await Promise.all([startSession(), startSession()]);
    expect(api.createWorkspace).toHaveBeenCalledTimes(1);
    expect(server.snapshots.size).toBe(1);
    expect(openId()).toBe([...server.snapshots.keys()][0]);
  });

  it('can be started again after it failed', async () => {
    serve();
    vi.mocked(api.getLibrary).mockRejectedValueOnce(new Error('Failed to fetch'));
    await expect(startSession()).rejects.toThrow('Failed to fetch');
    await startSession();
    expect(openId()).toBe('d');
    expect(lib().status).toBe('ready');
  });

  it('fails when the server cannot be reached, leaving the canvas empty', async () => {
    serve();
    vi.mocked(api.getLibrary).mockRejectedValue(new Error('Failed to fetch'));
    await expect(startSession()).rejects.toThrow('Failed to fetch');
    expect(canvas().snapshot).toBeNull();
  });
});

describe('opening a document', () => {
  it('saves what is unsaved in the current one first', async () => {
    await ready('a');
    canvas().addBox(note());
    expect(canvas().saveStatus).toBe('pending');
    await openDocument('b');
    expect(calls).toEqual(['get:a', 'save:a', 'get:b']);
    expect(server.snapshots.get('a')!.boxes).toHaveLength(1);
    expect(openId()).toBe('b');
    expect(canvas().saveStatus).toBe('idle');
    expect(prefs().lastDocumentId).toBe('b');
  });

  it('does nothing when it is already open', async () => {
    await ready('a');
    canvas().addBox(note());
    await openDocument('a');
    expect(calls).toEqual(['get:a']);
    expect(canvas().snapshot!.boxes).toHaveLength(1);
  });

  it('two quick clicks: the last one wins, whichever answer arrives first', async () => {
    await ready('a');
    const slowB = deferred<void>();
    const answer = vi.mocked(api.getWorkspace).getMockImplementation()!;
    vi.mocked(api.getWorkspace).mockImplementationOnce(async (id) => {
      await slowB.promise;
      return answer(id);
    });
    const first = openDocument('b'); // answer held back
    const second = openDocument('c'); // answers at once
    await second;
    expect(openId()).toBe('c');
    slowB.resolve();
    await first;
    expect(openId()).toBe('c');
    expect(prefs().lastDocumentId).toBe('c');
  });

  it('clicking back on the open document while another is loading keeps the open one', async () => {
    await ready('a');
    const slowB = deferred<void>();
    const answer = vi.mocked(api.getWorkspace).getMockImplementation()!;
    vi.mocked(api.getWorkspace).mockImplementationOnce(async (id) => {
      await slowB.promise;
      return answer(id);
    });
    const first = openDocument('b');
    await openDocument('a');
    slowB.resolve();
    await first;
    expect(openId()).toBe('a');
  });

  it('keeps a change made while the next document was still loading', async () => {
    await ready('a');
    const slowB = deferred<void>();
    const answer = vi.mocked(api.getWorkspace).getMockImplementation()!;
    vi.mocked(api.getWorkspace).mockImplementationOnce(async (id) => {
      await slowB.promise;
      return answer(id);
    });
    const opening = openDocument('b');
    await vi.waitFor(() => expect(api.getWorkspace).toHaveBeenCalledWith('b'));
    canvas().addBox(note()); // still looking at 文档 a
    slowB.resolve();
    await opening;
    expect(openId()).toBe('b');
    expect(server.snapshots.get('a')!.boxes).toHaveLength(1);
  });

  it('when it cannot be opened: says so in the sidebar, keeps the current canvas, tells the caller', async () => {
    await ready('a');
    server.snapshots.delete('b'); // gone on the server, still in our list
    await expect(openDocument('b')).rejects.toThrow();
    expect(openId()).toBe('a');
    expect(lib().error).toContain('打不开');
    expect(libraryShape(lib().nodes)).toBe('a,F1[c],d'); // the list was read again
  });
});

describe('leaving a document whose changes the server did not take', () => {
  /** Document a open with one note that could not be saved: the server refuses every save of a from now on. */
  async function unsaved() {
    await ready('a');
    const accept = vi.mocked(api.saveSnapshot).getMockImplementation()!;
    vi.mocked(api.saveSnapshot).mockImplementation(async (snapshot) => {
      if (snapshot.workspace.id === 'a' && refusing) throw new Error('disk full');
      return accept(snapshot);
    });
    canvas().addBox(note());
    await canvas().flushSave();
    expect(canvas().saveStatus).toBe('error');
  }
  let refusing = true;
  beforeEach(() => {
    refusing = true;
  });

  it('refuses to open another document, keeps the changes on the canvas, and reports no trouble with the list', async () => {
    await unsaved();
    const refusal = await openDocument('b').catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(UnsavedChangesError);
    expect((refusal as UnsavedChangesError).title).toBe('文档 a');
    expect(openId()).toBe('a');
    expect(canvas().snapshot!.boxes).toHaveLength(1);
    expect(lib().error).toBeNull();
    expect(prefs().lastDocumentId).toBe('a');
  });

  it('opens the other document when told to drop the changes', async () => {
    await unsaved();
    await openDocument('b', { discardUnsaved: true });
    expect(openId()).toBe('b');
    expect(server.snapshots.get('a')!.boxes).toHaveLength(0);
  });

  it('tries the save once more before refusing: when it works now, the switch just happens and nothing is lost', async () => {
    await unsaved();
    refusing = false; // the trouble was passing
    await openDocument('b');
    expect(openId()).toBe('b');
    expect(server.snapshots.get('a')!.boxes).toHaveLength(1);
  });

  it('a change made while the next document was loading that cannot be saved stops the switch too', async () => {
    await ready('a');
    const answer = deferred<{ snapshot: WorkspaceSnapshot }>();
    vi.mocked(api.getWorkspace).mockImplementationOnce(() => answer.promise);
    const opening = openDocument('b').catch((e: unknown) => e);
    await Promise.resolve();
    vi.mocked(api.saveSnapshot).mockRejectedValue(new Error('disk full'));
    canvas().addBox(note());
    answer.resolve({ snapshot: structuredClone(server.snapshots.get('b')!) });
    expect(await opening).toBeInstanceOf(UnsavedChangesError);
    expect(openId()).toBe('a');
    expect(canvas().snapshot!.boxes).toHaveLength(1);
  });

  it('new document: nothing is made when the open document cannot be left', async () => {
    await unsaved();
    await expect(createAndOpenDocument(null)).rejects.toBeInstanceOf(UnsavedChangesError);
    expect(api.createWorkspace).not.toHaveBeenCalled();
    expect(openId()).toBe('a');

    const id = await createAndOpenDocument(null, { discardUnsaved: true });
    expect(openId()).toBe(id);
  });

  it('deleting the open document does not stop for changes that go with it anyway', async () => {
    await unsaved();
    await deleteDocument('a');
    expect(openId()).toBe('b');
    expect(server.snapshots.has('a')).toBe(false);
  });

  it('starting again replaces a canvas the server does not know (the local draft shown when it could not be reached)', async () => {
    serve();
    const draft = emptySnapshot(createWorkspace('本地草稿（未保存）'));
    canvas().loadSnapshot(draft);
    canvas().addBox(note());
    await canvas().flushSave(); // the server has no such document: the save fails
    expect(canvas().saveStatus).toBe('error');
    await startSession();
    expect(openId()).toBe('d'); // the most recently changed one
  });
});

describe('creating', () => {
  it('creates in the folder and opens the new document', async () => {
    serve();
    await startSession();
    const id = await createAndOpenDocument('F1');
    expect(openId()).toBe(id);
    expect(canvas().snapshot!.workspace.title).toBe('未命名文档');
    expect(libraryShape(lib().nodes)).toBe(`a,F1[b,c,${id}],d`);
    expect(prefs().lastDocumentId).toBe(id);
  });
});

describe('renaming', () => {
  it('renames the open document in the list and on the canvas, so the next autosave keeps the new name', async () => {
    serve();
    await startSession(); // 文档 d
    const pastBefore = canvas().past.length;
    await renameDocument('d', ' 期末复习 ');
    expect(api.renameWorkspace).toHaveBeenCalledWith('d', '期末复习');
    expect(canvas().snapshot!.workspace.title).toBe('期末复习');
    expect(canvas().past.length).toBe(pastBefore); // not an undo step
    await canvas().flushSave();
    expect(server.snapshots.get('d')!.workspace.title).toBe('期末复习');
  });

  it('renames another document without touching the open canvas', async () => {
    serve();
    await startSession();
    await renameDocument('a', '导论');
    expect(server.snapshots.get('a')!.workspace.title).toBe('导论');
    expect(canvas().snapshot!.workspace.title).toBe('文档 d');
    expect(canvas().saveStatus).toBe('idle');
  });

  it('ignores an empty name', async () => {
    serve();
    await startSession();
    await renameDocument('d', '   ');
    expect(api.renameWorkspace).not.toHaveBeenCalled();
    expect(canvas().snapshot!.workspace.title).toBe('文档 d');
  });

  it('when it fails, the open canvas gets its old name back', async () => {
    serve();
    await startSession();
    vi.mocked(api.renameWorkspace).mockRejectedValueOnce(new Error('boom'));
    await expect(renameDocument('d', '期末复习')).rejects.toThrow('boom');
    expect(canvas().snapshot!.workspace.title).toBe('文档 d');
    expect(lib().error).toContain('boom');
  });
});

describe('deleting', () => {
  it('the open document, with unsaved changes: saves, moves to the next document, then deletes — no save error', async () => {
    await ready('b');
    canvas().addBox(note());
    await deleteDocument('b');
    expect(calls).toEqual(['get:b', 'save:b', 'get:c', 'delete:b']);
    expect(openId()).toBe('c'); // the one after it in the list
    expect(canvas().saveStatus).toBe('idle');
    expect(canvas().saveError).toBeNull();
    expect(libraryShape(lib().nodes)).toBe('a,F1[c],d');
    expect(prefs().lastDocumentId).toBe('c');
  });

  it('the open document while a save is on its way: waits for it', async () => {
    await ready('b');
    const slowSave = deferred<void>();
    const answer = vi.mocked(api.saveSnapshot).getMockImplementation()!;
    vi.mocked(api.saveSnapshot).mockImplementationOnce(async (s) => {
      await slowSave.promise;
      return answer(s);
    });
    canvas().addBox(note());
    const flushing = canvas().flushSave(); // a save is now in flight
    const deleting = deleteDocument('b');
    await Promise.resolve();
    expect(calls).not.toContain('delete:b');
    slowSave.resolve();
    await flushing;
    await deleting;
    expect(calls.indexOf('save:b')).toBeLessThan(calls.indexOf('delete:b'));
    expect(canvas().saveStatus).not.toBe('error');
    expect(openId()).toBe('c');
  });

  it('the last document in the list: opens the one before it', async () => {
    await ready('d');
    await deleteDocument('d');
    expect(openId()).toBe('c');
  });

  it('the only document: the canvas is empty afterwards', async () => {
    serve(['a'], [doc('a')]);
    await startSession();
    canvas().addBox(note());
    await deleteDocument('a');
    expect(canvas().snapshot).toBeNull();
    expect(canvas().saveStatus).toBe('idle');
    expect(lib().nodes).toEqual([]);
    expect(prefs().lastDocumentId).toBeNull();
    expect(api.createWorkspace).not.toHaveBeenCalled(); // no document is made behind the user's back
  });

  it('another document: the open canvas stays as it is, unsaved changes included', async () => {
    await ready('a');
    canvas().addBox(note());
    await deleteDocument('c');
    expect(openId()).toBe('a');
    expect(canvas().snapshot!.boxes).toHaveLength(1);
    expect(canvas().saveStatus).toBe('pending');
    expect(calls).toEqual(['get:a', 'delete:c']);
  });

  it('when it fails: the document stays in the list and the caller is told', async () => {
    await ready('a');
    vi.mocked(api.deleteWorkspace).mockRejectedValueOnce(new Error('boom'));
    await expect(deleteDocument('c')).rejects.toThrow('boom');
    expect(libraryShape(lib().nodes)).toBe('a,F1[b,c],d');
    expect(lib().error).toContain('boom');
  });

  it('a folder holding the open document: moves to the nearest document outside it first', async () => {
    await ready('c');
    await deleteFolder('F1');
    expect(openId()).toBe('d'); // the first document after the folder
    expect(libraryShape(lib().nodes)).toBe('a,d');
    expect([...server.snapshots.keys()]).toEqual(['a', 'd']);
    expect(canvas().saveStatus).toBe('idle');
  });

  it('a folder holding every document: the canvas is empty afterwards', async () => {
    await ready('b', ['a', 'b'], [folder('F1', '课', [doc('a'), folder('F2', '作业', [doc('b')])])]);
    await deleteFolder('F1');
    expect(canvas().snapshot).toBeNull();
    expect(lib().nodes).toEqual([]);
    expect(prefs().lastDocumentId).toBeNull();
  });

  it('a folder that does not hold the open document: the canvas stays', async () => {
    await ready('a');
    await deleteFolder('F1');
    expect(openId()).toBe('a');
    expect(calls).toEqual(['get:a']);
  });
});

describe('the canvas store', () => {
  it('setWorkspaceTitle changes the title without an undo step, and saves it without saying 「未保存」 (the library has it)', async () => {
    await ready('a');
    canvas().setWorkspaceTitle('新名字');
    expect(canvas().snapshot!.workspace.title).toBe('新名字');
    expect(canvas().past).toHaveLength(0);
    expect(canvas().saveStatus).not.toBe('pending');
    await canvas().flushSave();
    expect(vi.mocked(api.saveSnapshot).mock.calls.at(-1)![0].workspace.title).toBe('新名字');
  });

  it('undo does not bring an old title back', async () => {
    await ready('a');
    canvas().addBox(note());
    canvas().setWorkspaceTitle('新名字');
    canvas().undo();
    expect(canvas().snapshot!.boxes).toHaveLength(0);
    expect(canvas().snapshot!.workspace.title).toBe('新名字');
  });

  it('what an import made for a document while it was being read goes into it once it is shown, and into no other', async () => {
    await ready('a');
    const answer = deferred<{ snapshot: WorkspaceSnapshot }>();
    vi.mocked(api.getWorkspace).mockImplementationOnce(() => answer.promise);
    const opening = openDocument('b');
    await vi.waitFor(() => expect(api.getWorkspace).toHaveBeenCalledWith('b'));
    const card = createBox({ type: 'fold', workspaceId: 'b', id: 'box_made', payload: { title: '新卡片', status: 'pending' } });
    receive({ type: 'made', workspaceId: 'b', jobId: 'job_1', made: { type: 'skeleton_ready', treeNodes: [], boxes: [card], edges: [] } });
    receive({ type: 'made', workspaceId: 'b', jobId: 'job_1', made: { type: 'card_written', boxId: 'box_made', writing: { status: 'ready' } } });
    expect(canvas().snapshot!.boxes).toEqual([]); // 'a' is still shown
    answer.resolve({ snapshot: structuredClone(server.snapshots.get('b')!) });
    await opening;
    expect(openId()).toBe('b');
    expect(canvas().snapshot!.boxes).toMatchObject([{ id: 'box_made', payload: { status: 'ready' } }]);
    expect(canvas().canUndo()).toBe(false);
  });
});
