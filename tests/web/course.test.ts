// A folder opened as a course: one snapshot of all its lectures on the canvas, saved into the lectures it changed, undone
// step by step even where a step changed two lectures, and in step with the sidebar.
import { waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/web/api/client', () => ({
  ApiClientError: class extends Error {},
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
    getCourse: vi.fn(),
    saveCourse: vi.fn(),
    suggestLinks: vi.fn(),
    answerFarLink: vi.fn(),
    getFarLinks: vi.fn(),
    askStream: vi.fn(),
    getTrash: vi.fn(),
    restoreFromTrash: vi.fn(),
    emptyTrash: vi.fn(),
  },
}));

import { api } from '../../src/web/api/client';
import type { AskRecord } from '../../src/shared/ask';
import { courseWorkspaceId } from '../../src/shared/course';
import { moveCard, moveSection, renameSection, spotAt } from '../../src/shared/framework';
import { findNode } from '../../src/shared/library';
import type { WorkspaceSnapshot } from '../../src/shared/types';
import { createEdge } from '../../src/shared/factories';
import { askAi, pinRecord } from '../../src/web/store/askAi';
import { awayTags, goAway, useAway } from '../../src/web/store/away';
import { useBranches } from '../../src/web/store/branches';
import { saveOpen } from '../../src/web/store/courseSave';
import { useCourse } from '../../src/web/store/courseState';
import { deleteDocument, deleteFolder, lectureToRead, openCourse, openDocument } from '../../src/web/store/documents';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { lectureOf } from '../helpers/course';
import { installFakeCourseServer, type FakeCourseServer } from '../helpers/fakeCourseServer';
import { installFakeLibraryServer, layoutDoc as doc, layoutFolder as folder, libraryShape, type FakeLibraryServer } from '../helpers/fakeLibraryServer';
import { cardId, nodeId, shape } from '../helpers/lecture';

const one = lectureOf('ws_1', { title: '第一讲', tree: [{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'b', pages: [3, 3] }] }, { title: 'B', pages: [4, 5] }] });
const two = lectureOf('ws_2', { title: '第二讲', tree: [{ title: 'C', kids: [{ title: 'c', pages: [1, 4] }, { title: 'mine', mine: [] }] }, { title: 'D', pages: [5, 6] }] });
const COURSE = courseWorkspaceId('fld_ml');
const START = '第一讲(A(a b) B) 第二讲(C(c mine) D)';

let library: FakeLibraryServer;
let course: FakeCourseServer;
const store = () => useWorkspaceStore.getState();
const snapshot = () => store().snapshot!;
const now = () => shape(snapshot());
const box = (id: string) => snapshot().boxes.find((b) => b.id === id)!;
const step = (fn: (s: WorkspaceSnapshot) => WorkspaceSnapshot) => store().change(fn);
const spot = (side: 'in' | 'before' | 'after', id: string) => spotAt(snapshot(), { side, id })!;
const saves = () => vi.mocked(api.saveCourse).mock.calls.map(([folderId, body]) => ({ folderId, documents: body.documents.map((d) => d.workspace.id).sort(), links: body.links?.map((e) => e.id) }));
const titleInSidebar = (id: string) => (findNode(useLibraryStore.getState().nodes, id)?.node as { title: string }).title;
const sidebar = () => libraryShape(useLibraryStore.getState().nodes);

beforeEach(async () => {
  vi.clearAllMocks();
  library = installFakeLibraryServer(api, {
    documents: [{ id: 'ws_1', title: '第一讲' }, { id: 'ws_2', title: '第二讲' }, { id: 'ws_x', title: '别的' }],
    layout: [folder('fld_ml', '机器学习', [doc('ws_1'), doc('ws_2')]), doc('ws_x')],
  });
  library.snapshots.set('ws_1', structuredClone(one));
  library.snapshots.set('ws_2', structuredClone(two));
  course = installFakeCourseServer(api, library);
  configureWorkspaceStore({ save: saveOpen, saveDebounceMs: 10_000 });
  store().reset();
  useCourse.setState({ open: null, suggestions: [] });
  useLibraryStore.getState().reset();
  await useLibraryStore.getState().load();
});

