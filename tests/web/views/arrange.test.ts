// Where a card or a section goes in the framework when it is let go among the boxes or among the names of the tree.
import { describe, expect, it } from 'vitest';
import { createBox } from '../../../src/shared/factories';
import type { Where } from '../../../src/shared/framework';
import type { LectureView } from '../../../src/shared/types';
import { withAllIn } from '../../../src/web/views/layout';
import { canCarry, landingAt, type Landing } from '../../../src/web/views/spots';
import { drawnOf } from '../../helpers/drawn';
import { cardId, makeLecture, nodeId, type Section } from '../../helpers/lecture';

const leaf = (title: string, page: number): Section => ({ title, pages: [page, page] });
/** A with a card of its own and one with a note; B a card; C with a section in it that has others; E empty. */
const lecture = makeLecture({
  tree: [
    { title: 'A', pages: [1, 1], kids: [leaf('a', 2), leaf('b', 3)] },
    leaf('B', 5),
    { title: 'C', kids: [leaf('c', 7), { title: 'D', kids: [leaf('d', 9)] }] },
    { title: 'E' },
  ],
  extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'of a', homeId: cardId('a') })],
});

function looking(view: LectureView, of = lecture, size = { w: 256, h: 100 }) {
  const drawn = drawnOf(of, view, 'topic', { sizeOf: () => size });
  const at = (id: string) => drawn.layout.items.find((i) => i.id === id)!;
  const drop = (id: string | null, x: number, y: number): Landing | null => landingAt(drawn, id === null ? null : at(id), { x, y });
  const where = (id: string, x: number, y: number): Where | null => {
    const target = drop(id, x, y)?.target;
    return target?.to === 'framework' ? target.where : null;
  };
  return { items: drawn.layout.items, at, drop, where };
}
const frame = (t: string) => `frame:${nodeId(t)}`;
const label = (t: string) => `label:${nodeId(t)}`;

describe('among the boxes', () => {
  const { items, at, drop, where } = looking('nested');
  const [a, b, B, C, E] = [at(cardId('a')), at(cardId('b')), at(cardId('B')), at(frame('C')), at(label('E'))];
  const A = at(frame('A'));

  it('cards, boxes and empty sections can be carried', () => {
    expect(items.filter((i) => !canCarry('nested', i))).toEqual([]);
  });

  it('a card comes in between two others; the line is as high as what stands there, and the box it goes into is ringed', () => {
    const between = { target: { to: 'framework', where: { side: 'before', id: cardId('b') } }, into: A, line: { x: (a.x + a.w + b.x) / 2, y: a.y, w: 0, h: at('of a').y + 100 - a.y } };
    expect(drop(cardId('B'), a.x + a.w + 5, a.y + 60)).toEqual(between);
    expect(drop(cardId('B'), b.x + 20, b.y + 60)).toEqual(between);
    expect(drop(cardId('B'), a.x + a.w - 20, a.y + 60)).toEqual(between);
  });

  it('before the first one and after the last one in a row', () => {
    const first = at(cardId('A'));
    expect(drop(cardId('B'), first.x + 20, first.y + 20)).toMatchObject({ target: { where: { side: 'before', id: cardId('A') } }, line: { x: first.x - 10 } });
    expect(drop(cardId('B'), b.x + b.w - 20, b.y + 20)).toMatchObject({ target: { where: { side: 'after', id: cardId('b') } }, line: { x: b.x + b.w + 10 } });
  });

  it('on the name of a box it comes first in it, under its last row last', () => {
    expect(drop(cardId('B'), A.x + 60, A.y + 18)).toMatchObject({ target: { where: { side: 'before', id: cardId('A') } }, into: A, line: { x: A.x + 16, y: A.y + 30, h: 0 } });
    expect(drop(cardId('B'), A.x + 60, A.y + A.h - 10)).toMatchObject({ target: { where: { side: 'after', id: cardId('b') } }, into: A, line: { h: 0 } });
  });

  it('in the innermost box under the pointer', () => {
    const d = at(cardId('d'));
    expect(drop(cardId('B'), d.x + 20, d.y + 20)).toMatchObject({ target: { where: { side: 'before', id: cardId('d') } }, into: at(frame('D')) });
  });

  it('between two rows of chapters: among the chapters, in no box', () => {
    const line = { x: A.x, y: (A.y + A.h + C.y) / 2, w: B.x + B.w - A.x, h: 0 };
    expect(drop(cardId('d'), 300, A.y + A.h + 12)).toEqual({ target: { to: 'framework', where: { side: 'before', id: nodeId('C') } }, into: null, line });
    expect(where(cardId('d'), 300, -40)).toEqual({ side: 'before', id: nodeId('A') });
    expect(where(cardId('d'), 300, C.y + C.h + 40)).toEqual({ side: 'after', id: nodeId('E') });
  });

  it('the rim of a box is outside it', () => {
    expect(drop(cardId('d'), A.x + 4, A.y + 130)).toMatchObject({ target: { where: { side: 'before', id: nodeId('A') } }, into: null, line: { x: A.x - 10, y: A.y, w: 0, h: A.h } });
    expect(drop(cardId('d'), A.x + A.w - 4, A.y + 130)).toMatchObject({ target: { where: { side: 'before', id: cardId('B') } }, into: null });
  });

  it('a box as wide as all of them has chapters above and under it, not beside it', () => {
    const wide = looking('nested', makeLecture({ tree: ['X', 'Y', 'Z'].map((t) => ({ title: t, kids: [1, 2, 3, 4].map((n) => leaf(`${t}${n}`, n)) })) }));
    const [x, y, z] = ['X', 'Y', 'Z'].map((t) => wide.at(frame(t)));
    expect([y.y, z.y > x.y + x.h]).toEqual([x.y, true]);
    expect(wide.drop(cardId('X1'), z.x + 3, z.y + 30)).toMatchObject({ target: { where: { side: 'before', id: nodeId('Z') } }, line: { y: (x.y + x.h + z.y) / 2, h: 0 } });
    expect(wide.drop(cardId('X1'), z.x - 30, z.y + z.h - 30)).toMatchObject({ target: { where: { side: 'after', id: nodeId('Z') } }, line: { y: z.y + z.h + 8, h: 0 } });
  });

  it('an empty section takes it in', () => {
    expect(drop(cardId('B'), E.x + 20, E.y + 20)).toEqual({ target: { to: 'framework', where: { side: 'in', id: nodeId('E') } }, into: E, line: null });
  });

  it('a box goes along with all that is in it, and not into itself', () => {
    expect(where(frame('D'), a.x + 20, a.y + 20)).toEqual({ side: 'before', id: cardId('a') });
    for (const [x, y] of [[C.x + 20, C.y + 20], [at(cardId('c')).x + 20, at(cardId('c')).y + 20], [at(cardId('d')).x + 20, at(cardId('d')).y + 20]]) expect(drop(frame('C'), x, y)).toBeNull();
    expect([...withAllIn(items, new Set([frame('C')]))]).toEqual([frame('C'), cardId('c'), frame('D'), cardId('d')]);
  });

  it('let go on itself it stays', () => {
    expect(drop(cardId('a'), a.x + 20, a.y + 20)).toBeNull();
  });

  it('the only one of a box, let go elsewhere in it, stays in it', () => {
    const d = at(cardId('d'));
    expect(drop(cardId('d'), d.x + d.w + 100, d.y + 20)).toMatchObject({ target: { where: { side: 'in', id: nodeId('D') } }, into: at(frame('D')), line: null });
  });

  it('nothing there yet: it is the first of all', () => {
    const empty = drawnOf(makeLecture({ tree: [] }), 'nested', 'topic');
    const card = { ...at(cardId('B')), id: 'new' };
    expect(landingAt(empty, card, { x: 10, y: 10 })).toEqual({ target: { to: 'framework', where: { side: 'in', id: null } }, into: null, line: null });
  });
});

