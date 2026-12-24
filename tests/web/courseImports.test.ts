// A course open while an import fills some of its lectures (the local service writes into them meanwhile): the course
// does not save those lectures, its copy of them being from before; when such an import is over the course is read
// again, with what was changed in the lecture meanwhile put on what was read. Files dropped on it become its lectures.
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
    getTrash: vi.fn(),
    restoreFromTrash: vi.fn(),
    emptyTrash: vi.fn(),
    importFolder: vi.fn(),
    uploadSource: vi.fn(),
    importFile: vi.fn(),
  },
}));

import { api } from '../../src/web/api/client';
import { renameSection } from '../../src/shared/framework';
import type { ImportBatch, ImportJob, ImportJobState } from '../../src/shared/imports';
import type { WorkspaceSnapshot } from '../../src/shared/types';
import { saveOpen } from '../../src/web/store/courseSave';
import { useCourse } from '../../src/web/store/courseState';
import { openCourse, openDocument, openOrSay, UnsavedChangesError } from '../../src/web/store/documents';
import { importPicked, receive, useImports } from '../../src/web/store/imports';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { lectureOf } from '../helpers/course';
import { installFakeCourseServer } from '../helpers/fakeCourseServer';
import { installFakeLibraryServer, layoutDoc as doc, layoutFolder as folder, type FakeLibraryServer } from '../helpers/fakeLibraryServer';
import { nodeId } from '../helpers/lecture';

const one = lectureOf('ws_1', { title: '第一讲', tree: [{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'b', pages: [3, 3] }] }, { title: 'B', pages: [4, 5] }] });
const two = lectureOf('ws_2', { title: '第二讲', tree: [{ title: 'C', kids: [{ title: 'c', pages: [1, 4] }] }, { title: 'D', pages: [5, 6] }] });

let library: FakeLibraryServer;
const store = () => useWorkspaceStore.getState();
const step = (fn: (s: WorkspaceSnapshot) => WorkspaceSnapshot) => store().change(fn);
const titles = (s: WorkspaceSnapshot | undefined) => s!.treeNodes.map((n) => n.title);
const saved = () => vi.mocked(api.saveCourse).mock.calls.map(([, body]) => body.documents.map((d) => d.workspace.id).sort());
const reads = () => vi.mocked(api.getCourse).mock.calls.length;

/** The local service says how the import into these documents is getting on. */
function importing(states: Record<string, ImportJobState>, filled = 0) {
  const jobs = Object.entries(states).map(
    ([workspaceId, state]): ImportJob => ({
      id: `job_${workspaceId}`,
      workspaceId,
      name: `${workspaceId}.pdf`,
      sourceId: `src_${workspaceId}`,
      state,
      steps: { read: 'done', scan: 'waiting', tree: 'done', fill: state === 'running' ? 'running' : 'done', hard: 'waiting', links: 'waiting' },
      filled,
      total: 4,
      failed: 0,
      error: null,
    }),
  );
  const batch: ImportBatch = { id: 'imp_1', kind: 'folder', name: '机器学习', createdAt: '', skipped: [], jobs };
  receive({ type: 'hello', batches: [batch] });
}

beforeEach(async () => {
  vi.clearAllMocks();
  library = installFakeLibraryServer(api, {
    documents: [{ id: 'ws_1', title: '第一讲' }, { id: 'ws_2', title: '第二讲' }, { id: 'ws_x', title: '别的' }],
    layout: [folder('fld_ml', '机器学习', [doc('ws_1'), doc('ws_2')]), doc('ws_x')],
  });
  library.snapshots.set('ws_1', structuredClone(one));
  library.snapshots.set('ws_2', structuredClone(two));
  installFakeCourseServer(api, library);
  configureWorkspaceStore({ save: saveOpen, saveDebounceMs: 10_000 });
  store().reset();
  useCourse.setState({ open: null, suggestions: [] });
  useImports.setState({ batches: [], sending: [] });
  useLibraryStore.getState().reset();
  await useLibraryStore.getState().load();
});

