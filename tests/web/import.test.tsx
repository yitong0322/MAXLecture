// Bringing files, folders and web pages in: the panel, the cards that show how the imports are getting on, and files
// and folders dragged in from outside. The local service runs the imports (src/server/imports); here its answers and
// its events are played by hand, through store/imports `receive`.
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('../../src/web/api/client', () => {
  class ApiClientError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) {
      super(message);
      this.name = 'ApiClientError';
    }
  }
  return {
    ApiClientError,
    api: {
      listWorkspaces: vi.fn(),
      createWorkspace: vi.fn(),
      getWorkspace: vi.fn(),
      saveSnapshot: vi.fn(async () => ({})),
      uploadSource: vi.fn(),
      addSourceUrl: vi.fn(),
      sourceRawUrl: vi.fn((id: string) => `/api/sources/${id}/raw`),
      importFile: vi.fn(),
      importFolder: vi.fn(),
      retryImport: vi.fn(),
      dismissImport: vi.fn(async () => undefined),
      importEvents: vi.fn(() => new Promise(() => {})),
      renameWorkspace: vi.fn(async (id: string, title: string) => ({ workspace: { id, title, updatedAt: '' } })),
    },
  };
});

import { api, ApiClientError } from '../../src/web/api/client';
import { FileDrop } from '../../src/web/components/panels/FileDrop';
import { ImportProgress } from '../../src/web/components/panels/ImportProgress';
import { UploadDropzone } from '../../src/web/components/panels/UploadDropzone';
import { receive, useImports } from '../../src/web/store/imports';
import { isIngestRunning, useIngestActivity } from '../../src/web/store/ingestActivity';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { createBox, createEdge, createWorkspace, emptySnapshot } from '../../src/shared/factories';
import { renameCard } from '../../src/shared/framework';
import type { ImportBatch, ImportJob, ImportMade, ImportStepId, ImportStepState } from '../../src/shared/imports';
import { setLanguage } from '../../src/shared/i18n';
import type { CanvasBox, LibraryNode } from '../../src/shared/types';
import { makeSampleSnapshot, SAMPLE_IDS } from '../helpers';

const store = () => useWorkspaceStore.getState();
const boxById = (id: string) => store().snapshot!.boxes.find((b) => b.id === id)!;

const steps = (s: Partial<Record<ImportStepId, ImportStepState>> = {}): Record<ImportStepId, ImportStepState> => ({
  read: 'waiting',
  scan: 'waiting',
  tree: 'waiting',
  fill: 'waiting',
  hard: 'waiting',
  links: 'waiting',
  ...s,
});
const jobOf = (over: Partial<ImportJob> = {}): ImportJob => ({
  id: 'job_1',
  workspaceId: 'ws_sample',
  name: 'new.pdf',
  sourceId: 'src_new',
  state: 'waiting',
  steps: steps({ read: 'done' }),
  filled: 0,
  total: 0,
  failed: 0,
  error: null,
  ...over,
});
const batchOf = (jobs: ImportJob[], over: Partial<ImportBatch> = {}): ImportBatch => ({
  id: 'imp_1',
  kind: 'file',
  name: jobs[0]?.name ?? 'new.pdf',
  createdAt: '2026-12-20T00:00:00.000Z',
  jobs,
  skipped: [],
  ...over,
});
const created = (id: string, name: string) => ({
  source: { ...makeSampleSnapshot().sources[0], id, title: name, fileName: name },
  paragraphCount: 3,
  pageCount: 2,
});
const pdf = (name: string) => new File(['%PDF'], name, { type: 'application/pdf' });

beforeEach(() => {
  vi.clearAllMocks();
  useIngestActivity.setState({ running: {}, queued: {} });
  useImports.setState({ batches: [], sending: [] });
  useLibraryStore.getState().reset();
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(makeSampleSnapshot());
  // the service takes a file in, and answers with its import, still waiting
  vi.mocked(api.uploadSource).mockImplementation(async (_ws, file) => created('src_new', (file as File).name));
  vi.mocked(api.importFile).mockImplementation(async (body) => ({
    batch: batchOf([jobOf({ workspaceId: body.workspaceId, sourceId: body.sourceId, name: body.name })], { id: body.id, name: body.name }),
  }));
});

/** The import panel and, as in the app, the cards that show how the imports are getting on. */
const renderImport = () =>
  render(
    <>
      <UploadDropzone />
      <ImportProgress />
    </>,
  );
const cards = () => screen.queryAllByRole('status', { name: '导入进度' });
const card = () => cards()[0] ?? null;
const panel = () => screen.queryByRole('dialog', { name: '导入文档或网页' });
const step = (label: RegExp) => [...card()!.querySelectorAll('li')].find((li) => label.test(li.textContent ?? ''))!;
const choose = async (...files: File[]) => {
  await act(async () => {
    fireEvent.change(screen.getByLabelText('选择文件'), { target: { files } });
  });
};

