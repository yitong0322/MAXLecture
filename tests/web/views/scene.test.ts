import { describe, expect, it } from 'vitest';
import { createEdge } from '../../../src/shared/factories';
import { outlineOf } from '../../../src/shared/outline';
import type { LectureView, TextLevel } from '../../../src/shared/types';
import { sceneOf } from '../../../src/web/views/scene';
import { cardId, makeLecture, nodeId, type Section } from '../../helpers/lecture';

const tree: Section[] = [
  { title: 'A', kids: [{ title: 'a', pages: [1, 1] }, { title: 'b', pages: [2, 2] }] },
  { title: 'B', kids: [{ title: 'c', pages: [3, 3] }] },
];

function draw(view: LectureView, level: TextLevel, opened: string[] = []) {
  const s = makeLecture({ tree, pageCount: 4 });
  const edge = (from: string, to: string, relationType: 'derive' | 'example') => createEdge({ workspaceId: s.workspace.id, sourceBoxId: cardId(from), targetBoxId: cardId(to), relationType, id: `${from}-${to}` });
  return sceneOf({
    outline: outlineOf(s), edges: [edge('a', 'b', 'derive'), edge('c', 'a', 'example')], sources: s.sources, view, level,
    opened: new Set(opened), onlyCited: false, sizeOf: () => ({ w: 100, h: 100 }), ratioOf: () => 0.75,
  });
}

describe('a view of the lecture', () => {
  it('has the pieces of its layout, and for links too far for a line a tag on both cards', () => {
    const read = draw('read', 'full');
    expect(read.layout.items.some((i) => i.kind === 'page')).toBe(true);
    expect(read.links.map((l) => [l.id, l.far])).toEqual([['a-b', false], ['c-a', true]]);
    expect(read.tags.get(cardId('a'))).toEqual([{ id: 'c-a', kind: 'example', label: '举例', way: 'from', title: 'c', cardId: cardId('c') }]);
    expect(draw('nested', 'takeaway').layout.items.some((i) => i.kind === 'frame')).toBe(true);
    expect(draw('tree', 'topic').layout.trunk?.length).toBe(5);
  });

  it('moves no card for the name of a line: two cards with one between them stand as far apart as any others', () => {
    const at = (s: ReturnType<typeof draw>, t: string) => s.layout.items.find((i) => i.id === cardId(t))!;
    const forward = draw('nested', 'takeaway');
    expect(at(forward, 'b').x - at(forward, 'a').x - 256).toBe(20);
  });

  it('the tree is as wide as its lines with their names, which go round its right side', () => {
    const { layout, lines } = draw('tree', 'topic');
    const right = Math.max(...lines.map((l) => l.label.x + 26));
    expect(right).toBeGreaterThan(Math.max(...layout.items.map((i) => i.x + i.w)));
    expect(layout.bounds.x + layout.bounds.w).toBe(right);
  });

  it('the folded file has lines only inside a section that is open; two that are open each tag the other', () => {
    const lines = (s: ReturnType<typeof draw>) => s.lines.map((l) => l.id);
    expect(lines(draw('read', 'topic'))).toEqual([]);
    expect(lines(draw('read', 'topic', [nodeId('A')]))).toEqual(['a-b']);
    const apart = draw('read', 'takeaway', [nodeId('a'), nodeId('b')]);
    expect(lines(apart)).toEqual([]);
    expect(apart.tags.get(cardId('b'))).toEqual([expect.objectContaining({ id: 'a-b', way: 'from', title: 'a' })]);
  });

  it('a section that is open shows its pages among the folded ones', () => {
    expect(draw('read', 'takeaway', [nodeId('b')]).layout.items.filter((i) => i.kind === 'page').map((i) => i.kind === 'page' && i.page)).toEqual([2]);
  });
});