describe('a folder opened as a course', () => {
  it('is all its lectures in one tree, until a document is opened', async () => {
    await openCourse('fld_ml');
    expect(snapshot().workspace).toMatchObject({ id: COURSE, title: '机器学习', view: 'tree' });
    expect(now()).toBe(START);
    expect(useCourse.getState().open?.course.folderId).toBe('fld_ml');
    expect(useBranches.getState()).toEqual({ forId: COURSE, shut: [nodeId('A'), nodeId('C')] }); // folded down to the chapters
    await openDocument('ws_x');
    expect(snapshot().workspace.id).toBe('ws_x');
    expect(useCourse.getState().open).toBeNull();
  });

  it('saves a change into the lecture it was made in, and nothing else', async () => {
    await openCourse('fld_ml');
    step((s) => renameSection(s, nodeId('a'), '角点'));
    await store().flushSave();
    expect(saves()).toEqual([{ folderId: 'fld_ml', documents: ['ws_1'], links: undefined }]);
    expect(vi.mocked(api.saveCourse).mock.calls[0][1].among.sort()).toEqual([COURSE, 'ws_1', 'ws_2']);
    expect(library.snapshots.get('ws_1')!.treeNodes.find((n) => n.id === nodeId('a'))!.title).toBe('角点');
    expect(api.saveSnapshot).not.toHaveBeenCalled();
    await store().flushSave();
    expect(saves()).toHaveLength(1);
  });

  it('a card of the user’s own goes to another lecture in one step, and back in one', async () => {
    await openCourse('fld_ml');
    step((s) => moveCard(s, cardId('mine'), spotAt(s, { side: 'in', id: nodeId('B') })!));
    expect(box(cardId('mine')).workspaceId).toBe('ws_1');
    await store().flushSave();
    expect(saves()).toEqual([{ folderId: 'fld_ml', documents: ['ws_1', 'ws_2'], links: undefined }]);
    expect(library.snapshots.get('ws_1')!.boxes.map((b) => b.id)).toContain(cardId('mine'));
    store().undo();
    expect(now()).toBe(START);
    expect(box(cardId('mine')).workspaceId).toBe('ws_2');
    await store().flushSave();
    expect(library.snapshots.get('ws_2')!.boxes.map((b) => b.id)).toContain(cardId('mine'));
    expect(library.snapshots.get('ws_1')!.boxes.map((b) => b.id)).not.toContain(cardId('mine'));
  });

  it('a section of the course’s own is kept by the course', async () => {
    await openCourse('fld_ml');
    step((s) => ({ ...s, treeNodes: [...s.treeNodes, { id: 'n_key', workspaceId: COURSE, parentId: null, title: '期末重点', order: 2 }] }));
    await store().flushSave();
    expect(course.courses.get(COURSE)!.treeNodes.map((n) => n.title)).toEqual(['期末重点']);
    await openDocument('ws_x');
    await openCourse('fld_ml');
    expect(now()).toBe(`${START} 期末重点∅`);
  });
});

