// What the user adds stands with a card or with a page: it says so itself (homeId, page), and no line is stored.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBox } from '../../src/shared/factories';
import { outlineOf } from '../../src/shared/outline';
import type { ExtraBox, FoldBox, QABox } from '../../src/shared/types';
import { addForPage, addNote, addPageOfOriginal, forkQaBox, putBlock, spawnInteractive, spawnQaBranch } from '../../src/web/components/shared/boxActions';
import { configureWorkspaceStore, findBox, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { cardId, highlight, makeLecture, onPage } from '../helpers/lecture';

const st = () => useWorkspaceStore.getState();
const card = (t: string) => findBox(st(), cardId(t), 'fold') as FoldBox;
const ui = () => st().ui;

beforeEach(() => {
  vi.useFakeTimers();
  configureWorkspaceStore({ save: async () => undefined });
  st().loadSnapshot(
    makeLecture({
      tree: [{ title: 'A', pages: [1, 3] }, { title: 'B', kids: [{ title: 'b', pages: [4, 6] }] }],
      extras: (ws) => [createBox({ type: 'link', workspaceId: ws, id: 'video', homeId: cardId('b') }), createBox({ type: 'note', workspaceId: ws, id: 'loose' }), highlight(ws, 'marked', onPage(5, '特征值'))],
    }),
  );
});
afterEach(() => {
  st().reset();
  vi.useRealTimers();
});

describe('questions and interactive figures', () => {
  it('a question about words of a card stands with it; one step back takes it away', () => {
    const qa = spawnQaBranch(card('A'), '两个特征值');
    expect(qa).toMatchObject({ type: 'qa', homeId: cardId('A'), payload: { quote: { text: '两个特征值', boxId: cardId('A'), ranges: [] }, parentQABoxId: null } });
    expect(st().snapshot!.edges).toEqual([]);
    expect(ui().selectedBoxIds).toEqual([qa.id]);
    expect(ui().goTo).toMatchObject({ kind: 'box', id: qa.id });
    st().undo();
    expect(findBox(st(), qa.id)).toBeUndefined();
  });

  it('one about all of a card names no words', () => {
    expect(spawnQaBranch(card('A'), '').payload).not.toHaveProperty('quote');
  });

  it('a question about an answer, and one that branches off, stand with the same card, after the one they come from', () => {
    const first = spawnQaBranch(card('A'), 'M');
    const other = spawnQaBranch(card('A'), 'R');
    const under = spawnQaBranch(first, '一句回答');
    const branch = forkQaBox(findBox(st(), first.id, 'qa') as QABox);
    expect(under).toMatchObject({ homeId: cardId('A'), payload: { parentQABoxId: first.id, quote: { boxId: first.id, text: '一句回答' } } });
    expect(findBox(st(), branch, 'qa')).toMatchObject({ homeId: cardId('A'), payload: { parentQABoxId: first.id, quote: { boxId: cardId('A'), text: 'M' }, messages: [] } });
    const order = outlineOf(st().snapshot!).chapters[0].cards[0].extras.map((e) => e.id);
    expect(order).toEqual([first.id, under.id, branch, other.id]);
  });

  it('an interactive figure knows the card it is made from', () => {
    const box = spawnInteractive(card('b'), { title: '特征值 · 互动图解', prompt: '拖动两个特征值' });
    expect(box).toMatchObject({ homeId: cardId('b'), payload: { title: '特征值 · 互动图解', prompt: '拖动两个特征值', contextBoxId: cardId('b'), status: 'idle' } });
  });
});

describe('notes', () => {
  it('goes to the card it is written for, and is open for writing', () => {
    const note = addNote(cardId('b'))!;
    expect(note).toMatchObject({ type: 'note', homeId: cardId('b') });
    expect(ui().selectedBoxIds).toEqual([note.id]);
  });

  it('without one it stands by itself', () => {
    expect(addNote(null)).toMatchObject({ homeId: null });
  });
});

describe('made for a page of the file', () => {
  const on = (page: number, y = 0, others: Record<string, number> = {}) => ({ spot: { sourceId: 'src', page, y }, others });
  const box = (id: string) => findBox(st(), id) as ExtraBox;

  it.each(['note', 'qa', 'interactive'] as const)('%s: it belongs to the page, is picked, and the canvas goes there', (type) => {
    const made = addForPage(type, on(2, 0.4))!;
    expect(made).toMatchObject({ type, homeId: null, page: { sourceId: 'src', page: 2, y: 0.4 } });
    expect(ui().selectedBoxIds).toEqual([made.id]);
    expect(ui().goTo).toMatchObject({ kind: 'box', id: made.id });
    expect(outlineOf(st().snapshot!).chapters[0].cards[0].extras.map((e) => e.id)).toEqual([made.id]);
  });

  it('what stands beside the page already keeps its height; all of it is one step', () => {
    const first = addForPage('note', on(2))!;
    const second = addForPage('note', on(2, 0.1, { [first.id]: 0.3 }))!;
    expect([box(first.id).page!.y, box(second.id).page!.y]).toEqual([0.3, 0.1]);
    st().undo();
    expect(findBox(st(), second.id)).toBeUndefined();
    expect(box(first.id).page!.y).toBe(0);
  });

  it('a question that comes from one for a page stays with the page', () => {
    const first = addForPage('qa', on(5, 0.2)) as QABox;
    const under = spawnQaBranch(first, '一句回答');
    expect([under.page, box(forkQaBox(first)).page]).toEqual([first.page, first.page]);
    expect(under.homeId).toBeNull();
  });

  it('nothing without a document', () => {
    st().reset();
    expect(addForPage('note', on(1))).toBeNull();
  });
});

describe('carried somewhere else', () => {
  const box = (id: string) => findBox(st(), id) as ExtraBox;
  const extrasOf = (t: string) => outlineOf(st().snapshot!).chapters.flatMap((c) => [...c.cards, ...c.kids.flatMap((k) => k.cards)]).find((c) => c.box.id === cardId(t))!.extras.map((e) => e.id);

  it('to a page: it is no longer of its card; the canvas does not go anywhere for it, the pointer is there', () => {
    const { goTo } = ui();
    putBlock('video', { to: 'page', spot: { sourceId: 'src', page: 2, y: 0.5 }, others: {} });
    expect(ui().goTo).toBe(goTo);
    expect(box('video')).toMatchObject({ homeId: null, page: { sourceId: 'src', page: 2, y: 0.5 } });
    expect(ui().selectedBoxIds).toEqual(['video']);
    expect([extrasOf('A'), extrasOf('b')]).toEqual([['video'], []]);
    st().undo();
    expect(box('video')).toMatchObject({ homeId: cardId('b'), page: null });
  });

  it('to a card: it is no longer of its page, and comes last', () => {
    const note = addForPage('note', { spot: { sourceId: 'src', page: 1, y: 0 }, others: {} })!;
    putBlock(note.id, { to: 'card', cardId: cardId('b') });
    expect(box(note.id)).toMatchObject({ homeId: cardId('b'), page: null });
    putBlock('loose', { to: 'card', cardId: cardId('b') });
    putBlock('video', { to: 'card', cardId: cardId('A') });
    putBlock('video', { to: 'card', cardId: cardId('b') });
    expect(extrasOf('b')).toEqual([note.id, 'loose', 'video']);
  });

  it('the questions asked after it go along, those that stand elsewhere stay', () => {
    const first = spawnQaBranch(card('A'), 'M');
    const [near, far] = [spawnQaBranch(first, 'x'), spawnQaBranch(first, 'y')];
    putBlock(far.id, { to: 'card', cardId: cardId('b') });
    putBlock(first.id, { to: 'page', spot: { sourceId: 'src', page: 2, y: 0 }, others: {} });
    expect([first.id, near.id, far.id].map((id) => [box(id).homeId, box(id).page?.page])).toEqual([[null, 2], [null, 2], [cardId('b'), undefined]]);
  });

  it('what is not there any more goes nowhere', () => {
    const before = st().snapshot;
    putBlock('gone', { to: 'card', cardId: cardId('b') });
    putBlock(cardId('A'), { to: 'card', cardId: cardId('b') }); // a card is no block: it has a place in the framework
    expect(st().snapshot).toBe(before);
  });
});

describe('a page of the original put into the lecture', () => {
  it('goes to the card that speaks about the page', () => {
    expect(addPageOfOriginal('src', 5)).toMatchObject({ type: 'source', homeId: cardId('b'), payload: { sourceFileId: 'src', pageNumber: 5, caption: 'lecture.pdf · 第 5 页' } });
  });

  it('or to the card that is selected, also when what is selected was added to it or is marked on its pages', () => {
    st().setSelectedBoxIds([cardId('A')]);
    expect(addPageOfOriginal('src', 5)).toMatchObject({ homeId: cardId('A') });
    st().setSelectedBoxIds(['video']);
    expect(addPageOfOriginal('src', 1)).toMatchObject({ homeId: cardId('b') });
    st().setSelectedBoxIds(['marked']);
    expect(addPageOfOriginal('src', 1)).toMatchObject({ homeId: cardId('b') });
  });

  it('or to the card or the page it is let go on', () => {
    st().setSelectedBoxIds([cardId('A')]);
    expect(addPageOfOriginal('src', 1, { to: 'card', cardId: cardId('b') })).toMatchObject({ homeId: cardId('b'), page: null });
    const spot = { sourceId: 'src', page: 2, y: 0.5 };
    expect(addPageOfOriginal('src', 1, { to: 'page', spot, others: {} })).toMatchObject({ homeId: null, page: spot });
  });

  it('does nothing without a document', () => {
    st().reset();
    expect(addPageOfOriginal('src', 1)).toBeNull();
    expect(addNote(null)).toBeNull();
  });
});
