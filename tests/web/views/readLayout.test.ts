import { describe, expect, it } from 'vitest';
import { createBox } from '../../../src/shared/factories';
import { filterOutline, outlineOf, type FilterKind } from '../../../src/shared/outline';
import { citeLines } from '../../../src/web/views/links';
import { readLayout } from '../../../src/web/views/readLayout';
import { allBut, cardId, highlight, makeLecture, nodeId, onPage, type Section } from '../../helpers/lecture';

type Options = Partial<Parameters<typeof makeLecture>[0]> & { heights?: Record<string, number>; linked?: Array<[string, string]>; level?: 'full' | 'takeaway' | 'topic'; opened?: string[]; only?: FilterKind[] };

function draw(tree: Section[], { heights = {}, linked = [], level = 'full', opened = [], only = [], ...more }: Options = {}) {
  const s = makeLecture({ tree, pageCount: 6, ...more });
  const layout = readLayout(filterOutline(outlineOf(s), only.length ? allBut(...only) : []), {
    level,
    sources: s.sources,
    onlyCited: only.length > 0,
    opened: new Set(opened),
    ratioOf: () => 0.75, // a page is 560 × 420
    sizeOf: (id) => ({ w: 0, h: heights[id] ?? 100 }),
    linked: (a, b) => (linked.some(([p, q]) => cardId(p) === a && cardId(q) === b) ? 52 : 0),
  });
  const at = new Map(layout.items.map((i) => [i.id, i]));
  return { ...layout, ids: layout.items.map((i) => i.id), page: (n: number) => at.get(`page:src:${n}`)!, card: (t: string) => at.get(cardId(t))!, at: (id: string) => at.get(id)! };
}