describe('a lecture of the open course that an import is filling', () => {
  it('is not saved by the course while the import runs or waits; the other lectures are', async () => {
    await openCourse('fld_ml');
    importing({ ws_1: 'running' });
    step((s) => renameSection(s, nodeId('a'), '角点'));
    step((s) => renameSection(s, nodeId('c'), '边'));
    await store().flushSave();
    expect(saved()).toEqual([['ws_2']]);
    expect(titles(library.snapshots.get('ws_1'))).toContain('a');
    // waiting for its turn is the same
    importing({ ws_1: 'done', ws_2: 'waiting' });
    await waitFor(() => expect(reads()).toBe(2));
    step((s) => renameSection(s, nodeId('D'), '第四节'));
    await store().flushSave();
    expect(titles(library.snapshots.get('ws_2'))).not.toContain('第四节');
  });

  it('when its import is over, the course is read again once: what the import wrote is there, and what was changed in the lecture meanwhile is kept and saved', async () => {
    await openCourse('fld_ml');
    importing({ ws_1: 'running' });
    step((s) => renameSection(s, nodeId('a'), '角点'));
    await store().flushSave();
    // meanwhile the import writes into the lecture: a section of its own
    const written = library.snapshots.get('ws_1')!;
    library.snapshots.set('ws_1', { ...written, treeNodes: [...written.treeNodes, { id: 'n_new', workspaceId: 'ws_1', parentId: null, title: '导入写的一节', order: 9 }] });
    // card after card: nothing is read again
    importing({ ws_1: 'running' }, 1);
    importing({ ws_1: 'running' }, 2);
    expect(reads()).toBe(1);
    importing({ ws_1: 'done' }, 4);
    await waitFor(() => expect(titles(store().snapshot!)).toContain('导入写的一节'));
    expect(reads()).toBe(2);
    expect(titles(store().snapshot!)).toContain('角点');
    await store().flushSave();
    expect(titles(library.snapshots.get('ws_1'))).toEqual(expect.arrayContaining(['角点', '导入写的一节']));
    expect(titles(library.snapshots.get('ws_1'))).not.toContain('a');
  });

  it('one the server would not save, an import having started in it, waits for that import too', async () => {
    await openCourse('fld_ml');
    vi.mocked(api.saveCourse).mockImplementationOnce(async () => ({ workspaces: [], heldBack: ['ws_1'] }));
    step((s) => renameSection(s, nodeId('a'), '角点'));
    await store().flushSave();
    expect(titles(library.snapshots.get('ws_1'))).toContain('a');
    importing({ ws_1: 'running' });
    importing({ ws_1: 'done' });
    await waitFor(() => expect(reads()).toBe(2));
    await store().flushSave();
    expect(titles(library.snapshots.get('ws_1'))).toContain('角点');
  });
});

describe('what is held back for an import', () => {
  const edited = async () => {
    await openCourse('fld_ml');
    importing({ ws_1: 'running' });
    step((s) => renameSection(s, nodeId('a'), '角点'));
    await store().flushSave();
  };

  it('is said not to be saved until it is', async () => {
    await edited();
    expect(store().saveStatus).toBe('pending');
    importing({ ws_1: 'done' });
    await waitFor(() => expect(reads()).toBe(2));
    await waitFor(() => expect(titles(store().snapshot!)).toContain('角点'));
    await store().flushSave();
    expect(store().saveStatus).toBe('saved');
  });

  it('is not left without a question; nothing is asked when only other lectures were changed', async () => {
    await edited();
    await expect(openDocument('ws_x')).rejects.toBeInstanceOf(UnsavedChangesError);
    expect(store().snapshot!.workspace.id).toBe('crs_fld_ml');
    // where no question can be asked the list says it
    await expect(openOrSay('ws_1')).rejects.toBeInstanceOf(UnsavedChangesError);
    expect(useLibraryStore.getState().error).toContain('第一讲');
    await openDocument('ws_x', { discardUnsaved: true });
    await openCourse('fld_ml');
    step((s) => renameSection(s, nodeId('c'), '边'));
    await openDocument('ws_x');
    expect(store().snapshot!.workspace.id).toBe('ws_x');
  });

  it('takes along a section carried into another lecture: that lecture waits too, so it is never in neither nor in both', async () => {
    await openCourse('fld_ml');
    importing({ ws_1: 'running' });
    step((s) => ({ ...s, treeNodes: s.treeNodes.map((n) => (n.id === nodeId('c') ? { ...n, parentId: nodeId('A') } : n)) }));
    await store().flushSave();
    expect(saved()).toEqual([]);
    importing({ ws_1: 'done' });
    await waitFor(() => expect(reads()).toBe(2));
    await waitFor(() => expect(store().saveStatus).toBe('pending'));
    await store().flushSave();
    expect(titles(library.snapshots.get('ws_1'))).toContain('c');
    expect(titles(library.snapshots.get('ws_2'))).not.toContain('c');
  });
});

