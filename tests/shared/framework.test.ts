import { describe, expect, it } from 'vitest';
import { createBox, createEdge } from '../../src/shared/factories';
import { addCard, addLinks, addSection, dissolveSection, move, moveCard, moveSection, putOnPage, removeBoxes, removeSection, rename, renameCard, renameSection, spotAt, spotForPage, type Spot, type Where } from '../../src/shared/framework';
import { cardsOf, outlineOf, sectionsOf } from '../../src/shared/outline';
import type { ExtraBox, FoldBox, Quote, WorkspaceSnapshot } from '../../src/shared/types';
import { cardId, makeLecture, nodeId, shape, type Section } from '../helpers/lecture';

const leaf = (title: string, page?: number): Section => ({ title, pages: [page ?? 1, page ?? 1] });
/** A(a b) B(c) */
const two = () => makeLecture({ tree: [{ title: 'A', kids: [leaf('a', 1), leaf('b', 2)] }, { title: 'B', kids: [leaf('c', 3)] }] });
/** A with a card of its own, before those of the sections in it. */
const own = () => makeLecture({ tree: [{ title: 'A', pages: [1, 1], kids: [leaf('a', 2), leaf('b', 3)] }, { title: 'B', kids: [leaf('c', 4)] }] });
const spot = (parent: string | null, before: string | null = null): Spot => ({ parentId: parent && nodeId(parent), beforeId: before && nodeId(before) });
const newCard = (title: string, payload: Partial<FoldBox['payload']> = {}) => createBox({ type: 'fold', workspaceId: 'ws_lecture', id: cardId(title), payload: { title, ...payload } });

describe('a section moved', () => {
  it.each<[string, Spot, string]>([
    ['a', spot('B'), 'A(b) B(c a)'],
    ['a', spot('B', 'c'), 'A(b) B(a c)'],
    ['a', spot('A'), 'A(b a) B(c)'],
    ['b', spot('A', 'a'), 'A(b a) B(c)'],
    ['a', spot(null, 'B'), 'A(b) a B(c)'],
    ['a', spot(null), 'A(b) B(c) a'],
    ['c', spot('A', 'b'), 'A(a c b) B∅'],
    ['B', spot(null, 'A'), 'B(c) A(a b)'],
    ['B', spot('A', 'b'), 'A(a B(c) b)'],
    ['a', spot('c'), 'A(b) B(c[c](a))'], // what was a card has others in it now, after its own card
  ])('%s to %o: %s', (what, to, then) => {
    expect(shape(moveSection(two(), nodeId(what), to))).toBe(then);
  });

  it.each<[string, Spot]>([
    ['a', spot('A', 'b')],
    ['b', spot('A')],
    ['a', spot('A', 'a')],
    ['A', spot('A')],
    ['A', spot('b')],
    ['A', spot('gone')],
    ['gone', spot('A')],
  ])('%s to %o changes nothing', (what, to) => {
    const s = two();
    expect(moveSection(s, nodeId(what), to)).toBe(s);
  });

  it('comes last where the one it was put before is gone', () => {
    expect(shape(moveSection(two(), nodeId('a'), spot('B', 'gone')))).toBe('A(b) B(c a)');
  });

  it('stands right also among sections that were stored with the same number', () => {
    const s = two();
    s.treeNodes.forEach((n) => (n.order = 0));
    expect(shape(moveSection(s, nodeId('c'), spot('A', 'b')))).toBe('A(a c b) B∅');
  });

  it('before the card of the section itself: that card gets a section too', () => {
    const before = { parentId: nodeId('A'), beforeId: cardId('A') };
    expect(shape(own())).toBe('A[A](a b) B(c)');
    expect(shape(moveSection(own(), nodeId('b'), before))).toBe('A(b A a) B(c)');
    expect(shape(moveSection(own(), nodeId('c'), before))).toBe('A(c A a b) B∅');
  });
});

