// What opens large over the canvas: an interactive figure to use, a video to watch, an article to bring in.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));

import { createBox } from '../../../src/shared/factories';
import type { BoxPayloadMap, InteractiveBox, LinkBox } from '../../../src/shared/types';
import { api } from '../../../src/web/api/client';
import { isIngestRunning, useIngestActivity } from '../../../src/web/store/ingestActivity';
import { receive, useImports } from '../../../src/web/store/imports';
import type { ImportJob } from '../../../src/shared/imports';
import { configureWorkspaceStore, findBox } from '../../../src/web/store/workspaceStore';
import { openLecture, settled, store } from '../../helpers/canvas';
import { cardId, makeLecture } from '../../helpers/lecture';

const generate = vi.spyOn(api, 'generateInteractive');
const revise = vi.spyOn(api, 'reviseInteractive');
const addSourceUrl = vi.spyOn(api, 'addSourceUrl');
const importFile = vi.spyOn(api, 'importFile');
const save = vi.fn(async () => {});

async function openWith<T extends 'interactive' | 'link'>(type: T, payload: Partial<BoxPayloadMap[T]>) {
  await openLecture(
    makeLecture({
      tree: [{ title: 'A', text: ['拉格朗日乘子法引入新变量 λ'] }, { title: 'B' }],
      extras: (ws) => [createBox<'interactive' | 'link'>({ type, workspaceId: ws, id: 'it', homeId: cardId('A'), payload })],
    }),
    'nested',
  );
  configureWorkspaceStore({ save });
}
const tile = () => document.querySelector<HTMLElement>('[data-box-id="it"]')!;
const dialog = () => screen.getByRole('dialog');
const press = (name: string | RegExp) => fireEvent.click(within(dialog()).getByRole('button', { name }));

beforeEach(() => {
  for (const f of [generate, revise, addSourceUrl, importFile]) f.mockReset();
  save.mockClear();
  useIngestActivity.setState({ running: {}, queued: {} });
  useImports.setState({ batches: [], sending: [] });
});

