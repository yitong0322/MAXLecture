// Where something that is carried along by the pointer goes when it is let go.
import { describe, expect, it } from 'vitest';
import { createBox } from '../../../src/shared/factories';
import type { ExtraBox } from '../../../src/shared/types';
import { canCarry, landingAt, pageSpotAt, underAll } from '../../../src/web/views/spots';
import { drawnOf } from '../../helpers/drawn';
import { cardId, makeLecture, type Section } from '../../helpers/lecture';

const ws = 'ws_lecture';
const note = (id: string, more: Partial<Pick<ExtraBox, 'homeId' | 'page'>>) => createBox({ type: 'note', workspaceId: ws, id, ...more });

describe('in the whole file', () => {
  const tree: Section[] = [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [4, 5] }, { title: 'mine', mine: [5, 5] }];
  const lecture = makeLecture({
    tree, pageCount: 6,
    extras: () => [note('of A', { homeId: cardId('A') }), note('three', { page: { sourceId: 'src', page: 3, y: 0 } }), note('three too', { page: { sourceId: 'src', page: 3, y: 0 } })],
  });
  const drawn = drawnOf(lecture, 'read', 'full');
  const at = (id: string) => drawn.layout.items.find((i) => i.id === id)!;
  const page = (n: number) => at(`page:src:${n}`);
  const drop = (id: string, x: number, y: number) => landingAt(drawn, at(id), { x, y });

  it('what the user made can be carried, and a card of the user\'s own; what the lecture says stays with its pages', () => {
    const can = (id: string) => canCarry('read', at(id));
    expect(['of A', 'three', cardId('mine')].map(can)).toEqual([true, true, true]);
    expect([cardId('A'), 'page:src:1', drawn.layout.items.find((i) => i.kind === 'heading')!.id].map(can)).toEqual([false, false, false]);
  });

  it('a block goes to the page it is let go beside, at that height', () => {
    const p = page(6);
    expect(drop('of A', p.x + 700, p.y + 105)).toEqual({
      target: { to: 'page', spot: { sourceId: 'src', page: 6, y: 0.25 }, others: {} },
      into: expect.objectContaining({ x: p.x, y: p.y, w: p.w, h: p.h }),
      line: { x: 612, y: p.y + 105, w: 296, h: 0 },
    });
  });

  it('near the top of a page it stands at the top, and above the end of it as far as it needs', () => {
    const p = page(6);
    expect(drop('of A', p.x + 700, p.y + 30)).toMatchObject({ target: { spot: { page: 6 } }, line: { y: p.y } });
    expect(drop('of A', p.x + 700, p.y + 400)).toMatchObject({ target: { spot: { page: 6 } }, line: { y: p.y + 320 } });
  });

  it('above the first page it goes to that one, under the last to the last', () => {
    expect(drop('of A', 700, -300)).toMatchObject({ target: { spot: { page: 1 } } });
    expect(drop('of A', 700, page(6).y + 900)).toMatchObject({ target: { spot: { page: 6, y: 1 } } });
  });

  it('what reaches past the end of a page is beside it still: between two blocks there it goes between them', () => {
    const tall = makeLecture({ tree, pageCount: 6, extras: () => ['p', 'q', 'r', 's', 't', 'u'].map((id) => note(id, { page: { sourceId: 'src', page: 3, y: 0 } })) });
    const d = drawnOf(tall, 'read', 'full');
    const [three, s, t, u] = ['page:src:3', 's', 't', 'u'].map((id) => d.layout.items.find((i) => i.id === id)!);
    expect(t.y).toBeGreaterThan(three.y + three.h);
    const { target, line } = landingAt(d, u, { x: 700, y: t.y - 8 })!;
    expect(line).toMatchObject({ y: t.y - 10 });
    expect(target).toMatchObject({ to: 'page', spot: { page: 3, y: (t.y - 8 - three.y) / three.h }, others: { s: (s.y - three.y) / three.h, t: (t.y - three.y) / three.h } });
  });

  it('a card takes what was added to it along: nothing comes in between, and before it only what is put to its top', () => {
    const b = at(cardId('B'));
    expect(drop('three', 100, b.y + 20)).toMatchObject({ target: { to: 'page', spot: { page: 4 } }, line: { y: b.y - 10 } });
    const [a, own] = [at(cardId('A')), at('of A')];
    expect(drop('three', 100, a.y + 60)).toMatchObject({ target: { to: 'page', spot: { page: 1 } }, line: { y: own.y + own.h + 10 } });
  });

  it('what stands beside that page keeps its height, so that it comes where it was put among it', () => {
    const p = page(3);
    const [first, second] = [at('three'), at('three too')];
    expect(drop('of A', p.x + 100, second.y - 10)).toMatchObject({
      target: { to: 'page', others: { three: (first.y - p.y) / p.h, 'three too': (second.y - p.y) / p.h } },
    });
    expect(drop('three', p.x + 100, second.y - 10)).toMatchObject({ target: { others: { 'three too': (second.y - p.y) / p.h } } });
  });

  it('let go on a card, or on what stands with it, it goes to that card; on its own nothing changes', () => {
    const [b, a] = [at(cardId('B')), at('of A')];
    expect(drop('three', b.x + 20, b.y + 20)).toEqual({ target: { to: 'card', cardId: cardId('B') }, into: expect.objectContaining({ id: cardId('B') }), line: null });
    expect(drop('three', a.x + 20, a.y + 20)).toMatchObject({ target: { to: 'card', cardId: cardId('A') } });
    const own = at(cardId('A'));
    expect(drop('of A', own.x + 20, own.y + 20)).toBeNull();
  });

  it('a card of the user\'s own goes to another page, wherever beside it', () => {
    const b = at(cardId('B'));
    expect(drop(cardId('mine'), b.x + 20, b.y + 20)).toEqual({ target: { to: 'page', spot: { sourceId: 'src', page: 4, y: 0 }, others: {} }, into: expect.objectContaining({ id: 'page:src:4' }), line: null });
    expect(drop(cardId('mine'), 100, page(5).y + 200)).toBeNull();
  });

  it('a double click beside a page knows the same place; where the file is folded there is none', () => {
    const p = page(6);
    expect(pageSpotAt(drawn.layout, p.y + 210)).toEqual({ spot: { sourceId: 'src', page: 6, y: 0.5 }, others: {} });
    expect(pageSpotAt(drawnOf(lecture, 'read', 'topic').layout, 100)).toBeNull();
    const opened = drawnOf(lecture, 'read', 'takeaway', { opened: ['node A'] }).layout;
    const [two, b] = ['page:src:2', 'gist:node B'].map((id) => opened.items.find((i) => i.id === id)!);
    expect(pageSpotAt(opened, two.y + 50)).toMatchObject({ spot: { page: 2 } });
    expect(pageSpotAt(opened, b.y + 20)).toBeNull();
  });

  it('beside a file without pages that follows there is no page either', () => {
    const two = makeLecture({ tree: [{ title: 'A', pages: [1, 2] }, { title: 'W', text: ['一段'], card: { sourceId: 'doc' } }], pageCount: 2, extras: () => [note('of A', { homeId: cardId('A') })] });
    two.sources.push({ ...two.sources[0], id: 'doc', kind: 'docx', pageCount: null });
    const d = drawnOf(two, 'read', 'full');
    const [words, w, own] = [`text:${cardId('W')}`, cardId('W'), 'of A'].map((id) => d.layout.items.find((i) => i.id === id)!);
    expect(pageSpotAt(d.layout, words.y + 20)).toBeNull();
    expect(landingAt(d, own, { x: w.x + w.w + 30, y: w.y + 20 })).toMatchObject({ target: { to: 'card', cardId: cardId('W') } });
  });

  it('what is made for a page comes under all that stands beside it already', () => {
    const three = page(3);
    const second = at('three too');
    expect(underAll(drawn.layout, 'src', 3)).toEqual({
      spot: { sourceId: 'src', page: 3, y: (second.y + second.h - three.y) / three.h },
      others: { three: 0, 'three too': (second.y - three.y) / three.h },
    });
    expect(underAll(drawn.layout, 'src', 6)).toEqual({ spot: { sourceId: 'src', page: 6, y: 0 }, others: {} });
    expect(underAll(drawn.layout, 'src', 99)).toBeNull();
  });
});

