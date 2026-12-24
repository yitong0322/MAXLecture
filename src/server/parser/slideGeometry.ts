// The outlines PowerPoint draws for a shape that is not a plain box: lines, connectors, arrows, braces, stars and the
// rest of its preset shapes, and freeforms (custGeom). Both are DrawingML geometry: adjust values, guide formulas and
// path commands, evaluated here for the shape's size. A preset not defined below is drawn as its box (see SlidePage).
// The result is SVG path data in points within the shape's box, flipped as the shape is, before the box is turned;
// line ends (arrowheads) are made into filled outlines, and the line is drawn back under them.
import type { SlidePath } from '../../shared/slides';

export interface Pt { x: number; y: number }
type Cmd = { op: 'M' | 'L'; p: Pt } | { op: 'C'; a: Pt; b: Pt; p: Pt } | { op: 'Z' };
type Tone = 'norm' | 'none' | 'darken' | 'darkenLess' | 'lighten' | 'lightenLess';
export interface Outline { cmds: Cmd[]; fill: Tone; stroke: boolean }

interface PathDef { w: number | null; h: number | null; fill: Tone; stroke: boolean; cmds: string[][] }
interface GeometryDef { av: [string, string][]; gd: [string, string][]; paths: PathDef[] }

// ---------------------------------------------------------------------------
// Formulas (ECMA-376 20.1.9.11); angles are 60000ths of a degree
// ---------------------------------------------------------------------------

const DEG = 60000;
const rad = (a: number) => (a / DEG) * (Math.PI / 180);
const ang = (r: number) => (r * 180 * DEG) / Math.PI;

function formula(f: string, val: (s: string) => number): number {
  const [op, ...args] = f.trim().split(/\s+/);
  const [x, y, z] = args.map(val);
  switch (op) {
    case '*/': return z ? (x * y) / z : 0;
    case '+-': return x + y - z;
    case '+/': return z ? (x + y) / z : 0;
    case '?:': return x > 0 ? y : z;
    case 'abs': return Math.abs(x);
    case 'at2': return ang(Math.atan2(y, x));
    case 'cat2': return x * Math.cos(Math.atan2(z, y));
    case 'cos': return x * Math.cos(rad(y));
    case 'max': return Math.max(x, y);
    case 'min': return Math.min(x, y);
    case 'mod': return Math.sqrt(x * x + y * y + z * z);
    case 'pin': return y < x ? x : y > z ? z : y;
    case 'sat2': return x * Math.sin(Math.atan2(z, y));
    case 'sin': return x * Math.sin(rad(y));
    case 'sqrt': return Math.sqrt(Math.max(0, x));
    case 'tan': return x * Math.tan(rad(y));
    case 'val': return x;
    default: return 0;
  }
}

function builtins(w: number, h: number): Map<string, number> {
  const ss = Math.min(w, h);
  const v = new Map<string, number>([
    ['l', 0], ['t', 0], ['r', w], ['b', h], ['w', w], ['h', h], ['hc', w / 2], ['vc', h / 2], ['ss', ss], ['ls', Math.max(w, h)],
    ['cd2', 10800000], ['cd4', 5400000], ['cd8', 2700000], ['3cd4', 16200000], ['3cd8', 8100000], ['5cd8', 13500000], ['7cd8', 18900000],
  ]);
  for (const n of [2, 3, 4, 5, 6, 8, 10, 12, 16, 32]) {
    v.set(`wd${n}`, w / n);
    v.set(`hd${n}`, h / n);
    v.set(`ssd${n}`, ss / n);
  }
  return v;
}

/** Visual angle on an ellipse (where a ray from its centre meets it) to the angle of the point's parameter. */
const param = (a: number, rx: number, ry: number) => Math.atan2(rx * Math.sin(a), ry * Math.cos(a));

/** An arc of the ellipse the pen is on, as cubic Béziers of at most a quarter turn each. */
function arc(from: Pt, rx: number, ry: number, st: number, sw: number): { cmds: Cmd[]; end: Pt } {
  const a0 = rad(st);
  const t0 = param(a0, rx, ry);
  let dt = param(a0 + rad(sw), rx, ry) - t0;
  if (Math.abs(sw) >= 360 * DEG) dt = Math.sign(sw) * 2 * Math.PI;
  else if (sw > 0 && dt < 0) dt += 2 * Math.PI;
  else if (sw < 0 && dt > 0) dt -= 2 * Math.PI;
  const c = { x: from.x - rx * Math.cos(t0), y: from.y - ry * Math.sin(t0) };
  const at = (t: number) => ({ x: c.x + rx * Math.cos(t), y: c.y + ry * Math.sin(t) });
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
  const step = dt / n;
  const k = (4 / 3) * Math.tan(step / 4);
  const cmds: Cmd[] = [];
  for (let i = 0; i < n; i++) {
    const s = t0 + i * step;
    const e = s + step;
    const p0 = at(s);
    const p3 = at(e);
    cmds.push({
      op: 'C',
      a: { x: p0.x - k * rx * Math.sin(s), y: p0.y + k * ry * Math.cos(s) },
      b: { x: p3.x + k * rx * Math.sin(e), y: p3.y - k * ry * Math.cos(e) },
      p: p3,
    });
  }
  return { cmds, end: n ? at(t0 + dt) : from };
}

