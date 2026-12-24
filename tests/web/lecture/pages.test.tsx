// What one makes for a page of the file: from the plus on the page, with a double click beside it, with a key; and how it
// is carried to another page or onto a card.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createBox } from '../../../src/shared/factories';
import type { ExtraBox } from '../../../src/shared/types';
import { useSight } from '../../../src/web/store/sight';
import { findBox } from '../../../src/web/store/workspaceStore';
import { ROOM } from '../../../src/web/views/stage';
import { onScreen, openLecture, piece, settled, store } from '../../helpers/canvas';
import { cardId, makeLecture, nodeId, shape } from '../../helpers/lecture';

const at = (page: number, y = 0) => ({ sourceId: 'src', page, y });
const lecture = (more: Partial<Parameters<typeof makeLecture>[0]> = {}) =>
  makeLecture({
    pageCount: 8,
    tree: [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [4, 5] }],
    extras: (ws) => [
      createBox({ type: 'note', workspaceId: ws, id: 'note', page: at(3), payload: { markdownContent: '## 为什么是 M\n\n因为……' } }),
      createBox({ type: 'link', workspaceId: ws, id: 'video', page: at(3, 0.6), payload: { title: '公开课' } }),
      createBox({ type: 'note', workspaceId: ws, id: 'of A', homeId: cardId('A'), payload: { markdownContent: '读过' } }),
    ],
    ...more,
  });
const page = (n: number) => `page:src:${n}`;
const pane = () => document.querySelector<HTMLElement>('.react-flow__pane')!;
const canvas = () => screen.getByTestId('maxlec-canvas');
const last = () => store().snapshot!.boxes.at(-1) as ExtraBox;
const box = (id: string) => findBox(store(), id) as ExtraBox;
const block = (id: string) => document.querySelector<HTMLElement>(`[data-box-id="${id}"]`)!;
const goTo = async (n: number) => {
  act(() => store().goTo({ kind: 'page', sourceId: 'src', page: n }));
  await settled();
};

afterEach(() => vi.useRealTimers());