describe('the whole file, with what it says beside it', () => {
  it('shows every page of the file, one under the other, also those no card speaks about', () => {
    const v = draw([{ title: 'A', pages: [2, 3] }]);
    expect(v.items.filter((i) => i.kind === 'page').map((i) => [i.x, i.w, i.h])).toEqual(Array(6).fill([0, 560, 420]));
    expect(v.page(2).y - v.page(1).y).toBeGreaterThanOrEqual(434);
    expect(v.page(6).y - v.page(5).y).toBe(434);
  });

  it('puts the name of a chapter above its first page', () => {
    const v = draw([{ title: 'A', pages: [1, 2] }, { title: 'B', kids: [{ title: 'b', pages: [3, 4] }] }]);
    const [a, b] = ['A', 'B'].map((t) => v.at(`heading:${nodeId(t)}`));
    expect([a.y, a.h]).toEqual([0, 32]);
    expect(v.page(1).y).toBe(44);
    expect(b.y).toBe(v.page(2).y + 420 + 14 + 16);
    expect(v.page(3).y).toBe(b.y + 44);
  });

  it('two chapters that start on one page are both named above it', () => {
    const v = draw([{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [1, 2] }]);
    expect(v.at(`heading:${nodeId('B')}`).y).toBe(44 + 16);
    expect(v.page(1).y).toBe(44 + 16 + 44);
  });

  it('a card stands beside the first page it speaks about', () => {
    const v = draw([{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [4, 5] }]);
    expect([v.card('A').x, v.card('A').w]).toEqual([612, 296]);
    expect(v.card('A').y).toBe(v.page(1).y);
    expect(v.card('B').y).toBe(v.page(4).y);
  });

  it('cards of the same page follow one another, further apart where a line between them has a name', () => {
    const v = draw([{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [1, 1] }, { title: 'C', pages: [1, 1] }], { linked: [['B', 'C']] });
    expect(v.card('B').y - v.card('A').y).toBe(120);
    expect(v.card('C').y - v.card('B').y).toBe(152);
  });

  it('a page waits where the cards before it are long, so that a card never loses its page', () => {
    const tree = [1, 2, 3, 4, 5].map((p) => ({ title: `S${p}`, pages: [p, p] as [number, number] }));
    const v = draw(tree, { heights: Object.fromEntries(tree.map((s) => [cardId(s.title), 900])) });
    for (const [i, s] of tree.entries()) {
      expect(v.card(s.title).y).toBeGreaterThanOrEqual(v.page(i + 1).y);
      expect(v.card(s.title).y).toBeLessThanOrEqual(v.page(i + 1).y + 300);
    }
  });

  it('cards follow the pages of the file, also where the framework has another order', () => {
    const v = draw([{ title: 'late', pages: [5, 6] }, { title: 'early', pages: [1, 2] }]);
    expect(v.card('early').y).toBe(v.page(1).y);
    expect(v.card('late').y).toBe(v.page(5).y);
  });

  it('what the user added stands under its card, a little to the right', () => {
    const v = draw([{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [1, 1] }], {
      heights: { note: 80 },
      extras: () => [createBox({ type: 'note', workspaceId: 'ws_lecture', id: 'note', homeId: cardId('A') })],
    });
    expect(v.at('note')).toMatchObject({ kind: 'extra', x: 636, y: v.card('A').y + 110, w: 272, parent: cardId('A') });
    expect(v.card('B').y).toBe(v.at('note').y + 80 + 20);
  });

  it('with only some cards left, shows only the pages those speak about', () => {
    const v = draw([{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [3, 4] }], { only: ['highlight'], extras: (ws) => [highlight(ws, 'h', onPage(4, 'B'))] });
    expect(v.ids).toEqual([`heading:${nodeId('B')}`, 'page:src:3', cardId('B'), 'page:src:4']);
    expect(v.card('B').y).toBe(v.page(3).y);
  });

  it('and those where something is marked, also when no card speaks about them', () => {
    const tree = [{ title: 'A', pages: [1, 1] as [number, number] }, { title: 'B', pages: [3, 3] as [number, number] }];
    const marks = (ws: string) => [highlight(ws, 'h', onPage(5, 'nach B')), createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('B'), payload: { quote: onPage(2, 'davor') } })];
    expect(draw(tree, { only: ['highlight', 'annotation'], extras: marks }).ids.filter((id) => id.startsWith('page'))).toEqual(['page:src:2', 'page:src:3', 'page:src:5']);
  });

  it('a document without pages shows the original words of each card beside it', () => {
    const v = draw([{ title: 'A', text: ['一', '二'] }, { title: 'B', text: ['三'] }], { kind: 'markdown', pageCount: null, heights: { [`text:${cardId('A')}`]: 700, [cardId('B')]: 300 } });
    expect(v.ids).toEqual([`heading:${nodeId('A')}`, `text:${cardId('A')}`, cardId('A'), `heading:${nodeId('B')}`, `text:${cardId('B')}`, cardId('B')]);
    expect(v.at(`text:${cardId('A')}`)).toMatchObject({ x: 0, w: 560, y: v.card('A').y });
    expect(v.at(`heading:${nodeId('B')}`).y).toBe(v.card('A').y + 700 + 14 + 16);
  });

  describe('of a document without pages, what begins with the headings that stand above it', () => {
    const said = (v: ReturnType<typeof draw>, title: string) => {
      const item = v.at(`text:${cardId(title)}`);
      return item.kind === 'text' ? item.repeats : undefined;
    };
    const doc = { kind: 'markdown' as const, pageCount: null, title: '优化器' };
    const tree: Section[] = [{ title: '动量法', text: ['优化器', '1. 动量法', '累积梯度'], kids: [{ title: '为什么', text: ['为什么', '互相加强'] }] }, { title: 'Adam', kids: [{ title: '步骤', text: ['Adam', '步骤', '第一步'] }] }];

    it('is told which they are: the chapter, and the file', () => {
      const v = draw(tree, doc);
      expect(said(v, '动量法')).toEqual([0, 1]);
      expect(said(v, '步骤')).toEqual([0]);
      expect(said(v, '为什么')).toBeUndefined(); // no name stands above it there
    });

    it('in the folded file, the names of the section that is opened', () => {
      const v = draw(tree, { ...doc, level: 'topic', opened: [nodeId('为什么'), nodeId('步骤')] });
      expect(said(v, '为什么')).toEqual([0]);
      expect(said(v, '步骤')).toEqual([0, 1]);
    });
  });

  it('cards and notes that belong to no file come at the end', () => {
    const v = draw([{ title: 'A', pages: [1, 1] }], {
      extras: (ws) => [createBox({ type: 'fold', workspaceId: ws, id: 'mine', payload: { title: '自己写的' } }), createBox({ type: 'note', workspaceId: ws, id: 'note' })],
    });
    expect(v.at('mine').y).toBe(v.page(6).y + 420 + 20);
    expect(v.at('note')).toMatchObject({ x: 612, y: v.at('mine').y + 120 });
  });

  it('knows which pages each card speaks about, in separate lanes where they overlap', () => {
    const v = draw([{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [2, 3] }, { title: 'C', pages: [4, 4] }]);
    expect(v.cites!.map((c) => [c.cardId, c.lane, c.top, c.bottom])).toEqual([
      [cardId('A'), 0, v.page(1).y, v.page(2).y + 420],
      [cardId('B'), 1, v.page(2).y, v.page(3).y + 420],
      [cardId('C'), 0, v.page(4).y, v.page(4).y + 420],
    ]);
  });
});