function evaluate(def: GeometryDef, w: number, h: number, adjust: Map<string, string>): Outline[] {
  const v = builtins(w, h);
  const val = (s: string) => {
    const n = Number(s);
    return Number.isFinite(n) ? n : (v.get(s) ?? 0);
  };
  for (const [name, f] of def.av) v.set(name, formula(adjust.get(name) ?? f, val));
  for (const [name, f] of def.gd) {
    const n = formula(f, val);
    v.set(name, Number.isFinite(n) ? n : 0);
  }
  return def.paths.map((path) => {
    const sx = path.w ? w / path.w : 1;
    const sy = path.h ? h / path.h : 1;
    const pt = (x: string, y: string): Pt => ({ x: val(x) * sx, y: val(y) * sy });
    const cmds: Cmd[] = [];
    let pen: Pt = { x: 0, y: 0 };
    let start: Pt = pen;
    for (const [op, ...a] of path.cmds) {
      if (op === 'M') {
        pen = start = pt(a[0], a[1]);
        cmds.push({ op: 'M', p: pen });
      } else if (op === 'L') {
        pen = pt(a[0], a[1]);
        cmds.push({ op: 'L', p: pen });
      } else if (op === 'A') {
        const r = arc(pen, val(a[0]) * sx, val(a[1]) * sy, val(a[2]), val(a[3]));
        cmds.push(...r.cmds);
        pen = r.end;
      } else if (op === 'C') {
        cmds.push({ op: 'C', a: pt(a[0], a[1]), b: pt(a[2], a[3]), p: (pen = pt(a[4], a[5])) });
      } else if (op === 'Q') {
        const q = pt(a[0], a[1]);
        const p = pt(a[2], a[3]);
        cmds.push({ op: 'C', a: { x: pen.x + (2 / 3) * (q.x - pen.x), y: pen.y + (2 / 3) * (q.y - pen.y) }, b: { x: p.x + (2 / 3) * (q.x - p.x), y: p.y + (2 / 3) * (q.y - p.y) }, p });
        pen = p;
      } else if (op === 'Z') {
        cmds.push({ op: 'Z' });
        pen = start;
      }
    }
    return { cmds, fill: path.fill, stroke: path.stroke };
  });
}

// ---------------------------------------------------------------------------
// Preset shapes, written as their guides and paths
// ---------------------------------------------------------------------------

interface Preset { av?: string; gd?: string; path: string }

/** `{nofill nostroke darken… w=21600 h=21600}` before a path; paths apart with `|`; commands M L A C Q Z. */
function compile(p: Preset): GeometryDef {
  const pairs = (s?: string) =>
    (s ?? '')
      .split(';')
      .map((g) => g.trim())
      .filter(Boolean)
      .map((g) => {
        const [name, ...f] = g.split(/\s+/);
        return [name, f.length === 1 ? `val ${f[0]}` : f.join(' ')] as [string, string];
      });
  const paths = p.path.split('|').map((text): PathDef => {
    const flags = /^\s*\{([^}]*)\}/.exec(text);
    const words = (flags?.[1] ?? '').split(/\s+/);
    const size = (k: string) => {
      const m = words.find((x) => x.startsWith(`${k}=`));
      return m ? Number(m.slice(2)) : null;
    };
    const tone = (['darken', 'darkenLess', 'lighten', 'lightenLess'] as const).find((t) => words.includes(t));
    const tokens = text.slice(flags ? flags[0].length : 0).trim().split(/\s+/).filter(Boolean);
    const cmds: string[][] = [];
    const arity: Record<string, number> = { M: 2, L: 2, A: 4, C: 6, Q: 4, Z: 0 };
    for (let i = 0; i < tokens.length; ) {
      const op = tokens[i];
      const n = arity[op] ?? 0;
      cmds.push([op, ...tokens.slice(i + 1, i + 1 + n)]);
      i += 1 + n;
    }
    return { w: size('w'), h: size('h'), fill: words.includes('nofill') ? 'none' : (tone ?? 'norm'), stroke: !words.includes('nostroke'), cmds };
  });
  return { av: pairs(p.av), gd: pairs(p.gd), paths };
}

