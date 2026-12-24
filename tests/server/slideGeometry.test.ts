import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { customOutlines, dashOf, presetOutlines, shapePaths } from '../../src/server/parser/slideGeometry';

const EMU = 12700;
const xml = (s: string) => new new JSDOM('').window.DOMParser().parseFromString(s, 'application/xml').documentElement;
/** The paths of a preset `w` × `h` points. */
const draw = (prst: string, w: number, h: number, o: { flipH?: boolean; flipV?: boolean; head?: string; tail?: string; width?: number; adjust?: Record<string, string> } = {}) => {
  const outlines = presetOutlines(prst, w * EMU, h * EMU, new Map(Object.entries(o.adjust ?? {})));
  if (!outlines) throw new Error(`no ${prst}`);
  const end = (spec?: string) => (spec ? { type: spec.split(' ')[0], w: spec.split(' ')[1] ?? 'med', len: spec.split(' ')[1] ?? 'med' } : null);
  return shapePaths(outlines, w, h, !!o.flipH, !!o.flipV, { width: o.width ?? 1, head: end(o.head), tail: end(o.tail) });
};
const numbers = (d: string) => d.match(/-?\d+(\.\d+)?/g)!.map(Number);

describe('the outline of a preset shape', () => {
  it('draws a line from corner to corner, from the other corners when it is flipped', () => {
    expect(draw('line', 100, 50).paths).toEqual([{ d: 'M0 0L100 50', fill: null, stroke: true }]);
    expect(draw('line', 100, 50, { flipH: true }).paths[0].d).toBe('M100 0L0 50');
    expect(draw('straightConnector1', 100, 50, { flipV: true }).paths[0].d).toBe('M0 50L100 0');
    expect(draw('line', 100, 50).lines).toEqual([[{ x: 0, y: 0 }, { x: 100, y: 50 }]]);
  });

  it('bends a connector at its middle, or where its adjust value says', () => {
    expect(draw('bentConnector3', 100, 40).paths[0].d).toBe('M0 0L50 0L50 40L100 40');
    expect(draw('bentConnector3', 100, 40, { adjust: { adj1: 'val 25000' } }).paths[0].d).toBe('M0 0L25 0L25 40L100 40');
    expect(draw('bentConnector2', 100, 40).paths[0].d).toBe('M0 0L100 0L100 40');
  });

  it('fills a closed shape and outlines it', () => {
    expect(draw('triangle', 100, 50).paths).toEqual([{ d: 'M0 50L50 0L100 50Z', fill: 'shape', stroke: true }]);
    expect(draw('diamond', 100, 50).paths[0].d).toBe('M0 25L50 0L100 25L50 50Z');
    expect(draw('rightArrow', 100, 50).paths[0].d).toBe('M0 12.5L75 12.5L75 0L100 25L75 50L75 37.5L0 37.5Z');
  });

  it('follows an arc of an ellipse from its start angle as seen from its centre', () => {
    // the default arc: a quarter from the top round to the right
    const [fillPart, stroke] = draw('arc', 100, 50).paths;
    expect(fillPart).toMatchObject({ fill: 'shape', stroke: false });
    expect(stroke.fill).toBeNull();
    expect(numbers(stroke.d).slice(0, 2)).toEqual([50, 0]);
    expect(numbers(stroke.d).slice(-2)).toEqual([100, 25]);
  });

  it('draws a brace with its point at the middle of the left side', () => {
    const { lines } = draw('leftBrace', 20, 100);
    const pts = lines[0];
    expect(pts[0]).toEqual({ x: 20, y: 100 });
    expect(pts[pts.length - 1].x).toBeCloseTo(20, 5);
    expect(pts[pts.length - 1].y).toBeCloseTo(0, 5);
    const leftmost = pts.reduce((a, b) => (b.x < a.x ? b : a));
    expect(leftmost.x).toBeCloseTo(0, 5);
    expect(leftmost.y).toBeCloseTo(50, 5);
  });

  it('bends a curved arrow down to its head, which points right at the bottom', () => {
    const d = draw('curvedRightArrow', 100, 200).paths[0].d;
    // the outer edge ends where the head begins, a quarter of the shorter side in from the right
    expect(d).toContain('75 159.92L75 147.42L100 175L75 197.42L75 184.92');
    // turned for the arrow that points down: the head at the bottom right, pointing down
    expect(draw('curvedDownArrow', 200, 100).paths[0].d).toContain('159.92 75L147.42 75L175 100L197.42 75L184.92 75');
  });

  it('is not drawn for a preset it does not know', () => {
    expect(presetOutlines('verticalScroll', 100, 100)).toBeNull();
  });
});

