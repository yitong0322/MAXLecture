import { describe, expect, it } from 'vitest';
import { createBox } from '../../../src/shared/factories';
import { outlineOf } from '../../../src/shared/outline';
import { foldAway } from '../../../src/web/views/folds';
import { cardOf, citeLines, drawLinks, knobOf, LABEL, linksOf, nameWidth, tagsOf, type Line } from '../../../src/web/views/links';
import { nestedLayout } from '../../../src/web/views/nestedLayout';
import { readLayout } from '../../../src/web/views/readLayout';
import { treeLayout } from '../../../src/web/views/treeLayout';
import type { LectureView, RelationType } from '../../../src/shared/types';
import type { Rect } from '../../../src/web/views/layout';
import { cardId, makeLecture, nodeId, type Section } from '../../helpers/lecture';

const leaf = (title: string, page: number): Section => ({ title, pages: [page, page] });
const tree: Section[] = [
  { title: 'A', kids: [leaf('a', 1), leaf('b', 2), leaf('c', 3), leaf('d', 4), leaf('e', 5)] },
  { title: 'B', kids: [leaf('f', 6)] },
];

function draw(view: LectureView, links: Array<[string, string, RelationType, string?]>, extras?: Parameters<typeof makeLecture>[0]['extras'], of = tree) {
  const s = makeLecture({ tree: of, links, extras });
  const outline = outlineOf(s);
  const found = linksOf(outline, s.edges, view);
  const sizes = { sizeOf: () => ({ w: 100, h: 100 }), linked: (a: string, b: string) => Math.max(0, ...found.flatMap((l) => (!l.far && l.from === a && l.to === b ? [nameWidth(l.label)] : []))) };
  const layout = view === 'read' ? readLayout(outline, { ...sizes, level: 'full', sources: s.sources, ratioOf: () => 0.75, onlyCited: false, opened: new Set() }) : view === 'nested' ? nestedLayout(outline, sizes) : treeLayout(outline, sizes);
  const at = new Map(layout.items.map((i) => [i.id, i]));
  return { layout, links: found, lines: drawLinks(view, layout, found), tags: tagsOf(outline, found), card: (t: string) => at.get(view === 'tree' ? `label:${nodeId(t)}` : cardId(t))! };
}
const start = (l: Line) => l.d.match(/^M (-?[\d.]+) (-?[\d.]+)/)!.slice(1).map(Number);
const tip = (l: Line, i = 0) => l.heads[i].split(' ')[2].split(',').map(Number);
/** Where a line that runs straight down and across turns. */
function corners(l: Line) {
  let [x, y] = [0, 0];
  return [...l.d.matchAll(/([MVHQ]) ([-\d. ]+)/g)].map(([, way, numbers]) => {
    const n = numbers.trim().split(' ').map(Number);
    if (way === 'V') [y] = n;
    else if (way === 'H') [x] = n;
    else [x, y] = n.slice(-2);
    return { x, y };
  });
}
const runsThrough = (l: Line, r: Rect) =>
  corners(l).some((q, i, all) => {
    const p = all[i - 1] ?? q;
    return Math.max(p.x, q.x) > r.x && Math.min(p.x, q.x) < r.x + r.w && Math.max(p.y, q.y) > r.y && Math.min(p.y, q.y) < r.y + r.h;
  });
const covers = (r: Rect, p: { x: number; y: number }) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;

