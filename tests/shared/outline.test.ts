import { describe, expect, it } from 'vitest';
import { createBox } from '../../src/shared/factories';
import { FILTER_KINDS, branchOf, cardsOf, filterOutline, outlineOf, shownBoxes, type FilterKind, type OutlineNode } from '../../src/shared/outline';
import type { CanvasBox, Quote } from '../../src/shared/types';
import { cardId, makeLecture, nodeId, type Section } from '../helpers/lecture';

const names = (nodes: OutlineNode[]): unknown[] => nodes.map((n) => (n.kids.length ? [n.title, names(n.kids)] : n.title));
const outline = (tree: Section[], more: Partial<Parameters<typeof makeLecture>[0]> = {}) => outlineOf(makeLecture({ tree, ...more }));

describe('the chapters of a lecture', () => {
  it('are the first level of its framework', () => {
    const o = outline([{ title: '光流', pages: [1, 2] }, { title: '角点', kids: [{ title: 'Harris', pages: [3, 4] }] }]);
    expect(names(o.chapters)).toEqual(['光流', ['角点', ['Harris']]]);
    expect(o.chapters.map((c) => c.depth)).toEqual([0, 0]);
  });

  it('may be a single one, with or without others in it', () => {
    expect(names(outline([{ title: '光流', pages: [1, 2] }]).chapters)).toEqual(['光流']);
    expect(names(outline([{ title: '角点', kids: [{ title: 'Harris', pages: [3, 4] }] }]).chapters)).toEqual([['角点', ['Harris']]]);
  });

  it('each have a colour, which everything in them shares', () => {
    const o = outline([{ title: 'A', kids: [{ title: 'a', pages: [1, 1] }] }, { title: 'B', pages: [2, 2] }]);
    expect([o.chapters[0].color, o.chapters[0].kids[0].color, o.chapters[1].color]).toEqual(['blue', 'blue', 'teal']);
    expect(o.chapters[0].kids[0].chapter).toBe(0);
  });
});

describe('pages', () => {
  it('of a card are those of its text, of a section those of everything in it', () => {
    const o = outline([{ title: 'A', kids: [{ title: 'a', pages: [3, 5] }, { title: 'b', kids: [{ title: 'c', pages: [6, 9] }] }] }, { title: 'B' }]);
    expect(o.chapters.map((c) => c.pages)).toEqual([[3, 9], null]);
    expect(o.chapters[0].kids.map((k) => k.pages)).toEqual([[3, 5], [6, 9]]);
    expect(cardsOf(o).map((c) => c.pages)).toEqual([[3, 5], [6, 9]]);
  });

  it('are none in a document without pages', () => {
    const o = outline([{ title: 'A', text: ['第一段', '第二段'] }], { kind: 'markdown', pageCount: null });
    expect(o.chapters[0].pages).toBeNull();
  });
});

describe('cards', () => {
  it('of a section come in the order of the lecture, its own before those of the sections in it', () => {
    const s = makeLecture({ tree: [{ title: 'A', pages: [2, 2], kids: [{ title: 'b', pages: [3, 3] }, { title: 'c', pages: [4, 4] }] }, { title: 'D', pages: [5, 5] }] });
    const late = createBox({ type: 'fold', workspaceId: 'ws_lecture', id: 'first', treeNodeId: nodeId('A'), payload: { title: '开头', paragraphs: [{ sourceParagraphIndex: 0, text: '', pageNumber: 1 }] } });
    s.boxes.push(late);
    expect(cardsOf(outlineOf(s)).map((c) => c.box.id)).toEqual(['first', cardId('A'), cardId('b'), cardId('c'), cardId('D')]);
  });

  it('that the framework lost are kept at the end', () => {
    const s = makeLecture({ tree: [{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [2, 2] }] });
    s.treeNodes = s.treeNodes.filter((n) => n.title !== 'B');
    const o = outlineOf(s);
    expect(o.loose.cards.map((c) => c.box.id)).toEqual([cardId('B')]);
    expect(cardsOf(o).map((c) => c.box.id)).toEqual([cardId('A'), cardId('B')]);
  });

  it('are not lost when a section names a parent that is gone, or sections stand in a circle', () => {
    const s = makeLecture({ tree: [{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [2, 2] }, { title: 'C', pages: [3, 3] }] });
    s.treeNodes[0].parentId = 'gone';
    s.treeNodes[1].parentId = nodeId('C');
    s.treeNodes[2].parentId = nodeId('B');
    const o = outlineOf(s);
    expect(o.chapters.map((c) => c.title)).toEqual(['A']);
    expect(o.loose.cards.map((c) => c.box.id)).toEqual([cardId('B'), cardId('C')]);
  });
});