describe('a question asked in a course', () => {
  const EXCERPT = { documentId: 'ws_2', lecture: 2, sourceId: 'src ws_2', page: 5, text: '第 5 页的原文' };
  const answered = () =>
    vi.mocked(api.askStream).mockImplementation(async (_body, onEvent) => {
      onEvent({ type: 'excerpts', excerpts: [EXCERPT] });
      onEvent({ type: 'done', text: 'D 是最后一章。[1]' });
    });

  it('is kept by the course, also after it is opened again; the lectures keep theirs', async () => {
    const theirs: AskRecord[] = [{ id: 'l', question: '单讲里问的', scope: { documentIds: ['ws_1'], sectionId: null }, answer: { excerpts: [], said: [], outside: ['x'] }, createdAt: '' }];
    library.snapshots.get('ws_1')!.asked = theirs;
    answered();
    await openCourse('fld_ml');
    expect(snapshot().asked).toBeUndefined();
    askAi('最后讲什么？');
    await waitFor(() => expect(snapshot().asked).toHaveLength(1));
    await store().flushSave();
    expect(saves()).toEqual([{ folderId: 'fld_ml', documents: [COURSE], links: undefined }]);
    expect(course.courses.get(COURSE)!.asked).toMatchObject([{ question: '最后讲什么？', scope: { documentIds: ['ws_1', 'ws_2'], lectures: ['ws_1', 'ws_2'] } }]);
    step((s) => renameSection(s, nodeId('a'), '角点'));
    await store().flushSave();
    expect(vi.mocked(api.saveCourse).mock.calls.at(-1)![1].documents.map((d) => [d.workspace.id, 'asked' in d])).toEqual([['ws_1', false]]);
    await openDocument('ws_x');
    await openCourse('fld_ml');
    expect(snapshot().asked).toHaveLength(1);
  });

  it('pinned, is a card of the lecture its page is in; undone, it is gone and the record stays', async () => {
    answered();
    await openCourse('fld_ml');
    askAi('最后讲什么？');
    await waitFor(() => expect(snapshot().asked).toHaveLength(1));
    pinRecord(snapshot().asked![0].id);
    expect(snapshot().boxes.at(-1)).toMatchObject({ type: 'qa', workspaceId: 'ws_2', homeId: null, page: { sourceId: 'src ws_2', page: 5 } });
    await store().flushSave();
    expect(library.snapshots.get('ws_2')!.boxes.map((b) => b.type)).toContain('qa');
    expect(course.courses.get(COURSE)!.boxes).toEqual([]);
    store().undo();
    expect(snapshot().boxes.some((b) => b.type === 'qa')).toBe(false);
    expect(snapshot().asked).toHaveLength(1);
  });

  it('an answer to a question of one lecture waits for that lecture, not for the course it is in', async () => {
    let finish = () => {};
    vi.mocked(api.askStream).mockImplementation(async (_body, onEvent) => {
      await new Promise<void>((resolve) => (finish = resolve));
      onEvent({ type: 'excerpts', excerpts: [EXCERPT] });
      onEvent({ type: 'done', text: 'D 是最后一章。[1]' });
    });
    await openDocument('ws_2');
    askAi('最后讲什么？');
    await waitFor(() => expect(api.askStream).toHaveBeenCalled());
    await openCourse('fld_ml');
    finish();
    await new Promise((r) => setTimeout(r));
    expect(snapshot().asked).toBeUndefined();
    await openDocument('ws_2');
    await waitFor(() => expect(snapshot().asked).toHaveLength(1));
  });
});

describe('a lecture opened alone, linked to others', () => {
  const across = (id: string, from: string, to: string) => createEdge({ id, workspaceId: COURSE, sourceBoxId: cardId(from), targetBoxId: cardId(to), relationType: 'example' });
  const link = async (...edges: ReturnType<typeof across>[]) => {
    await openCourse('fld_ml');
    step((s) => ({ ...s, edges: [...s.edges, ...edges] }));
    await saveOpen(snapshot());
  };

  it('knows where each of its links to another lecture goes: which lecture, and which card', async () => {
    await link(across('a-c', 'a', 'c'), across('d-b', 'D', 'b'));
    await openDocument('ws_1');
    await waitFor(() => expect(useAway.getState().forId).toBe('ws_1'));
    expect(awayTags(useAway.getState().links).get(cardId('a'))).toEqual([expect.objectContaining({ id: 'a-c', way: 'to', title: '第 2 讲 · c', cardId: cardId('c'), away: 'ws_2' })]);
    expect(awayTags(useAway.getState().links).get(cardId('b'))).toEqual([expect.objectContaining({ id: 'd-b', way: 'from', title: '第 2 讲 · D', away: 'ws_2' })]);
  });

  it('going along one opens the other lecture at that card', async () => {
    await link(across('a-c', 'a', 'c'));
    await openDocument('ws_1');
    await goAway('ws_2', cardId('c'));
    expect(snapshot().workspace.id).toBe('ws_2');
    expect(store().ui.goTo).toMatchObject({ kind: 'box', id: cardId('c') });
    await waitFor(() => expect(useAway.getState().forId).toBe('ws_2'));
  });

  it('a course knows none: its links are drawn as lines', async () => {
    await link(across('a-c', 'a', 'c'));
    await openDocument('ws_1');
    await waitFor(() => expect(useAway.getState().forId).toBe('ws_1'));
    await openCourse('fld_ml');
    expect(useAway.getState()).toEqual({ forId: null, links: [] });
  });
});