describe('lines between cards', () => {
  it('are only those between two cards, with the name of their kind or the one the user gave', () => {
    const s = makeLecture({ tree, links: [['a', 'b', 'derive'], ['a', 'c', 'custom', '同一个矩阵'], ['a', 'gone', 'next']] });
    expect(linksOf(outlineOf(s), s.edges, 'nested').map((l) => [l.from, l.to, l.label])).toEqual([[cardId('a'), cardId('b'), '推导'], [cardId('a'), cardId('c'), '同一个矩阵']]);
  });

  it('boxes: cards of one chapter have a line, the others a tag on both', () => {
    const v = draw('nested', [['a', 'b', 'derive'], ['b', 'f', 'example']]);
    expect(v.lines.map((l) => l.id)).toEqual(['edge 0']);
    expect(v.tags.get(cardId('b'))).toEqual([expect.objectContaining({ id: 'edge 1', kind: 'example', label: '举例', way: 'to', title: 'f', cardId: cardId('f') })]);
    expect(v.tags.get(cardId('f'))).toEqual([expect.objectContaining({ way: 'from', title: 'b' })]);
  });

  it('chapters that are cards themselves have lines as the cards of one chapter do, as long as no box stands between them', () => {
    const flat = [leaf('p', 1), leaf('q', 2), { title: 'C', kids: [leaf('r', 3), leaf('s', 4)] }, leaf('t', 5), leaf('u', 6)];
    for (const view of ['nested', 'tree'] as const) {
      const v = draw(view, [['p', 'q', 'next'], ['q', 't', 'next'], ['t', 'u', 'derive'], ['q', 'r', 'next']], undefined, flat);
      expect(v.lines.map((l) => l.id)).toEqual(['edge 0', 'edge 2']);
    }
    const v = draw('nested', [['p', 'q', 'next']], undefined, flat);
    expect(v.lines[0].label.x).toBe((v.card('p').x + v.card('p').w + v.card('q').x) / 2);
  });

  it('whole file: a card and the one right after it have a line, the others a tag', () => {
    const v = draw('read', [['a', 'b', 'next'], ['a', 'c', 'motivate']]);
    expect(v.lines.map((l) => l.id)).toEqual(['edge 0']);
    expect([...v.tags.keys()]).toEqual([cardId('a'), cardId('c')]);
  });

  it('a press means the card it is on, in the tree the first card of the section', () => {
    const two = { title: 'two', pages: [1, 1] as [number, number] };
    const s = makeLecture({ tree: [{ title: 'A', kids: [two, { title: 'none' }] }] });
    const of = (view: LectureView, id: string) => {
      const { items } = view === 'tree' ? treeLayout(outlineOf(s), { sizeOf: () => ({ w: 1, h: 1 }), linked: () => 0 }) : nestedLayout(outlineOf(s), { sizeOf: () => ({ w: 1, h: 1 }), linked: () => 0 });
      return cardOf(view, items.find((i) => i.id === id)!);
    };
    expect([of('nested', cardId('two')), of('nested', `frame:${nodeId('A')}`), of('nested', `label:${nodeId('none')}`)]).toEqual([cardId('two'), null, null]);
    expect([of('tree', `label:${nodeId('two')}`), of('tree', `label:${nodeId('A')}`), of('tree', 'root')]).toEqual([cardId('two'), null, null]);
    const [line] = readLayout(outlineOf(s), { sizeOf: () => ({ w: 1, h: 1 }), linked: () => 0, level: 'topic', sources: s.sources, ratioOf: () => 0.75, onlyCited: false, opened: new Set() }).items.filter((i) => i.kind === 'label');
    expect(cardOf('read', line)).toBeNull(); // a line of the contents opens
  });

  it('a comparison points both ways, as a line and as a tag', () => {
    const v = draw('nested', [['a', 'b', 'contrast'], ['b', 'f', 'contrast']]);
    expect(v.lines[0].heads).toHaveLength(2);
    expect(v.tags.get(cardId('f'))![0].way).toBe('both');
  });
});