describe('line ends', () => {
  it('puts the head at the start and the tail at the end, filled with the line colour, and stops the line under them', () => {
    const { paths } = draw('line', 100, 0, { tail: 'triangle lg', width: 2 });
    expect(paths).toHaveLength(2);
    // a large triangle on a 2 pt line is 10 long and 10 wide; the line stops half way into it
    expect(paths[0].d).toBe('M0 0L95 0');
    expect(paths[1]).toEqual({ d: 'M100 0L90 5L90 -5Z', fill: 'line', stroke: false });
    const both = draw('line', 100, 0, { head: 'stealth', tail: 'stealth', width: 1 }).paths;
    // thin lines get ends as large as those of a 2 pt line: a middle-sized one is 6 long
    expect(both[0].d).toBe('M3 0L97 0');
    expect(both.slice(1).map((p) => numbers(p.d).slice(0, 2))).toEqual([[0, 0], [100, 0]]);
  });

  it('points the end the way the line goes into it, also on a flipped or bent line', () => {
    const { paths } = draw('line', 30, 40, { flipH: true, tail: 'triangle' });
    // from the top right corner to the bottom left one: the tip at 0 50… at the bottom left
    expect(numbers(paths[1].d).slice(0, 2)).toEqual([0, 40]);
    const bent = draw('bentConnector3', 100, 40, { tail: 'triangle' }).paths;
    // the last stretch goes right, so the back of the head is to the left of the tip
    const [tx, ty, bx] = numbers(bent[1].d);
    expect([tx, ty]).toEqual([100, 40]);
    expect(bx).toBeLessThan(100);
  });
});

describe('a freeform', () => {
  it('scales its path to the shape', () => {
    const geom = xml(
      '<a:custGeom xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:avLst/><a:gdLst/><a:pathLst><a:path w="2" h="2">' +
        '<a:moveTo><a:pt x="0" y="2"/></a:moveTo><a:lnTo><a:pt x="1" y="0"/></a:lnTo><a:lnTo><a:pt x="2" y="2"/></a:lnTo><a:close/></a:path></a:pathLst></a:custGeom>',
    );
    expect(shapePaths(customOutlines(geom, 100 * EMU, 50 * EMU), 100, 50, false, false, { width: 1 }).paths[0].d).toBe('M0 50L50 0L100 50Z');
  });

  it('takes its numbers as EMU when the path gives no size, and works out its guides', () => {
    const geom = xml(
      '<a:custGeom xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:avLst/><a:gdLst><a:gd name="x1" fmla="*/ w 1 4"/></a:gdLst><a:pathLst><a:path fill="none">' +
        `<a:moveTo><a:pt x="x1" y="0"/></a:moveTo><a:lnTo><a:pt x="${20 * EMU}" y="${10 * EMU}"/></a:lnTo></a:path></a:pathLst></a:custGeom>`,
    );
    expect(shapePaths(customOutlines(geom, 40 * EMU, 10 * EMU), 40, 10, false, false, { width: 1 }).paths).toEqual([{ d: 'M10 0L20 10', fill: null, stroke: true }]);
  });
});

describe('dashes', () => {
  it('are in points, as long as PowerPoint makes them for the width of the line', () => {
    const ln = (inner: string) => xml(`<a:ln xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${inner}</a:ln>`);
    expect(dashOf(ln('<a:prstDash val="dash"/>'), 2)).toEqual([8, 6]);
    expect(dashOf(ln('<a:prstDash val="sysDot"/>'), 1)).toEqual([1, 1]);
    expect(dashOf(ln('<a:prstDash val="solid"/>'), 1)).toBeNull();
    expect(dashOf(ln('<a:custDash><a:ds d="300000" sp="100000"/></a:custDash>'), 2)).toEqual([6, 2]);
  });
});
