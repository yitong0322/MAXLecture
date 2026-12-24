// A card: what it says, what its parts lead to, writing in it by hand, and what it shows when it is not written yet.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createBox, createWorkspace, emptySnapshot } from '../../../src/shared/factories';
import { renameCard } from '../../../src/shared/framework';
import type { BoxPayloadMap, CanvasBox, FoldBox, InteractiveBox, LectureView, TextLevel } from '../../../src/shared/types';
import { api, ApiClientError } from '../../../src/web/api/client';
import { useIngestActivity } from '../../../src/web/store/ingestActivity';
import { findBox } from '../../../src/web/store/workspaceStore';
import { useCardEditing } from '../../../src/web/store/writing';
import { openLecture, settled, store } from '../../helpers/canvas';
import { cardId, highlight, makeLecture, onPage, shape } from '../../helpers/lecture';

const regenerate = vi.spyOn(api, 'regenerateBox');
const generate = vi.spyOn(api, 'generateInteractive');

/** Two chapters; the cards of the first are far from those of the second. */
const lecture = (tensor: Partial<BoxPayloadMap['fold']> = {}, extras?: (ws: string) => CanvasBox[]) =>
  makeLecture({
    extras,
    tree: [
      { title: 'Harris', kids: [{ title: '窗口平移', pages: [1, 2] }, { title: '结构张量', pages: [3, 5], card: tensor }] },
      { title: 'SIFT', kids: [{ title: '尺度空间', pages: [6, 6] }, { title: '全景拼接', pages: [7, 9] }] },
    ],
    links: [['结构张量', '全景拼接', 'example']],
  });
const open = (card?: Partial<BoxPayloadMap['fold']>, view?: LectureView, level?: TextLevel) => openLecture(lecture(card), view, level);
const ID = cardId('结构张量');
const card = (title = '结构张量') => screen.getByRole('article', { name: title });
const payload = () => (findBox(store(), ID) as FoldBox).payload;
const words = () => card().querySelector('.mx-card-text')!;

beforeEach(() => {
  regenerate.mockReset();
  generate.mockReset().mockReturnValue(new Promise(() => {}));
  useIngestActivity.setState({ running: {} });
  useCardEditing.setState({ id: null });
});

describe('what it says', () => {
  it('its title, a sentence, the key points and the pages it is about', async () => {
    await open({ levels: { takeaway: '把窗口平移的误差写成一个 **2×2 矩阵** $M$。', key: ['由图像梯度累加而来', '特征值说明角点'] } });
    expect(within(card()).getByRole('heading', { name: '结构张量' })).toBeInTheDocument();
    expect(words().querySelector('strong')).toHaveTextContent('2×2 矩阵');
    expect(words().querySelector('.katex')).not.toBeNull();
    expect([...words().querySelectorAll('li')].map((li) => li.textContent)).toEqual(['由图像梯度累加而来', '特征值说明角点']);
    expect(within(card()).getByRole('button', { name: '查看原文 P.3–5' })).toHaveTextContent('P.3–5');
  });

  it.each<[TextLevel, boolean, boolean]>([['full', true, true], ['takeaway', true, false], ['topic', false, false]])('嵌套框 · %s: as much of it as the view shows', async (level, sentence, points) => {
    await open({}, 'nested', level);
    expect(card()).toHaveTextContent('结构张量');
    expect(Boolean(within(card()).queryByText('结构张量 的一句话。'))).toBe(sentence);
    expect(Boolean(within(card()).queryByText('结构张量 要点一'))).toBe(points);
  });

  describe('what is marked on its pages', () => {
    const marks = (ws: string) => [
      createBox({ type: 'note', workspaceId: ws, id: 'note', page: { sourceId: 'src', page: 3, y: 0.2 }, payload: { markdownContent: '期中考过', quote: onPage(3, '结构张量') } }),
      highlight(ws, 'second', onPage(5, 'R 大于阈值')),
      highlight(ws, 'first', onPage(4, '两个特征值'), 'green'),
    ];
    const list = () => within(card()).queryByRole('list', { name: '我的标记' });

    it('stands under it among the boxes, as it comes in the file; a note on words stands there itself', async () => {
      await openLecture(lecture({}, marks), 'nested');
      const lines = within(list()!).getAllByRole('listitem');
      expect(lines.map((l) => l.textContent)).toEqual(['两个特征值P.4', 'R 大于阈值P.5']);
      // the colour is as light in the dark theme, so what is written on it stays dark
      const marked = within(lines[0]).getByText('两个特征值').style;
      expect([marked.background, marked.color]).toEqual(['var(--sk-green-mid)', 'var(--sk-green-on)']);
    });

    it('a line leads to the words on their page', async () => {
      await openLecture(lecture({}, marks), 'nested');
      fireEvent.click(within(list()!).getByRole('button', { name: /两个特征值/ }));
      expect(store().snapshot!.workspace.view).toBe('read');
      expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: onPage(4, '两个特征值') });
    });

    it('is not said again beside those pages', async () => {
      await openLecture(lecture({}, marks));
      expect(list()).toBeNull();
    });
  });
});