const LINE: Preset = { path: '{nofill} M l t L r b' };
const BRACE_GD = 'a2 pin 0 adj2 100000; q1 +- 100000 0 a2; q2 min q1 a2; q3 */ q2 1 2; maxAdj1 */ q3 h ss; a1 pin 0 adj1 maxAdj1; y1 */ ss a1 100000; y3 */ h a2 100000; y2 +- y3 0 y1; y4 +- y3 y1 0; yb +- b 0 y1';
const LEFT_BRACE = 'M r b A wd2 y1 cd4 cd4 L hc y4 A wd2 y1 0 -5400000 A wd2 y1 cd4 -5400000 L hc y1 A wd2 y1 cd2 cd4';
const RIGHT_BRACE = 'M l t A wd2 y1 3cd4 cd4 L hc y2 A wd2 y1 cd2 -5400000 A wd2 y1 3cd4 -5400000 L hc yb A wd2 y1 0 cd4';
const BRACKET_GD = 'maxAdj */ 50000 h ss; a pin 0 adj maxAdj; y1 */ ss a 100000; y2 +- b 0 y1';
const ARROW_GD = 'a1 pin 0 adj1 100000; a2 pin 0 adj2 maxAdj2';
const CAN = 'M l y1 A wd2 y1 cd2 -10800000 L r y3 A wd2 y1 0 cd2 Z | {nostroke lighten} M l y1 A wd2 y1 cd2 cd2 A wd2 y1 0 cd2 Z | {nofill} M r y1 A wd2 y1 0 cd2 A wd2 y1 cd2 cd2 L r y3 A wd2 y1 0 cd2 L l y1';
const STAR5_GD = 'swd2 */ wd2 hf 100000; shd2 */ hd2 vf 100000; svc */ vc vf 100000; dx1 cos swd2 1080000; dx2 cos swd2 18360000; dy1 sin shd2 1080000; dy2 sin shd2 18360000; x1 +- hc 0 dx1; x2 +- hc 0 dx2; x3 +- hc dx2 0; x4 +- hc dx1 0; y1 +- svc 0 dy1; y2 +- svc 0 dy2';
const CURVED_ARROW: Preset = {
  av: 'adj1 25000; adj2 50000; adj3 25000',
  gd:
    'maxAdj2 */ 50000 h ss; a2 pin 0 adj2 maxAdj2; a1 pin 0 adj1 a2; th */ ss a1 100000; aw */ ss a2 100000; q1 +/ th aw 4; hR +- hd2 0 q1; q7 */ hR 2 1; q8 */ q7 q7 1; q9 */ th th 1; q10 +- q8 0 q9; q11 sqrt q10; idx */ q11 w q7; maxAdj3 */ 100000 idx ss; a3 pin 0 adj3 maxAdj3; ah */ ss a3 100000; ' +
    'y3 +- hR th 0; q2 */ w w 1; q3 */ ah ah 1; q4 +- q2 0 q3; q5 sqrt q4; dy */ q5 hR w; y5 +- hR dy 0; y7 +- y3 dy 0; q6 +- aw 0 th; dh */ q6 1 2; y4 +- y5 0 dh; y8 +- y7 dh 0; aw2 */ aw 1 2; y6 +- b 0 aw2; x1 +- r 0 ah; ' +
    'swAng at2 ah dy; stAng +- cd2 0 swAng; mswAng +- 0 0 swAng; q12 */ th 1 2; dang2 at2 idx q12; swAng2 +- dang2 0 cd4; swAng3 +- cd4 dang2 0; stAng3 +- cd2 0 dang2',
  path:
    '{nostroke} M l hR A w hR cd2 mswAng L x1 y4 L r y6 L x1 y8 L x1 y7 A w hR stAng swAng Z | {nostroke darkenLess} M r th A w hR 3cd4 swAng2 A w hR stAng3 swAng3 Z | ' +
    '{nofill} M l hR A w hR cd2 mswAng L x1 y4 L r y6 L x1 y8 L x1 y7 A w hR stAng swAng L l hR A w hR cd2 cd4 L r th A w hR 3cd4 swAng2',
};