describe('a card moved', () => {
  it('goes with its section, when it is all there is of it', () => {
    expect(shape(moveCard(two(), cardId('a'), spot('B')))).toBe('A(b) B(c a)');
    expect(moveCard(two(), cardId('a'), spot('B')).treeNodes).toHaveLength(5);
  });

  it('out of a section that has others in it: gets a section of its own', () => {
    expect(shape(moveCard(own(), cardId('A'), spot('B')))).toBe('A(a b) B(c A)');
    expect(shape(moveCard(own(), cardId('A'), spot('A')))).toBe('A(a b A) B(c)');
    expect(shape(moveCard(own(), cardId('A'), spot(null, 'A')))).toBe('A A(a b) B(c)');
  });

  it('of several in one section: alone', () => {
    const s = two();
    s.boxes.push({ ...newCard('x', { sourceId: 'src', pages: [9, 9] }), treeNodeId: nodeId('a') });
    expect(shape(s)).toBe('A(a[a x] b) B(c)');
    expect(shape(moveCard(s, cardId('x'), spot('B')))).toBe('A(a b) B(c x)');
  });

  it('from outside the framework into it', () => {
    const s = two();
    s.boxes.push(newCard('x'));
    expect(shape(s)).toBe('A(a b) B(c) ~x');
    expect(shape(moveCard(s, cardId('x'), spot('A', 'b')))).toBe('A(a x b) B(c)');
  });

  it('that is not there, or stands there already, goes nowhere', () => {
    const s = own();
    expect(moveCard(s, cardId('x'), spot('A'))).toBe(s);
    for (const before of [cardId('A'), nodeId('a')]) expect(moveCard(s, cardId('A'), { parentId: nodeId('A'), beforeId: before })).toBe(s);
    expect(moveCard(s, cardId('b'), spot('A'))).toBe(s);
  });
});

describe('a place pointed at: in a section, or right beside a section or a card', () => {
  const [node, card] = [nodeId, cardId];
  const at = (s: WorkspaceSnapshot, side: Where['side'], id: string | null) => spotAt(s, { side, id });

  it('in one is last in it, and beside one is beside it whichever stand there', () => {
    const s = two();
    expect([at(s, 'in', null), at(s, 'in', node('A'))]).toEqual([spot(null), spot('A')]);
    expect([at(s, 'before', node('a')), at(s, 'after', node('a')), at(s, 'after', node('b'))]).toEqual([spot('A', 'a'), spot('A', 'b'), spot('A')]);
    expect([at(s, 'before', node('B')), at(s, 'after', node('A')), at(s, 'after', node('B'))]).toEqual([spot(null, 'B'), spot(null, 'B'), spot(null)]);
  });

  it('a card that is its section: beside that, or in it', () => {
    const s = two();
    expect([at(s, 'before', card('a')), at(s, 'after', card('a')), at(s, 'in', card('a'))]).toEqual([spot('A', 'a'), spot('A', 'b'), spot('a')]);
  });

  it('the own card of a section with others in it: in that section, before or after the card', () => {
    const s = own();
    expect([at(s, 'before', card('A')), at(s, 'after', card('A'))]).toEqual([{ parentId: node('A'), beforeId: card('A') }, spot('A', 'a')]);
  });

  it('one of several cards: between them in their section, else beside it', () => {
    const s = makeLecture({ tree: [leaf('S', 1), leaf('T', 9)] });
    s.boxes.push(createBox({ type: 'fold', workspaceId: 'ws_lecture', id: cardId('x'), treeNodeId: node('S'), payload: { title: 'x', sourceId: 'src', pages: [2, 2] } }));
    expect([at(s, 'before', card('S')), at(s, 'after', card('S')), at(s, 'before', card('x')), at(s, 'after', card('x'))]).toEqual([
      spot(null, 'S'), { parentId: node('S'), beforeId: card('x') }, { parentId: node('S'), beforeId: card('x') }, spot(null, 'T'),
    ]);
  });

  it('a card outside the framework stands after all of it, with nothing in it', () => {
    const s = two();
    s.boxes.push(newCard('lost'));
    expect([at(s, 'before', card('lost')), at(s, 'after', card('lost')), at(s, 'in', card('lost'))]).toEqual([spot(null), spot(null), null]);
  });

  it('what is gone is no place', () => {
    expect([at(two(), 'in', node('gone')), at(two(), 'after', card('gone'))]).toEqual([null, null]);
  });

  it('what is moved or renamed there can be a section or a card', () => {
    expect(shape(move(two(), node('A'), spot('B')))).toBe('B(c A(a b))');
    expect(shape(move(two(), card('a'), spot('B')))).toBe('A(b) B(c a)');
    expect(shape(rename(two(), node('A'), 'Z'))).toBe('Z(a b) B(c)');
    expect(shape(rename(two(), card('a'), 'z'))).toBe('A(z b) B(c)');
  });
});