describe('what it leads to', () => {
  it('its pages: beside them to the first one, elsewhere to the original in the drawer', async () => {
    const shown = await open();
    fireEvent.click(within(card()).getByRole('button', { name: '查看原文 P.3–5' }));
    expect(store().ui.goTo).toMatchObject({ kind: 'page', sourceId: 'src', page: 3 });
    expect(store().ui.pdfPreview).toBeNull();
    shown.unmount();
    await open({}, 'nested');
    fireEvent.click(within(card()).getByRole('button', { name: '查看原文 P.3–5' }));
    expect(store().ui.pdfPreview).toEqual({ sourceId: 'src', page: 3 });
  });

  it('嵌套框 · Full: a small picture of each of its pages leads to that page in 通读', async () => {
    await open({}, 'nested', 'full');
    const thumbs = within(card()).getAllByRole('button', { name: /到通读的第/ });
    expect(thumbs.map((t) => t.title)).toEqual(['到通读的第 3 页', '到通读的第 4 页', '到通读的第 5 页']);
    fireEvent.click(thumbs[1]);
    expect(store().snapshot!.workspace.view).toBe('read');
    expect(store().ui.goTo).toMatchObject({ kind: 'page', page: 4 });
  });

  it('a card too far away for a line: what the link means and the name of the card, which leads there', async () => {
    await open({}, 'nested');
    const tags = (title?: string) => [...card(title).querySelectorAll('.mx-tag')].map((t) => t.textContent);
    expect([tags(), tags('全景拼接')]).toEqual([['举例 → 全景拼接'], ['举例 ← 结构张量']]);
    fireEvent.click(within(card()).getByRole('button', { name: /全景拼接/ }));
    expect(store().ui.selectedBoxIds).toEqual([cardId('全景拼接')]);
    expect(store().ui.goTo).toMatchObject({ kind: 'box', id: cardId('全景拼接') });
  });

  it('a hard spot: an interactive figure with the card, being generated at once', async () => {
    await open({ interactiveSuggestion: { reason: '几何意义难想象', prompt: '拖动两个特征值' } });
    fireEvent.click(within(card()).getByRole('button', { name: '难点 · 生成互动图解' }));
    const made = store().snapshot!.boxes.at(-1) as InteractiveBox;
    expect(made).toMatchObject({ type: 'interactive', homeId: ID, payload: { title: '结构张量 · 互动图解', prompt: '拖动两个特征值', contextBoxId: ID } });
    await waitFor(() => expect(generate).toHaveBeenCalledWith('ws_lecture', expect.objectContaining({ boxId: made.id })));
  });
});