/** A file chosen in the panel and handed over: then the service's events about it are played with `progress` and `made`. */
async function handOver(name = 'new.pdf') {
  renderImport();
  fireEvent.click(screen.getByRole('button', { name: '导入' }));
  await choose(pdf(name));
  await waitFor(() => expect(api.importFile).toHaveBeenCalled());
  const body = vi.mocked(api.importFile).mock.calls.at(-1)![0];
  let job = jobOf({ workspaceId: body.workspaceId, sourceId: body.sourceId, name: body.name });
  return {
    batchId: body.id,
    progress: (change: Partial<ImportJob>) =>
      act(() => {
        job = { ...job, ...change };
        receive({ type: 'job', batchId: body.id, job });
      }),
    made: (m: ImportMade) => act(() => receive({ type: 'made', workspaceId: body.workspaceId, jobId: job.id, made: m })),
  };
}

describe('a file imported into the open document', () => {
  const folds = ['box_a', 'box_b'].map((id) => createBox({ type: 'fold', workspaceId: 'ws_sample', id, payload: { title: id } }));

  it('is handed to the service: the file goes into the document, and its import is queued there', async () => {
    await handOver();
    expect(api.uploadSource).toHaveBeenCalledWith('ws_sample', expect.objectContaining({ name: 'new.pdf' }));
    expect(api.importFile).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'ws_sample', sourceId: 'src_new', name: 'new.pdf' }));
    expect(store().snapshot!.sources.map((x) => x.id)).toContain('src_new');
  });

  it('the panel closes, and the card at the top right lists the steps as the service reports them', async () => {
    const { progress, made, batchId } = await handOver();
    expect(panel()).not.toBeInTheDocument();
    expect(card()).toHaveTextContent('正在导入 · new.pdf');
    expect(step(/读取文件/).dataset.state).toBe('done');
    expect(step(/生成知识树/).dataset.state).toBe('waiting');

    progress({ state: 'running', steps: steps({ read: 'done', tree: 'running' }) });
    expect(step(/生成知识树/).dataset.state).toBe('running');
    expect(step(/生成知识树/).querySelector('svg.mx-spin')).not.toBeNull();

    made({ type: 'skeleton_ready', treeNodes: [], boxes: folds, edges: [] });
    progress({ total: 2, steps: steps({ read: 'done', tree: 'done', fill: 'running' }) });
    expect(boxById('box_a')).toBeDefined();
    expect(step(/填写卡片/)).toHaveTextContent('填写卡片（0/2）');
    expect(step(/填写卡片/).dataset.state).toBe('running');

    made({ type: 'card_written', boxId: 'box_a', writing: { status: 'ready' } });
    made({ type: 'card_written', boxId: 'box_b', writing: { status: 'error', errorMessage: 'model error' } });
    progress({ filled: 1, failed: 1, steps: steps({ read: 'done', tree: 'done', fill: 'warning', hard: 'running' }) });
    expect((boxById('box_a') as Extract<CanvasBox, { type: 'fold' }>).payload.status).toBe('ready');
    expect(step(/填写卡片/)).toHaveTextContent('填写卡片（1/2，1 张失败）');
    // not a tick: some cards were not written
    expect(step(/填写卡片/).dataset.state).toBe('warning');
    expect(step(/填写卡片/).querySelector('svg')).not.toBeNull();
    expect(screen.queryByRole('button', { name: '关闭进度' })).not.toBeInTheDocument(); // not while it runs

    progress({ state: 'partial', steps: steps({ read: 'done', tree: 'done', fill: 'warning', hard: 'done', links: 'done' }) });
    // over, but not all of it: said so, with where to try those cards again
    expect(card()).toHaveTextContent('部分完成 · new.pdf');
    const note = within(card()!).getByRole('status');
    // in the step's own word, and the button's name in one piece
    expect(note).toHaveTextContent(/^失败的 1 张卡片，可以在卡片上点「一键重试」。$/);
    expect(within(note).getByText('「一键重试」').style.whiteSpace).toBe('nowrap');
    fireEvent.click(screen.getByRole('button', { name: '关闭进度' }));
    expect(card()).not.toBeInTheDocument();
    expect(api.dismissImport).toHaveBeenCalledWith(batchId);
  });

  it('what is changed in the framework meanwhile stays: another name, a card that was taken away; and so do the new cards when that is undone', async () => {
    const { made } = await handOver();
    const nodes = folds.map(({ id }, order) => ({ id: `tn_${id}`, workspaceId: 'ws_sample', parentId: null, title: id, order: 5 + order }));
    made({ type: 'skeleton_ready', treeNodes: nodes, boxes: folds.map((b, i) => ({ ...b, treeNodeId: nodes[i].id })), edges: [] });
    act(() => store().change((s) => renameCard(s, 'box_a', '新名字')));
    act(() => store().removeBoxes(['box_b']));
    const levels = { takeaway: '写好了。', key: [] };
    made({ type: 'card_written', boxId: 'box_a', writing: { status: 'ready', levels } });
    made({ type: 'card_written', boxId: 'box_b', writing: { status: 'ready', levels } });
    expect(boxById('box_a')).toMatchObject({ payload: { title: '新名字', status: 'ready', levels } });
    expect(boxById('box_b')).toBeUndefined();
    expect(store().snapshot!.treeNodes.map((n) => n.title)).toContain('新名字');
    expect(store().snapshot!.treeNodes.map((n) => n.title)).not.toContain('box_b');

    act(() => store().undo());
    expect(boxById('box_b')).toMatchObject({ payload: { status: 'ready', levels } });
    act(() => store().undo());
    expect(boxById('box_a')).toMatchObject({ payload: { title: 'box_a', status: 'ready', levels } });
    expect(store().canUndo()).toBe(false);
  });

  describe('into a document that has no name yet', () => {
    const named = async (title: string) => {
      const snap = makeSampleSnapshot();
      snap.workspace.title = title;
      store().loadSnapshot(snap);
      useLibraryStore.setState({ nodes: [{ kind: 'document', id: snap.workspace.id, title, updatedAt: '' }] as LibraryNode[] });
      vi.mocked(api.uploadSource).mockImplementation(async () => ({ ...created('src_new', 'Optimizers.pdf'), source: { ...created('src_new', 'Optimizers.pdf').source, title: 'Optimizers' } }));
      await handOver('Optimizers.pdf');
    };

    it('gives it the title of the lecture', async () => {
      await named('未命名文档 2');
      await waitFor(() => expect(api.renameWorkspace).toHaveBeenCalledWith('ws_sample', 'Optimizers'));
      expect(store().snapshot!.workspace.title).toBe('Optimizers');
    });

    it('a document with a name keeps it', async () => {
      await named('第三讲');
      expect(api.renameWorkspace).not.toHaveBeenCalled();
      expect(store().snapshot!.workspace.title).toBe('第三讲');
    });
  });

  it('what it puts into the document is saved without saying 「未保存」: the service has it already', async () => {
    const save = vi.fn(async () => {});
    configureWorkspaceStore({ save, saveDebounceMs: 5 });
    const { made } = await handOver();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ sources: expect.arrayContaining([expect.objectContaining({ id: 'src_new' })]) }));
    const seen: string[] = [store().saveStatus];
    const off = useWorkspaceStore.subscribe((s) => seen.push(s.saveStatus));
    onTestFinished(off);
    made({ type: 'skeleton_ready', treeNodes: [], boxes: folds, edges: [] });
    made({ type: 'card_written', boxId: 'box_a', writing: { status: 'ready' } });
    made({ type: 'sections_written', sections: [] });
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ boxes: expect.arrayContaining([expect.objectContaining({ id: 'box_a' })]) })));
    expect(seen.filter((x) => x !== 'idle')).toEqual([]);
    // what the user changes meanwhile is said as always
    act(() => store().change((s) => renameCard(s, 'box_a', '新名字')));
    expect(store().saveStatus).toBe('pending');
  });

  it('the sentence of a section comes after its cards, unless it was changed meanwhile', async () => {
    const { made } = await handOver();
    const node = (id: string, takeaway: string) => ({ id, workspaceId: 'ws_sample', parentId: null, title: id, order: 9, takeaway });
    made({ type: 'skeleton_ready', treeNodes: [node('tn_x', '先写的。'), node('tn_y', '先写的。')], boxes: [], edges: [] });
    act(() => store().change((s) => ({ ...s, treeNodes: s.treeNodes.map((n) => (n.id === 'tn_y' ? { ...n, takeaway: '我自己写的。' } : n)) })));
    made({ type: 'sections_written', sections: [{ nodeId: 'tn_x', takeaway: '后写的。', was: '先写的。' }, { nodeId: 'tn_y', takeaway: '后写的。', was: '先写的。' }] });
    const said = (id: string) => store().snapshot!.treeNodes.find((n) => n.id === id)!.takeaway;
    expect([said('tn_x'), said('tn_y')]).toEqual(['后写的。', '我自己写的。']);
  });

  it('the links that were found are there at once, but for two cards that were linked by hand meanwhile', async () => {
    const { made } = await handOver();
    const link = (id: string, from: string, to: string) => createEdge({ id, workspaceId: 'ws_sample', sourceBoxId: from, targetBoxId: to, relationType: 'derive' });
    const before = store().snapshot!.edges.map((e) => e.id);
    made({ type: 'skeleton_ready', treeNodes: [], boxes: folds, edges: [] });
    act(() => store().addEdge(link('mine', 'box_b', 'box_a')));
    made({ type: 'links_ready', edges: [link('found', 'box_a', 'box_b'), link('other', 'box_a', SAMPLE_IDS.foldA)] });
    expect(store().snapshot!.edges.map((e) => e.id)).toEqual([...before, 'mine', 'other']);
    act(() => store().undo()); // the user's own step, not what the import made: the one that was found takes its place
    expect(store().snapshot!.edges.map((e) => e.id)).toEqual([...before, 'found', 'other']);
    expect(store().canUndo()).toBe(false);
  });

  it('without links the import is still there: it says so, with where to look for them again', async () => {
    const { progress } = await handOver();
    progress({ state: 'partial', total: 1, filled: 1, steps: steps({ read: 'done', tree: 'done', fill: 'done', hard: 'done', links: 'warning' }) });
    expect(card()).toHaveTextContent('部分完成 · new.pdf');
    expect(step(/给卡片连线/).dataset.state).toBe('warning');
    const note = within(card()!).getByRole('status');
    expect(note).toHaveTextContent(/^卡片之间还没有连上，可以点「连线」，再点「让 AI 找联系」。$/);
    expect(within(note).getByText('「让 AI 找联系」').style.whiteSpace).toBe('nowrap');
  });

  it('the panel takes the next file at once (the service imports it after this one), and the button neither turns nor changes its word', async () => {
    await handOver();
    const button = screen.getByRole('button', { name: '导入' });
    expect(button).toHaveTextContent(/^导入$/);
    expect(button.querySelector('.mx-spin')).toBeNull();
    fireEvent.click(button);
    expect(screen.getByLabelText('选择文件')).not.toBeDisabled();
    vi.mocked(api.uploadSource).mockResolvedValueOnce(created('src_2', 'second.pdf'));
    await choose(pdf('second.pdf'));
    await waitFor(() => expect(api.importFile).toHaveBeenCalledTimes(2));
    expect(cards()).toHaveLength(2);
  });

  it('what goes wrong after that is said in the card, in red, with the step it stopped at, and it can be tried again', async () => {
    const { progress, batchId } = await handOver();
    progress({ state: 'failed', steps: steps({ read: 'done', tree: 'error' }), error: { code: 'MODEL_ERROR', message: 'rate limited' } });
    expect(card()).toHaveTextContent('导入没有完成 · new.pdf');
    expect(step(/生成知识树/).dataset.state).toBe('error');
    const alert = within(card()!).getByRole('alert');
    expect(alert).toHaveTextContent(/调用 AI 模型失败[\s\S]*rate limited/);
    expect(screen.getByRole('button', { name: '关闭进度' })).toBeInTheDocument();

    vi.mocked(api.retryImport).mockResolvedValue({ batch: batchOf([jobOf({ state: 'waiting', steps: steps({ read: 'done' }) })], { id: batchId }) });
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: '重试' }));
    });
    expect(api.retryImport).toHaveBeenCalledWith(batchId, 'job_1');
    expect(card()).toHaveTextContent('正在导入 · new.pdf');
    expect(within(card()!).queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([
    ['its first page', 2, { kind: 'page', sourceId: 'src_new', page: 2 }],
    ['its first card when it has no pages', null, { kind: 'box', id: 'box_a' }],
  ])('a new file is shown from %s, once it is known what is in it', async (_from, pageNumber, place) => {
    const paragraphs = [{ sourceParagraphIndex: 0, text: 'a', pageNumber }];
    const boxes = [createBox({ type: 'fold', workspaceId: 'ws_sample', id: 'box_a', payload: { title: 'a', sourceId: 'src_new', paragraphs } })];
    const { made } = await handOver();
    expect(store().ui.goTo).toBeNull();
    made({ type: 'skeleton_ready', treeNodes: [], boxes, edges: [] });
    expect(store().ui.goTo).toMatchObject(place);
  });

  it('explains EMPTY_OR_SCANNED_DOCUMENT clearly, in the panel, before anything is queued', async () => {
    vi.mocked(api.uploadSource).mockRejectedValue(new ApiClientError(422, 'EMPTY_OR_SCANNED_DOCUMENT', 'no text layer'));
    renderImport();
    fireEvent.click(screen.getByRole('button', { name: '导入' }));
    await choose(pdf('scan.pdf'));
    // before the file is in, the panel stays and says it there; the card shows where it stopped
    expect(await within(panel()!).findByRole('alert')).toHaveTextContent(/没有能读出的文字/);
    expect(step(/读取文件/).dataset.state).toBe('error');
    expect(api.importFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '关闭进度' }));
    expect(card()).not.toBeInTheDocument();
  });

  it('a link to a video is kept with the card that is picked, and gone to', () => {
    act(() => store().setSelectedBoxIds([SAMPLE_IDS.foldB]));
    renderImport();
    fireEvent.click(screen.getByRole('button', { name: '导入' }));
    const field = screen.getByLabelText('网页链接');
    fireEvent.change(field, { target: { value: 'https://www.bilibili.com/video/BV1xx411c7mD' } });
    fireEvent.submit(field.closest('form')!);
    const link = store().snapshot!.boxes.at(-1)!;
    expect(link).toMatchObject({ type: 'link', homeId: SAMPLE_IDS.foldB, payload: { kind: 'video' } });
    expect(store().ui.selectedBoxIds).toEqual([link.id]);
    expect(store().ui.goTo).toMatchObject({ kind: 'box', id: link.id });
    expect(api.uploadSource).not.toHaveBeenCalled();
  });

  it('a web page is imported the same way', async () => {
    vi.mocked(api.addSourceUrl).mockResolvedValue(created('src_page', 'https://example.com/a'));
    renderImport();
    fireEvent.click(screen.getByRole('button', { name: '导入' }));
    const field = screen.getByLabelText('网页链接');
    fireEvent.change(field, { target: { value: 'https://example.com/a' } });
    await act(async () => {
      fireEvent.submit(field.closest('form')!);
    });
    await waitFor(() => expect(api.importFile).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'ws_sample', sourceId: 'src_page', name: 'https://example.com/a' })));
    expect(panel()).not.toBeInTheDocument();
  });
});