describe('where the lines run', () => {
  it('tree: straight down between two names of one column that others further right keep apart', () => {
    const v = draw('tree', [['p', 'q', 'next'], ['q', 'r', 'next']], undefined, [{ title: 'C', kids: [{ title: 'p', pages: [1, 1], kids: [leaf('k1', 2), leaf('k2', 3), leaf('k3', 4)] }, leaf('q', 5), leaf('r', 6)] }]);
    const [p, q, r] = [v.card('p'), v.card('q'), v.card('r')];
    expect(q.y - p.y - p.h).toBeGreaterThan(40);
    expect([start(v.lines[0]), tip(v.lines[0])]).toEqual([[p.x + 28, p.y + p.h], [q.x + 28, q.y]]);
    expect(v.lines[0].label).toEqual({ x: p.x + 28, y: (p.y + p.h + q.y) / 2 });
    expect(tip(v.lines[1])[0]).toBe(r.x + r.w); // no room there: round the right side
  });

  it('from side to side between neighbours, with the name in the gap', () => {
    const v = draw('nested', [['a', 'b', 'derive']]);
    const [line] = v.lines;
    const [a, b] = [v.card('a'), v.card('b')];
    expect(start(line)[0]).toBe(a.x + a.w);
    expect(tip(line)[0]).toBe(b.x);
    expect(line.label!.x).toBe((a.x + a.w + b.x) / 2);
  });

  it('out of the bottom and into the top of a card in a lower row, its name on no card', () => {
    const v = draw('nested', [['a', 'e', 'derive'], ['c', 'e', 'next']]);
    for (const [line, from] of [[v.lines[0], 'a'], [v.lines[1], 'c']] as const) {
      const [a, e] = [v.card(from), v.card('e')];
      expect(start(line)).toEqual([a.x + a.w / 2, a.y + a.h]);
      expect(tip(line)).toEqual([e.x + e.w / 2, e.y]);
      expect(v.layout.items.some((i) => i.kind === 'card' && covers(i, line.label!))).toBe(false);
    }
  });

  it('into a box it goes down beside its name, which stands over the first card', () => {
    const inner = { title: 'T', kids: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => leaf(`t${n}`, n + 2)) };
    const v = draw('nested', [['x', 't1', 'derive'], ['t1', 't5', 'next']], undefined, [{ title: 'A', kids: [leaf('x', 1), leaf('y', 2), inner] }]);
    const [x, first, below] = [v.card('x'), v.card('t1'), v.card('t5')];
    expect([first.x - x.x, below.x]).toEqual([16, first.x]);
    expect([start(v.lines[0]), tip(v.lines[0])]).toEqual([[x.x + x.w * 0.75, x.y + x.h], [first.x + first.w * 0.75, first.y]]);
    expect(tip(v.lines[1])[0]).toBe(below.x + below.w / 2);
  });

  it('down from under what the user added to the card, not from behind it', () => {
    const v = draw('nested', [['a', 'e', 'derive']], (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('a') })]);
    const note = v.layout.items.find((i) => i.id === 'note')!;
    expect(start(v.lines[0])[1]).toBe(note.y + note.h);
  });

  it('back to an earlier card, from side to side', () => {
    const v = draw('nested', [['e', 'c', 'contrast']]);
    const [e, c] = [v.card('e'), v.card('c')];
    expect(tip(v.lines[0], 1)[0]).toBe(e.x + e.w);
    expect(tip(v.lines[0])[0]).toBe(c.x);
  });

  it('whole file: straight down from one card to the next', () => {
    const v = draw('read', [['a', 'b', 'next']]);
    const [a, b] = [v.card('a'), v.card('b')];
    expect(start(v.lines[0])).toEqual([a.x + 34, a.y + a.h]);
    expect(tip(v.lines[0])).toEqual([b.x + 34, b.y]);
  });

  it('whole file: from under what the user added to the card', () => {
    const v = draw('read', [['a', 'b', 'next']], (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('a') })]);
    const note = v.layout.items.find((i) => i.id === 'note')!;
    expect(start(v.lines[0])).toEqual([v.card('a').x + 34, note.y + note.h]);
  });

  it('whole file: round what was made for the pages between the two, or it would seem to come from there', () => {
    const made = (ws: string) => ['x', 'y', 'z'].map((id) => createBox({ type: 'note', workspaceId: ws, id, page: { sourceId: 'src', page: 1, y: 0.5 } }));
    const v = draw('read', [['a', 'b', 'next'], ['b', 'c', 'contrast']], (ws) => [...made(ws), createBox({ type: 'note', workspaceId: ws, id: 'of b', page: { sourceId: 'src', page: 2, y: 0.5 } })]);
    const [a, b, c] = [v.card('a'), v.card('b'), v.card('c')];
    const between = v.layout.items.filter((i) => i.kind === 'extra');
    expect(between).toHaveLength(4);
    for (const line of v.lines) for (const r of between) expect(runsThrough(line, r)).toBe(false);
    expect([start(v.lines[0]), tip(v.lines[0])]).toEqual([[a.x + 34, a.y + a.h], [b.x + 34, b.y]]);
    expect([tip(v.lines[1], 1), tip(v.lines[1])]).toEqual([[b.x + 34, b.y + b.h], [c.x + 34, c.y]]);
  });

  it('whole file: the name of such a line stands right beside it, under what it goes round', () => {
    const five = (ws: string) => [...Array(5).keys()].map((i) => createBox({ type: 'note', workspaceId: ws, id: `${i}`, page: { sourceId: 'src', page: 1, y: 0.5 } }));
    const v = draw('read', [['a', 'b', 'next']], five);
    const { x, y } = v.lines[0].label;
    const last = v.layout.items.findLast((i) => i.kind === 'extra')!;
    expect(y - LABEL.h / 2).toBeGreaterThan(last.y + last.h);
    expect(y + LABEL.h / 2).toBeLessThan(corners(v.lines[0]).at(-2)!.y); // where it has turned to the card
    expect(x - LABEL.w / 2 - corners(v.lines[0]).findLast((p) => p.y < y)!.x).toBe(8);
  });

  it('tree: round the right side of everything between the two', () => {
    const v = draw('tree', [['a', 'd', 'next']]);
    const d = v.card('d');
    expect(tip(v.lines[0])).toEqual([d.x + d.w, d.y + d.h / 2 - 5]);
    expect(v.lines[0].label!.x).toBeGreaterThan(Math.max(...v.layout.items.map((i) => i.x + i.w)));
  });
});