describe('something new', () => {
  it('a card has a section of its name', () => {
    const s = addCard(two(), newCard('x'), spot('A', 'b'));
    expect(shape(s)).toBe('A(a x b) B(c)');
    expect(shape(addCard(two(), newCard('x'), spot(null)))).toBe('A(a b) B(c) x');
    expect(shape(addCard(own(), newCard('x'), { parentId: nodeId('A'), beforeId: cardId('A') }))).toBe('A(x A a b) B(c)');
  });

  it('a section is empty; in what was a card it comes after that', () => {
    expect(shape(addSection(two(), { id: 'n', title: '新的一节' }, spot('B', 'c')))).toBe('A(a b) B(新的一节∅ c)');
    expect(shape(addSection(two(), { id: 'n', title: 'n' }, spot('c')))).toBe('A(a b) B(c[c](n∅))');
    expect(shape(addSection(makeLecture({ tree: [] }), { id: 'n', title: 'n' }, spot(null)))).toBe('n∅');
  });
});

describe('another name', () => {
  const titles = (s: WorkspaceSnapshot, t: string) => [s.treeNodes.find((n) => n.id === nodeId(t))!.title, (s.boxes.find((b) => b.id === cardId(t)) as FoldBox).payload.title];

  it('a section that is a card, and the card, are called the same', () => {
    expect(titles(renameSection(two(), nodeId('a'), ' 新名字 '), 'a')).toEqual(['新名字', '新名字']);
    expect(titles(renameCard(two(), cardId('a'), '新名字'), 'a')).toEqual(['新名字', '新名字']);
    const s = two();
    s.treeNodes.find((n) => n.id === nodeId('a'))!.title = '从前就不一样';
    expect(titles(renameCard(s, cardId('a'), '新名字'), 'a')).toEqual(['新名字', '新名字']);
  });

  it('a section with others in it takes its card along only when they were called the same', () => {
    expect(titles(renameSection(own(), nodeId('A'), '新'), 'A')).toEqual(['新', '新']);
    expect(titles(renameCard(own(), cardId('A'), '新'), 'A')).toEqual(['新', '新']);
    const s = renameCard(own(), cardId('A'), '新');
    (s.boxes.find((b) => b.id === cardId('A')) as FoldBox).payload.title = '开头';
    expect(titles(renameSection(s, nodeId('A'), '又新'), 'A')).toEqual(['又新', '开头']);
    expect(titles(renameCard(s, cardId('A'), '序'), 'A')).toEqual(['新', '序']);
  });

  it('none at all, or the one it has: nothing changes', () => {
    const s = two();
    for (const name of ['', '  ', 'a']) {
      expect(renameSection(s, nodeId('a'), name)).toBe(s);
      expect(renameCard(s, cardId('a'), name)).toBe(s);
    }
    expect(renameSection(s, 'gone', 'x')).toBe(s);
  });
});