describe('something new for a page', () => {
  const make = (n: number, what: string) => fireEvent.click(within(screen.getByRole('group', { name: `给第 ${n} 页新建` })).getByRole('button', { name: what }));

  it('a note from the plus on the page: it stands beside that page, open for writing', async () => {
    await openLecture(lecture());
    make(2, '笔记');
    await settled();
    expect(last()).toMatchObject({ type: 'note', homeId: null, page: at(2) });
    const [two, note] = [onScreen(page(2)), onScreen(last().id)];
    expect([note.left > two.right, Math.round(note.top - two.top)]).toEqual([true, 0]);
    expect(screen.getByRole('textbox', { name: '编辑笔记' })).toHaveFocus();
  });

  it('comes under what is there already: the card, and what was made before', async () => {
    await openLecture(lecture());
    make(1, '追问');
    await settled();
    expect(last()).toMatchObject({ type: 'qa', page: { page: 1 } });
    expect(onScreen(last().id).top).toBeGreaterThan(onScreen('of A').bottom);
    expect(screen.getByRole('textbox', { name: '追问内容' })).toHaveAttribute('placeholder', '就第 1 页提个问题吧');
    await goTo(3); // a page has its plus when one is near it
    make(3, '互动图解');
    await settled();
    expect(last()).toMatchObject({ type: 'interactive', page: { page: 3 } });
    expect(onScreen(last().id).top).toBeGreaterThan(onScreen('video').bottom);
  });

  const title = () => screen.getByRole('textbox', { name: '这张卡的标题' });

  it('a card of one\'s own stands beside the page, and in the framework after what speaks about the pages before it', async () => {
    await openLecture(lecture({ extras: () => [] }));
    await goTo(3);
    make(3, '卡片');
    await settled();
    expect(shape(store().snapshot!)).toBe('A 新卡片 B');
    const [id] = store().ui.selectedBoxIds;
    expect(findBox(store(), id, 'fold')!.payload.pages).toEqual([3, 3]);
    const [three, card] = [onScreen(page(3)), onScreen(id)];
    expect([card.left > three.right, Math.round(card.top - three.top)]).toEqual([true, 0]);
    expect(title()).toHaveFocus();
    fireEvent.change(title(), { target: { value: '结构张量' } });
    fireEvent.keyDown(title(), { key: 'Enter', metaKey: true });
    expect(shape(store().snapshot!)).toBe('A 结构张量 B');
  });

  it('the plus opens with the keyboard as well, and Escape closes it', async () => {
    await openLecture(lecture());
    const plus = screen.getByRole('button', { name: '给第 2 页新建' });
    fireEvent.click(plus);
    expect(plus).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('group', { name: '给第 2 页新建' })).toContainElement(document.activeElement as HTMLElement);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(plus).toHaveAttribute('aria-expanded', 'false');
    expect(plus).toHaveFocus();
  });

  it('a double click beside a page writes a note at that height', async () => {
    await openLecture(lecture());
    await goTo(6);
    const six = onScreen(page(6));
    fireEvent.doubleClick(pane(), { clientX: six.right + 120, clientY: six.top + (six.bottom - six.top) / 4 });
    await settled();
    expect(last()).toMatchObject({ type: 'note', page: { sourceId: 'src', page: 6, y: expect.closeTo(0.25, 2) } });
    expect(screen.getByRole('textbox', { name: '编辑笔记' })).toHaveFocus();
  });

  it('N writes one for the page one is reading; not while one types, and not in the folded file', async () => {
    await openLecture(lecture());
    await goTo(6);
    fireEvent.keyDown(document.body, { key: 'n' });
    await settled();
    expect(last()).toMatchObject({ type: 'note', page: { page: 6 } });
    const count = store().snapshot!.boxes.length;
    fireEvent.keyDown(screen.getByRole('textbox', { name: '编辑笔记' }), { key: 'n' });
    act(() => store().setLevel('topic'));
    await settled();
    fireEvent.keyDown(document.body, { key: 'n' });
    expect(store().snapshot!.boxes).toHaveLength(count);
  });

  it('in the other views N writes a note for the card that is picked', async () => {
    await openLecture(lecture(), 'nested');
    fireEvent.keyDown(document.body, { key: 'n' });
    expect(store().snapshot!.boxes).toHaveLength(5);
    act(() => store().setSelectedBoxIds([cardId('B')]));
    fireEvent.keyDown(document.body, { key: 'n' });
    expect(last()).toMatchObject({ type: 'note', homeId: cardId('B') });
  });

  it('in a file without pages it is for the words of a card: from their plus, beside them, or where one reads', async () => {
    await openLecture(makeLecture({ kind: 'docx', pageCount: null, tree: [{ title: 'A', text: ['一段'] }, { title: 'B', text: ['又一段'] }] }));
    fireEvent.click(within(screen.getByRole('group', { name: '给「B」新建' })).getByRole('button', { name: '笔记' }));
    await settled();
    expect(last()).toMatchObject({ type: 'note', homeId: cardId('B'), page: null });
    const words = onScreen(`text:${cardId('A')}`);
    fireEvent.doubleClick(pane(), { clientX: words.right + 400, clientY: words.top + 10 });
    await settled();
    expect(last()).toMatchObject({ type: 'note', homeId: cardId('A'), page: null });
    fireEvent.click(within(screen.getByRole('group', { name: '给「A」新建' })).getByRole('button', { name: '卡片' }));
    await settled();
    expect(shape(store().snapshot!)).toBe('A 新卡片 B');
    expect(title()).toHaveFocus();
    act(() => {
      store().setSelectedBoxIds([]);
      useSight.setState({ page: null, sectionId: nodeId('B') });
    });
    fireEvent.keyDown(document.body, { key: 'N', shiftKey: true });
    expect(store().snapshot!.boxes.filter((b) => b.type === 'note' && b.homeId === cardId('B'))).toHaveLength(2);
  });
});

describe('the page something was made for', () => {
  it('is written on it among the boxes, and leads back to that page', async () => {
    await openLecture(lecture(), 'nested');
    expect(within(block('of A')).queryByRole('button', { name: /^回到第/ })).toBeNull();
    fireEvent.click(within(piece('video')!).getByRole('button', { name: '回到第 3 页' }));
    expect(store().ui.openBoxId).toBeNull();
    expect(store().snapshot!.workspace.view).toBe('read');
    expect(store().ui.goTo).toMatchObject({ kind: 'page', sourceId: 'src', page: 3 });
  });

  it('is not repeated beside the page itself', async () => {
    await openLecture(lecture());
    expect(screen.queryByRole('button', { name: /^回到第/ })).toBeNull();
  });
});