describe('writing in it by hand', () => {
  const sentence = () => screen.getByRole('textbox', { name: '这张卡的一句话' });
  const points = () => screen.getByRole('textbox', { name: '这张卡的要点' });

  it('a double click opens its words, one point to a line; done, they are the card, and one step back has the old ones', async () => {
    await open();
    fireEvent.doubleClick(words());
    expect(sentence()).toHaveFocus();
    expect(points()).toHaveValue('结构张量 要点一\n结构张量 要点二');
    fireEvent.change(sentence(), { target: { value: '两个特征值都大就是角点 $R$' } });
    fireEvent.change(points(), { target: { value: 'det M\n\n  trace M ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(payload()).toMatchObject({ levels: { takeaway: '两个特征值都大就是角点 $R$', key: ['det M', 'trace M'] }, userEdited: true });
    expect(words().querySelector('.katex')).not.toBeNull();
    act(() => store().undo());
    expect(payload()).toMatchObject({ levels: { takeaway: '结构张量 的一句话。' }, userEdited: false });
  });

  it('the cursor goes where one has clicked, and the fields are as high as what is in them', async () => {
    await open();
    fireEvent.doubleClick(words().querySelector('li')!);
    expect(points()).toHaveFocus();
    fireEvent.change(points(), { target: { value: '一\n二\n三' } });
    for (const field of [sentence(), points()] as HTMLTextAreaElement[]) expect(field.parentElement!.dataset.text).toBe(`${field.value}\n`);
  });

  it('⌘Enter is done, Escape leaves it as it was', async () => {
    await open();
    fireEvent.doubleClick(words());
    fireEvent.change(sentence(), { target: { value: '不要了' } });
    fireEvent.keyDown(sentence(), { key: 'Escape' });
    expect(payload().levels.takeaway).toBe('结构张量 的一句话。');
    fireEvent.doubleClick(words());
    fireEvent.change(sentence(), { target: { value: '要的' } });
    fireEvent.keyDown(sentence(), { key: 'Enter', metaKey: true });
    expect(payload().levels.takeaway).toBe('要的');
  });

  it('pressing elsewhere keeps what one has written; going from one field to the other does not end it', async () => {
    await open();
    fireEvent.doubleClick(words());
    fireEvent.change(sentence(), { target: { value: '新的一句' } });
    fireEvent.blur(sentence(), { relatedTarget: points() });
    expect(points()).toBeInTheDocument();
    fireEvent.blur(points(), { relatedTarget: null });
    expect(payload().levels.takeaway).toBe('新的一句');
    expect(screen.queryByRole('textbox', { name: '这张卡的要点' })).toBeNull();
  });

  const heading = () => screen.getByRole('textbox', { name: '这张卡的标题' });

  it('F2 on the picked one is for its title, which is the name of its section as well; all of it is one step', async () => {
    await open();
    act(() => store().setSelectedBoxIds([ID]));
    act(() => store().goTo({ kind: 'box', id: ID }));
    await settled();
    fireEvent.keyDown(document.body, { key: 'F2' });
    expect(heading()).toHaveFocus();
    expect(heading()).toHaveValue('结构张量');
    const { selectionStart, selectionEnd } = heading() as HTMLTextAreaElement;
    expect([selectionStart, selectionEnd]).toEqual([0, 4]); // so that one can write over it
    expect(card().querySelector('h3')).toBeNull();
    fireEvent.change(heading(), { target: { value: '二阶矩\n矩阵 ' } });
    fireEvent.keyDown(heading(), { key: 'Enter' });
    expect(sentence()).toHaveFocus();
    fireEvent.change(sentence(), { target: { value: '两个方向' } });
    fireEvent.keyDown(sentence(), { key: 'Enter', metaKey: true });
    expect(payload()).toMatchObject({ title: '二阶矩 矩阵', levels: { takeaway: '两个方向' }, userEdited: true });
    expect(shape(store().snapshot!)).toContain('Harris(窗口平移 二阶矩 矩阵)');
    act(() => store().undo());
    expect(payload()).toMatchObject({ title: '结构张量', levels: { takeaway: '结构张量 的一句话。' } });
    expect(shape(store().snapshot!)).toContain('Harris(窗口平移 结构张量)');
  });

  it('without a title it keeps the one it had; a new title alone is no reason to keep the AI from writing its words', async () => {
    await open();
    fireEvent.doubleClick(words());
    fireEvent.change(heading(), { target: { value: ' ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(payload().title).toBe('结构张量');
    expect(store().canUndo()).toBe(false);
    fireEvent.doubleClick(words());
    fireEvent.change(heading(), { target: { value: 'M' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect([payload().title, payload().userEdited]).toEqual(['M', false]);
  });

  it('Enter and Escape that end a word of an input method are not for the card', async () => {
    await open();
    fireEvent.doubleClick(words());
    fireEvent.change(heading(), { target: { value: '结构' } });
    fireEvent.keyDown(heading(), { key: 'Escape', isComposing: true });
    expect(heading()).toHaveValue('结构');
    expect(fireEvent.keyDown(heading(), { key: 'Enter', isComposing: true })).toBe(true);
  });

  it('opened and closed without a change it is not a card one has changed', async () => {
    await open();
    fireEvent.doubleClick(words());
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(payload().userEdited).toBe(false);
    expect(store().canUndo()).toBe(false);
  });
});

describe('not written yet', () => {
  const empty = { takeaway: '', key: [] };
  const written = { writing: { status: 'ready' as const, userEdited: false, levels: { takeaway: '写好了。', key: [] } } };
  const retry = () => within(card()).queryByRole('button', { name: '一键重试' });

  it('while the import of its document runs it is being written; there is nothing to press', async () => {
    const end = useIngestActivity.getState().begin('ws_lecture');
    await open({ status: 'pending', levels: empty });
    expect(within(card()).getByRole('status', { name: '生成中' })).toBeInTheDocument();
    expect(retry()).toBeNull();
    act(() => end()); // one left, or the connection dropped
    expect(within(card()).queryByRole('status', { name: '生成中' })).toBeNull();
    expect(retry()).not.toBeNull();
  });

  it('an import that stopped before it, or one in another document: it says so and can be written now', async () => {
    useIngestActivity.getState().begin('ws_other');
    await open({ status: 'pending', levels: empty });
    expect(card()).toHaveTextContent('导入中断，这张卡还没生成');
    regenerate.mockImplementation(async () => written);
    fireEvent.click(retry()!);
    await waitFor(() => expect(payload().status).toBe('ready'));
    expect(regenerate).toHaveBeenCalledWith('ws_lecture', ID, {});
    expect(card()).toHaveTextContent('写好了。');
    expect(card()).not.toHaveTextContent('导入中断');
  });

  it('one that failed says why, and can be tried again', async () => {
    await open({ status: 'error', errorMessage: '模型超时', levels: empty });
    expect(within(card()).getByRole('alert')).toHaveTextContent('生成失败：模型超时');
    regenerate.mockRejectedValueOnce(new Error('还是不行'));
    fireEvent.click(retry()!);
    await waitFor(() => expect(within(card()).getByRole('alert')).toHaveTextContent('生成失败：还是不行'));
    regenerate.mockImplementation(async () => written);
    fireEvent.click(retry()!);
    await waitFor(() => expect(within(card()).queryByRole('alert')).toBeNull());
    expect(payload().errorMessage).toBeUndefined();
  });

  it('what one did to it meanwhile stays', async () => {
    await open({ status: 'error', levels: empty });
    let arrive!: () => void;
    regenerate.mockReturnValue(new Promise((resolve) => (arrive = () => resolve(written))));
    fireEvent.click(retry()!);
    await waitFor(() => expect(regenerate).toHaveBeenCalled());
    act(() => store().change((s) => renameCard(s, ID, '新名字')));
    await act(async () => arrive());
    expect(payload()).toMatchObject({ title: '新名字', levels: { takeaway: '写好了。' } });
  });

  it('what one has changed by hand is written over only when one says so', async () => {
    await open({ status: 'error', userEdited: true });
    regenerate.mockRejectedValueOnce(new ApiClientError(409, 'USER_EDITED_PROTECTED', 'protected'));
    fireEvent.click(retry()!);
    const over = await within(card()).findByRole('button', { name: '覆盖重新生成' });
    expect(card()).toHaveTextContent('这张卡你手动改过，重新生成会覆盖你的修改。');
    regenerate.mockImplementation(async () => written);
    fireEvent.click(over);
    await waitFor(() => expect(payload().status).toBe('ready'));
    expect(regenerate).toHaveBeenLastCalledWith('ws_lecture', ID, { forceOverwrite: true });
  });

  it('a card that arrives after another document was opened is not put into that one', async () => {
    await open({ status: 'error', levels: empty });
    let arrive!: () => void;
    regenerate.mockReturnValue(new Promise((resolve) => (arrive = () => resolve(written))));
    fireEvent.click(retry()!);
    await waitFor(() => expect(regenerate).toHaveBeenCalled());
    const other = emptySnapshot(createWorkspace('另一份文档', 'ws_other'));
    other.boxes.push(createBox({ type: 'note', workspaceId: 'ws_other', id: 'other note' }));
    act(() => store().loadSnapshot(other));
    await act(async () => arrive());
    expect(store().snapshot!.boxes.map((b) => b.id)).toEqual(['other note']);
  });

  it('its words cannot be changed meanwhile', async () => {
    await open({ status: 'pending' });
    fireEvent.doubleClick(words());
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('what one can do with the picked one', () => {
  const FIRST = cardId('窗口平移');
  const tools = () => screen.queryByRole('toolbar', { name: '这张卡片' });
  const pick = async (...ids: string[]) => {
    act(() => store().setSelectedBoxIds(ids));
    await settled();
  };

  it('is offered for one card, not for several, and not while one writes in it', async () => {
    await open();
    expect(tools()).toBeNull();
    await pick(FIRST);
    expect(within(tools()!).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['笔记', '追问', '互动图解', '连线', '编辑', '删除']);
    await pick(FIRST, ID);
    expect(tools()).toBeNull();
    await pick(FIRST);
    fireEvent.click(within(tools()!).getByRole('button', { name: '编辑' }));
    expect(screen.getByRole('textbox', { name: '这张卡的一句话' })).toBeInTheDocument();
    expect(tools()).toBeNull();
  });

  it('a note and a question stand with the card, and are open for writing', async () => {
    await open();
    await pick(FIRST);
    fireEvent.click(within(tools()!).getByRole('button', { name: '笔记' }));
    await settled();
    expect(store().snapshot!.boxes.at(-1)).toMatchObject({ type: 'note', homeId: FIRST });
    expect(screen.getByRole('textbox', { name: '编辑笔记' })).toHaveFocus();
    await pick(FIRST);
    fireEvent.click(within(tools()!).getByRole('button', { name: '追问' }));
    await settled();
    expect(store().snapshot!.boxes.at(-1)).toMatchObject({ type: 'qa', homeId: FIRST, payload: { messages: [] } });
    expect(screen.getByRole('textbox', { name: '追问内容' })).toHaveFocus();
  });

  it('a question is about the words selected in the card, if there are some', async () => {
    await open();
    await pick(FIRST);
    const text = document.createTreeWalker(card('窗口平移').querySelector('.mx-card-text')!, NodeFilter.SHOW_TEXT).nextNode() as Text;
    window.getSelection()!.setBaseAndExtent(text, 0, text, 4);
    fireEvent.click(within(tools()!).getByRole('button', { name: '追问' }));
    expect(store().snapshot!.boxes.at(-1)).toMatchObject({ payload: { quote: { boxId: FIRST, text: '窗口平移', ranges: [] } } });
    window.getSelection()!.removeAllRanges();
  });
});