describe('taken away', () => {
  /** A(a b) B(c) with a line a → b, b → c and a note, a question and a note for page 2. */
  const full = () => {
    const at = (homeId: string) => ({ workspaceId: 'ws_lecture', homeId });
    return makeLecture({
      tree: [{ title: 'A', kids: [leaf('a', 1), leaf('b', 2)] }, { title: 'B', kids: [leaf('c', 3)] }],
      links: [['a', 'b', 'next'], ['b', 'c', 'next']],
      extras: () => [
        createBox({ type: 'note', id: 'note', ...at(cardId('b')) }),
        createBox({ type: 'qa', id: 'qa', ...at(cardId('b')) }),
        createBox({ type: 'note', id: 'beside', workspaceId: 'ws_lecture', page: { sourceId: 'src', page: 2, y: 0.5 } }),
      ],
    });
  };
  const placeOf = (s: WorkspaceSnapshot, id: string) => {
    const { homeId, page } = s.boxes.find((b) => b.id === id) as ExtraBox;
    return homeId ?? (page ? [page.page, page.y] : null);
  };

  it('a section that is a card, or the card: both go, with the lines of the card', () => {
    for (const s of [removeSection(full(), nodeId('a')), removeBoxes(full(), [cardId('a')])]) {
      expect(shape(s)).toBe('A(b) B(c)');
      expect(s.edges.map((e) => e.id)).toEqual(['edge 1']);
    }
  });

  it('a section with all in it', () => {
    const s = removeSection(full(), nodeId('A'));
    expect(shape(s)).toBe('B(c)');
    expect(s.edges).toEqual([]);
  });

  it('what the user wrote to a card stays, beside the page the card began on', () => {
    for (const s of [removeSection(full(), nodeId('A')), removeBoxes(full(), [cardId('b')])]) {
      expect(['note', 'qa', 'beside'].map((id) => placeOf(s, id))).toEqual([[2, 0], [2, 0], [2, 0.5]]);
    }
  });

  it('and without pages with the card before it, or else the one after it', () => {
    const s = makeLecture({ kind: 'markdown', pageCount: null, tree: [{ title: 'a', text: ['一'] }, { title: 'b', text: ['二'] }, { title: 'c', text: ['三'] }], extras: (workspaceId) => [createBox({ type: 'note', id: 'note', workspaceId, homeId: cardId('b') })] });
    expect(placeOf(removeBoxes(s, [cardId('b')]), 'note')).toBe(cardId('a'));
    expect(placeOf(removeBoxes(s, [cardId('a'), cardId('b')]), 'note')).toBe(cardId('c'));
    expect(placeOf(removeBoxes(s, [cardId('a'), cardId('b'), cardId('c')]), 'note')).toBeNull();
  });

  it('a card: what is highlighted in its own words goes with it, what is highlighted on the page stays', () => {
    const s = full();
    const highlight = (id: string, quote: Quote) => createBox({ type: 'highlight', workspaceId: 'ws_lecture', id, payload: { quote } });
    s.boxes.push(
      highlight('in it', { text: 'b', boxId: cardId('b'), ranges: [{ paragraphIndex: 0, start: 0, end: 1 }] }),
      highlight('in another', { text: 'a', boxId: cardId('a'), ranges: [{ paragraphIndex: 0, start: 0, end: 1 }] }),
      highlight('on the page', { text: 'b', sourceId: 'src', page: 2, rects: [] }),
    );
    for (const left of [removeBoxes(s, [cardId('b')]), removeSection(s, nodeId('b'))]) {
      expect(left.boxes.filter((b) => b.type === 'highlight').map((b) => b.id)).toEqual(['in another', 'on the page']);
    }
    expect(removeBoxes(s, ['on the page']).boxes.filter((b) => b.type === 'highlight').map((b) => b.id)).toEqual(['in it', 'in another']);
  });

  it('a block goes alone, also together with the card it is of', () => {
    expect(removeBoxes(full(), ['note']).boxes.map((b) => b.id)).not.toContain('note');
    expect(shape(removeBoxes(full(), ['note']))).toBe('A(a b) B(c)');
    expect(removeBoxes(full(), ['note', cardId('b')]).boxes.map((b) => b.id)).toEqual([cardId('a'), cardId('c'), 'qa', 'beside']);
  });

  it('the card of a section with others in it, or one of several: the section stays', () => {
    expect(shape(removeBoxes(own(), [cardId('A')]))).toBe('A(a b) B(c)');
    const s = two();
    s.boxes.push({ ...newCard('x'), treeNodeId: nodeId('a') });
    expect(shape(removeBoxes(s, [cardId('x')]))).toBe('A(a b) B(c)');
    expect(shape(removeBoxes(s, [cardId('a'), cardId('x')]))).toBe('A(b) B(c)');
  });

  it('a section that has become empty, or always was, stays until it is taken away itself', () => {
    expect(shape(removeBoxes(full(), [cardId('c')]))).toBe('A(a b) B∅');
    expect(shape(removeSection(removeBoxes(full(), [cardId('c')]), nodeId('B')))).toBe('A(a b)');
  });

  it('only this level: what is in it moves up to where it was, its own card first', () => {
    expect(shape(dissolveSection(two(), nodeId('A')))).toBe('a b B(c)');
    expect(shape(dissolveSection(own(), nodeId('A')))).toBe('A a b B(c)');
    expect(shape(dissolveSection(moveSection(two(), nodeId('B'), spot('A', 'b')), nodeId('B')))).toBe('A(a c b)');
  });

  it('what is not there: nothing changes', () => {
    const s = two();
    expect(removeBoxes(s, ['gone'])).toBe(s);
    expect(removeSection(s, 'gone')).toBe(s);
    expect(dissolveSection(s, 'gone')).toBe(s);
  });
});