describe('carried to another place', () => {
  const down = (el: Element, clientX: number, clientY: number) => fireEvent.pointerDown(el, { clientX, clientY, button: 0, isPrimary: true });
  const move = (clientX: number, clientY: number) => fireEvent.pointerMove(window, { clientX, clientY, buttons: 1, isPrimary: true });
  const up = (clientX: number, clientY: number) => fireEvent.pointerUp(window, { clientX, clientY, button: 0, isPrimary: true });
  const take = (id: string, el: Element = block(id)) => {
    const from = onScreen(id);
    down(el, from.left + 30, from.top + 12);
    return from;
  };

  it('to the side of another page: there it belongs from now on, at that height', async () => {
    await openLecture(lecture());
    await goTo(3);
    take('note');
    const four = onScreen(page(4));
    move(four.left + 40, four.top + 200);
    expect(canvas()).toHaveAttribute('data-carrying', 'true');
    expect(piece('note')!.className).toContain('mx-carried');
    expect(piece('video')!.className).not.toContain('mx-carried');
    expect(document.querySelector('.mx-carry-name')).toHaveTextContent('为什么是 M');
    up(four.left + 40, four.top + 200);
    await settled();
    expect(box('note')).toMatchObject({ homeId: null, page: { page: 4 } });
    expect(store().ui.selectedBoxIds).toEqual(['note']);
    expect(canvas()).not.toHaveAttribute('data-carrying');
    expect(document.querySelector('.mx-carry-name')).toBeNull();
    act(() => store().undo());
    expect(box('note').page).toEqual(at(3));
  });

  it('onto a card: it is the card\'s from now on', async () => {
    await openLecture(lecture());
    await goTo(3);
    take('note');
    const b = onScreen(cardId('B'));
    move(b.left + 40, b.top + 40);
    expect(document.querySelector('.mx-into')).not.toBeNull();
    up(b.left + 40, b.top + 40);
    expect(box('note')).toMatchObject({ homeId: cardId('B'), page: null });
  });

  it('a card of one\'s own goes to another page, and to the place of that page in the framework', async () => {
    await openLecture(makeLecture({ pageCount: 8, tree: [{ title: 'mine', mine: [1, 1] }, { title: 'A', pages: [1, 2] }, { title: 'B', pages: [4, 5] }] }));
    take(cardId('mine'));
    const two = onScreen(page(2));
    move(two.right + 100, two.top + 40);
    expect(document.querySelector('.mx-into')).toHaveAttribute('data-kind', 'page');
    up(two.right + 100, two.top + 40);
    await settled();
    expect(findBox(store(), cardId('mine'), 'fold')!.payload.pages).toEqual([2, 2]);
    expect(shape(store().snapshot!)).toBe('A mine B');
    expect(Math.round(onScreen(cardId('mine')).top - onScreen(page(2)).top)).toBe(0);
  });

  it('what it was let go on stays where it is, whatever happens above it', async () => {
    await openLecture(lecture({ extras: (ws) => ['x', 'y', 'z'].map((id) => createBox({ type: 'note', workspaceId: ws, id, page: at(3), payload: { markdownContent: id } })) }));
    await goTo(3);
    fireEvent.wheel(pane(), { deltaY: 300 });
    const [b, three] = [onScreen(cardId('B')), onScreen(page(3))];
    take('z');
    move(b.left + 40, b.top + 40);
    up(b.left + 40, b.top + 40);
    await settled();
    expect(onScreen(page(3)).top).toBeGreaterThan(three.top + 50); // nothing holds page 4 down any more
    expect(onScreen(cardId('B')).top).toBeCloseTo(b.top, 0);
  });

  it('it is there at once, and the rest goes out of its way', async () => {
    const moved = new Map<string, Keyframe>();
    Element.prototype.animate = function (this: Element, frames: Keyframe[]) {
      moved.set((this.parentElement as HTMLElement).dataset.id!, frames[0]);
      return {} as Animation;
    } as typeof Element.prototype.animate;
    onTestFinished(() => void delete (Element.prototype as { animate?: unknown }).animate);
    await openLecture(lecture());
    await goTo(3);
    await act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    moved.clear();
    const three = onScreen(page(3));
    take('video');
    move(three.right + 60, three.top - 5);
    up(three.right + 60, three.top - 5);
    await settled();
    await act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    expect(onScreen('video').top).toBeCloseTo(three.top, 0);
    expect(onScreen('note').top).toBeGreaterThan(onScreen('video').bottom);
    expect(moved.get('video')).toEqual({ transform: 'translate(0px, 0px)', opacity: 0 });
    expect(moved.get('note')!.transform).toMatch(/^translate\(0px, -\d/); // from where it stood
    expect(moved.get('note')).not.toHaveProperty('opacity');
  });

  it('the window goes after it when it lands where one cannot see it', async () => {
    const many = (ws: string) => [...Array(7).keys()].map((i) => createBox({ type: 'note', workspaceId: ws, id: `b${i}`, homeId: cardId('B'), payload: { markdownContent: `${i}` } }));
    await openLecture(lecture({ extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', page: at(3), payload: { markdownContent: '笔记' } }), ...many(ws)] }));
    await goTo(3);
    const b = onScreen(cardId('B'));
    expect(onScreen('b6').top).toBeGreaterThan(920);
    take('note');
    move(b.left + 40, b.top + 40);
    up(b.left + 40, b.top + 40);
    await settled();
    expect(onScreen('note').top).toBeGreaterThan(onScreen('b6').top);
    expect(onScreen('note').bottom).toBeLessThan(920);
  });

  it('also when it lands behind the buttons at the foot, and no further than it takes', async () => {
    await openLecture(lecture());
    await goTo(3);
    const four = onScreen(page(4));
    expect(four.top).toBeLessThan(830);
    take('video');
    move(four.left + 40, 850);
    up(four.left + 40, 850);
    await settled();
    expect(box('video')).toMatchObject({ page: { page: 4 } });
    expect(onScreen('video').bottom).toBeCloseTo(920 - ROOM.bottom, 0);
  });

  it('Escape puts it back, and so does letting it go where nothing changes', async () => {
    await openLecture(lecture());
    await goTo(3);
    const before = store().snapshot;
    const from = take('note');
    move(from.left + 30, from.top + 600);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(canvas()).not.toHaveAttribute('data-carrying');
    up(from.left + 30, from.top + 600);
    expect(store().snapshot).toBe(before);
    await goTo(1);
    const a = onScreen(cardId('A'));
    take('of A');
    move(a.left + 10, a.top + 10);
    up(a.left + 10, a.top + 10);
    expect(store().snapshot!.boxes).toEqual(before!.boxes);
  });

  it('a press that hardly moves is a click; one that carried something is not', async () => {
    await openLecture(lecture());
    await goTo(3);
    const tile = block('video');
    const from = take('video', tile);
    move(from.left + 32, from.top + 13);
    up(from.left + 32, from.top + 13);
    fireEvent.click(tile);
    expect(store().ui.openBoxId).toBe('video');
    act(() => store().openBox(null));
    take('video', tile);
    move(from.left + 32, from.top - 200);
    up(from.left + 32, from.top - 200);
    fireEvent.click(tile); // the browser sends it right after
    expect(store().ui.openBoxId).toBeNull();
    await act(() => new Promise<void>((r) => setTimeout(r, 5)));
    fireEvent.click(tile);
    expect(store().ui.openBoxId).toBe('video');
  });

  it('not by what has a use of its own for the pointer, nor what the lecture says', async () => {
    await openLecture(lecture());
    await goTo(3);
    act(() => store().setSelectedBoxIds(['note']));
    const words = block('note').querySelector('[data-note-content]')!;
    const from = take('note', words); // its words can be selected while it is picked
    move(from.left + 30, from.top + 300);
    expect(canvas()).not.toHaveAttribute('data-carrying');
    up(from.left + 30, from.top + 300);
    await goTo(1);
    const a = take(cardId('A'));
    move(a.left + 30, a.top + 300);
    expect(canvas()).not.toHaveAttribute('data-carrying');
    up(a.left + 30, a.top + 300);
  });
});