describe('what the user added', () => {
  const ws = 'ws_lecture';
  const tree: Section[] = [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [3, 4] }];
  const at = (o: ReturnType<typeof outlineOf>, title: string) => cardsOf(o).find((c) => c.box.id === cardId(title))!.extras.map((e) => e.id);

  it('stands with the card it names', () => {
    const o = outline(tree, { extras: () => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('B') }), createBox({ type: 'link', workspaceId: ws, id: 'link', homeId: cardId('A') })] });
    expect([at(o, 'A'), at(o, 'B')]).toEqual([['link'], ['note']]);
    expect(o.loose.extras).toEqual([]);
  });

  it('a question asked about a question stands right after it', () => {
    const qa = (id: string, parent: string | null) => createBox({ type: 'qa', workspaceId: ws, id, homeId: cardId('A'), payload: { parentQABoxId: parent } });
    const o = outline(tree, { extras: () => [qa('q1', null), qa('q2', null), qa('q1.1', 'q1'), qa('q1.1.1', 'q1.1')] });
    expect(at(o, 'A')).toEqual(['q1', 'q1.1', 'q1.1.1', 'q2']);
  });

  it('stands in the order of the pages it was made for, as it does beside them; what is only with the card comes first', () => {
    const note = (id: string, page: number | null, y = 0) => createBox({ type: 'note', workspaceId: ws, id, homeId: page ? null : cardId('A'), page: page ? { sourceId: 'src', page, y } : null });
    const o = outline(tree, { extras: () => [note('low', 2, 0.8), note('high', 2, 0.1), note('of the card', null), note('before', 1, 0.9)] });
    expect(at(o, 'A')).toEqual(['of the card', 'before', 'high', 'low']);
  });

  it('is kept apart when it belongs to no card, or to one that is gone', () => {
    const o = outline([], { extras: () => [createBox({ type: 'note', workspaceId: ws, id: 'note' }), createBox({ type: 'note', workspaceId: ws, id: 'left', homeId: 'gone' })] });
    expect(o.loose.extras.map((e) => e.id)).toEqual(['note', 'left']);
  });
});

describe('what was made for a page', () => {
  const ws = 'ws_lecture';
  const tree: Section[] = [{ title: 'A', pages: [1, 6] }, { title: 'B', pages: [3, 4] }, { title: 'C', pages: [9, 9] }];
  const onPage = (page: number, more: { homeId?: string; sourceId?: string } = {}) => {
    const note = createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: more.homeId, page: { sourceId: more.sourceId ?? 'src', page, y: 0 } });
    const o = outline(tree, { extras: () => [note] });
    return cardsOf(o).find((c) => c.extras.some((e) => e.id === 'note'))?.box.id ?? null;
  };

  it('stands in the framework with the card about that page, the one about the fewest others', () => {
    expect([onPage(2), onPage(4), onPage(9)]).toEqual(['A', 'B', 'C'].map(cardId));
  });

  it('with the card before it where no card is about the page', () => {
    expect(onPage(8)).toBe(cardId('B'));
    expect(onPage(12)).toBe(cardId('C'));
  });

  it('with the card it was put to by hand, as long as that is there', () => {
    expect(onPage(2, { homeId: cardId('C') })).toBe(cardId('C'));
    expect(onPage(2, { homeId: 'gone' })).toBe(cardId('A'));
  });

  it('with none when no card is about that file', () => {
    expect(onPage(2, { sourceId: 'another' })).toBeNull();
  });

  it('a question asked about a question on a page stands right after it', () => {
    const page = { sourceId: 'src', page: 2, y: 0 };
    const qa = (id: string, parent: string | null) => createBox({ type: 'qa', workspaceId: ws, id, page, payload: { parentQABoxId: parent } });
    const o = outline(tree, { extras: () => [qa('q1', null), qa('q2', null), qa('q1.1', 'q1')] });
    expect(cardsOf(o)[0].extras.map((e) => e.id)).toEqual(['q1', 'q1.1', 'q2']);
  });

  it('a card of the user\'s own is about the pages it was made for', () => {
    const s = makeLecture({ tree });
    s.boxes.push(createBox({ type: 'fold', workspaceId: ws, id: 'mine', treeNodeId: nodeId('B'), payload: { title: '我的', sourceId: 'src', pages: [5, 5] } }));
    const o = outlineOf(s);
    expect(cardsOf(o).find((c) => c.box.id === 'mine')!.pages).toEqual([5, 5]);
    expect(o.chapters[1].pages).toEqual([3, 5]);
  });
});