const PRESETS: Record<string, Preset> = {
  line: LINE,
  straightConnector1: LINE,
  bentConnector2: { path: '{nofill} M l t L r t L r b' },
  bentConnector3: { av: 'adj1 50000', gd: 'x1 */ w adj1 100000', path: '{nofill} M l t L x1 t L x1 b L r b' },
  bentConnector4: { av: 'adj1 50000; adj2 50000', gd: 'x1 */ w adj1 100000; y2 */ h adj2 100000', path: '{nofill} M l t L x1 t L x1 y2 L r y2 L r b' },
  bentConnector5: { av: 'adj1 50000; adj2 50000; adj3 50000', gd: 'x1 */ w adj1 100000; x3 */ w adj3 100000; y2 */ h adj2 100000', path: '{nofill} M l t L x1 t L x1 y2 L x3 y2 L x3 b L r b' },
  curvedConnector2: { path: '{nofill} M l t C wd2 t r hd2 r b' },
  curvedConnector3: { av: 'adj1 50000', gd: 'x2 */ w adj1 100000; x1 +/ l x2 2; x3 +/ r x2 2; y3 */ h 3 4', path: '{nofill} M l t C x1 t x2 hd4 x2 vc C x2 y3 x3 b r b' },
  curvedConnector4: {
    av: 'adj1 50000; adj2 50000',
    gd: 'x2 */ w adj1 100000; x1 +/ l x2 2; x3 +/ r x2 2; x4 +/ x2 x3 2; x5 +/ x3 r 2; y4 */ h adj2 100000; y1 +/ t y4 2; y2 +/ t y1 2; y3 +/ y1 y4 2; y5 +/ b y4 2',
    path: '{nofill} M l t C x1 t x2 y2 x2 y1 C x2 y3 x4 y4 x3 y4 C x5 y4 r y5 r b',
  },
  triangle: { av: 'adj 50000', gd: 'a pin 0 adj 100000; x1 */ w a 100000', path: 'M l b L x1 t L r b Z' },
  rtTriangle: { path: 'M l b L l t L r b Z' },
  diamond: { path: 'M l vc L hc t L r vc L hc b Z' },
  parallelogram: { av: 'adj 25000', gd: 'maxAdj */ 100000 w ss; a pin 0 adj maxAdj; x2 */ ss a 100000; x5 +- r 0 x2', path: 'M l b L x2 t L r t L x5 b Z' },
  trapezoid: { av: 'adj 25000', gd: 'maxAdj */ 50000 w ss; a pin 0 adj maxAdj; x2 */ ss a 100000; x3 +- r 0 x2', path: 'M l b L x2 t L x3 t L r b Z' },
  pentagon: { av: 'hf 105146; vf 110557', gd: STAR5_GD, path: 'M x1 y1 L hc t L x4 y1 L x3 y2 L x2 y2 Z' },
  hexagon: { av: 'adj 25000; vf 115470', gd: 'maxAdj */ 50000 w ss; a pin 0 adj maxAdj; x1 */ ss a 100000; x2 +- r 0 x1', path: 'M l vc L x1 t L x2 t L r vc L x2 b L x1 b Z' },
  octagon: { av: 'adj 29289', gd: 'a pin 0 adj 50000; x1 */ ss a 100000; x2 +- r 0 x1; y2 +- b 0 x1', path: 'M l x1 L x1 t L x2 t L r x1 L r y2 L x2 b L x1 b L l y2 Z' },
  plus: { av: 'adj 25000', gd: 'a pin 0 adj 50000; x1 */ ss a 100000; x2 +- r 0 x1; y2 +- b 0 x1', path: 'M l x1 L x1 x1 L x1 t L x2 t L x2 x1 L r x1 L r y2 L x2 y2 L x2 b L x1 b L x1 y2 L l y2 Z' },
  rightArrow: { av: 'adj1 50000; adj2 50000', gd: `maxAdj2 */ 100000 w ss; ${ARROW_GD}; dx1 */ ss a2 100000; x1 +- r 0 dx1; dy1 */ h a1 200000; y1 +- vc 0 dy1; y2 +- vc dy1 0`, path: 'M l y1 L x1 y1 L x1 t L r vc L x1 b L x1 y2 L l y2 Z' },
  leftArrow: { av: 'adj1 50000; adj2 50000', gd: `maxAdj2 */ 100000 w ss; ${ARROW_GD}; dx2 */ ss a2 100000; x2 +- l dx2 0; dy1 */ h a1 200000; y1 +- vc 0 dy1; y2 +- vc dy1 0`, path: 'M l vc L x2 t L x2 y1 L r y1 L r y2 L x2 y2 L x2 b Z' },
  upArrow: { av: 'adj1 50000; adj2 50000', gd: `maxAdj2 */ 100000 h ss; ${ARROW_GD}; dy2 */ ss a2 100000; y2 +- t dy2 0; dx1 */ w a1 200000; x1 +- hc 0 dx1; x2 +- hc dx1 0`, path: 'M l y2 L hc t L r y2 L x2 y2 L x2 b L x1 b L x1 y2 Z' },
  downArrow: { av: 'adj1 50000; adj2 50000', gd: `maxAdj2 */ 100000 h ss; ${ARROW_GD}; dy1 */ ss a2 100000; y1 +- b 0 dy1; dx1 */ w a1 200000; x1 +- hc 0 dx1; x2 +- hc dx1 0`, path: 'M l y1 L x1 y1 L x1 t L x2 t L x2 y1 L r y1 L hc b Z' },
  leftRightArrow: { av: 'adj1 50000; adj2 50000', gd: `maxAdj2 */ 50000 w ss; ${ARROW_GD}; x2 */ ss a2 100000; x3 +- r 0 x2; dy */ h a1 200000; y1 +- vc 0 dy; y2 +- vc dy 0`, path: 'M l vc L x2 t L x2 y1 L x3 y1 L x3 t L r vc L x3 b L x3 y2 L x2 y2 L x2 b Z' },
  upDownArrow: { av: 'adj1 50000; adj2 50000', gd: `maxAdj2 */ 50000 h ss; ${ARROW_GD}; y2 */ ss a2 100000; y3 +- b 0 y2; dx1 */ w a1 200000; x1 +- hc 0 dx1; x2 +- hc dx1 0`, path: 'M l y2 L hc t L r y2 L x2 y2 L x2 y3 L r y3 L hc b L l y3 L x1 y3 L x1 y2 Z' },
  notchedRightArrow: { av: 'adj1 50000; adj2 50000', gd: `maxAdj2 */ 100000 w ss; ${ARROW_GD}; dx2 */ ss a2 100000; x2 +- r 0 dx2; dy1 */ h a1 200000; y1 +- vc 0 dy1; y2 +- vc dy1 0; x1 */ dy1 dx2 hd2`, path: 'M l y1 L x2 y1 L x2 t L r vc L x2 b L x2 y2 L l y2 L x1 vc Z' },
  chevron: { av: 'adj 50000', gd: 'maxAdj */ 100000 w ss; a pin 0 adj maxAdj; x1 */ ss a 100000; x2 +- r 0 x1', path: 'M l t L x2 t L r vc L x2 b L l b L x1 vc Z' },
  homePlate: { av: 'adj 50000', gd: 'maxAdj */ 100000 w ss; a pin 0 adj maxAdj; dx1 */ ss a 100000; x1 +- r 0 dx1', path: 'M l t L x1 t L r vc L x1 b L l b Z' },
  leftBrace: { av: 'adj1 8333; adj2 50000', gd: BRACE_GD, path: `{nostroke} ${LEFT_BRACE} Z | {nofill} ${LEFT_BRACE}` },
  rightBrace: { av: 'adj1 8333; adj2 50000', gd: BRACE_GD, path: `{nostroke} ${RIGHT_BRACE} Z | {nofill} ${RIGHT_BRACE}` },
  leftBracket: { av: 'adj 8333', gd: BRACKET_GD, path: '{nostroke} M r b A w y1 cd4 cd4 L l y1 A w y1 cd2 cd4 Z | {nofill} M r b A w y1 cd4 cd4 L l y1 A w y1 cd2 cd4' },
  rightBracket: { av: 'adj 8333', gd: BRACKET_GD, path: '{nostroke} M l t A w y1 3cd4 cd4 L r y2 A w y1 0 cd4 Z | {nofill} M l t A w y1 3cd4 cd4 L r y2 A w y1 0 cd4' },
  star4: {
    av: 'adj 12500',
    gd: 'a pin 0 adj 50000; iwd2 */ wd2 a 50000; ihd2 */ hd2 a 50000; sdx cos iwd2 2700000; sdy sin ihd2 2700000; sx1 +- hc 0 sdx; sx2 +- hc sdx 0; sy1 +- vc 0 sdy; sy2 +- vc sdy 0',
    path: 'M l vc L sx1 sy1 L hc t L sx2 sy1 L r vc L sx2 sy2 L hc b L sx1 sy2 Z',
  },
  star5: {
    av: 'adj 19098; hf 105146; vf 110557',
    gd: `a pin 0 adj 50000; ${STAR5_GD}; iwd2 */ swd2 a 50000; ihd2 */ shd2 a 50000; sdx1 cos iwd2 20520000; sdx2 cos iwd2 3240000; sdy1 sin ihd2 3240000; sdy2 sin ihd2 20520000; sx1 +- hc 0 sdx1; sx2 +- hc 0 sdx2; sx3 +- hc sdx2 0; sx4 +- hc sdx1 0; sy1 +- svc 0 sdy1; sy2 +- svc 0 sdy2; sy3 +- svc ihd2 0`,
    path: 'M x1 y1 L sx2 sy1 L hc t L sx3 sy1 L x4 y1 L sx4 sy2 L x3 y2 L hc sy3 L x2 y2 L sx1 sy2 Z',
  },
  can: { av: 'adj 25000', gd: 'maxAdj */ 50000 h ss; a pin 0 adj maxAdj; y1 */ ss a 200000; y3 +- b 0 y1', path: `{nostroke} ${CAN}` },
  flowChartMagneticDisk: { gd: 'y1 */ h 1 6; y3 */ h 5 6', path: `{nostroke} ${CAN}` },
  cube: {
    av: 'adj 25000',
    gd: 'a pin 0 adj 100000; y1 */ ss a 100000; y4 +- b 0 y1; x4 +- r 0 y1',
    path: '{nostroke} M l y1 L x4 y1 L x4 b L l b Z | {nostroke darkenLess} M x4 y1 L r t L r y4 L x4 b Z | {nostroke lightenLess} M l y1 L y1 t L r t L x4 y1 Z | {nofill} M l y1 L y1 t L r t L r y4 L x4 b L l b Z M l y1 L x4 y1 L r t M x4 y1 L x4 b',
  },
  arc: {
    av: 'adj1 16200000; adj2 0',
    gd: 'stAng pin 0 adj1 21599999; enAng pin 0 adj2 21599999; sw11 +- enAng 0 stAng; sw12 +- sw11 21600000 0; swAng ?: sw11 sw11 sw12; wt1 sin wd2 stAng; ht1 cos hd2 stAng; dx1 cat2 wd2 ht1 wt1; dy1 sat2 hd2 ht1 wt1; x1 +- hc dx1 0; y1 +- vc dy1 0',
    path: '{nostroke} M x1 y1 A wd2 hd2 stAng swAng L hc vc Z | {nofill} M x1 y1 A wd2 hd2 stAng swAng',
  },
  wedgeRectCallout: {
    av: 'adj1 -20833; adj2 62500',
    gd:
      'dxPos */ w adj1 100000; dyPos */ h adj2 100000; xPos +- hc dxPos 0; yPos +- vc dyPos 0; dq */ dxPos h w; ady abs dyPos; adq abs dq; dz +- ady 0 adq; xg1 ?: dxPos 7 2; xg2 ?: dxPos 10 5; x1 */ w xg1 12; x2 */ w xg2 12; yg1 ?: dyPos 7 2; yg2 ?: dyPos 10 5; y1 */ h yg1 12; y2 */ h yg2 12; ' +
      't1 ?: dxPos l xPos; xl ?: dz l t1; t2 ?: dyPos x1 xPos; xt ?: dz t2 x1; t3 ?: dxPos xPos r; xr ?: dz r t3; t4 ?: dyPos xPos x1; xb ?: dz t4 x1; t5 ?: dxPos y1 yPos; yl ?: dz y1 t5; t6 ?: dyPos t yPos; yt ?: dz t6 t; t7 ?: dxPos yPos y1; yr ?: dz y1 t7; t8 ?: dyPos yPos b; yb ?: dz t8 b',
    path: 'M l t L x1 t L xt yt L x2 t L r t L r y1 L xr yr L r y2 L r b L x2 b L xb yb L x1 b L l b L l y2 L xl yl L l y1 Z',
  },
  curvedRightArrow: CURVED_ARROW,
  flowChartDecision: { path: '{w=2 h=2} M 0 1 L 1 0 L 2 1 L 1 2 Z' },
  flowChartExtract: { path: '{w=2 h=2} M 0 2 L 1 0 L 2 2 Z' },
  flowChartMerge: { path: '{w=2 h=2} M 0 0 L 2 0 L 1 2 Z' },
  flowChartInputOutput: { path: '{w=5 h=5} M 0 5 L 1 0 L 5 0 L 4 5 Z' },
  flowChartManualInput: { path: '{w=5 h=5} M 0 1 L 5 0 L 5 5 L 0 5 Z' },
  flowChartManualOperation: { path: '{w=5 h=5} M 0 0 L 5 0 L 4 5 L 1 5 Z' },
  flowChartPreparation: { path: '{w=10 h=10} M 0 5 L 2 0 L 8 0 L 10 5 L 8 10 L 2 10 Z' },
  flowChartOffpageConnector: { path: '{w=10 h=10} M 0 0 L 10 0 L 10 8 L 5 10 L 0 8 Z' },
  flowChartTerminator: { path: '{w=21600 h=21600} M 3475 0 L 18125 0 A 3475 10800 3cd4 cd2 L 3475 21600 A 3475 10800 cd4 cd2 Z' },
  flowChartDocument: { path: '{w=21600 h=21600} M 0 0 L 21600 0 L 21600 17322 C 10800 17322 10800 23922 0 20172 Z' },
  flowChartPredefinedProcess: { path: '{nostroke w=1 h=1} M 0 0 L 1 0 L 1 1 L 0 1 Z | {nofill w=8 h=8} M 1 0 L 1 8 M 7 0 L 7 8 | {nofill w=1 h=1} M 0 0 L 1 0 L 1 1 L 0 1 Z' },
};