describe('the knob beside a name in the tree', () => {
  // two chapters folded: the knobs stand right of them, where the lines to the other chapter turn
  const s = makeLecture({ tree: [{ title: 'A', kids: [leaf('a', 1), leaf('b', 2)] }, { title: 'B', kids: [leaf('f', 6)] }], links: [['a', 'f', 'next']] });
  const outline = foldAway(outlineOf(s), new Set([nodeId('A'), nodeId('B')]));
  const found = linksOf(outline, s.edges, 'tree');
  const layout = treeLayout(outline, { sizeOf: () => ({ w: 100, h: 100 }), linked: () => 0 });
  const [line] = drawLinks('tree', layout, found, () => true);
  const knobs = layout.items.flatMap((i) => knobOf('tree', i) ?? []);

  it('is beside every name that has a branch, folded or not, and only in the tree', () => {
    const named = layout.items.filter((i) => i.kind === 'label');
    expect(named.filter((i) => knobOf('tree', i)).map((i) => i.id)).toEqual([`label:${nodeId('A')}`, `label:${nodeId('B')}`]);
    expect(named.some((i) => knobOf('nested', i))).toBe(false);
  });

  it('a line turns right of the knobs, and its name keeps clear of them', () => {
    expect(found[0].far).toBe(true);
    const lane = Math.max(...corners(line).map((c) => c.x));
    for (const k of knobs.filter((k) => k.y < Math.max(...corners(line).map((c) => c.y)))) expect(lane).toBeGreaterThan(k.x + k.w);
    const w = nameWidth(line.link.label);
    const name = { x: line.label.x - w / 2, y: line.label.y - LABEL.h / 2, w, h: LABEL.h };
    for (const k of knobs) expect(name.x >= k.x + k.w || name.x + name.w <= k.x || name.y >= k.y + k.h || name.y + name.h <= k.y).toBe(true);
  });
});

describe('lines and knobs', () => {
  it('a line leaves a name right of its knob and arrives right of the other, not under them', () => {
    const s = makeLecture({ tree: [{ title: 'A', kids: [leaf('a', 1), leaf('b', 2)] }, { title: 'B', kids: [leaf('f', 6)] }, { title: 'C', pages: [7, 7] }], links: [['a', 'f', 'contrast'], ['a', 'C', 'next']] });
    const outline = foldAway(outlineOf(s), new Set([nodeId('A'), nodeId('B')]));
    const layout = treeLayout(outline, { sizeOf: () => ({ w: 100, h: 30 }), linked: () => 0 });
    const [both, next] = drawLinks('tree', layout, linksOf(outline, s.edges, 'tree'), () => true);
    const right = (t: string) => ((i) => ((k) => (k ? k.x + k.w : i.x + i.w))(knobOf('tree', i)))(layout.items.find((i) => i.id === `label:${nodeId(t)}`)!);
    expect(both.heads.map((h) => Number(h.split(' ').pop()!.split(',')[0]))).toEqual([right('B'), right('A')]);
    expect(next.d.startsWith(`M ${right('A')} `)).toBe(true);
    expect(Number(next.heads[0].split(' ').pop()!.split(',')[0])).toBe(right('C'));
  });
});