describe('an interactive figure', () => {
  const ready = { title: '约束与等高线', prompt: '拖动约束', htmlBundle: '<p>v1</p>', status: 'ready' as const };
  const box = () => (findBox(store(), 'it') as InteractiveBox).payload;
  const open = async (payload: Partial<BoxPayloadMap['interactive']> = ready) => {
    await openWith('interactive', payload);
    fireEvent.click(tile());
  };
  const frame = () => dialog().querySelector('iframe')!;
  /** A message to the window as if it came from there. */
  const say = (from: Window | null, data: object) => fireEvent(window, new MessageEvent('message', { data, source: from, origin: 'null' }));
  const tweak = (line: string) => {
    fireEvent.change(within(dialog()).getByRole('textbox', { name: '一句话微调' }), { target: { value: line } });
    press('微调');
  };

  it.each<[string, Partial<BoxPayloadMap['interactive']>]>([
    ['点开操作', ready],
    ['还没生成', { prompt: '画出等高线' }],
    ['生成失败，点开重试', { prompt: '画出等高线', status: 'error' }],
    ['运行出错，点开修复', { ...ready, lastRuntimeError: 'x is not defined' }],
    ['还没生成', { prompt: '画出等高线', status: 'generating' }], // the App was closed meanwhile
  ])('on the canvas it is its name and: %s', async (state, payload) => {
    await openWith('interactive', payload);
    expect(tile()).toHaveTextContent(`${payload.title ?? payload.prompt}${state}`);
  });

  it('runs on its own: it may run scripts and nothing else, and tells us of its errors', async () => {
    await open();
    expect(screen.getByRole('dialog', { name: '约束与等高线' })).toBeInTheDocument();
    expect(frame().getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame().hasAttribute('src')).toBe(false);
    expect(frame().getAttribute('srcdoc')).toContain('MAXLEC_SANDBOX_ERROR');
    expect(frame().getAttribute('srcdoc')).toContain('<p>v1</p>');
  });

  it('when it fails it says so, and one press has AI repair it', async () => {
    revise.mockResolvedValue({ htmlBundle: '<p>fixed</p>' });
    await open();
    say(frame().contentWindow, { type: 'MAXLEC_SANDBOX_ERROR', boxId: 'it', message: 'ReferenceError: x is not defined' });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('ReferenceError: x is not defined');
    press('一键让 AI 自动修复');
    await waitFor(() => expect(box().htmlBundle).toBe('<p>fixed</p>'));
    expect(revise).toHaveBeenCalledWith('ws_lecture', { boxId: 'it', runtimeError: 'ReferenceError: x is not defined' });
    expect(box()).toMatchObject({ lastRuntimeError: null, status: 'ready' });
    expect(box().revisionHistory.at(-1)).toMatchObject({ htmlBundle: '<p>fixed</p>' });
    expect(within(dialog()).queryByRole('alert')).toBeNull();
    expect(frame().getAttribute('srcdoc')).toContain('<p>fixed</p>');
  });

  it('does not listen to errors of another one, to other windows, or to other messages', async () => {
    await open();
    say(frame().contentWindow, { type: 'MAXLEC_SANDBOX_ERROR', boxId: 'other', message: 'boom' });
    say(window, { type: 'MAXLEC_SANDBOX_ERROR', boxId: 'it', message: 'made up' });
    say(frame().contentWindow, { type: 'SOMETHING_ELSE', boxId: 'it', message: 'nope' });
    expect(within(dialog()).queryByRole('alert')).toBeNull();
    expect(box().lastRuntimeError).toBeNull();
  });

  it('a line of text changes it; what is open is saved before it is asked for', async () => {
    revise.mockResolvedValue({ htmlBundle: '<p>v2</p>' });
    await open();
    act(() => store().updateBoxPayload<'fold'>(cardId('B'), { title: '改过' }));
    tweak('把滑块改成 0 到 10');
    await waitFor(() => expect(box().htmlBundle).toBe('<p>v2</p>'));
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(revise.mock.invocationCallOrder[0]);
    expect(revise).toHaveBeenCalledWith('ws_lecture', { boxId: 'it', instruction: '把滑块改成 0 到 10' });
    expect(box().revisionHistory.at(-1)).toMatchObject({ instruction: '把滑块改成 0 到 10' });
    await waitFor(() => expect(within(dialog()).getByRole('textbox', { name: '一句话微调' })).toHaveValue(''));
  });

  it('when that fails the old one stays', async () => {
    revise.mockRejectedValue(new Error('模型调用失败'));
    await open();
    tweak('加个标题');
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('模型调用失败');
    expect(box()).toMatchObject({ htmlBundle: '<p>v1</p>', status: 'ready' });
  });

  it('one that is not there yet is generated from what was asked for', async () => {
    generate.mockResolvedValue({ htmlBundle: '<p>diagram</p>' });
    await open({ title: '拉格朗日几何', prompt: '画出等高线与约束曲线', contextBoxId: cardId('A') });
    expect(frame()).toBeNull();
    press('生成互动图解');
    await waitFor(() => expect(box().htmlBundle).toBe('<p>diagram</p>'));
    expect(generate).toHaveBeenCalledWith('ws_lecture', { boxId: 'it', topic: '拉格朗日几何', prompt: '画出等高线与约束曲线' });
    expect(frame().getAttribute('sandbox')).toBe('allow-scripts');
  });
});