describe('what the user made for a page', () => {
  const ws = 'ws_lecture';
  type Note = { id?: string; page: number; y?: number; sourceId?: string };
  const notes = (...list: Note[]) => () =>
    list.map(({ id, page, y = 0, sourceId = 'src' }) => createBox({ type: 'note', workspaceId: ws, id: id ?? `note ${page}`, page: { sourceId, page, y } }));
  const tree: Section[] = [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [4, 5] }];

  it('stands beside that page, as wide as a card: at the top of it, and the card that begins there comes after it', () => {
    const v = draw(tree, { extras: notes({ page: 1 }, { page: 2 }) });
    expect(v.at('note 1')).toMatchObject({ kind: 'extra', x: 612, w: 296, y: v.page(1).y });
    expect(v.at('note 1').parent).toBeUndefined();
    expect(v.card('A').y).toBe(v.page(1).y + 120);
    expect(v.at('note 2').y).toBe(v.page(2).y);
    expect(v.ids.filter((id) => id.startsWith('note'))).toEqual(['note 1', 'note 2']);
  });

  it('keeps beside its page however much there is of it: the next page waits', () => {
    const v = draw(tree, { extras: notes({ id: 'one', page: 1 }, { id: 'two', page: 1 }), heights: { one: 300, two: 300 } });
    expect(v.page(2).y).toBe(v.at('two').y + 300 + 14);
    const none = draw(tree, { extras: notes({ page: 1 }) });
    expect(none.page(2).y).toBe(none.page(1).y + 434);
  });

  it('a long card before it does not push it off its page either', () => {
    const v = draw(tree, { extras: notes({ page: 2 }), heights: { [cardId('A')]: 1200 } });
    expect(v.at('note 2').y).toBe(v.card('A').y + 1220);
    expect(v.at('note 2').y).toBeLessThanOrEqual(v.page(2).y + 300);
  });

  it('is at the height it was put to', () => {
    const v = draw(tree, { extras: notes({ page: 1, y: 0.5 }, { page: 2, y: 0.25 }) });
    expect([v.at('note 1').y - v.page(1).y, v.at('note 2').y - v.page(2).y]).toEqual([210, 105]);
  });

  it('goes to the next free place where a card is in the way, and above the card when it was put to the top', () => {
    const below = draw(tree, { extras: notes({ page: 1, y: 0.5 }), heights: { [cardId('A')]: 300 } });
    expect(below.at('note 1').y).toBe(below.card('A').y + 320);
    const above = draw(tree, { extras: notes({ page: 1, y: 0.02 }) });
    expect([above.at('note 1').y, above.card('A').y]).toEqual([above.page(1).y, above.page(1).y + 120]);
  });

  it('comes between two cards when it was put there', () => {
    const two: Section[] = [{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [1, 1] }];
    const v = draw(two, { extras: notes({ page: 1, y: 110 / 420 }) });
    const top = v.page(1).y;
    expect([v.card('A').y, v.at('note 1').y, v.card('B').y].map((y) => y - top)).toEqual([0, 120, 240]);
  });

  it('put under two cards it stays under both, also when it is too high for what is left of the page', () => {
    const two: Section[] = [{ title: 'A', pages: [1, 1] }, { title: 'B', pages: [1, 1] }];
    const v = draw(two, { extras: notes({ page: 1, y: 240 / 420 }), heights: { 'note 1': 350 } });
    expect([v.card('A').y, v.card('B').y, v.at('note 1').y].map((y) => y - v.page(1).y)).toEqual([0, 120, 240]);
  });

  it('does not hang over the end of its page as long as there is room on it', () => {
    const v = draw(tree, { extras: notes({ page: 2, y: 0.98 }) });
    expect(v.at('note 2').y).toBe(v.page(2).y + 320);
  });

  it('a question asked about a question stays under it', () => {
    const page = { sourceId: 'src', page: 2, y: 0.1 };
    const qa = (id: string, parentQABoxId: string | null) => createBox({ type: 'qa', workspaceId: ws, id, page, payload: { parentQABoxId } });
    const v = draw(tree, { extras: () => [qa('q1', null), ...notes({ page: 2, y: 0.2 })(), qa('q1.1', 'q1')] });
    expect(['q1', 'q1.1', 'note 2'].map((id) => v.at(id).y - v.page(2).y)).toEqual([42, 162, 282]);
  });

  it('shows its page also where only some cards are left and none is about that page', () => {
    const v = draw(tree, { extras: notes({ page: 3 }), only: ['note'] });
    expect(v.ids).toEqual([`heading:${nodeId('A')}`, 'page:src:1', cardId('A'), 'page:src:2', 'page:src:3', 'note 3']);
  });

  it('is there again when its section is opened in the folded file', () => {
    const v = draw(tree, { level: 'takeaway', opened: [nodeId('A')], extras: notes({ page: 2 }) });
    expect(v.at('note 2')).toMatchObject({ x: v.card('A').x, y: v.page(2).y });
  });

  it('is beside its page in a file no card was written for', () => {
    const v = draw([], { extras: notes({ page: 3 }) });
    expect(v.at('note 3')).toMatchObject({ x: 612, y: v.page(3).y });
  });

  it('stands with its card where that page is not there', () => {
    const v = draw(tree, { extras: notes({ page: 99 }) });
    expect(v.at('note 99')).toMatchObject({ parent: cardId('B'), y: v.card('B').y + 110 });
    const gone = draw(tree, { extras: notes({ page: 1, sourceId: 'gone' }) });
    expect(gone.at('note 1').y).toBeGreaterThan(gone.page(6).y);
  });
});