describe('words that are highlighted', () => {
  const ws = 'ws_lecture';
  const rect = (y: number) => ({ x: 0.1, y, w: 0.2, h: 0.03 });
  const highlight = (id: string, quote: Quote) => createBox({ type: 'highlight', workspaceId: ws, id, payload: { quote } });
  const onPage = (id: string, page: number, y = 0.5, sourceId = 'src') => highlight(id, { text: id, sourceId, page, rects: [rect(y)] });
  const inText = (id: string, boxId: string, paragraphIndex = 0, start = 0) => highlight(id, { text: id, boxId, ranges: [{ paragraphIndex, start, end: start + 1 }] });
  const highlightsOf = (boxes: CanvasBox[], tree: Section[] = [{ title: 'A', pages: [1, 3] }, { title: 'B', pages: [4, 5] }]) => {
    const o = outline(tree, { extras: () => boxes });
    return [...cardsOf(o).map((c) => c.highlights), o.loose.highlights].map((all) => all.map((h) => h.id));
  };

  it('are on their page, and so with the card about that page, from the top down', () => {
    expect(highlightsOf([onPage('low', 2, 0.8), onPage('next', 3, 0.1), onPage('high', 2, 0.2), onPage('other', 5)])).toEqual([['high', 'low', 'next'], ['other'], []]);
  });

  it('in the words of a card are with that card', () => {
    expect(highlightsOf([inText('third', cardId('B'), 1, 2), inText('first', cardId('B'), 0, 4), inText('second', cardId('B'), 1, 0)])).toEqual([[], ['first', 'second', 'third'], []]);
  });

  it('in what a block says are with the card it stands with', () => {
    const answer = createBox({ type: 'qa', workspaceId: ws, id: 'answer', homeId: cardId('B') });
    expect(highlightsOf([answer, highlight('h', { text: '答', boxId: 'answer', ranges: [] })])).toEqual([[], ['h'], []]);
  });

  it('are kept where no card is about them', () => {
    const [a, b, loose] = highlightsOf([onPage('h', 2, 0.5, 'another'), inText('t', 'gone')]);
    expect([a, b, loose.sort()]).toEqual([[], [], ['h', 't']]);
  });
});

