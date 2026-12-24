// What one adds to a card, where it stands on the canvas: notes, questions, pages of the original.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createBox } from '../../../src/shared/factories';
import type { BoxPayloadMap, ExtraBox, NoteBox, PageSpot, QABox, WorkspaceSnapshot } from '../../../src/shared/types';
import { api } from '../../../src/web/api/client';
import { configureWorkspaceStore, findBox } from '../../../src/web/store/workspaceStore';
import { openLecture, settled, store } from '../../helpers/canvas';
import { cardId, makeLecture, onPage } from '../../helpers/lecture';

const qaStream = vi.spyOn(api, 'qaStream');

/** A lecture of two cards; the first has the block. */
async function openWith<T extends ExtraBox['type']>(type: T, payload: Partial<BoxPayloadMap[T]> = {}) {
  await openLecture(
    makeLecture({
      tree: [{ title: 'A', pages: [1, 3] }, { title: 'B', pages: [4, 6] }],
      extras: (ws) => [createBox<ExtraBox['type']>({ type, workspaceId: ws, id: 'it', homeId: cardId('A'), payload })],
    }),
    'nested',
  );
}
const block = (id = 'it') => document.querySelector<HTMLElement>(`[data-box-id="${id}"]`)!;
const pick = async (id = 'it') => {
  act(() => store().setSelectedBoxIds([id]));
  await settled();
};

describe('a note', () => {
  const open = (markdownContent = '**自己的理解** $x^2$\n\n- [ ] 复习例题 3.4') => openWith('note', { markdownContent, tags: ['复习'] });
  const payload = () => (findBox(store(), 'it') as NoteBox).payload;
  const write = () => fireEvent.doubleClick(block().querySelector('[data-note-content]')!);
  const editor = () => within(block()).getByRole('textbox', { name: '编辑笔记' });

  it('is Markdown with formulas, and has its tags', async () => {
    await open();
    expect(block().querySelector('strong')).toHaveTextContent('自己的理解');
    expect(block().querySelector('.katex')).not.toBeNull();
    expect(within(block()).getByText('复习')).toBeInTheDocument();
  });

  it('a double click is for writing; leaving keeps what is written, as one step to undo', async () => {
    await open();
    write();
    fireEvent.change(editor(), { target: { value: '# 新标题' } });
    fireEvent.blur(editor());
    expect(block().querySelector('h1')).toHaveTextContent('新标题');
    act(() => store().undo());
    expect(payload().markdownContent).toContain('自己的理解');
    expect(store().canUndo()).toBe(false);
  });

  it('Escape is done with it as well: what is written is never thrown away', async () => {
    await open();
    write();
    fireEvent.change(editor(), { target: { value: '想到一半' } });
    fireEvent.keyDown(editor(), { key: 'Escape' });
    expect(payload().markdownContent).toBe('想到一半');
    expect(within(block()).queryByRole('textbox')).toBeNull();
  });

  it('but not while an input method is at work: there it only gives up a word', async () => {
    await open();
    write();
    fireEvent.change(editor(), { target: { value: 'jieguo' } });
    fireEvent.keyDown(editor(), { key: 'Escape', isComposing: true });
    expect(editor()).toHaveValue('jieguo');
  });

  it('an empty one says how to begin', async () => {
    await open(' ');
    expect(block()).toHaveTextContent('双击开始写');
  });

  it('a click on a task ticks it', async () => {
    await open();
    fireEvent.click(block().querySelector('input[type="checkbox"]')!);
    expect(payload().markdownContent).toContain('- [x] 复习例题 3.4');
  });

  it('the picked one can have another of the nine colours; they stand beside it, so it stays as large as it is', async () => {
    await open();
    expect(screen.queryByRole('radiogroup', { name: '便签颜色' })).toBeNull();
    await pick();
    expect(within(block()).queryByRole('radiogroup')).toBeNull();
    const colors = within(screen.getByRole('toolbar', { name: '这张卡片' })).getByRole('radiogroup', { name: '便签颜色' });
    expect(within(colors).getAllByRole('radio')).toHaveLength(9);
    fireEvent.click(within(colors).getByRole('radio', { name: '紫色' }));
    expect(within(colors).getByRole('radio', { name: '紫色' })).toHaveAttribute('aria-checked', 'true');
    expect(payload().colorTheme).toBe('purple');
    expect(block().style.background).toContain('--sk-purple-surface');
  });
});