describe('cards of the user\'s own', () => {
  it('for a page stand beside it', () => {
    const v = draw([{ title: 'A', pages: [1, 3] }, { title: 'mine', mine: [2, 2] }]);
    expect(v.card('mine').y).toBe(v.page(2).y);
    expect(v.cites!.map((c) => c.cardId)).toEqual([cardId('A'), cardId('mine')]);
  });

  it('for no page stand with the card before them in their chapter, else with the one after', () => {
    const v = draw([{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'mine', mine: [] }, { title: 'b', pages: [3, 4] }] }, { title: 'B', kids: [{ title: 'first', mine: [] }, { title: 'c', pages: [5, 6] }] }]);
    expect(v.card('mine').y).toBe(v.card('a').y + 120);
    expect([v.card('first').y, v.card('c').y]).toEqual([v.page(5).y, v.page(5).y + 120]);
  });

  it('in a chapter without pages come at the end of the file, under the name of the chapter', () => {
    const v = draw([{ title: 'A', pages: [1, 6] }, { title: '小结', mine: [] }]);
    const name = v.at(`heading:${nodeId('小结')}`);
    expect(name.y).toBe(v.page(6).y + 420 + 20 + 16);
    expect(v.card('小结').y).toBe(name.y + 44);
  });
});

describe('the name of a chapter', () => {
  it('stands where most of it begins, not above a card that was put to it from another part of the file', () => {
    const v = draw([
      { title: 'A', kids: [{ title: 'a', pages: [1, 1] }, { title: 'b', pages: [3, 3] }] },
      { title: 'B', kids: [{ title: 'moved', pages: [2, 2] }, { title: 'c', pages: [4, 4] }, { title: 'd', pages: [5, 5] }] },
    ]);
    const above = (t: string) => v.ids[v.ids.indexOf(`heading:${nodeId(t)}`) + 1];
    expect([above('A'), above('B')]).toEqual(['page:src:1', 'page:src:4']);
    expect(v.ids.filter((id) => id.startsWith('heading:'))).toHaveLength(2);
  });
});

describe('one sentence for each section', () => {
  const tree: Section[] = [{ title: 'A', pages: [1, 1], kids: [{ title: 'a', kids: [{ title: 'x', pages: [2, 2] }, { title: 'y', pages: [3, 3] }] }, { title: 'b', pages: [4, 4] }] }, { title: 'B', pages: [5, 6] }];

  it('is one column: each chapter by name, then a row for each section directly in it', () => {
    const v = draw(tree, { level: 'takeaway' });
    expect(v.items.map((i) => [i.kind, i.kind === 'gist' ? i.cards.map((c) => c.box.id) : 0])).toEqual([
      ['heading', 0], ['gist', [cardId('A')]], ['gist', [cardId('x'), cardId('y')]], ['gist', [cardId('b')]],
      ['heading', 0], ['gist', [cardId('B')]],
    ]);
    expect(new Set(v.items.map((i) => `${i.x} ${i.w}`))).toEqual(new Set(['0 640']));
    expect(v.items[2].y - v.items[1].y).toBe(112);
  });

  it('what the user added to a card is told in the row of its section; only what belongs to no card stands by itself', () => {
    const v = draw(tree, {
      level: 'takeaway',
      extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'of y', homeId: cardId('y') }), createBox({ type: 'note', workspaceId: ws, id: 'loose' })],
    });
    expect(v.ids).not.toContain('of y');
    expect(v.at('loose')).toMatchObject({ kind: 'extra', x: 0, w: 640, y: v.at(`gist:${nodeId('B')}`).y + 112 });
  });

  it('as names only, is a table of contents to any depth', () => {
    const v = draw(tree, { level: 'topic' });
    expect(v.items.map((i) => [i.kind, i.x])).toEqual([['heading', 0], ['label', 24], ['label', 48], ['label', 48], ['label', 24], ['heading', 0]]);
    expect(v.items[2]).toMatchObject({ w: 592, h: 36 });
  });
});