describe('among the boxes', () => {
  const lecture = makeLecture({
    tree: [{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'b', pages: [3, 4] }] }, { title: 'B', pages: [5, 6] }],
    extras: () => [note('of a', { homeId: cardId('a') }), note('of b', { homeId: cardId('b') }), note('five', { page: { sourceId: 'src', page: 5, y: 0 } })],
  });
  const drawn = drawnOf(lecture, 'nested', 'takeaway');
  const at = (id: string) => drawn.layout.items.find((i) => i.id === id)!;
  const drop = (id: string, x: number, y: number) => landingAt(drawn, at(id), { x, y });

  it('what the user added can be carried', () => {
    expect([canCarry('nested', at('of a')), canCarry('nested', at('five'))]).toEqual([true, true]);
  });

  it('a block goes to the card it is let go on, or close to; far from all of them it stays', () => {
    const [b, under] = [at(cardId('b')), at('of b')];
    for (const p of [[b.x + 20, b.y + 20], [under.x + 20, under.y + 20], [under.x + 20, under.y + under.h + 60]]) {
      expect(drop('of a', p[0], p[1])).toEqual({ target: { to: 'card', cardId: cardId('b') }, into: b, line: null });
    }
    expect(drop('of a', b.x, b.y + 3000)).toBeNull();
  });

  it('on the card it stands with already nothing changes, also when it is there for its page', () => {
    const B = at(cardId('B'));
    expect(drop('five', B.x + 20, B.y + 20)).toBeNull();
  });
});
