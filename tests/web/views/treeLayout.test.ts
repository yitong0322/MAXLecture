import { describe, expect, it } from 'vitest';
import { outlineOf } from '../../../src/shared/outline';
import { treeLayout } from '../../../src/web/views/treeLayout';
import { makeLecture, nodeId, type Section } from '../../helpers/lecture';

function draw(tree: Section[], sizes: Record<string, [number, number]> = {}) {
  const layout = treeLayout(outlineOf(makeLecture({ title: '课件名', tree })), {
    sizeOf: (id) => ({ w: sizes[id]?.[0] ?? 100, h: sizes[id]?.[1] ?? 30 }),
    linked: () => 0,
  });
  const at = new Map(layout.items.map((i) => [i.id, i]));
  return { ...layout, root: at.get('root')!, node: (title: string) => at.get(`label:${nodeId(title)}`)! };
}
const leaf = (title: string): Section => ({ title, pages: [1, 1] });

describe('the framework as a tree', () => {
  const tree: Section[] = [{ title: 'A', kids: [leaf('a'), leaf('b')] }, { title: 'B', kids: [leaf('c')] }];

  it('starts at the lecture and opens to the right, each level in its own column', () => {
    const v = draw(tree, { [`label:${nodeId('A')}`]: [180, 30] });
    expect(v.root).toMatchObject({ kind: 'root', title: '课件名', x: 0 });
    expect([v.node('A').x, v.node('B').x]).toEqual([136, 136]);
    expect([v.node('a').x, v.node('c').x]).toEqual([136 + 180 + 36, 136 + 180 + 36]);
  });

  it('leaves 5 between two names, 10 more between chapters, and stands a section in the middle of what is in it', () => {
    const v = draw(tree);
    expect(v.node('b').y - v.node('a').y).toBe(35);
    expect(v.node('c').y - v.node('b').y).toBe(45);
    expect(v.node('A').y).toBe((v.node('a').y + v.node('b').y) / 2);
    expect(v.root.y).toBe((v.node('A').y + v.node('B').y) / 2);
  });

  it('in a course the root stands beside the first lecture, where the tree begins', () => {
    const outline = outlineOf(makeLecture({ tree }));
    const { items } = treeLayout(outline, { sizeOf: () => ({ w: 100, h: 30 }), linked: () => 0, rootFirst: true });
    const y = (id: string) => items.find((i) => i.id === id)!.y;
    expect(y('root')).toBe(y(`label:${nodeId('A')}`));
  });

  it('gives a tall section the room it needs', () => {
    const v = draw(tree, { [`label:${nodeId('A')}`]: [100, 200] });
    expect(v.node('B').y).toBeGreaterThanOrEqual(v.node('A').y + 200 + 6);
    expect(v.bounds.y).toBe(0);
  });

  it('draws a line from every section to each section in it', () => {
    const v = draw(tree);
    expect(v.trunk).toHaveLength(5);
    expect(v.trunk![0]).toMatch(/^M 100 [\d.]+ /);
  });

  it('goes as deep as the lecture does', () => {
    const deep = Array.from({ length: 9 }, (_, i) => `s${i}`).reduceRight<Section[]>((kids, title) => [{ title, kids: kids.length ? kids : [leaf('end')] }], []);
    const v = draw([...deep, leaf('Z')]);
    expect(v.node('end').x).toBe(136 * 10);
  });

  it('keeps cards that are outside the framework, under the last chapter', () => {
    const s = makeLecture({ tree: [leaf('A'), leaf('B')] });
    s.treeNodes = s.treeNodes.filter((n) => n.title === 'A');
    const items = treeLayout(outlineOf(s), { sizeOf: () => ({ w: 100, h: 30 }), linked: () => 0 }).items;
    expect(items.map((i) => (i.kind === 'label' ? i.node.title : i.kind))).toEqual(['root', 'A', 'B']);
  });

  it('is the name of the document alone while there is nothing in it', () => {
    expect(draw([]).items).toHaveLength(1);
  });
});