const compiled = new Map<string, GeometryDef>();
const definition = (name: string) => {
  const p = PRESETS[name];
  if (!p) return null;
  let d = compiled.get(name);
  if (!d) compiled.set(name, (d = compile(p)));
  return d;
};

/** The same shape mirrored or turned a quarter: the curved arrows that point another way. */
const DERIVED: Record<string, { from: string; swap?: boolean; flipX?: boolean; flipY?: boolean }> = {
  curvedLeftArrow: { from: 'curvedRightArrow', flipX: true },
  curvedDownArrow: { from: 'curvedRightArrow', swap: true },
  curvedUpArrow: { from: 'curvedRightArrow', swap: true, flipY: true },
};

function mapOutlines(list: Outline[], f: (p: Pt) => Pt): Outline[] {
  return list.map((o) => ({
    ...o,
    cmds: o.cmds.map((c) => (c.op === 'Z' ? c : c.op === 'C' ? { op: 'C', a: f(c.a), b: f(c.b), p: f(c.p) } : { op: c.op, p: f(c.p) })),
  }));
}

/** The outlines of a preset shape `w` × `h` (any unit), or null when it is not one defined here. */
export function presetOutlines(name: string, w: number, h: number, adjust: Map<string, string> = new Map()): Outline[] | null {
  const derived = DERIVED[name];
  if (derived) {
    const base = presetOutlines(derived.from, derived.swap ? h : w, derived.swap ? w : h, adjust);
    if (!base) return null;
    return mapOutlines(base, (p) => {
      const q = derived.swap ? { x: p.y, y: p.x } : p;
      return { x: derived.flipX ? w - q.x : q.x, y: derived.flipY ? h - q.y : q.y };
    });
  }
  const def = definition(name);
  return def ? evaluate(def, w, h, adjust) : null;
}