describe('when another document is shown during an import', () => {
  const otherDocument = () => emptySnapshot(createWorkspace('另一份文档', 'ws_other'));

  it('the import goes on: its card stays, what it makes stays out of the document shown, and the panel works for that one', async () => {
    const { made } = await handOver();
    await act(async () => {
      store().loadSnapshot(otherDocument());
    });
    expect(card()).toHaveTextContent('正在导入 · new.pdf');
    made({ type: 'skeleton_ready', treeNodes: [], boxes: [createBox({ type: 'fold', workspaceId: 'ws_sample', id: 'box_a', payload: { title: 'a' } })], edges: [] });
    expect(store().snapshot!.boxes).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: '导入' }));
    vi.mocked(api.uploadSource).mockResolvedValueOnce(created('src_2', 'second.pdf'));
    await choose(pdf('second.pdf'));
    await waitFor(() => expect(api.uploadSource).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.uploadSource).mock.calls[1][0]).toBe('ws_other');
  });

  it('a file still on its way when the document changes is queued for the document it was meant for', async () => {
    let finishUpload!: (v: ReturnType<typeof created>) => void;
    vi.mocked(api.uploadSource).mockImplementation(() => new Promise((resolve) => (finishUpload = resolve)));
    renderImport();
    fireEvent.click(screen.getByRole('button', { name: '导入' }));
    await choose(pdf('new.pdf'));
    expect(step(/读取文件/).dataset.state).toBe('running');
    expect(panel()).toBeInTheDocument(); // not handed over yet: what goes wrong now is said here

    await act(async () => {
      store().loadSnapshot(otherDocument());
    });
    await act(async () => {
      finishUpload(created('src_new', 'new.pdf'));
    });
    await waitFor(() => expect(api.importFile).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'ws_sample', sourceId: 'src_new' })));
    expect(store().snapshot!.sources).toEqual([]); // nothing from the other document leaked into this one
  });
});