describe('only what has marks', () => {
  const ws = 'ws_lecture';
  const quote = (page: number): Quote => ({ text: 'A', sourceId: 'src', page, rects: [] });
  const o = outline(
    [
      { title: 'A', kids: [{ title: 'a', pages: [1, 1] }, { title: 'b', pages: [2, 2] }] },
      { title: 'B', kids: [{ title: 'c', pages: [3, 3] }] },
      { title: 'C', kids: [{ title: 'd', pages: [4, 4] }, { title: 'e', pages: [5, 5] }] },
    ],
    {
      extras: () => [
        createBox({ type: 'highlight', workspaceId: ws, id: 'h', payload: { quote: quote(1) } }),
        createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('c') }),
        createBox({ type: 'note', workspaceId: ws, id: 'annotation', homeId: cardId('e'), payload: { quote: quote(5) } }),
      ],
    },
  );

  /** Hidden: every kind but these. */
  const only = (...kinds: FilterKind[]) => FILTER_KINDS.filter((k) => !kinds.includes(k));

  it('hides the cards that have none of the kinds left on, and keeps the sections they are in', () => {
    expect(names(filterOutline(o, only('note')).chapters)).toEqual([['B', ['c']]]);
    expect(names(filterOutline(o, only('highlight', 'note')).chapters)).toEqual([['A', ['a']], ['B', ['c']]]);
    expect(names(filterOutline(o, only('qa')).chapters)).toEqual([]);
    expect(names(filterOutline(o, ['note']).chapters)).toEqual([['A', ['a', 'b']], ['C', ['d', 'e']]]);
  });

  it('cards with nothing of the user\'s go with 「没有标记的」', () => {
    expect(names(filterOutline(o, only('unmarked')).chapters)).toEqual([['A', ['b']], ['C', ['d']]]);
    expect(names(filterOutline(o, ['unmarked']).chapters)).toEqual([['A', ['a']], ['B', ['c']], ['C', ['e']]]);
  });

  it('a note on words is an annotation: it goes with 批注, and its words with it', () => {
    expect(names(filterOutline(o, only('annotation')).chapters)).toEqual([['C', ['e']]]);
    expect(names(filterOutline(o, only('highlight')).chapters)).toEqual([['A', ['a']]]);
  });

  it('a kind that is off goes from the cards that stay too', () => {
    const card = (h: FilterKind[]) => cardsOf(filterOutline(o, h)).find((c) => c.box.id === cardId('e'));
    const both = outline([{ title: 'A', pages: [1, 1] }], {
      extras: () => [
        createBox({ type: 'highlight', workspaceId: ws, id: 'h', payload: { quote: quote(1) } }),
        createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('A') }),
      ],
    });
    const [kept] = cardsOf(filterOutline(both, ['highlight']));
    expect([kept.highlights.map((h) => h.id), kept.extras.map((e) => e.id)]).toEqual([[], ['note']]);
    const [other] = cardsOf(filterOutline(both, ['note']));
    expect([other.highlights.map((h) => h.id), other.extras.map((e) => e.id)]).toEqual([['h'], []]);
    expect(card(['annotation'])).toBeUndefined();
  });

  it('what belongs to no card is shown only when its kind is on', () => {
    const extras = () => [
      createBox({ type: 'note', workspaceId: ws, id: 'note' }),
      createBox({ type: 'note', workspaceId: ws, id: 'annotation', payload: { quote: quote(1) } }),
      createBox({ type: 'highlight', workspaceId: ws, id: 'h', payload: { quote: { ...quote(1), sourceId: 'another' } } }),
    ];
    const loose = (hidden: FilterKind[]) => {
      const { loose: l } = filterOutline(outline([{ title: 'A', pages: [1, 1] }], { extras }), hidden);
      return [...l.extras, ...l.highlights].map((b) => b.id);
    };
    expect([loose(only('note')), loose(only('annotation')), loose(only('highlight')), loose(['note'])]).toEqual([['note'], ['annotation'], ['h'], ['annotation', 'h']]);
  });

  it('keeps the colour and the pages of a section as they were', () => {
    const [b] = filterOutline(o, only('note')).chapters;
    expect([b.color, b.chapter, b.pages]).toEqual(['teal', 1, [3, 3]]);
  });

  it('is everything when nothing is hidden, and nothing when everything is', () => {
    expect(filterOutline(o, [])).toBe(o);
    expect(filterOutline(o, [...FILTER_KINDS]).chapters).toEqual([]);
  });

  it('the boxes whose marks are painted on words lose those of a kind that is off', () => {
    const boxes = [
      createBox({ type: 'highlight', workspaceId: ws, id: 'h', payload: { quote: quote(1) } }),
      createBox({ type: 'highlight', workspaceId: ws, id: 'u', payload: { quote: quote(1), style: 'underline' } }),
      createBox({ type: 'note', workspaceId: ws, id: 'annotation', payload: { quote: quote(1) } }),
    ];
    const ids = (hidden: FilterKind[]) => shownBoxes(boxes, hidden).map((b) => b.id);
    expect([ids(['highlight']), ids(['underline']), ids(['annotation'])]).toEqual([['u', 'annotation'], ['h', 'annotation'], ['h', 'u']]);
    expect(shownBoxes(boxes, [])).toBe(boxes);
  });
});

describe('only one branch', () => {
  const o = outline(
    [
      { title: 'A', pages: [1, 1], kids: [{ title: 'a', pages: [2, 2], kids: [{ title: 'x', pages: [3, 3] }, { title: 'y', pages: [4, 5] }] }, { title: 'b', pages: [6, 6] }] },
      { title: 'B', pages: [7, 7] },
    ],
    { extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'loose' })] },
  );

  it('is the section with all that is in it; of those around it, only the names', () => {
    const only = branchOf(o, nodeId('a'));
    expect(names(only.chapters)).toEqual([['A', [['a', ['x', 'y']]]]]);
    expect(cardsOf(only).map((c) => c.box.id)).toEqual(['a', 'x', 'y'].map(cardId));
    expect(only.chapters[0].pages).toEqual([2, 5]);
    expect(only.loose.extras).toEqual([]);
  });

  it('is everything when the section is gone, or is the lecture itself', () => {
    expect(branchOf(o, 'gone')).toBe(o);
  });
});