// ---------------------------------------------------------------------------
// Freeforms: <a:custGeom> read from the slide
// ---------------------------------------------------------------------------

const kids = (el: Element | null | undefined, name?: string): Element[] => (el ? Array.from(el.children).filter((c) => !name || c.localName === name) : []);
const kid = (el: Element | null | undefined, name: string) => kids(el, name)[0] ?? null;

/** The adjust values a shape sets in its <a:avLst>, by name. */
export function adjustOf(geom: Element | null): Map<string, string> {
  return new Map(kids(kid(geom, 'avLst'), 'gd').map((g) => [g.getAttribute('name') ?? '', g.getAttribute('fmla') ?? '']));
}

/** The outlines of a freeform `w` × `h` (in EMU, as its own numbers are). */
export function customOutlines(geom: Element, w: number, h: number): Outline[] {
  const guides = (list: Element | null) => kids(list, 'gd').map((g) => [g.getAttribute('name') ?? '', g.getAttribute('fmla') ?? 'val 0'] as [string, string]);
  const ptOf = (el: Element | null) => [el?.getAttribute('x') ?? '0', el?.getAttribute('y') ?? '0'];
  const paths = kids(kid(geom, 'pathLst'), 'path').map((p): PathDef => {
    const cmds: string[][] = [];
    for (const c of kids(p)) {
      const pts = kids(c, 'pt');
      if (c.localName === 'moveTo') cmds.push(['M', ...ptOf(pts[0])]);
      else if (c.localName === 'lnTo') cmds.push(['L', ...ptOf(pts[0])]);
      else if (c.localName === 'cubicBezTo') cmds.push(['C', ...pts.slice(0, 3).flatMap(ptOf)]);
      else if (c.localName === 'quadBezTo') cmds.push(['Q', ...pts.slice(0, 2).flatMap(ptOf)]);
      else if (c.localName === 'arcTo') cmds.push(['A', ...['wR', 'hR', 'stAng', 'swAng'].map((k) => c.getAttribute(k) ?? '0')]);
      else if (c.localName === 'close') cmds.push(['Z']);
    }
    const size = (k: string) => (p.getAttribute(k) ? Number(p.getAttribute(k)) || null : null);
    const fill = (p.getAttribute('fill') ?? 'norm') as Tone;
    const stroke = p.getAttribute('stroke');
    return { w: size('w'), h: size('h'), fill, stroke: stroke !== 'false' && stroke !== '0', cmds };
  });
  return evaluate({ av: guides(kid(geom, 'avLst')), gd: guides(kid(geom, 'gdLst')), paths }, w, h, new Map());
}