describe('a link', () => {
  const box = () => (findBox(store(), 'it') as LinkBox).payload;
  const open = async (payload: Partial<BoxPayloadMap['link']>) => {
    await openWith('link', payload);
    fireEvent.click(tile());
  };
  const youtube = { url: 'https://youtu.be/dQw4w9WgXcQ', kind: 'video' as const, title: '讲解视频' };
  const article = { url: 'https://example.com/kkt', kind: 'article' as const, title: 'KKT 条件详解', description: '一篇文章' };
  const player = () => new URL(dialog().querySelector('iframe')!.getAttribute('src')!);

  it('on the canvas it is its title, where it leads and how many moments have a note', async () => {
    await openWith('link', { ...youtube, timestamps: [{ id: 't', seconds: 5, note: '' }] });
    expect(tile()).toHaveTextContent('讲解视频视频 · youtu.be · 1 处时间戳');
  });

  it('a video plays; a moment with a note is kept, and pressed it goes there', async () => {
    await open(youtube);
    expect(player().pathname).toBe('/embed/dQw4w9WgXcQ');
    fireEvent.change(within(dialog()).getByPlaceholderText(/mm:ss/), { target: { value: '02:15 核心定理推导' } });
    press('记录时间戳');
    expect(box().timestamps).toEqual([expect.objectContaining({ seconds: 135, note: '核心定理推导' })]);
    press(/02:15 核心定理推导/);
    expect(player().searchParams.get('start')).toBe('135');
    press('删除时间戳 02:15');
    expect(box().timestamps).toEqual([]);
  });

  it('a note without a time is not taken', async () => {
    await open(youtube);
    fireEvent.change(within(dialog()).getByPlaceholderText(/mm:ss/), { target: { value: '核心定理' } });
    press('记录时间戳');
    expect(within(dialog()).getByRole('alert')).toHaveTextContent(/mm:ss/);
    expect(box().timestamps).toEqual([]);
  });

  it('one added without an address asks for it', async () => {
    await open({});
    fireEvent.change(within(dialog()).getByRole('textbox', { name: '链接地址' }), { target: { value: 'youtu.be/dQw4w9WgXcQ' } });
    press('添加');
    expect(box()).toMatchObject({ kind: 'video', url: 'https://youtu.be/dQw4w9WgXcQ' });
    expect(player().pathname).toBe('/embed/dQw4w9WgXcQ');
  });

  /** The page is fetched, and its import queued at the local service; `job` plays how it gets on. */
  async function importThePage() {
    addSourceUrl.mockResolvedValue({ source: { id: 'src_article' } as never, paragraphCount: 3, pageCount: null });
    importFile.mockImplementation(async (body) => ({ batch: { id: body.id, kind: 'file', name: body.name, createdAt: '', skipped: [], jobs: [jobOf('waiting')] } }));
    await open(article);
    expect(dialog().querySelector('iframe')).toBeNull();
    press('抓取正文，生成卡片');
    await waitFor(() => expect(importFile).toHaveBeenCalled());
    const batchId = importFile.mock.calls[0][0].id;
    return (job: ImportJob) => act(() => receive({ type: 'job', batchId, job }));
  }
  const jobOf = (state: ImportJob['state'], over: Partial<ImportJob> = {}): ImportJob => ({
    id: 'job_1',
    workspaceId: 'ws_lecture',
    name: 'https://example.com/kkt',
    sourceId: 'src_article',
    state,
    steps: { read: 'done', scan: 'waiting', tree: 'waiting', fill: 'waiting', hard: 'waiting', links: 'waiting' },
    filled: 0,
    total: 0,
    failed: 0,
    error: null,
    ...over,
  });

  it('an article becomes cards like a file: its import is queued, and what it makes comes into the document', async () => {
    const card = createBox({ type: 'fold', workspaceId: 'ws_lecture', id: 'from article', payload: { title: 'KKT', status: 'pending' } });
    const job = await importThePage();
    expect(addSourceUrl).toHaveBeenCalledWith('ws_lecture', { url: 'https://example.com/kkt' });
    expect(importFile).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'ws_lecture', sourceId: 'src_article', name: 'https://example.com/kkt' }));
    expect(dialog()).toHaveTextContent('正在生成知识卡片…');
    act(() => receive({ type: 'made', workspaceId: 'ws_lecture', jobId: 'job_1', made: { type: 'skeleton_ready', treeNodes: [], boxes: [card], edges: [] } }));
    act(() => receive({ type: 'made', workspaceId: 'ws_lecture', jobId: 'job_1', made: { type: 'card_written', boxId: card.id, writing: { status: 'ready' } } }));
    job(jobOf('done', { total: 1, filled: 1 }));
    expect(dialog()).toHaveTextContent('已生成 1 张卡片');
    expect(findBox(store(), 'from article', 'fold')!.payload.status).toBe('ready');
  });

  it.each(['done', 'failed'] as const)('that counts as an import running in its document until it is %s', async (end) => {
    expect(isIngestRunning('ws_lecture')).toBe(false);
    const job = await importThePage();
    expect(isIngestRunning('ws_lecture')).toBe(true);
    job(end === 'done' ? jobOf('done') : jobOf('failed', { error: { code: 'MODEL_ERROR', message: '连接断开' } }));
    expect(isIngestRunning('ws_lecture')).toBe(false);
    if (end === 'failed') expect(within(dialog()).getByRole('alert')).toHaveTextContent(/调用 AI 模型失败[\s\S]*连接断开/);
  });

  it('a page that cannot be fetched says so there, and nothing is queued', async () => {
    addSourceUrl.mockRejectedValue(Object.assign(new Error('timeout'), { code: 'FETCH_FAILED' }));
    await open(article);
    press('抓取正文，生成卡片');
    await waitFor(() => expect(within(dialog()).getByRole('alert')).toHaveTextContent('网页抓取失败'));
    expect(importFile).not.toHaveBeenCalled();
  });

  it('Escape closes it and nothing else', async () => {
    await open(youtube);
    act(() => store().setSelectedBoxIds(['it']));
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    await settled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store().ui.selectedBoxIds).toEqual(['it']);
  });
});