describe('the course while it is read again', () => {
  const written = (title: string) => {
    const was = library.snapshots.get('ws_1')!;
    library.snapshots.set('ws_1', { ...was, treeNodes: [...was.treeNodes, { id: `n_${title}`, workspaceId: 'ws_1', parentId: null, title, order: 9 }] });
  };

  it('keeps what is changed meanwhile', async () => {
    await openCourse('fld_ml');
    importing({ ws_1: 'running' });
    const read = vi.mocked(api.getCourse).getMockImplementation()!;
    vi.mocked(api.getCourse).mockImplementationOnce(async (id) => {
      const parts = await read(id);
      step((s) => renameSection(s, nodeId('c'), '边'));
      return parts;
    });
    written('新的');
    importing({ ws_1: 'done' });
    await waitFor(() => expect(titles(store().snapshot!)).toContain('新的'));
    expect(titles(store().snapshot!)).toContain('边');
    await store().flushSave();
    expect(titles(library.snapshots.get('ws_2'))).toContain('边');
  });

  it('keeps an answer of 问 AI that comes while it is read again', async () => {
    await openCourse('fld_ml');
    const parts = await api.getCourse('fld_ml');
    vi.mocked(api.getCourse).mockImplementationOnce(async () => {
      step((x) => ({ ...x, asked: [{ id: 'ask', question: '?', scope: { documentIds: ['ws_1'], sectionId: null }, answer: { excerpts: [], said: [], outside: ['x'] }, createdAt: '' }] }));
      return parts;
    });
    await openCourse('fld_ml', { again: true, discardUnsaved: true });
    expect(store().snapshot!.asked).toHaveLength(1);
    await store().flushSave();
    expect(saved().at(-1)).toEqual(['crs_fld_ml']);
  });

  it('is read once more when an import ended while its lecture was being read', async () => {
    const read = vi.mocked(api.getCourse).getMockImplementation()!;
    importing({ ws_1: 'running' });
    vi.mocked(api.getCourse).mockImplementationOnce(async (id) => {
      const parts = await read(id);
      written('最后写的');
      importing({ ws_1: 'done' });
      return parts;
    });
    await openCourse('fld_ml');
    expect(titles(store().snapshot!)).toContain('最后写的');
    expect(reads()).toBe(2);
  });

  it('is read again when an import is heard of only once it is over', async () => {
    await openCourse('fld_ml');
    written('断线时写的');
    importing({ ws_1: 'done' });
    await waitFor(() => expect(titles(store().snapshot!)).toContain('断线时写的'));
    expect(reads()).toBe(2);
  });
});

describe('files dropped on an open course', () => {
  it('become lectures of it: a folder a folder inside it, files a lecture each; none is put into the course itself', async () => {
    vi.mocked(api.importFolder).mockImplementation(async (plan) => ({
      batch: { id: plan.id, kind: 'folder', name: plan.name, createdAt: '', skipped: [], jobs: [] },
      library: library.library(),
      placed: [],
    }));
    await openCourse('fld_ml');
    const file = (name: string) => new File(['# x'], name, { type: 'text/markdown' });
    await importPicked({ files: [file('Notes.md')], folders: [{ name: 'Week 5', files: [{ path: 'Part 1.md', file: file('Part 1.md') }] }] });
    const plans = vi.mocked(api.importFolder).mock.calls.map(([plan]) => [plan.name, plan.asFolder, plan.parentFolderId]);
    expect(plans).toEqual([
      ['Week 5', true, 'fld_ml'],
      ['Notes.md', false, 'fld_ml'],
    ]);
    expect(api.uploadSource).not.toHaveBeenCalled();
  });
});