// ---------------------------------------------------------------------------
// Line ends
// ---------------------------------------------------------------------------

export interface LineEnd { type: string; w: string; len: string }

/** Outline of an end with its tip at the origin, pointing along +x, in fractions of its width (across, from its
 * middle) and of its length (back from the tip), as PowerPoint draws them. */
const END_SHAPES: Record<string, [number, number][]> = {
  triangle: [[0, 0], [0.5, 1], [-0.5, 1]],
  stealth: [[0, 0], [0.5, 1], [0, 0.6], [-0.5, 1]],
  diamond: [[0, 0], [0.5, 0.5], [0, 1], [-0.5, 0.5]],
  arrow: [[0, 0], [0.5, 0.91], [0.35, 1], [0, 0.36], [-0.35, 1], [-0.5, 0.91]],
};
const END_SIZE: Record<string, number> = { sm: 2, med: 3, lg: 5 };
/** Ends of thin lines are as large as those of a line this wide (points). */
const END_BASE = 2;

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const len = (v: Pt) => Math.hypot(v.x, v.y);

/** An open subpath of a stroked outline: its commands from the moveTo to the last one. */
interface Open { cmds: Cmd[]; from: number; to: number }

/** The open subpaths of the stroked outlines: the first starts at the line's head, the last ends at its tail. */
function openPaths(list: Outline[]): Open[] {
  const out: Open[] = [];
  for (const o of list) {
    if (!o.stroke) continue;
    let s = -1;
    o.cmds.forEach((c, i) => {
      if (c.op === 'M') {
        if (s >= 0 && i - 1 > s) out.push({ cmds: o.cmds, from: s, to: i - 1 });
        s = i;
      } else if (c.op === 'Z') s = -1;
    });
    if (s >= 0 && o.cmds.length - 1 > s) out.push({ cmds: o.cmds, from: s, to: o.cmds.length - 1 });
  }
  return out;
}

function pointsOf(path: Open): Pt[] {
  const pts: Pt[] = [];
  for (let i = path.from; i <= path.to; i++) {
    const c = path.cmds[i];
    if (c.op === 'M' || c.op === 'L') pts.push(c.p);
    else if (c.op === 'C') pts.push(c.a, c.b, c.p);
  }
  return pts;
}

/** Where a subpath ends and the way it goes there (from the last point before it that is not the same). */
function endOf(path: Open, atStart: boolean): { tip: Pt; from: Pt } | null {
  const pts = pointsOf(path);
  const list = atStart ? pts : pts.reverse();
  const tip = list[0];
  const from = list.find((p) => len(sub(p, tip)) > 1e-6);
  return tip && from ? { tip, from } : null;
}

/** Moves the end of a subpath back by `by` along its last segment, so the line stops under the end drawn on it. */
function shorten(path: Open, atStart: boolean, by: number) {
  const e = endOf(path, atStart);
  if (!e) return;
  const d = sub(e.from, e.tip);
  const l = len(d);
  if (l <= by * 1.05) return; // a line no longer than its end: leave it
  const at = (p: Pt) => ({ x: p.x + (d.x / l) * by, y: p.y + (d.y / l) * by });
  const { cmds } = path;
  if (atStart) {
    const m = cmds[path.from];
    if (m.op === 'M') cmds[path.from] = { op: 'M', p: at(m.p) };
    const next = cmds[path.from + 1];
    if (next?.op === 'C') cmds[path.from + 1] = { ...next, a: at(next.a) };
  } else {
    const c = cmds[path.to];
    if (c.op === 'C') cmds[path.to] = { op: 'C', a: c.a, b: at(c.b), p: at(c.p) };
    else if (c.op !== 'Z') cmds[path.to] = { op: c.op, p: at(c.p) };
  }
}

/** Points along an open subpath, the curves followed in eight steps. */
function polyline(path: Open): Pt[] {
  const pts: Pt[] = [];
  let pen: Pt = { x: 0, y: 0 };
  for (let i = path.from; i <= path.to; i++) {
    const c = path.cmds[i];
    if (c.op === 'M' || c.op === 'L') pts.push((pen = c.p));
    else if (c.op === 'C') {
      for (let k = 1; k <= 8; k++) {
        const t = k / 8;
        const u = 1 - t;
        pts.push({
          x: u * u * u * pen.x + 3 * u * u * t * c.a.x + 3 * u * t * t * c.b.x + t * t * t * c.p.x,
          y: u * u * u * pen.y + 3 * u * u * t * c.a.y + 3 * u * t * t * c.b.y + t * t * t * c.p.y,
        });
      }
      pen = c.p;
    }
  }
  return pts;
}