describe('one section opened back to its pages, the rest as it was', () => {
  it('the bars of its pages stand between them and the cards, as in the whole file', () => {
    const v = draw([{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'b', pages: [4, 5] }] }], { level: 'takeaway', opened: [nodeId('b')] });
    const [{ bar, d }] = citeLines(v);
    const page = v.page(4);
    expect(bar.x - (page.x + page.w)).toBe(12);
    expect(d).toBe(`M ${bar.x + 4} ${v.card('b').y + 25} H ${v.card('b').x}`);
  });

  const tree: Section[] = [{ title: 'A', kids: [{ title: 'a', kids: [{ title: 'x', pages: [1, 2] }, { title: 'y', pages: [2, 3] }] }, { title: 'b', pages: [5, 5] }] }, { title: 'B', pages: [6, 6] }];

  it('under its sentence stand the pages it is about and the cards beside them', () => {
    const v = draw(tree, { level: 'takeaway', opened: [nodeId('a')] });
    expect(v.ids).toEqual([
      `heading:${nodeId('A')}`, `gist:${nodeId('a')}`, 'page:src:1', cardId('x'), 'page:src:2', cardId('y'), 'page:src:3',
      `gist:${nodeId('b')}`, `heading:${nodeId('B')}`, `gist:${nodeId('B')}`,
    ]);
    expect(v.page(1).y).toBe(v.at(`gist:${nodeId('a')}`).y + 100 + 12);
    expect(v.at(`gist:${nodeId('b')}`).y).toBeGreaterThanOrEqual(v.page(3).y + 420 + 12);
    expect(v.cites!.map((c) => [c.cardId, c.top])).toEqual([[cardId('x'), v.page(1).y], [cardId('y'), v.page(2).y]]);
  });

  it('is wider than the column but has the same middle, so nothing around it moves sideways', () => {
    const closed = draw(tree, { level: 'takeaway' });
    const v = draw(tree, { level: 'takeaway', opened: [nodeId('a')] });
    expect([v.page(1).x, v.card('x').x + v.card('x').w]).toEqual([-134, 774]);
    expect(v.bounds.x + v.bounds.w / 2).toBe(closed.bounds.x + closed.bounds.w / 2);
  });

  it('in the table of contents the pages stand in the place of the names under it', () => {
    const v = draw(tree, { level: 'topic', opened: [nodeId('a')] });
    expect(v.ids).toEqual([
      `heading:${nodeId('A')}`, `label:${nodeId('a')}`, 'page:src:1', cardId('x'), 'page:src:2', cardId('y'), 'page:src:3', `label:${nodeId('b')}`, `heading:${nodeId('B')}`,
    ]);
    const chapter = draw(tree, { level: 'topic', opened: [nodeId('B')] });
    expect(chapter.ids.slice(-3)).toEqual([`heading:${nodeId('B')}`, 'page:src:6', cardId('B')]);
  });

  it('two open sections that share a page each show it', () => {
    const v = draw([{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'b', pages: [2, 3] }] }], { level: 'takeaway', opened: [nodeId('a'), nodeId('b')] });
    const pages = v.items.flatMap((i) => (i.kind === 'page' ? [i.page] : []));
    expect(pages).toEqual([1, 2, 2, 3]);
    expect(new Set(v.ids).size).toBe(v.ids.length);
  });

  it('what the user added stands under its card again', () => {
    const v = draw(tree, { level: 'takeaway', opened: [nodeId('b')], extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('b') })] });
    expect(v.at('note')).toMatchObject({ kind: 'extra', parent: cardId('b') });
  });

  it('without pages, its original words', () => {
    const v = draw([{ title: 'A', text: ['一'] }], { kind: 'markdown', pageCount: null, level: 'takeaway', opened: [nodeId('A')] });
    expect(v.ids).toEqual([`heading:${nodeId('A')}`, `gist:${nodeId('A')}`, `text:${cardId('A')}`, cardId('A')]);
  });
});