describe('what of a course can be read', () => {
  it('a section or a card is in a lecture whose pages can be read; so is a lecture itself', async () => {
    await openCourse('fld_ml');
    expect(lectureToRead(nodeId('c'))).toBe('ws_2');
    expect(lectureToRead(cardId('c'))).toBe('ws_2');
    expect(lectureToRead('ws_1')).toBe('ws_1');
  });

  it('a section of the course’s own has no pages to read', async () => {
    await openCourse('fld_ml');
    step((s) => ({ ...s, treeNodes: [...s.treeNodes, { id: 'n_key', workspaceId: COURSE, parentId: null, title: '期末重点', order: 2 }] }));
    expect(lectureToRead('n_key')).toBeNull();
  });
});

describe('the lectures of the course and the sidebar', () => {
  it('a lecture renamed in the course is renamed in the sidebar, and back with ⌘Z', async () => {
    await openCourse('fld_ml');
    step((s) => renameSection(s, 'ws_2', '第二讲 · 滤波'));
    expect(titleInSidebar('ws_2')).toBe('第二讲 · 滤波');
    await store().flushSave();
    expect(library.snapshots.get('ws_2')!.workspace.title).toBe('第二讲 · 滤波');
    store().undo();
    expect(titleInSidebar('ws_2')).toBe('第二讲');
  });

  it('carrying a lecture is carrying it in the sidebar, and back with ⌘Z', async () => {
    await openCourse('fld_ml');
    step((s) => moveSection(s, 'ws_2', spot('before', 'ws_1')));
    expect(sidebar()).toBe('fld_ml[ws_2,ws_1],ws_x');
    await useLibraryStore.getState().settled();
    expect(library.shape()).toBe('fld_ml[ws_2,ws_1],ws_x');
    store().undo();
    expect(sidebar()).toBe('fld_ml[ws_1,ws_2],ws_x');
  });

  it('what is renamed or carried in the sidebar is so in the course; ⌘Z does not take it back', async () => {
    await openCourse('fld_ml');
    step((s) => renameSection(s, nodeId('a'), '角点'));
    useLibraryStore.getState().move('ws_2', { parentId: 'fld_ml', index: 0 });
    await useLibraryStore.getState().renameDocument('ws_1', '导论');
    expect(now()).toBe('第二讲(C(c mine) D) 导论(A(角点 b) B)');
    store().undo();
    expect(now()).toBe('第二讲(C(c mine) D) 导论(A(a b) B)');
  });

  it('a lecture put in the trash leaves the course; put back, it comes back into it', async () => {
    await openCourse('fld_ml');
    await deleteDocument('ws_2');
    await waitFor(() => expect(now()).toBe('第一讲(A(a b) B)'));
    expect(snapshot().workspace.id).toBe(COURSE);
    const [item] = await useLibraryStore.getState().loadTrash();
    await useLibraryStore.getState().restoreFromTrash(item.id);
    await waitFor(() => expect(now()).toBe(START));
    expect(snapshot().workspace.id).toBe(COURSE);
  });

  it('a course whose folder is put in the trash is left for a document that stays; put back, it opens as it was', async () => {
    await openCourse('fld_ml');
    step((s) => renameSection(s, nodeId('a'), '角点'));
    await deleteFolder('fld_ml');
    expect(snapshot().workspace.id).toBe('ws_x');
    expect(sidebar()).toBe('ws_x');
    const [item] = await useLibraryStore.getState().loadTrash();
    await useLibraryStore.getState().restoreFromTrash(item.id);
    await openCourse('fld_ml');
    expect(now()).toBe('第一讲(A(角点 b) B) 第二讲(C(c mine) D)');
  });

  it('a document that comes into the folder comes into the course; one that goes, goes', async () => {
    await openCourse('fld_ml');
    await useLibraryStore.getState().createDocument('fld_ml', '第三讲');
    await waitFor(() => expect(now()).toBe(`${START} 第三讲∅`));
    useLibraryStore.getState().move('ws_1', { parentId: null, index: 0 });
    await waitFor(() => expect(now()).toBe('第二讲(C(c mine) D) 第三讲∅'));
    expect(snapshot().workspace.id).toBe(COURSE);
  });
});