describe('a long name of the user', () => {
  const LONG = '同一个矩阵的两种写法';
  const width = nameWidth(LONG);
  const left = (l: Line) => l.label.x - width / 2;

  it('is as wide as what is in it, up to a limit', () => {
    expect(nameWidth('推导')).toBe(LABEL.w);
    expect(width).toBe(16 + 10 * 11);
    expect(nameWidth('very long names are cut somewhere on the way to the end of them')).toBe(168);
  });

  it.each([LONG, LONG + LONG])('boxes: the two cards stand as far apart as any others; it stands over the gap between them, above their row or, in the first row of a box, under it: %s', (name) => {
    const eight = [{ title: 'A', kids: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((t, i) => leaf(t, i + 1)) }];
    const v = draw('nested', [['a', 'b', 'custom', name], ['f', 'g', 'custom', name]], undefined, eight);
    const [a, b, f, g] = ['a', 'b', 'f', 'g'].map(v.card);
    expect([b.x - a.x - a.w, g.x - f.x - f.w]).toEqual([20, 20]);
    expect(v.lines[0]).toMatchObject({ d: `M ${a.x + a.w} ${a.y + 22} H ${b.x - 9}`, label: { x: a.x + a.w + 10, y: a.y + a.h + 17 } });
    expect(v.lines[1].label).toEqual({ x: f.x + f.w + 10, y: f.y - 17 });
  });

  it('whole file: begins right beside the line', () => {
    const v = draw('read', [['a', 'b', 'custom', LONG]]);
    expect(left(v.lines[0])).toBe(v.card('a').x + 34 + 10);
  });

  it('tree: stands on none of the names, beside them or under one', () => {
    const v = draw('tree', [['a', 'd', 'custom', LONG]]);
    expect(left(v.lines[0])).toBe(Math.max(...['a', 'b', 'c', 'd'].map((t) => v.card(t).x + v.card(t).w)));
    const kids = { title: 'p', pages: [1, 1] as [number, number], kids: [leaf('k1', 2), leaf('k2', 3), leaf('k3', 4)] };
    const down = (name: string) => {
      const { lines, layout, card } = draw('tree', [['p', 'q', 'custom', name]], undefined, [{ title: 'C', kids: [kids, leaf('q', 5)] }]);
      const [{ label: { x, y } }, w] = [lines[0], nameWidth(name)];
      expect(layout.items.some((i) => i.x < x + w / 2 && i.x + i.w > x - w / 2 && i.y < y + 10 && i.y + i.h > y - 10)).toBe(false);
      return start(lines[0])[0] - card('p').x;
    };
    expect(down(LONG)).toBe(28); // straight down
    expect(down(LONG + LONG)).toBe(129); // there it would lie on the names further right: round them, from beyond its knob
  });
});

describe('links to another chapter', () => {
  it('tree: a line when it is asked for, beside those that are there anyway', () => {
    const v = draw('tree', [['b', 'f', 'example'], ['a', 'd', 'next'], ['c', 'f', 'next']]);
    expect(v.lines.map((l) => l.id)).toEqual(['edge 1']);
    const more = drawLinks('tree', v.layout, v.links, (l) => l.id === 'edge 0');
    expect(more.map((l) => l.id)).toEqual(['edge 1', 'edge 0']);
    expect(more[0]).toEqual(v.lines[0]);
    const f = v.card('f');
    expect(tip(more[1])).toEqual([f.x + f.w, f.y + f.h / 2 - 5]);
  });
});

describe('from the pages to the card', () => {
  it('a bar beside the pages it speaks about, and a line from it to the title of the card', () => {
    const v = draw('read', []);
    const [first] = citeLines(v.layout);
    const a = v.card('a');
    expect(first).toMatchObject({ cardId: cardId('a'), bar: { x: 572, w: 4 } });
    expect(first.d).toBe(`M 576 ${a.y + 25} H ${a.x}`);
  });

  it('goes down to a card that stands lower than its pages', () => {
    const v = draw('read', []);
    const a = v.layout.items.find((i) => i.id === cardId('a'))!;
    a.y += 2000;
    const [first] = citeLines(v.layout);
    expect(first.d).toBe(`M 576 ${first.bar.y + first.bar.h - 10} H 596 V ${a.y + 25} H ${a.x}`);
  });
});