describe('which documents an import runs for (cards it has not written yet show 生成中 only meanwhile)', () => {
  const running = (ws = 'ws_sample') => isIngestRunning(ws);

  it('from the moment it is queued until it is over, however it ends', async () => {
    expect(running()).toBe(false);
    const { progress } = await handOver();
    expect(running()).toBe(true);
    expect(running('ws_other')).toBe(false);
    progress({ state: 'running' });
    expect(running()).toBe(true);
    progress({ state: 'failed', error: { code: 'MODEL_ERROR', message: 'x' } });
    expect(running()).toBe(false);
  });

  it('for each lecture of a folder, while it waits or is imported', () => {
    act(() =>
      receive({
        type: 'hello',
        batches: [batchOf([jobOf({ id: 'j1', workspaceId: 'ws_1', state: 'done' }), jobOf({ id: 'j2', workspaceId: 'ws_2', state: 'running' }), jobOf({ id: 'j3', workspaceId: 'ws_3' })], { kind: 'folder' })],
      }),
    );
    expect(['ws_1', 'ws_2', 'ws_3'].map((ws) => running(ws))).toEqual([false, true, true]);
    act(() => receive({ type: 'gone', batchId: 'imp_1' }));
    expect(['ws_1', 'ws_2', 'ws_3'].map((ws) => running(ws))).toEqual([false, false, false]);
  });
});