function endShape(end: LineEnd, tip: Pt, from: Pt, width: number): { d: string; back: number } | null {
  const base = Math.max(width, END_BASE);
  const W = base * (END_SIZE[end.w] ?? 3);
  const L = base * (END_SIZE[end.len] ?? 3);
  const d = sub(tip, from);
  const l = len(d) || 1;
  const ux = d.x / l;
  const uy = d.y / l;
  const place = ([across, back]: [number, number]): Pt => ({ x: tip.x - ux * back * L - uy * across * W, y: tip.y - uy * back * L + ux * across * W });
  if (end.type === 'oval') {
    const c = place([0, 0]);
    const rx = W / 2;
    const ry = L / 2;
    // an ellipse turned with the line: four quarter arcs
    const k = 0.5523;
    const ax = { x: ux * ry, y: uy * ry };
    const ay = { x: -uy * rx, y: ux * rx };
    const p = (s: number, t: number) => ({ x: c.x + ax.x * s + ay.x * t, y: c.y + ax.y * s + ay.y * t });
    const q = [p(1, 0), p(0, 1), p(-1, 0), p(0, -1)];
    const cp = [[p(1, k), p(k, 1)], [p(-k, 1), p(-1, k)], [p(-1, -k), p(-k, -1)], [p(k, -1), p(1, -k)]];
    let s = `M${num(q[0].x)} ${num(q[0].y)}`;
    for (let i = 0; i < 4; i++) s += `C${num(cp[i][0].x)} ${num(cp[i][0].y)} ${num(cp[i][1].x)} ${num(cp[i][1].y)} ${num(q[(i + 1) % 4].x)} ${num(q[(i + 1) % 4].y)}`;
    return { d: `${s}Z`, back: 0 };
  }
  const shape = END_SHAPES[end.type];
  if (!shape) return null;
  const pts = shape.map(place);
  const back = end.type === 'triangle' || end.type === 'stealth' ? 0.5 * L : 0;
  // a diamond sits on the end of the line, the others have their tip there
  const shift = end.type === 'diamond' ? { x: ux * 0.5 * L, y: uy * 0.5 * L } : { x: 0, y: 0 };
  return { d: `M${pts.map((p) => `${num(p.x + shift.x)} ${num(p.y + shift.y)}`).join('L')}Z`, back };
}

// ---------------------------------------------------------------------------
// The paths of a shape
// ---------------------------------------------------------------------------

const num = (n: number) => String(Math.round(n * 100) / 100);

function toSvg(cmds: Cmd[]): string {
  return cmds
    .map((c) => (c.op === 'Z' ? 'Z' : c.op === 'C' ? `C${num(c.a.x)} ${num(c.a.y)} ${num(c.b.x)} ${num(c.b.y)} ${num(c.p.x)} ${num(c.p.y)}` : `${c.op}${num(c.p.x)} ${num(c.p.y)}`))
    .join('');
}

const SHADES: Partial<Record<Tone, number>> = { darken: -0.4, darkenLess: -0.2, lighten: 0.4, lightenLess: 0.2 };

export interface ShapePaths {
  paths: SlidePath[];
  /** The open lines of the shape (points along them), and their two ends, in the shape's box: where a line starts and stops. */
  lines: Pt[][];
}

/**
 * The outlines (in EMU, as evaluated) as paths in points within a box `w` × `h` points, flipped as the shape is, with
 * line ends drawn as filled outlines. `line` is null when the shape has no outline.
 */
export function shapePaths(outlines: Outline[], w: number, h: number, flipH: boolean, flipV: boolean, line: { width: number; head?: LineEnd | null; tail?: LineEnd | null } | null, unit = 12700): ShapePaths {
  const to = (p: Pt): Pt => {
    const x = p.x / unit;
    const y = p.y / unit;
    return { x: flipH ? w - x : x, y: flipV ? h - y : y };
  };
  const list = mapOutlines(outlines, to);
  const open = openPaths(list);
  const lines = open.map(polyline);
  const heads: SlidePath[] = [];
  if (line && open.length) {
    for (const [end, path, atStart] of [[line.head, open[0], true], [line.tail, open[open.length - 1], false]] as const) {
      if (!end || end.type === 'none') continue;
      const e = endOf(path, atStart);
      if (!e) continue;
      const shape = endShape(end, e.tip, e.from, line.width);
      if (!shape) continue;
      if (shape.back) shorten(path, atStart, shape.back);
      heads.push({ d: shape.d, fill: 'line', stroke: false });
    }
  }
  const paths: SlidePath[] = [];
  for (const o of list) {
    if (!o.cmds.length) continue;
    const shade = SHADES[o.fill];
    paths.push({ d: toSvg(o.cmds), fill: o.fill === 'none' ? null : 'shape', ...(shade ? { shade } : {}), stroke: o.stroke && !!line });
  }
  return { paths: [...paths, ...heads], lines };
}

/** PowerPoint's dashes, in widths of the line: dash, gap, dash, gap… */
const DASHES: Record<string, number[]> = {
  dot: [1, 3],
  dash: [4, 3],
  lgDash: [8, 3],
  dashDot: [4, 3, 1, 3],
  lgDashDot: [8, 3, 1, 3],
  lgDashDotDot: [8, 3, 1, 3, 1, 3],
  sysDot: [1, 1],
  sysDash: [3, 1],
  sysDashDot: [3, 1, 1, 1],
  sysDashDotDot: [3, 1, 1, 1, 1, 1],
};

/** The dashes of an <a:ln> in points, or null for a solid line. */
export function dashOf(ln: Element | null, width: number): number[] | null {
  const w = Math.max(width, 0.75);
  const preset = kid(ln, 'prstDash')?.getAttribute('val');
  if (preset && DASHES[preset]) return DASHES[preset].map((n) => Math.round(n * w * 100) / 100);
  const custom = kids(kid(ln, 'custDash'), 'ds');
  if (custom.length) return custom.flatMap((ds) => ['d', 'sp'].map((k) => Math.round((Number(ds.getAttribute(k) ?? 0) / 100000) * w * 100) / 100));
  return null;
}