describe('a question', () => {
  const asked = [
    { id: 'm1', role: 'user' as const, content: '为什么梯度要平行？', createdAt: '' },
    { id: 'm2', role: 'assistant' as const, content: '因为方向导数为 **0**。', createdAt: '' },
  ];
  const open = (more: Partial<BoxPayloadMap['qa']> = {}) => openWith('qa', { quote: onPage(2, '引入新变量 λ'), messages: asked, ...more });
  const messages = () => (findBox(store(), 'it') as QABox).payload.messages;
  const field = () => within(block()).getByRole('textbox', { name: '追问内容' });
  const send = () => fireEvent.click(within(block()).getByRole('button', { name: '发送' }));

  beforeEach(() => void qaStream.mockReset());

  it('shows the words it is about, the question and the answer', async () => {
    await open();
    expect(within(block()).getByRole('button', { name: '引入新变量 λ' })).toBeInTheDocument();
    expect(block()).toHaveTextContent('为什么梯度要平行？');
    expect(block().querySelector('strong')).toHaveTextContent('0');
  });

  it('one that is answered has a line to ask more only when it is picked; an empty one always', async () => {
    await open();
    expect(within(block()).queryByRole('textbox')).toBeNull();
    await pick();
    expect(field()).toHaveAttribute('placeholder', '继续追问…');
    act(() => store().updateBoxPayload<'qa'>('it', { messages: [] }));
    act(() => store().setSelectedBoxIds([]));
    await settled();
    expect(field()).toHaveAttribute('placeholder', '针对引用内容提个问题吧');
  });

  it('saves first, shows the answer as it comes, and keeps question and answer together as one step', async () => {
    const save = vi.fn(async () => {});
    let emit!: Parameters<typeof api.qaStream>[2];
    let finish!: () => void;
    qaStream.mockImplementation((_ws, _body, onEvent) => {
      emit = onEvent;
      return new Promise<void>((resolve) => (finish = resolve));
    });
    await open();
    configureWorkspaceStore({ save });
    act(() => store().updateBoxPayload<'fold'>(cardId('B'), { title: '改过' })); // something not saved yet
    await pick();
    fireEvent.change(field(), { target: { value: '能举个例子吗？' } });
    send();
    await waitFor(() => expect(qaStream).toHaveBeenCalledWith('ws_lecture', { qaBoxId: 'it', question: '能举个例子吗？' }, expect.any(Function)));
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(qaStream.mock.invocationCallOrder[0]);
    expect(block()).toHaveTextContent('能举个例子吗？');
    expect(block()).toHaveTextContent('思考中…');
    act(() => emit({ type: 'delta', text: '例如在圆' }));
    act(() => emit({ type: 'delta', text: '上求最值。' }));
    expect(block()).toHaveTextContent('例如在圆上求最值。');
    expect(messages()).toHaveLength(2);
    act(() => emit({ type: 'done', text: '例如在圆上求最值。' }));
    await act(async () => finish());
    expect(messages().slice(2)).toEqual([expect.objectContaining({ role: 'user', content: '能举个例子吗？' }), expect.objectContaining({ role: 'assistant', content: '例如在圆上求最值。' })]);
    act(() => store().undo());
    expect(messages()).toHaveLength(2);
  });

  it('says why there is no answer, and has the question ready to be sent again', async () => {
    qaStream.mockImplementation(async (_ws, _body, onEvent) => onEvent({ type: 'error', code: 'NO_MODEL_CONFIGURED', message: '还没有配置强模型' }));
    await open();
    await pick();
    fireEvent.change(field(), { target: { value: '再解释一下' } });
    send();
    expect(await within(block()).findByRole('alert')).toHaveTextContent('还没有配置强模型');
    expect(field()).toHaveValue('再解释一下');
    expect(messages()).toHaveLength(2);
  });

  const lookElsewhere = async () => {
    for (const view of ['tree', 'nested'] as const) {
      act(() => store().setView(view));
      await settled();
    }
  };

  it('one that is written but not sent is kept with the document; it is no step to undo', async () => {
    await open({ messages: [] });
    fireEvent.change(field(), { target: { value: '等会儿再问' } });
    fireEvent.blur(field());
    expect((findBox(store(), 'it') as QABox).payload.draft).toBe('等会儿再问');
    expect(store().canUndo()).toBe(false);
    await lookElsewhere();
    expect(field()).toHaveValue('等会儿再问');
  });

  it('goes on while one looks at something else: the answer so far is there again, and so is what went wrong', async () => {
    let emit!: Parameters<typeof api.qaStream>[2];
    let finish!: () => void;
    qaStream.mockImplementation((_ws, _body, onEvent) => {
      emit = onEvent;
      return new Promise<void>((resolve) => (finish = resolve));
    });
    await open({ messages: [] });
    fireEvent.change(field(), { target: { value: '再解释一下' } });
    send();
    await waitFor(() => expect(qaStream).toHaveBeenCalled());
    act(() => emit({ type: 'delta', text: '因为两条' }));
    await lookElsewhere();
    expect(block()).toHaveTextContent('再解释一下因为两条');
    expect(field()).toBeDisabled();
    act(() => store().setView('tree'));
    await settled();
    act(() => emit({ type: 'error', code: 'INTERNAL', message: '网络断了' }));
    await act(async () => finish());
    act(() => store().setView('nested'));
    await settled();
    expect(within(block()).getByRole('alert')).toHaveTextContent('网络断了');
    expect(field()).toHaveValue('再解释一下');
  });

  it('an answer that comes while another document is open is in its own when that is open again', async () => {
    let finish!: () => void;
    qaStream.mockImplementation((_ws, _body, onEvent) => new Promise<void>((resolve) => (finish = () => (onEvent({ type: 'done', text: '到了。' }), resolve()))));
    const save = vi.fn(async (_s: WorkspaceSnapshot) => {});
    await open({ messages: [] });
    configureWorkspaceStore({ save });
    fireEvent.change(field(), { target: { value: '到了没有？' } });
    send();
    await waitFor(() => expect(qaStream).toHaveBeenCalled());
    const own = save.mock.lastCall![0];
    const other = makeLecture({ tree: [{ title: 'C', pages: [1, 3] }] });
    other.workspace.id = 'ws_other';
    act(() => store().loadSnapshot(other));
    await act(async () => finish());
    expect(store().snapshot).toBe(other);
    act(() => store().loadSnapshot(own));
    await settled();
    expect(messages().map((m) => m.content)).toEqual(['到了没有？', '到了。']);
    expect((findBox(store(), 'it') as QABox).payload.draft).toBeUndefined();
  });

  it('Enter sends it; Shift+Enter, and the Enter that picks a Chinese word, do not', async () => {
    qaStream.mockReturnValue(new Promise(() => {}));
    await open();
    await pick();
    fireEvent.change(field(), { target: { value: '为什么' } });
    fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
    expect(block()).not.toHaveTextContent('思考中…');
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(block()).toHaveTextContent('思考中…');
    await settled();
  });

  it('a long answer shows its beginning, and all of it when asked', async () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(900);
    onTestFinished(() => height.mockRestore());
    await open();
    const answer = () => block().querySelector<HTMLElement>('.mx-answer')!;
    expect(answer()).toHaveAttribute('data-cut', 'true');
    fireEvent.click(within(block()).getByRole('button', { name: '展开全文' }));
    expect(answer()).toHaveAttribute('data-cut', 'false');
    expect(within(block()).getByRole('button', { name: '收起' })).toBeInTheDocument();
    expect(store().ui.selectedBoxIds).toEqual([]); // reading on does not pick it
  });

  it('分叉: another question from the same place, with the same card, ready to be written', async () => {
    await open();
    expect(within(block()).queryByRole('button', { name: '分叉' })).toBeNull();
    await pick();
    fireEvent.click(within(block()).getByRole('button', { name: '分叉' }));
    await settled();
    const fork = store().snapshot!.boxes.at(-1) as QABox;
    expect(fork).toMatchObject({ homeId: cardId('A'), payload: { parentQABoxId: 'it', quote: { page: 2, text: '引入新变量 λ' }, messages: [] } });
    expect(block(fork.id)).toHaveTextContent('分支');
    expect(within(block(fork.id)).getByRole('textbox', { name: '追问内容' })).toHaveFocus();
  });
});