describe('a card of one’s own for a page', () => {
  const lecture = () => makeLecture({ tree: [{ title: 'A', pages: [2, 3], kids: [{ title: 'a', pages: [4, 6] }, { title: 'b', pages: [7, 8] }] }, { title: 'B', kids: [{ title: 'c', pages: [9, 12] }] }] });
  const put = (s: WorkspaceSnapshot, title: string, page: number) => addCard(s, newCard(title, { sourceId: 'src', pages: [page, page] }), spotForPage(s, 'src', page));

  it('comes after the card about that page', () => {
    expect(shape(put(lecture(), 'x', 5))).toBe('A[A](a x b) B(c)');
    expect(shape(put(lecture(), 'x', 12))).toBe('A[A](a b) B(c x)');
    expect(shape(put(lecture(), 'x', 15))).toBe('A[A](a b) B(c x)'); // no card says anything about it: after the last one before it
  });

  it('after the card of a section with others in it: before those', () => {
    expect(shape(put(lecture(), 'x', 2))).toBe('A[A](x a b) B(c)');
  });

  it('before the first card, when its page is', () => {
    const s = makeLecture({ tree: [{ title: 'A', kids: [{ title: 'a', pages: [3, 4] }] }, { title: 'B', pages: [5, 5] }] });
    expect(shape(put(s, 'x', 1))).toBe('A(x a) B');
    for (const [p, q] of [[1, 2], [2, 1]]) expect(shape(put(put(s, `p${p}`, p), `p${q}`, q))).toBe('A(p1 p2 a) B');
  });

  it('several stand in the order of their pages, whichever was made first', () => {
    const order = (pages: number[]) => shape(pages.reduce((s, p) => put(s, `p${p}`, p), lecture()));
    for (const pages of [[4, 5, 6], [6, 5, 4], [5, 4, 6]]) expect(order(pages)).toBe('A[A](a p4 p5 p6 b) B(c)');
    expect(shape(put(put(lecture(), 'x', 5), 'y', 5))).toBe('A[A](a x y b) B(c)');
  });

  it('beside a section of several cards when it comes before or after all of them, else between them', () => {
    const several = () => {
      const s = makeLecture({ tree: [{ title: 'A', kids: [{ title: 'a', pages: [4, 5] }] }, { title: 'B', pages: [9, 9] }] });
      s.boxes.push({ ...newCard('y', { sourceId: 'src', paragraphs: [{ sourceParagraphIndex: 50, text: '', pageNumber: 7 }] }), treeNodeId: nodeId('a') });
      return s;
    };
    expect(shape(several())).toBe('A(a[a y]) B');
    expect(shape(put(several(), 'x', 3))).toBe('A(x a[a y]) B');
    expect(shape(put(several(), 'x', 8))).toBe('A(a[a y] x) B');
    expect(shape(put(several(), 'x', 5))).toBe('A(a[a](x y)) B');
  });

  it('is the first one of a lecture without any', () => {
    expect(shape(put(makeLecture({ tree: [] }), 'x', 3))).toBe('x');
  });

  it('put to another page goes there in the framework, too', () => {
    const s = putOnPage(put(lecture(), 'x', 5), cardId('x'), 'src', 10);
    expect(shape(s)).toBe('A[A](a b) B(c x)');
    expect(cardsOf(outlineOf(s)).find((c) => c.box.id === cardId('x'))!.pages).toEqual([10, 10]);
    expect(sectionsOf(outlineOf(s)).map((n) => n.title)).toEqual(['A', 'a', 'b', 'B', 'c', 'x']);
  });

  it('that has become a section with others in it, or one of several, stays where it is', () => {
    const made = put(lecture(), 'x', 5);
    const inner = moveSection(made, nodeId('b'), { parentId: (made.boxes.find((b) => b.id === cardId('x')) as FoldBox).treeNodeId, beforeId: null });
    expect(shape(inner)).toBe('A[A](a x[x](b)) B(c)');
    expect(shape(putOnPage(inner, cardId('x'), 'src', 10))).toBe('A[A](a x[x](b)) B(c)');
    const s = lecture();
    s.boxes.push({ ...newCard('x', { sourceId: 'src', pages: [5, 5] }), treeNodeId: nodeId('a') });
    expect(shape(putOnPage(s, cardId('x'), 'src', 10))).toBe('A[A](a[a x] b) B(c)');
  });

  it('a card of the lecture has its pages from the lecture', () => {
    const s = lecture();
    expect(putOnPage(s, cardId('a'), 'src', 10)).toBe(s);
    expect(putOnPage(s, 'gone', 'src', 10)).toBe(s);
  });
});

describe('links found by the model', () => {
  const link = (a: string, b: string, workspaceId = 'ws_lecture') => createEdge({ workspaceId, id: `${a}-${b}`, sourceBoxId: cardId(a), targetBoxId: cardId(b), relationType: 'next' });
  const ids = (s: WorkspaceSnapshot) => s.edges.map((e) => e.id);

  it('come after those that are there; two cards that have one, either way round, keep it', () => {
    const s = { ...two(), edges: [link('b', 'a')] };
    expect(ids(addLinks(s, [link('a', 'b'), link('b', 'c'), link('c', 'b'), link('c', 'a')]))).toEqual(['b-a', 'b-c', 'c-a']);
  });

  it('are between two cards that are there, of this document', () => {
    const note = createBox({ type: 'note', workspaceId: 'ws_lecture', id: cardId('note'), homeId: cardId('a') });
    const s = { ...two(), boxes: [...two().boxes, note] };
    expect(addLinks(s, [link('a', 'gone'), link('a', 'a'), link('a', 'note'), link('a', 'b', 'ws_other')])).toBe(s);
  });
});