describe('in the tree', () => {
  const { items, at, drop } = looking('tree', lecture, { w: 100, h: 30 });
  const [B, b, C, root] = [at(label('B')), at(label('b')), at(label('C')), at('root')];
  const on = (id: string, y: number) => [at(label(id)).x + 50, at(label(id)).y + y] as const;

  it('every name can be carried, but not that of the lecture itself', () => {
    expect(items.filter((i) => !canCarry('tree', i)).map((i) => i.id)).toEqual(['root']);
  });

  it('on a name it goes into that section', () => {
    expect(drop(label('d'), ...on('B', 15))).toEqual({ target: { to: 'framework', where: { side: 'in', id: nodeId('B') } }, into: B, line: null });
  });

  it('above or under a name it comes before or after that', () => {
    expect(drop(label('d'), ...on('B', 3))).toEqual({ target: { to: 'framework', where: { side: 'before', id: nodeId('B') } }, into: null, line: { x: B.x, y: B.y - 2.5, w: B.w, h: 0 } });
    expect(drop(label('d'), ...on('b', 32))).toEqual({ target: { to: 'framework', where: { side: 'after', id: nodeId('b') } }, into: null, line: { x: b.x, y: b.y + b.h + 2.5, w: b.w, h: 0 } });
  });

  it('a name with a lot of text under it: only its rim is beside it', () => {
    const tall = looking('tree', lecture, { w: 300, h: 160 });
    const { x, y } = tall.at(label('B'));
    expect([14, 80, 146].map((down) => (tall.drop(label('d'), x + 20, y + down)!.target as { where: Where }).where.side)).toEqual(['in', 'in', 'in']);
    expect(tall.drop(label('d'), x + 20, y + 8)).toMatchObject({ target: { where: { side: 'before' } } });
  });

  it('beside a name, where what is in it would stand, it goes into it too', () => {
    expect(drop(label('c'), at(label('d')).x + 130, at(label('d')).y + 15)).toMatchObject({ target: { where: { side: 'in', id: nodeId('d') } } });
  });

  it('on the lecture itself it is the last chapter', () => {
    expect(drop(label('d'), root.x + 20, root.y + 3)).toEqual({ target: { to: 'framework', where: { side: 'in', id: null } }, into: root, line: null });
  });

  it('a section goes along with all that is in it, and not into itself', () => {
    expect([...withAllIn(items, new Set([label('C')]))]).toEqual(['C', 'c', 'D', 'd'].map(label));
    for (const t of ['C', 'c', 'D', 'd']) expect(drop(label('C'), ...on(t, 15))).toBeNull();
    expect(drop(label('C'), C.x + 50, C.y - 4)).toBeNull();
  });

  it('far from all names it stays', () => {
    expect(drop(label('d'), B.x, -400)).toBeNull();
  });
});