describe('the words something is about', () => {
  const spot = (page: number): PageSpot => ({ sourceId: 'src', page, y: 0.2 });
  const open = (view: 'read' | 'nested', payload: Partial<BoxPayloadMap['note']> = {}, page = spot(2)) =>
    openLecture(
      makeLecture({
        tree: [{ title: 'A', pages: [1, 3] }, { title: 'B', pages: [4, 6] }],
        extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'it', page, payload: { markdownContent: '考过', colorTheme: 'green', quote: onPage(2, '两个特征值'), ...payload } })],
      }),
      view,
    );
  const said = () => within(block()).queryByRole('button', { name: '两个特征值' });

  it('a note on words is an annotation, and has them in its colour', async () => {
    await open('nested');
    expect(block().querySelector('.mx-block-head')).toHaveTextContent('批注');
    expect(said()!.style.borderColor).toBe('var(--sk-green-mid)');
    act(() => store().updateBoxPayload<'note'>('it', { quote: undefined }));
    expect(block().querySelector('.mx-block-head')).toHaveTextContent('我的笔记');
    expect(said()).toBeNull();
  });

  it('they lead to their page in 通读, and light up there', async () => {
    await open('nested');
    fireEvent.click(said()!);
    expect(store().snapshot!.workspace.view).toBe('read');
    expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: onPage(2, '两个特征值') });
    expect(store().ui.selectedBoxIds).toEqual([]);
  });

  it('those of a card or an answer lead to it, in the view that is open', async () => {
    await open('nested', { quote: { text: '两个特征值', boxId: cardId('B'), ranges: [] } });
    fireEvent.click(said()!);
    expect(store().snapshot!.workspace.view).toBe('nested');
    expect(store().ui.goTo).toMatchObject({ kind: 'box', id: cardId('B') });
  });

  it('are not said again beside their page, but where the note was carried to another one', async () => {
    const shown = await open('read');
    expect(said()).toBeNull();
    shown.unmount();
    await open('read', {}, spot(3));
    expect(said()).not.toBeNull();
  });

  it('nor beside the text they are in, where a file has no pages', async () => {
    const quote = { text: '两个特征值', boxId: cardId('A'), ranges: [{ paragraphIndex: 0, start: 0, end: 5 }] };
    const lecture = (homeId: string) =>
      makeLecture({
        kind: 'docx', pageCount: null, tree: [{ title: 'A', text: ['两个特征值都很大'] }, { title: 'B', text: ['又一段'] }],
        extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'it', homeId, payload: { quote } })],
      });
    const shown = await openLecture(lecture(cardId('A')));
    expect(said()).toBeNull();
    shown.unmount();
    await openLecture(lecture(cardId('B')));
    expect(said()).not.toBeNull();
  });
});

describe('a page of the original', () => {
  const open = (more: Partial<BoxPayloadMap['source']> = {}) => openWith('source', { sourceFileId: 'src', pageNumber: 4, caption: '图 3.2 约束面与等高线', ...more });

  it('shows the page and what it is; pressed, it fills the window and can be enlarged', async () => {
    await open();
    expect(block()).toHaveTextContent('图 3.2 约束面与等高线');
    expect(within(block()).getByTestId('pdf-page-canvas')).toBeInTheDocument();
    fireEvent.click(within(block()).getByRole('button', { name: '放大查看' }));
    const large = screen.getByRole('dialog', { name: '原文切片 P.4' });
    fireEvent.click(within(large).getByRole('button', { name: '放大' }));
    expect(large).toHaveTextContent('150%');
    fireEvent.keyDown(large, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a picture that was cut out is shown instead of the page', async () => {
    await open({ imageUrl: '/img/fig.png' });
    expect(block().querySelector('img')).toHaveAttribute('src', '/img/fig.png');
  });
});