describe('the card of a folder of lectures', () => {
  const course = (over: Partial<ImportBatch> = {}) =>
    batchOf(
      [
        jobOf({ id: 'j1', name: 'CS101_01 Introduction.pptx', state: 'done', filled: 12, total: 12, steps: steps({ read: 'done', tree: 'done', fill: 'done', hard: 'done', links: 'done' }) }),
        jobOf({ id: 'j2', name: 'CS101_02.pptx', state: 'running', filled: 3, total: 10, steps: steps({ read: 'done', tree: 'done', fill: 'running' }) }),
        jobOf({ id: 'j3', name: 'CS101_03.pptx' }),
        jobOf({ id: 'j4', name: 'Week 4/scan.pdf', state: 'failed', steps: steps({ read: 'error' }), error: { code: 'EMPTY_OR_SCANNED_DOCUMENT', message: 'no text' } }),
        jobOf({ id: 'j5', name: 'CS101_05.pptx', state: 'partial', filled: 7, total: 8, failed: 1, steps: steps({ read: 'done', tree: 'done', fill: 'warning', hard: 'done', links: 'done' }) }),
      ],
      { id: 'imp_f', kind: 'folder', name: 'CS101', skipped: ['notes.txt', 'Week 4/video.mp4', 'huge.pdf'], ...over },
    );
  const lines = () => [...card()!.querySelectorAll('li[data-job]')].map((li) => [li.getAttribute('data-state'), li.querySelector('span')!.textContent]);

  it('a line for each lecture in the order they are imported, with how far it is', () => {
    render(<ImportProgress />);
    act(() => receive({ type: 'hello', batches: [course()] }));
    expect(card()).toHaveTextContent('正在导入 · CS101');
    expect(card()).toHaveTextContent('已导入 3/5');
    expect(lines()).toEqual([
      ['done', 'CS101_01 Introduction12 张卡片'],
      ['running', 'CS101_02填写卡片 3/10'],
      ['waiting', '·CS101_03等待'],
      ['failed', 'Week 4/scan读取文件失败'], // a lecture in a folder of the folder, with its folder
      ['partial', 'CS101_051 张失败'],
    ]);
    expect(screen.queryByRole('button', { name: '关闭进度' })).not.toBeInTheDocument();
  });

  it('a lecture that failed says why, and is tried again by itself', async () => {
    render(<ImportProgress />);
    act(() => receive({ type: 'hello', batches: [course()] }));
    const failed = card()!.querySelector('li[data-job="j4"]') as HTMLElement;
    expect(within(failed).getByRole('alert')).toHaveTextContent(/没有能读出的文字/);
    vi.mocked(api.retryImport).mockResolvedValue({ batch: course() });
    await act(async () => {
      fireEvent.click(within(failed).getByRole('button', { name: '重试' }));
    });
    expect(api.retryImport).toHaveBeenCalledWith('imp_f', 'j4');
    const partial = card()!.querySelector('li[data-job="j5"]') as HTMLElement;
    expect(within(partial).getByRole('status')).toHaveTextContent('失败的 1 张卡片，可以重试。');
    await act(async () => {
      fireEvent.click(within(partial).getByRole('button', { name: '重试' }));
    });
    expect(api.retryImport).toHaveBeenCalledWith('imp_f', 'j5');
  });

  it('keeps the lecture under way in sight in a long list, and shows the first one to see to when the import is over', () => {
    const shown: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      shown.push(this.getAttribute('data-job') ?? '?');
    };
    onTestFinished(() => void delete (Element.prototype as Partial<Element>).scrollIntoView);
    render(<ImportProgress />);
    act(() => receive({ type: 'hello', batches: [course()] }));
    expect(shown).toEqual(['j2']);
    const over = course();
    over.jobs = over.jobs.map((j) => (j.state === 'running' || j.state === 'waiting' ? { ...j, state: 'done' } : j));
    act(() => receive({ type: 'hello', batches: [over] }));
    expect(shown).toEqual(['j2', 'j4']);
  });

  it('lists the files that were left out, and can be closed once every lecture is over', async () => {
    render(<ImportProgress />);
    const over = course();
    over.jobs = over.jobs.map((j) => (j.state === 'running' || j.state === 'waiting' ? { ...j, state: 'done' } : j));
    act(() => receive({ type: 'hello', batches: [over] }));
    expect(card()).toHaveTextContent('部分完成 · CS101');
    expect(card()).toHaveTextContent('「notes.txt」、「video.mp4」不是 PDF、Word、PowerPoint 或 Markdown，没有导入。');
    expect(card()).toHaveTextContent('「huge.pdf」超过 200 MB，没有导入。');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '关闭进度' }));
    });
    expect(api.dismissImport).toHaveBeenCalledWith('imp_f');
    expect(card()).not.toBeInTheDocument();
  });

  it('speaks English when English is chosen', () => {
    setLanguage('en');
    try {
      render(<ImportProgress />);
      act(() => receive({ type: 'hello', batches: [course({ skipped: ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'huge.pdf'] })] }));
      const shown = screen.getByRole('status', { name: 'Import progress' });
      expect(shown).toHaveTextContent('Importing · CS101');
      expect(shown).toHaveTextContent('Imported 3 of 5');
      expect([...shown.querySelectorAll('li[data-job]')].map((li) => [li.getAttribute('data-state'), li.querySelector('span')!.textContent])).toEqual([
        ['done', 'CS101_01 Introduction12 cards'],
        ['running', 'CS101_02Write the cards 3/10'],
        ['waiting', '·CS101_03Waiting'],
        ['failed', 'Week 4/scanStopped at “Read the file”'],
        ['partial', 'CS101_051 failed'],
      ]);
      expect(shown).toHaveTextContent('1 card failed; you can try again.');
      expect(shown).toHaveTextContent('“a.txt”, “b.txt”, “c.txt” and others, 4 files in all: not a PDF, Word, PowerPoint or Markdown file, so not imported.');
      expect(shown).toHaveTextContent('“huge.pdf”: larger than 200 MB, so not imported.');
      expect(within(shown).getAllByRole('button', { name: 'Retry' })).toHaveLength(2);
    } finally {
      act(() => setLanguage('zh'));
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Files and folders dragged in from outside the window, and a folder chosen in the panel
// ---------------------------------------------------------------------------------------------------------------------

/** A file or folder as a browser hands it over in a drop (FileSystemEntry). */
type FakeEntry = {
  name: string;
  isFile: boolean;
  isDirectory: boolean;
  file?: (ok: (f: File) => void) => void;
  createReader?: () => { readEntries: (ok: (e: FakeEntry[]) => void) => void };
};
const fileEntry = (file: File): FakeEntry => ({ name: file.name, isFile: true, isDirectory: false, file: (ok) => ok(file) });
/** A folder whose reader gives its entries two at a time, as Chromium gives them a hundred at a time. */
const folderEntry = (name: string, children: FakeEntry[]): FakeEntry => ({
  name,
  isFile: false,
  isDirectory: true,
  createReader: () => {
    let at = 0;
    return {
      readEntries: (ok) => {
        const part = children.slice(at, at + 2);
        at += part.length;
        setTimeout(() => ok(part));
      },
    };
  },
});
const lecture = (name: string) => new File(['x'], name);

describe('files and folders dragged in from outside the window', () => {
  /** A drag event as a browser sends it (jsdom has no DragEvent of its own). */
  const dragEvent = (type: string, target: EventTarget, dataTransfer: { types: string[]; files?: File[]; items?: unknown[] }) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'dataTransfer', { value: { files: [], items: [], ...dataTransfer } });
    act(() => {
      target.dispatchEvent(e);
    });
    return e;
  };
  const fileDrag = (type: string, target: EventTarget, files: File[] = []) => dragEvent(type, target, { types: ['Files'], files });
  /** A drop that holds these entries, as Chromium hands them over (the files of a folder are not in `files`). */
  const entryDrop = (target: EventTarget, entries: FakeEntry[]) =>
    dragEvent('drop', target, {
      types: ['Files'],
      files: entries.filter((e) => e.isFile).map((e) => new File(['x'], e.name)),
      items: entries.map((entry) => ({ kind: 'file', webkitGetAsEntry: () => entry })),
    });
  const hint = () => screen.queryByText('松开即可导入文件或文件夹');
  const twoParts = () => {
    render(
      <>
        <div data-testid="sidebar" />
        <div data-testid="canvas" />
        <UploadDropzone />
        <ImportProgress />
        <FileDrop />
      </>,
    );
    return { sidebar: screen.getByTestId('sidebar'), canvas: screen.getByTestId('canvas') };
  };

  it('shows where to let go for as long as the file is over the window, whatever part it passes over', () => {
    const { sidebar, canvas } = twoParts();
    expect(hint()).not.toBeInTheDocument();
    fileDrag('dragenter', sidebar);
    expect(hint()).toBeInTheDocument();
    // from one part of the window to the next: the browser enters the new part, then leaves the old one
    fileDrag('dragenter', canvas);
    fileDrag('dragleave', sidebar);
    expect(hint()).toBeInTheDocument();
    fileDrag('dragenter', sidebar);
    fileDrag('dragleave', canvas);
    expect(hint()).toBeInTheDocument();
    // out of the window
    fileDrag('dragleave', sidebar);
    expect(hint()).not.toBeInTheDocument();
  });

  it('stops showing it when the browser stops saying the file is over the window, even without saying it left', () => {
    vi.useFakeTimers();
    try {
      const { canvas } = twoParts();
      fileDrag('dragenter', canvas);
      // held still over the window: the browser says so again and again (every 350 ms at most)
      for (let i = 0; i < 10; i++) {
        act(() => void vi.advanceTimersByTime(300));
        fileDrag('dragover', canvas);
      }
      expect(hint()).toBeInTheDocument();
      // the drag is given up (Esc, or out of the window) and the leaving is not reported
      act(() => void vi.advanceTimersByTime(1000));
      expect(hint()).not.toBeInTheDocument();
      // a new drag shows it again
      fileDrag('dragenter', canvas);
      expect(hint()).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('imports a file into the open document when it is let go, wherever in the window that is', async () => {
    const { sidebar, canvas } = twoParts();
    const file = pdf('new.pdf');
    fileDrag('dragenter', sidebar);
    fileDrag('dragenter', canvas);
    fileDrag('dragleave', sidebar);
    expect(fileDrag('dragover', canvas).defaultPrevented).toBe(true); // without this the browser would open the file instead
    const drop = entryDrop(canvas, [fileEntry(file)]);
    expect(drop.defaultPrevented).toBe(true);
    expect(hint()).not.toBeInTheDocument();
    await waitFor(() => expect(api.uploadSource).toHaveBeenCalledWith('ws_sample', file));
    await waitFor(() => expect(api.importFile).toHaveBeenCalled());
    expect(card()).toHaveTextContent('正在导入 · new.pdf');
  });

  it('a course folder becomes a folder in the sidebar, a document for each lecture, in the order of their numbers', async () => {
    const library: LibraryNode[] = [{ kind: 'folder', id: 'f_course', name: 'CS101', children: [] }];
    vi.mocked(api.importFolder).mockImplementation(async (plan) => ({
      batch: batchOf(
        plan.paths.map((path, i) => jobOf({ id: `j${i}`, workspaceId: `ws_${i}`, name: path })),
        { id: plan.id, kind: 'folder', name: plan.name, skipped: plan.skipped },
      ),
      library,
      placed: [{ parentId: null, node: library[0] }],
    }));
    const { canvas } = twoParts();
    const folder = folderEntry('CS101', [
      fileEntry(lecture('CS101_10.pptx')),
      fileEntry(lecture('CS101_02.pptx')),
      fileEntry(lecture('.DS_Store')),
      fileEntry(lecture('CS101_07b.pptx')),
      fileEntry(lecture('Syllabus.pdf')),
      fileEntry(lecture('notes.txt')),
      folderEntry('Tutorials', [fileEntry(lecture('Tutorial 10.pdf')), fileEntry(lecture('Tutorial 2.pdf'))]),
      fileEntry(lecture('CS101_07a.pptx')),
    ]);
    fileDrag('dragenter', canvas);
    entryDrop(canvas, [folder]);
    await waitFor(() => expect(api.importFolder).toHaveBeenCalled());
    const [plan, files] = vi.mocked(api.importFolder).mock.calls[0];
    const order = ['CS101_02.pptx', 'CS101_07a.pptx', 'CS101_07b.pptx', 'CS101_10.pptx', 'Syllabus.pdf', 'Tutorials/Tutorial 2.pdf', 'Tutorials/Tutorial 10.pdf'];
    expect(plan).toMatchObject({ name: 'CS101', asFolder: true, parentFolderId: null, paths: order, skipped: ['notes.txt'] });
    expect(files.map((f) => f.name)).toEqual(order.map((p) => p.split('/').pop()));
    expect(api.uploadSource).not.toHaveBeenCalled();
    // the sidebar shows the folder; the card lists every lecture
    await waitFor(() => expect(useLibraryStore.getState().nodes).toEqual(library));
    expect(card()).toHaveTextContent('正在导入 · CS101');
    expect(card()!.querySelectorAll('li[data-job]')).toHaveLength(7);
    expect(card()).toHaveTextContent('「notes.txt」不是 PDF、Word、PowerPoint 或 Markdown，没有导入。');
  });

  it('a folder with nothing to import says so, and asks the service nothing', async () => {
    const { canvas } = twoParts();
    entryDrop(canvas, [folderEntry('Photos', [fileEntry(lecture('a.jpg'))])]);
    await waitFor(() => expect(card()).toHaveTextContent('「Photos」里没有可以导入的文件'));
    expect(api.importFolder).not.toHaveBeenCalled();
  });

  it('several files dropped at once: a document each, next to the open one', async () => {
    vi.mocked(api.importFolder).mockImplementation(async (plan) => ({ batch: batchOf([], { id: plan.id, kind: 'folder', name: plan.name }), library: [], placed: [] }));
    const { canvas } = twoParts();
    entryDrop(canvas, [fileEntry(pdf('Lecture 10.pdf')), fileEntry(pdf('Lecture 2.pdf'))]);
    await waitFor(() => expect(api.importFolder).toHaveBeenCalled());
    expect(vi.mocked(api.importFolder).mock.calls[0][0]).toMatchObject({ name: '2 个文件', asFolder: false, paths: ['Lecture 2.pdf', 'Lecture 10.pdf'] });
  });

  it('with no document open, a file dropped becomes a document of its own, which is opened', async () => {
    act(() => store().reset());
    vi.mocked(api.importFolder).mockImplementation(async (plan) => ({
      batch: batchOf([jobOf({ workspaceId: 'ws_new', name: plan.paths[0] })], { id: plan.id, kind: 'folder', name: plan.name }),
      library: [],
      placed: [],
    }));
    vi.mocked(api.getWorkspace).mockResolvedValue({ snapshot: emptySnapshot(createWorkspace('new', 'ws_new')) });
    const { canvas } = twoParts();
    entryDrop(canvas, [fileEntry(pdf('new.pdf'))]);
    await waitFor(() => expect(api.importFolder).toHaveBeenCalled());
    expect(vi.mocked(api.importFolder).mock.calls[0][0]).toMatchObject({ name: 'new.pdf', asFolder: false, parentFolderId: null, paths: ['new.pdf'] });
    await waitFor(() => expect(store().snapshot?.workspace.id).toBe('ws_new'));
  });

  it("a file let go on the import panel's own drop area is imported once, and leaves nothing behind for the next drag", async () => {
    const { sidebar } = twoParts();
    fireEvent.click(screen.getByRole('button', { name: '导入' }));
    const zone = screen.getByText('点击选择，或把文件、文件夹拖到这里');
    const file = pdf('new.pdf');
    fileDrag('dragenter', sidebar);
    expect(hint()).not.toBeInTheDocument(); // the panel's own area takes it
    fileDrag('dragenter', zone);
    fileDrag('dragleave', sidebar);
    await act(async () => {
      fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [file], items: [] } });
    });
    await waitFor(() => expect(api.importFile).toHaveBeenCalled());
    expect(api.uploadSource).toHaveBeenCalledTimes(1);
    expect(api.uploadSource).toHaveBeenCalledWith('ws_sample', file);
    expect(panel()).not.toBeInTheDocument(); // it closed itself once the file was in
    // the next file: over the window, and away again
    fileDrag('dragenter', sidebar);
    expect(hint()).toBeInTheDocument();
    fileDrag('dragleave', sidebar);
    expect(hint()).not.toBeInTheDocument();
  });

  it('takes no notice of a drag that carries no file (a row of the document sidebar being moved)', () => {
    const { sidebar, canvas } = twoParts();
    const row = { types: ['application/x-maxlec-library-node'] };
    dragEvent('dragenter', sidebar, row);
    expect(hint()).not.toBeInTheDocument();
    expect(dragEvent('dragover', canvas, row).defaultPrevented).toBe(false);
    expect(dragEvent('drop', canvas, row).defaultPrevented).toBe(false);
    expect(api.uploadSource).not.toHaveBeenCalled();
  });

  it('a folder chosen in the panel is imported as one dropped', async () => {
    vi.mocked(api.importFolder).mockImplementation(async (plan) => ({ batch: batchOf([], { id: plan.id, kind: 'folder', name: plan.name }), library: [], placed: [] }));
    renderImport();
    fireEvent.click(screen.getByRole('button', { name: '导入' }));
    const files = ['CS101/CS101_10.pptx', 'CS101/CS101_02.pptx', 'CS101/Week 3/CS101_03.pptx'].map((path) => {
      const file = lecture(path.split('/').pop()!);
      Object.defineProperty(file, 'webkitRelativePath', { value: path });
      return file;
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('选择文件夹'), { target: { files } });
    });
    await waitFor(() => expect(api.importFolder).toHaveBeenCalled());
    expect(vi.mocked(api.importFolder).mock.calls[0][0]).toMatchObject({ name: 'CS101', asFolder: true, paths: ['CS101_02.pptx', 'CS101_10.pptx', 'Week 3/CS101_03.pptx'] });
    expect(panel()).not.toBeInTheDocument();
  });
});
