// PowerPoint (.pptx) decks: the text of each slide for the analysis, and each slide laid out for drawing (see
// src/shared/slides.ts). A deck is a zip of XML parts; a slide inherits placeholder positions and text styles from its
// layout and master, and colours and fonts from the theme. This resolves the parts that matter for reading a slide:
// positions, text with sizes, bullets and colours, pictures, tables, groups, plain fills, the background, and the
// outlines of lines, connectors, arrows and other preset shapes and freeforms (see slideGeometry.ts).
// Not drawn: charts, SmartArt and embedded objects (an empty box marks them), gradients (first colour only), shadows and
// 3-D effects, preset shapes not defined in slideGeometry.ts (drawn as their box). Formulas are drawn as the picture
// PowerPoint keeps of them for its older versions.
import { posix } from 'node:path';
import JSZip from 'jszip';
import { JSDOM } from 'jsdom';
import { t } from '../../shared/i18n';
import type { ParsedDocument, ParsedImage, ParsedParagraph } from '../../shared/types';
import { figuresOfPages } from './pdfFigures';
import { adjustOf, customOutlines, dashOf, presetOutlines, shapePaths, type LineEnd, type Pt } from './slideGeometry';
import { inkRows, type InkRow } from './pngInk';
import { slideContent, type ShapeMeta } from './slideFigures';
import type { SlideLayout, SlideLine, SlideParagraph, SlidePath, SlideRun, SlideShape, SlideShapeRole, SlideTableCell, SlideText } from '../../shared/slides';

/** How a deck's figures are found: 2 since drawings made of shapes are found as well as pictures. */
export const DECK_FIGURES = 2;

export class PptxReadError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PptxReadError';
  }
}

const EMU_PER_PT = 12700;
const pt = (emu: string | null | undefined, fallback = 0) => (emu == null || emu === '' ? fallback : Number(emu) / EMU_PER_PT);
const round = (n: number) => Math.round(n * 100) / 100;

/** Pictures a browser can show, by extension, with the content type to serve them as. */
export const BROWSER_IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
};

/** Titles PowerPoint and Keynote put on a deck nobody named. */
const GENERIC_TITLES = /^(powerpoint\s*(presentation|演示文稿)|presentation\d*|演示文稿\d*|幻灯片\d*)$/i;

// ---------------------------------------------------------------------------
// XML helpers (namespace prefixes vary between writers, so elements are matched by local name)
// ---------------------------------------------------------------------------

let domParser: DOMParser | null = null;
function parseXml(text: string): Element {
  domParser ??= new new JSDOM('').window.DOMParser();
  const doc = domParser.parseFromString(text, 'application/xml');
  const root = doc.documentElement;
  if (!root || root.localName === 'parsererror' || doc.getElementsByTagName('parsererror').length) throw new PptxReadError('XML part could not be read');
  return root;
}

const kids = (el: Element | null | undefined, name?: string): Element[] =>
  el ? Array.from(el.children).filter((c) => !name || c.localName === name) : [];
const kid = (el: Element | null | undefined, name: string): Element | null => (el ? (Array.from(el.children).find((c) => c.localName === name) ?? null) : null);
function at(el: Element | null | undefined, ...names: string[]): Element | null {
  let cur: Element | null = el ?? null;
  for (const n of names) cur = kid(cur, n);
  return cur;
}
const all = (el: Element | null | undefined, name: string): Element[] => (el ? Array.from(el.getElementsByTagNameNS('*', name)) : []);
const attr = (el: Element | null | undefined, name: string): string | null => (el ? el.getAttribute(name) : null);

// ---------------------------------------------------------------------------
// Colours
// ---------------------------------------------------------------------------

const PRESET_COLORS: Record<string, string> = {
  black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00', gray: '808080', grey: '808080',
  darkGray: 'A9A9A9', lightGray: 'D3D3D3', orange: 'FFA500', purple: '800080', navy: '000080', darkBlue: '00008B', darkRed: '8B0000',
};

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.padStart(6, '0').slice(-6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const toHex = (rgb: number[]) => '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0').toUpperCase()).join('');

function rgbToHsl([r, g, b]: number[]): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslToRgb([h, s, l]: number[]): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t: number) => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

interface Theme {
  colors: Record<string, string>;
  majorFont: { latin: string; ea: string };
  minorFont: { latin: string; ea: string };
}

/** The colour an <a:solidFill>-like element names, with its modifiers applied. */
function colorOf(fill: Element | null, theme: Theme, clrMap: Record<string, string>, placeholderColor?: string | null): string | null {
  if (!fill) return null;
  const c = kids(fill).find((k) => ['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr', 'hslClr'].includes(k.localName));
  if (!c) return null;
  let hex: string | null = null;
  switch (c.localName) {
    case 'srgbClr':
      hex = attr(c, 'val');
      break;
    case 'sysClr':
      hex = attr(c, 'lastClr') ?? (attr(c, 'val') === 'window' ? 'FFFFFF' : '000000');
      break;
    case 'prstClr':
      hex = PRESET_COLORS[attr(c, 'val') ?? ''] ?? null;
      break;
    case 'scrgbClr':
      hex = toHex(['r', 'g', 'b'].map((k) => (Number(attr(c, k)) / 100000) * 255)).slice(1);
      break;
    case 'schemeClr': {
      const val = attr(c, 'val') ?? '';
      if (val === 'phClr') hex = placeholderColor?.replace('#', '') ?? null;
      else hex = theme.colors[clrMap[val] ?? val] ?? null;
      break;
    }
    default:
      return null;
  }
  if (!hex) return null;
  let rgb: number[] = hexToRgb(hex);
  let alpha = 1;
  for (const m of kids(c)) {
    const v = Number(attr(m, 'val')) / 100000;
    switch (m.localName) {
      case 'lumMod': {
        const hsl = rgbToHsl(rgb);
        rgb = hslToRgb([hsl[0], hsl[1], Math.min(1, hsl[2] * v)]);
        break;
      }
      case 'lumOff': {
        const hsl = rgbToHsl(rgb);
        rgb = hslToRgb([hsl[0], hsl[1], Math.min(1, Math.max(0, hsl[2] + v))]);
        break;
      }
      case 'shade':
        rgb = rgb.map((x) => x * v);
        break;
      case 'tint':
        rgb = rgb.map((x) => x + (255 - x) * (1 - v));
        break;
      case 'alpha':
        alpha = v;
        break;
    }
  }
  const out = toHex(rgb);
  if (alpha >= 1) return out;
  const [r, g, b] = hexToRgb(out.slice(1));
  return `rgba(${r}, ${g}, ${b}, ${round(alpha)})`;
}

/** Fill of a shape's properties: solid, the first stop of a gradient, none (''), or unset (null). */
function fillOf(spPr: Element | null, theme: Theme, clrMap: Record<string, string>): string | null {
  if (!spPr) return null;
  if (kid(spPr, 'noFill')) return '';
  const solid = kid(spPr, 'solidFill');
  if (solid) return colorOf(solid, theme, clrMap) ?? '';
  const grad = kid(spPr, 'gradFill');
  if (grad) return colorOf(at(grad, 'gsLst', 'gs'), theme, clrMap) ?? '';
  if (kid(spPr, 'blipFill') || kid(spPr, 'pattFill') || kid(spPr, 'grpFill')) return '';
  return null;
}

// ---------------------------------------------------------------------------
// Parts of the deck
// ---------------------------------------------------------------------------

interface Part {
  path: string;
  root: Element;
  rels: Map<string, { type: string; target: string }>;
}

interface Placeholder {
  type: string;
  idx: string | null;
}

function placeholderOf(shape: Element): Placeholder | null {
  const nv = kids(shape).find((k) => k.localName.startsWith('nv'));
  const ph = at(nv, 'nvPr', 'ph');
  if (!ph) return null;
  return { type: attr(ph, 'type') ?? 'obj', idx: attr(ph, 'idx') };
}

const TITLE_TYPES = new Set(['title', 'ctrTitle']);
const BODY_TYPES = new Set(['body', 'obj', 'subTitle']);

/** The shape in a layout or master that a slide placeholder takes its position and styles from. */
function matchPlaceholder(part: Part | null, ph: Placeholder, byTypeOnly = false): Element | null {
  if (!part) return null;
  const tree = at(part.root, 'cSld', 'spTree');
  const shapes = all(tree, 'sp');
  const withPh = shapes.map((s) => [s, placeholderOf(s)] as const).filter(([, p]) => p);
  if (!byTypeOnly && ph.idx != null) {
    const byIdx = withPh.find(([, p]) => p!.idx === ph.idx);
    if (byIdx) return byIdx[0];
  }
  const family = (t: string) => (TITLE_TYPES.has(t) ? 'title' : BODY_TYPES.has(t) ? 'body' : t);
  const exact = withPh.find(([, p]) => p!.type === ph.type);
  if (exact) return exact[0];
  const same = withPh.find(([, p]) => family(p!.type) === family(ph.type));
  return same ? same[0] : null;
}

/** <a:lvlNpPr> elements for one level, most specific first. */
type Levels = (Element | null)[];
const levelOf = (lstStyle: Element | null, level: number) => kid(lstStyle, `lvl${level + 1}pPr`) ?? null;

function firstAttr(chain: (Element | null)[], name: string): string | null {
  for (const el of chain) {
    const v = attr(el, name);
    if (v != null) return v;
  }
  return null;
}
function firstKid(chain: (Element | null)[], name: string): Element | null {
  for (const el of chain) {
    const k = kid(el, name);
    if (k) return k;
  }
  return null;
}

function spacing(el: Element | null): { pct: number | null; pts: number | null } {
  if (!el) return { pct: null, pts: null };
  const pct = kid(el, 'spcPct');
  const pts = kid(el, 'spcPts');
  return { pct: pct ? Number(attr(pct, 'val')) / 100000 : null, pts: pts ? Number(attr(pts, 'val')) / 100 : null };
}

function autoNumber(scheme: string, n: number): string {
  const alpha = (k: number) => {
    let s = '';
    for (k += 1; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(97 + ((k - 1) % 26)) + s;
    return s;
  };
  const roman = (k: number) => {
    const t: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
    let s = '';
    for (const [v, r] of t) while (k >= v) (s += r), (k -= v);
    return s;
  };
  const base = scheme.startsWith('alphaLc') ? alpha(n - 1) : scheme.startsWith('alphaUc') ? alpha(n - 1).toUpperCase() : scheme.startsWith('romanLc') ? roman(n) : scheme.startsWith('romanUc') ? roman(n).toUpperCase() : String(n);
  if (scheme.endsWith('ParenBoth')) return `(${base})`;
  if (scheme.endsWith('ParenR')) return `${base})`;
  if (scheme.endsWith('Plain')) return base;
  return `${base}.`;
}

// ---------------------------------------------------------------------------
// The deck
// ---------------------------------------------------------------------------

interface SlideRef {
  part: Part;
  layout: Part | null;
  master: Part | null;
  notes: Part | null;
  hidden: boolean;
}

interface ShapeContext {
  part: Part;
  layout: Part | null;
  master: Part | null;
  theme: Theme;
  clrMap: Record<string, string>;
  /** Text styles of the presentation, for shapes that are not placeholders. */
  defaultTextStyle: Element | null;
  inherited: boolean;
  /** Shapes that are read for their text and not drawn: a formula's text, drawn as its picture. */
  unseen: SlideShape[];
  /** Which group at the top of the slide the shape is in. */
  group?: number;
  groups?: { count: number };
  /** The shape is the picture PowerPoint keeps of a formula. */
  formula?: boolean;
}

const A14 = 'http://schemas.microsoft.com/office/drawing/2010/main';
const VERTICAL: Record<string, SlideText['vertical']> = { vert: 'down', vert270: 'up', eaVert: 'eastAsian', mongolianVert: 'eastAsian', wordArtVert: 'stacked', wordArtVertRtl: 'stacked' };

/** What part of a picture a box shows, from the picture's crop (srcRect) and how it is stretched over the box (fillRect,
 * which may reach past the box): fractions of the picture cut from each side, below zero where the box shows more. */
function cropOf(blipFill: Element | null): { l: number; t: number; r: number; b: number } | null {
  const f = (el: Element | null, k: string) => Number(attr(el, k) ?? 0) / 100000 || 0;
  const src = kid(blipFill, 'srcRect');
  const fill = at(blipFill, 'stretch', 'fillRect');
  const s = { l: f(src, 'l'), t: f(src, 't'), r: f(src, 'r'), b: f(src, 'b') };
  const r = { l: f(fill, 'l'), t: f(fill, 't'), r: f(fill, 'r'), b: f(fill, 'b') };
  const fw = 1 - r.l - r.r || 1;
  const fh = 1 - r.t - r.b || 1;
  const sw = 1 - s.l - s.r;
  const sh = 1 - s.t - s.b;
  const six = (n: number) => Math.round(n * 1e6) / 1e6;
  const crop = { l: six(s.l - (r.l / fw) * sw), t: six(s.t - (r.t / fh) * sh), r: six(s.r - (r.r / fw) * sw), b: six(s.b - (r.b / fh) * sh) };
  return crop.l || crop.t || crop.r || crop.b ? crop : null;
}

/** A point of a shape's box on the slide, the box turned about its middle. */
function onSlide(p: Pt, b: { x: number; y: number; w: number; h: number; rotate?: number }): Pt {
  const a = ((b.rotate ?? 0) * Math.PI) / 180;
  const dx = p.x - b.w / 2;
  const dy = p.y - b.h / 2;
  return { x: b.x + b.w / 2 + dx * Math.cos(a) - dy * Math.sin(a), y: b.y + b.h / 2 + dx * Math.sin(a) + dy * Math.cos(a) };
}

/** Child space of a group, mapped onto its box. */
interface Transform {
  (x: number, y: number, w: number, h: number): [number, number, number, number];
}
const IDENTITY: Transform = (x, y, w, h) => [x, y, w, h];

export class PptxDeck {
  private slideCache = new Map<number, SlideLayout>();
  private unseenCache = new Map<number, SlideShape[]>();
  /** What the figures are found by, beside how a shape is drawn (see slideFigures.ts). */
  private meta = new WeakMap<SlideShape, ShapeMeta>();

  private constructor(
    private readonly zip: JSZip,
    private readonly slides: SlideRef[],
    private readonly theme: Theme,
    readonly width: number,
    readonly height: number,
    private readonly defaultTextStyle: Element | null,
    private readonly coreTitle: string | null,
  ) {}

  get count(): number {
    return this.slides.length;
  }

  static async load(data: Buffer | Uint8Array): Promise<PptxDeck> {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(data);
    } catch (error) {
      throw new PptxReadError('Not a zip file', { cause: error });
    }
    const parts = new Map<string, Part>();
    const readPart = async (path: string): Promise<Part | null> => {
      const cached = parts.get(path);
      if (cached) return cached;
      const file = zip.file(path);
      if (!file) return null;
      const root = parseXml(await file.async('string'));
      const relsPath = posix.join(posix.dirname(path), '_rels', `${posix.basename(path)}.rels`);
      const rels = new Map<string, { type: string; target: string }>();
      const relsFile = zip.file(relsPath);
      if (relsFile) {
        for (const r of all(parseXml(await relsFile.async('string')), 'Relationship')) {
          const target = attr(r, 'Target') ?? '';
          const external = attr(r, 'TargetMode') === 'External';
          rels.set(attr(r, 'Id') ?? '', {
            type: (attr(r, 'Type') ?? '').split('/').pop() ?? '',
            target: external ? target : target.startsWith('/') ? target.slice(1) : posix.normalize(posix.join(posix.dirname(path), target)),
          });
        }
      }
      const part = { path, root, rels };
      parts.set(path, part);
      return part;
    };
    const related = async (part: Part | null, type: string): Promise<Part | null> => {
      if (!part) return null;
      for (const r of part.rels.values()) if (r.type === type) return readPart(r.target);
      return null;
    };

    const rootRels = zip.file('_rels/.rels');
    let presPath = 'ppt/presentation.xml';
    let corePath: string | null = 'docProps/core.xml';
    if (rootRels) {
      for (const r of all(parseXml(await rootRels.async('string')), 'Relationship')) {
        const type = attr(r, 'Type') ?? '';
        const target = (attr(r, 'Target') ?? '').replace(/^\//, '');
        if (type.endsWith('/officeDocument')) presPath = target;
        if (type.endsWith('/core-properties')) corePath = target;
      }
    }
    const pres = await readPart(presPath);
    if (!pres || pres.root.localName !== 'presentation') throw new PptxReadError('No presentation part');

    const size = at(pres.root, 'sldSz');
    const width = round(pt(attr(size, 'cx'), 720));
    const height = round(pt(attr(size, 'cy'), 540));

    const slides: SlideRef[] = [];
    for (const id of kids(at(pres.root, 'sldIdLst'), 'sldId')) {
      const rid = id.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ?? attr(id, 'r:id');
      const rel = rid ? pres.rels.get(rid) : undefined;
      if (!rel) continue;
      const part = await readPart(rel.target);
      if (!part) continue;
      const layout = await related(part, 'slideLayout');
      const master = await related(layout, 'slideMaster');
      const notes = await related(part, 'notesSlide');
      slides.push({ part, layout, master, notes, hidden: attr(part.root, 'show') === '0' });
    }

    const anyMaster = slides.find((s) => s.master)?.master ?? null;
    const themePart = (await related(anyMaster, 'theme')) ?? (await related(pres, 'theme'));
    const theme: Theme = { colors: {}, majorFont: { latin: '', ea: '' }, minorFont: { latin: '', ea: '' } };
    if (themePart) {
      const scheme = all(themePart.root, 'clrScheme')[0];
      for (const c of kids(scheme)) {
        const hex = colorOf(c, theme, {});
        if (hex) theme.colors[c.localName] = hex.replace('#', '');
      }
      const font = (name: string) => {
        const f = all(themePart.root, name)[0];
        return { latin: attr(kid(f, 'latin'), 'typeface') ?? '', ea: attr(kid(f, 'ea'), 'typeface') ?? '' };
      };
      theme.majorFont = font('majorFont');
      theme.minorFont = font('minorFont');
    }

    let coreTitle: string | null = null;
    const core = corePath ? zip.file(corePath) : null;
    if (core) {
      try {
        coreTitle = all(parseXml(await core.async('string')), 'title')[0]?.textContent?.trim() || null;
      } catch {
        /* the title is optional */
      }
    }
    return new PptxDeck(zip, slides, theme, width, height, at(pres.root, 'defaultTextStyle'), coreTitle);
  }

  /** A picture from the deck's media folder, by file name; null when missing, outside the folder, or not a browser image. */
  async media(name: string): Promise<Buffer | null> {
    if (!name || name.includes('/') || name.includes('\\') || name.startsWith('.')) return null;
    if (!BROWSER_IMAGE_TYPES[posix.extname(name).toLowerCase()]) return null;
    const file = this.zip.file(`ppt/media/${name}`);
    return file ? file.async('nodebuffer') : null;
  }

  slide(number: number): SlideLayout {
    const cached = this.slideCache.get(number);
    if (cached) return cached;
    const ref = this.slides[number - 1];
    if (!Number.isInteger(number) || !ref) throw new RangeError(`No slide ${number}`);
    const clrMap: Record<string, string> = {};
    const map = at(ref.master?.root, 'clrMap');
    if (map) for (const a of Array.from(map.attributes)) clrMap[a.name] = a.value;
    const base = { layout: ref.layout, master: ref.master, theme: this.theme, clrMap, defaultTextStyle: this.defaultTextStyle, unseen: [] as SlideShape[] };
    const unseen: SlideShape[] = [];

    const shapes: SlideShape[] = [];
    const showMaster = attr(ref.part.root, 'showMasterSp') !== '0' && attr(ref.layout?.root, 'showMasterSp') !== '0';
    const showLayout = attr(ref.part.root, 'showMasterSp') !== '0';
    if (showMaster && ref.master) this.collect(at(ref.master.root, 'cSld', 'spTree'), { ...base, part: ref.master, inherited: true }, IDENTITY, shapes, true);
    if (showLayout && ref.layout) this.collect(at(ref.layout.root, 'cSld', 'spTree'), { ...base, part: ref.layout, inherited: true }, IDENTITY, shapes, true);
    this.collect(at(ref.part.root, 'cSld', 'spTree'), { ...base, part: ref.part, inherited: false, unseen, groups: { count: 0 } }, IDENTITY, shapes, false);

    const layout: SlideLayout = {
      number,
      count: this.count,
      width: this.width,
      height: this.height,
      hidden: ref.hidden,
      background: this.background(ref, clrMap),
      shapes,
    };
    this.slideCache.set(number, layout);
    this.unseenCache.set(number, unseen);
    return layout;
  }

  /** The figures of the visible slides: pictures, those side by side as one, and drawings made of shapes, with the
   * labels on them (not what the layout adds, nor charts and objects, which are not drawn). */
  async figures(): Promise<ParsedImage[]> {
    const visible = this.slides.flatMap((ref, i) => (ref.hidden ? [] : [this.slide(i + 1)]));
    // where the words of each formula are in the picture PowerPoint keeps of it
    const ink = new Map<string, InkRow[] | null>();
    for (const slide of visible) {
      for (const s of slide.shapes) {
        if (s.kind !== 'picture' || !s.media || ink.has(s.media) || !this.meta.get(s)?.formula) continue;
        const data = await this.media(s.media);
        ink.set(s.media, data ? inkRows(data) : null);
      }
    }
    return figuresOfPages(visible.map((slide) => slideContent(slide, (s) => this.meta.get(s), (media) => ink.get(media) ?? null)));
  }

  /** The text of the visible slides, in reading order, for the analysis, and their figures. */
  async toParsedDocument(fallbackTitle: string): Promise<ParsedDocument> {
    const paragraphs: ParsedParagraph[] = [];
    let firstTitle: string | null = null;
    this.slides.forEach((ref, i) => {
      if (ref.hidden) return;
      const number = i + 1;
      const own = this.slide(number).shapes.filter((s) => !('inherited' in s && s.inherited));
      const texts = [...own, ...(this.unseenCache.get(number) ?? [])].filter((s) => s.kind === 'shape' || s.kind === 'table');
      const sizes = texts.flatMap((s) => (s.kind === 'shape' && s.text ? s.text.paragraphs.flatMap((p) => p.runs.filter((r) => r.text.trim()).map((r) => r.size)) : []));
      const bodySize = median(sizes);
      let titleShape = texts.find((s) => s.kind === 'shape' && s.role === 'title') ?? null;
      if (!titleShape) {
        // no title placeholder: the largest short text in the top third
        const candidates = texts.filter((s) => s.kind === 'shape' && s.text && s.y < this.height / 3 && plain(s.text).length <= 120 && plain(s.text).trim());
        const biggest = (s: SlideShape) => (s.kind === 'shape' && s.text ? Math.max(0, ...s.text.paragraphs.flatMap((p) => p.runs.map((r) => r.size))) : 0);
        const top = candidates.sort((a, b) => biggest(b) - biggest(a))[0];
        if (top && biggest(top) >= bodySize * 1.25) titleShape = top;
      }
      const rest = texts.filter((s) => s !== titleShape).sort((a, b) => (Math.abs(a.y - b.y) < 8 ? a.x - b.x : a.y - b.y));
      if (titleShape && titleShape.kind === 'shape' && titleShape.text) {
        const text = normalize(plain(titleShape.text).replace(/\n/g, ' '));
        if (text) {
          const ctr = titleShape.role === 'title' && this.hasCenterTitle(ref);
          paragraphs.push({ index: 0, text, pageNumber: number, headingLevel: ctr ? 1 : 2 });
          firstTitle ??= text;
        }
      }
      for (const s of rest) {
        if (s.kind === 'shape' && s.text) {
          for (const p of s.text.paragraphs) {
            const text = normalize(p.runs.map((r) => r.text).join('').replace(/\n/g, ' '));
            if (text) paragraphs.push({ index: 0, text, pageNumber: number });
          }
        } else if (s.kind === 'table') {
          for (const row of s.rows) {
            const text = row.cells.map((c) => normalize(plain(c.text).replace(/\n/g, ' '))).filter(Boolean).join(' | ');
            if (text) paragraphs.push({ index: 0, text, pageNumber: number });
          }
        }
      }
      const notes = this.notesText(ref);
      if (notes) paragraphs.push({ index: 0, text: t('备注：{notes}', { notes }), pageNumber: number });
    });
    const title = this.coreTitle && !GENERIC_TITLES.test(this.coreTitle) ? this.coreTitle : (firstTitle ?? fallbackTitle);
    return { title, kind: 'pptx', pageCount: this.count, paragraphs, images: await this.figures(), figuresFound: true, figuresVersion: DECK_FIGURES };
  }

  // -------------------------------------------------------------------------

  /** A title slide's title is the deck's (or a section's) heading. */
  private hasCenterTitle(ref: SlideRef): boolean {
    return all(at(ref.part.root, 'cSld', 'spTree'), 'sp').some((sp) => placeholderOf(sp)?.type === 'ctrTitle');
  }

  private notesText(ref: SlideRef): string {
    if (!ref.notes) return '';
    const lines: string[] = [];
    for (const sp of all(at(ref.notes.root, 'cSld', 'spTree'), 'sp')) {
      const ph = placeholderOf(sp);
      if (ph?.type !== 'body') continue;
      for (const p of kids(kid(sp, 'txBody'), 'p')) {
        const t = normalize(paragraphText(p).replace(/\n/g, ' '));
        if (t) lines.push(t);
      }
    }
    return lines.join(' ');
  }

  private background(ref: SlideRef, clrMap: Record<string, string>): SlideLayout['background'] {
    for (const part of [ref.part, ref.layout, ref.master]) {
      const bg = at(part?.root, 'cSld', 'bg');
      if (!bg || !part) continue;
      const pr = kid(bg, 'bgPr');
      if (pr) {
        const blip = at(pr, 'blipFill', 'blip');
        if (blip) {
          const media = this.mediaName(part, blip);
          if (media) return { media };
        }
        const fill = fillOf(pr, this.theme, clrMap);
        if (fill) return { color: fill };
        if (fill === '') return null;
      }
      const ref2 = kid(bg, 'bgRef');
      if (ref2) {
        const color = colorOf(ref2, this.theme, clrMap);
        // the default white of most templates draws nothing
        return color && color !== '#FFFFFF' ? { color } : null;
      }
    }
    return null;
  }

  private mediaName(part: Part, blip: Element): string | null {
    const rid = blip.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed') ?? attr(blip, 'r:embed');
    const target = rid ? part.rels.get(rid)?.target : undefined;
    if (!target || !target.startsWith('ppt/media/')) return null;
    const name = target.slice('ppt/media/'.length);
    if (name.includes('/') || !BROWSER_IMAGE_TYPES[posix.extname(name).toLowerCase()]) return null;
    return name;
  }

  private collect(tree: Element | null, ctx: ShapeContext, tf: Transform, out: SlideShape[], skipPlaceholders: boolean) {
    for (const el of kids(tree)) {
      const name = el.localName;
      if (name === 'AlternateContent') {
        const choice = kid(el, 'Choice');
        const fallback = kid(el, 'Fallback');
        // a formula: its picture is drawn, and the words around it are read
        if (choice && fallback && choice.getElementsByTagNameNS(A14, 'm').length) {
          const drawn: SlideShape[] = [];
          this.collect(fallback, { ...ctx, formula: true }, tf, drawn, skipPlaceholders);
          if (drawn.length && drawn.every((s) => s.kind !== 'picture' || s.media)) {
            out.push(...drawn);
            this.collect(choice, ctx, tf, ctx.unseen, skipPlaceholders);
            continue;
          }
        }
        const before = out.length;
        if (choice) this.collect(choice, ctx, tf, out, skipPlaceholders);
        if (out.length === before) this.collect(kid(el, 'Fallback'), ctx, tf, out, skipPlaceholders);
        continue;
      }
      if (skipPlaceholders && (name === 'sp' || name === 'pic') && placeholderOf(el)) continue;
      if (name === 'sp' || name === 'cxnSp') this.shape(el, ctx, tf, out);
      else if (name === 'pic') this.picture(el, ctx, tf, out);
      else if (name === 'graphicFrame') this.frame(el, ctx, tf, out);
      else if (name === 'grpSp') this.group(el, ctx, tf, out, skipPlaceholders);
    }
  }

  private box(xfrm: Element | null, tf: Transform) {
    const off = kid(xfrm, 'off');
    const ext = kid(xfrm, 'ext');
    if (!off || !ext) return null;
    const [x, y, w, h] = tf(pt(attr(off, 'x')), pt(attr(off, 'y')), pt(attr(ext, 'cx')), pt(attr(ext, 'cy')));
    const rot = Number(attr(xfrm, 'rot') ?? 0) / 60000;
    return {
      x: round(x),
      y: round(y),
      w: round(w),
      h: round(h),
      ...(rot ? { rotate: round(rot) } : {}),
      ...(attr(xfrm, 'flipH') === '1' ? { flipH: true } : {}),
      ...(attr(xfrm, 'flipV') === '1' ? { flipV: true } : {}),
    };
  }

  private group(el: Element, ctx: ShapeContext, tf: Transform, out: SlideShape[], skipPlaceholders: boolean) {
    const xfrm = at(el, 'grpSpPr', 'xfrm');
    const off = kid(xfrm, 'off'), ext = kid(xfrm, 'ext'), chOff = kid(xfrm, 'chOff'), chExt = kid(xfrm, 'chExt');
    let inner = tf;
    if (off && ext && chOff && chExt) {
      const [gx, gy, gw, gh] = tf(pt(attr(off, 'x')), pt(attr(off, 'y')), pt(attr(ext, 'cx')), pt(attr(ext, 'cy')));
      const cx = pt(attr(chOff, 'x')), cy = pt(attr(chOff, 'y'));
      const sx = pt(attr(chExt, 'cx')) ? gw / pt(attr(chExt, 'cx')) : 1;
      const sy = pt(attr(chExt, 'cy')) ? gh / pt(attr(chExt, 'cy')) : 1;
      inner = (x, y, w, h) => [gx + (x - cx) * sx, gy + (y - cy) * sy, w * sx, h * sy];
    }
    this.collect(el, ctx.groups && ctx.group == null ? { ...ctx, group: ctx.groups.count++ } : ctx, inner, out, skipPlaceholders);
  }

  /** The layout and master shapes a placeholder inherits from, nearest first. */
  private inheritedFrom(ph: Placeholder | null, ctx: ShapeContext): Element[] {
    if (!ph) return [];
    const chain: Element[] = [];
    const parts = ctx.part === ctx.master ? [] : ctx.part === ctx.layout ? [ctx.master] : [ctx.layout, ctx.master];
    for (const part of parts) {
      const m = matchPlaceholder(part, ph, part === ctx.master);
      if (m) chain.push(m);
    }
    return chain;
  }

  private shape(el: Element, ctx: ShapeContext, tf: Transform, out: SlideShape[]) {
    const ph = placeholderOf(el);
    const from = this.inheritedFrom(ph, ctx);
    const spPr = kid(el, 'spPr');
    const xfrm = kid(spPr, 'xfrm') ?? from.map((s) => at(s, 'spPr', 'xfrm')).find(Boolean) ?? null;
    const box = this.box(xfrm, tf);
    if (!box) return;

    const style = kid(el, 'style');
    let fill = fillOf(spPr, ctx.theme, ctx.clrMap);
    if (fill == null) {
      const ref = kid(style, 'fillRef');
      fill = ref && attr(ref, 'idx') !== '0' ? colorOf(ref, ctx.theme, ctx.clrMap) : null;
      if (fill == null) fill = from.map((s) => fillOf(at(s, 'spPr'), ctx.theme, ctx.clrMap)).find((f) => f != null) ?? null;
    }
    const ln = kid(spPr, 'ln');
    let line: SlideLine | null = null;
    if (!kid(ln, 'noFill')) {
      const lnColor = colorOf(kid(ln, 'solidFill'), ctx.theme, ctx.clrMap) ?? (kid(style, 'lnRef') && attr(kid(style, 'lnRef'), 'idx') !== '0' ? colorOf(kid(style, 'lnRef'), ctx.theme, ctx.clrMap) : null);
      if (lnColor) {
        const width = round(pt(attr(ln, 'w'), 0.75));
        const dash = dashOf(ln, width);
        line = { color: lnColor, width, ...(dash ? { dash } : {}) };
      }
    }
    const prstGeom = kid(spPr, 'prstGeom');
    const custGeom = kid(spPr, 'custGeom');
    const prst = attr(prstGeom, 'prst') ?? (custGeom ? 'custom' : 'rect');
    const geometry = prst === 'rect' || prst === 'flowChartProcess' ? 'rect' : prst === 'roundRect' || prst === 'flowChartAlternateProcess' ? 'roundRect' : prst === 'ellipse' || prst === 'flowChartConnector' ? 'ellipse' : 'other';
    const role: SlideShapeRole = !ph ? 'other' : TITLE_TYPES.has(ph.type) ? 'title' : ph.type === 'subTitle' ? 'subtitle' : BODY_TYPES.has(ph.type) ? 'body' : 'other';
    const fontColor = colorOf(kid(style, 'fontRef'), ctx.theme, ctx.clrMap);
    const text = this.text(kid(el, 'txBody'), ph, from, ctx, fontColor);
    const nv = kids(el).find((k) => k.localName.startsWith('nv'));
    const meta: ShapeMeta = {
      id: attr(kid(nv, 'cNvPr'), 'id'),
      group: ctx.group ?? null,
      joins: [at(nv, 'cNvCxnSpPr', 'stCxn'), at(nv, 'cNvCxnSpPr', 'endCxn')].flatMap((c) => (attr(c, 'id') ? [attr(c, 'id')!] : [])),
      lines: [],
      formula: !!ctx.formula,
    };
    const inherited = ctx.inherited ? { inherited: true as const } : {};

    // filled with a picture (as the picture of a formula is): the picture, and the outline and text over it
    const blip = at(spPr, 'blipFill', 'blip');
    if (blip) {
      out.push(this.keep({ kind: 'picture', ...box, media: this.mediaName(ctx.part, blip), crop: cropOf(kid(spPr, 'blipFill')), ...inherited }, meta));
      if (line || text) out.push(this.keep({ kind: 'shape', ...box, geometry, fill: null, line, text, role, ...inherited }, { ...meta, formula: false }));
      return;
    }

    if (!fill && !line && !text) return;
    let paths: SlidePath[] | undefined;
    if (geometry === 'other' && (fill || line)) {
      const outlines = custGeom ? customOutlines(custGeom, box.w * EMU_PER_PT, box.h * EMU_PER_PT) : presetOutlines(prst, box.w * EMU_PER_PT, box.h * EMU_PER_PT, adjustOf(prstGeom));
      if (outlines) {
        const end = (name: string): LineEnd | null => {
          const e = kid(ln, name);
          const type = attr(e, 'type');
          return type && type !== 'none' ? { type, w: attr(e, 'w') ?? 'med', len: attr(e, 'len') ?? 'med' } : null;
        };
        const made = shapePaths(outlines, box.w, box.h, !!box.flipH, !!box.flipV, line ? { width: line.width, head: end('headEnd'), tail: end('tailEnd') } : null);
        paths = made.paths;
        meta.lines = made.lines.map((l) => l.map((p) => onSlide(p, box)));
      }
    }
    out.push(
      this.keep(
        {
          kind: 'shape',
          ...box,
          geometry,
          ...(paths ? { paths } : {}),
          fill: fill || null,
          line,
          text,
          role,
          ...inherited,
        },
        meta,
      ),
    );
  }

  private keep(s: SlideShape, meta: ShapeMeta): SlideShape {
    this.meta.set(s, meta);
    return s;
  }

  private picture(el: Element, ctx: ShapeContext, tf: Transform, out: SlideShape[]) {
    const ph = placeholderOf(el);
    const xfrm = at(el, 'spPr', 'xfrm') ?? this.inheritedFrom(ph, ctx).map((s) => at(s, 'spPr', 'xfrm')).find(Boolean) ?? null;
    const box = this.box(xfrm, tf);
    if (!box) return;
    const blipFill = kid(el, 'blipFill');
    const blip = kid(blipFill, 'blip');
    const nv = kid(el, 'nvPicPr');
    out.push(
      this.keep(
        { kind: 'picture', ...box, media: blip ? this.mediaName(ctx.part, blip) : null, crop: cropOf(blipFill), ...(ctx.inherited ? { inherited: true } : {}) },
        { id: attr(kid(nv, 'cNvPr'), 'id'), group: ctx.group ?? null, joins: [], lines: [], formula: !!ctx.formula },
      ),
    );
  }

  private frame(el: Element, ctx: ShapeContext, tf: Transform, out: SlideShape[]) {
    const box = this.box(kid(el, 'xfrm'), tf);
    if (!box) return;
    const tbl = at(el, 'graphic', 'graphicData', 'tbl');
    const meta: ShapeMeta = { id: attr(at(el, 'nvGraphicFramePr', 'cNvPr'), 'id'), group: ctx.group ?? null, joins: [], lines: [], formula: false };
    if (!tbl) {
      out.push(this.keep({ kind: 'object', ...box }, meta));
      return;
    }
    const columns = kids(kid(tbl, 'tblGrid'), 'gridCol').map((c) => round(pt(attr(c, 'w'))));
    const rows = kids(tbl, 'tr').map((tr) => ({
      height: round(pt(attr(tr, 'h'))),
      cells: kids(tr, 'tc').map((tc) => this.cell(tc, ctx)),
    }));
    out.push(this.keep({ kind: 'table', ...box, columns, rows }, meta));
  }

  /** A table cell: its margins and anchor come from the cell (PowerPoint ignores the text body's insets there). */
  private cell(tc: Element, ctx: ShapeContext): SlideTableCell {
    const tcPr = kid(tc, 'tcPr');
    const mar = (k: string, d: number) => round(pt(attr(tcPr, k), d));
    const a = attr(tcPr, 'anchor');
    const text: SlideText = {
      ...(this.text(kid(tc, 'txBody'), null, [], ctx, null, 18) ?? { paragraphs: [], wrap: true }),
      anchor: a === 'ctr' ? 'middle' : a === 'b' ? 'bottom' : 'top',
      insets: [mar('marL', 7.2), mar('marT', 3.6), mar('marR', 7.2), mar('marB', 3.6)],
    };
    const side = (name: string): SlideLine | null => {
      const ln = kid(tcPr, name);
      if (!ln || kid(ln, 'noFill')) return null;
      const color = colorOf(kid(ln, 'solidFill'), ctx.theme, ctx.clrMap);
      return color ? { color, width: round(pt(attr(ln, 'w'), 0.75)) } : null;
    };
    const given = ['lnL', 'lnT', 'lnR', 'lnB'].some((n) => kid(tcPr, n));
    return {
      text,
      fill: fillOf(tcPr, ctx.theme, ctx.clrMap) || null,
      borders: given ? { l: side('lnL'), t: side('lnT'), r: side('lnR'), b: side('lnB') } : null,
    };
  }

  /** Text of a shape with everything it inherits resolved; null when it has no text. */
  private text(body: Element | null, ph: Placeholder | null, from: Element[], ctx: ShapeContext, fontColor: string | null, defaultSize = 18): SlideText | null {
    if (!body) return null;
    const ps = kids(body, 'p');
    if (!ps.some((p) => paragraphText(p).trim())) return null;

    const bodyPrs = [kid(body, 'bodyPr'), ...from.map((s) => at(s, 'txBody', 'bodyPr'))];
    const anchorV = firstAttr(bodyPrs, 'anchor') ?? 't';
    const ins = (k: string, d: number) => pt(firstAttr(bodyPrs, k), d);
    const autofit = firstKid(bodyPrs, 'normAutofit');
    const fontScale = autofit && attr(autofit, 'fontScale') ? Number(attr(autofit, 'fontScale')) / 100000 : 1;
    const lnReduce = autofit && attr(autofit, 'lnSpcReduction') ? Number(attr(autofit, 'lnSpcReduction')) / 100000 : 0;

    // master text styles that apply to this shape
    const masterStyles = at(ctx.master?.root, 'txStyles');
    const typeStyle = !ph ? ctx.defaultTextStyle : TITLE_TYPES.has(ph.type) ? kid(masterStyles, 'titleStyle') : BODY_TYPES.has(ph.type) ? kid(masterStyles, 'bodyStyle') : kid(masterStyles, 'otherStyle');
    const lstStyles = [kid(body, 'lstStyle'), ...from.map((s) => at(s, 'txBody', 'lstStyle'))];

    const counters: number[] = [];
    const paragraphs: SlideParagraph[] = ps.map((p) => {
      const pPr = kid(p, 'pPr');
      const level = Math.max(0, Math.min(8, Number(attr(pPr, 'lvl') ?? 0)));
      const levels: Levels = [pPr, ...lstStyles.map((l) => levelOf(l, level)), ...lstStyles.map((l) => kid(l, 'defPPr')), levelOf(typeStyle, level), kid(typeStyle, 'defPPr')];
      const defRPrs = levels.map((l) => kid(l, 'defRPr'));

      const algn = firstAttr(levels, 'algn') ?? 'l';
      const align = algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : algn === 'just' || algn === 'dist' ? 'justify' : 'left';
      const marginLeft = round(pt(firstAttr(levels, 'marL')));
      const indent = round(pt(firstAttr(levels, 'indent')));
      const ln = spacing(firstKid(levels, 'lnSpc'));
      const before = spacing(firstKid(levels, 'spcBef'));
      const after = spacing(firstKid(levels, 'spcAft'));

      const runProps = (rPr: Element | null) => {
        const chain = [rPr, ...defRPrs];
        const size = round((Number(firstAttr(chain, 'sz') ?? defaultSize * 100) / 100) * fontScale);
        // a shape style's font colour beats the master's and the presentation's defaults, not the shape's own
        const own = chain.slice(0, chain.length - 2);
        const color = colorOf(firstKid(own, 'solidFill'), ctx.theme, ctx.clrMap) ?? fontColor ?? colorOf(firstKid(chain.slice(-2), 'solidFill'), ctx.theme, ctx.clrMap) ?? undefined;
        const face = (k: string) => {
          const tf2 = attr(firstKid(chain, k), 'typeface') ?? '';
          if (tf2 === '+mj-lt') return ctx.theme.majorFont.latin;
          if (tf2 === '+mn-lt') return ctx.theme.minorFont.latin;
          if (tf2 === '+mj-ea') return ctx.theme.majorFont.ea;
          if (tf2 === '+mn-ea') return ctx.theme.minorFont.ea;
          return tf2.startsWith('+') ? '' : tf2;
        };
        const fonts = [...new Set([face('latin'), face('ea')].filter(Boolean))];
        const bold = firstAttr(chain, 'b');
        const italic = firstAttr(chain, 'i');
        const u = firstAttr(chain, 'u');
        const baseline = Number(firstAttr(chain, 'baseline') ?? 0) / 1000;
        return {
          size,
          ...(bold === '1' || bold === 'true' ? { bold: true } : {}),
          ...(italic === '1' || italic === 'true' ? { italic: true } : {}),
          ...(u && u !== 'none' ? { underline: true } : {}),
          ...(color ? { color } : {}),
          ...(fonts.length ? { font: fonts.map((f) => `"${f}"`).join(', ') } : {}),
          ...(baseline ? { baseline } : {}),
        };
      };

      const runs: SlideRun[] = [];
      for (const r of kids(p)) {
        if (r.localName === 'r' || r.localName === 'fld') {
          const t = kid(r, 't')?.textContent ?? '';
          if (t) runs.push({ text: t, ...runProps(kid(r, 'rPr')) });
        } else if (r.localName === 'br') runs.push({ text: '\n', ...runProps(kid(r, 'rPr')) });
      }
      const endSize = runProps(kid(p, 'endParaRPr')).size;
      const size = runs[0]?.size ?? endSize;

      // bullets: a paragraph's own choice, else what its level inherits; numbering restarts after an unnumbered
      // paragraph at the same level, and deeper levels restart under each numbered one
      let bullet: string | null = null;
      let numbered = false;
      if (runs.some((r) => r.text.trim())) {
        for (const l of levels) {
          if (!l) continue;
          if (kid(l, 'buNone')) break;
          const ch = kid(l, 'buChar');
          if (ch) {
            bullet = attr(ch, 'char') ?? '•';
            break;
          }
          const num = kid(l, 'buAutoNum');
          if (num) {
            counters[level] = (counters[level] ?? Number(attr(num, 'startAt') ?? 1) - 1) + 1;
            bullet = autoNumber(attr(num, 'type') ?? 'arabicPeriod', counters[level]);
            numbered = true;
            break;
          }
        }
      }
      counters.length = numbered ? level + 1 : level;
      // Wingdings and Symbol bullets come as private-use characters; draw them as plain dots
      if (bullet && /[\uF000-\uF0FF]/.test(bullet)) bullet = bullet === '\uF0D8' || bullet === '\uF0E0' ? '➢' : bullet === '\uF0FC' ? '✓' : bullet === '\uF0A7' ? '▪' : '•';

      const lineHeight = ln.pct != null ? round(Math.max(0.5, ln.pct - lnReduce)) : ln.pts == null && lnReduce ? round(1 - lnReduce) : null;
      return {
        runs,
        align,
        level,
        bullet,
        marginLeft,
        indent,
        lineHeight,
        ...(ln.pts != null && ln.pct == null ? { lineHeightPt: round(ln.pts * fontScale) } : {}),
        spaceBefore: round(before.pts ?? (before.pct != null ? before.pct * size * 1.2 : 0)),
        spaceAfter: round(after.pts ?? (after.pct != null ? after.pct * size * 1.2 : 0)),
        size,
      };
    });

    const vertical = VERTICAL[firstAttr(bodyPrs, 'vert') ?? ''];
    return {
      paragraphs,
      anchor: anchorV === 'ctr' ? 'middle' : anchorV === 'b' ? 'bottom' : 'top',
      insets: [round(ins('lIns', 7.2)), round(ins('tIns', 3.6)), round(ins('rIns', 7.2)), round(ins('bIns', 3.6))],
      wrap: firstAttr(bodyPrs, 'wrap') !== 'none',
      ...(vertical ? { vertical } : {}),
    };
  }
}

function paragraphText(p: Element): string {
  let s = '';
  for (const r of kids(p)) {
    if (r.localName === 'r' || r.localName === 'fld') s += kid(r, 't')?.textContent ?? '';
    else if (r.localName === 'br') s += '\n';
  }
  return s;
}

const plain = (t: SlideText) => t.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('\n');
const normalize = (s: string) => s.replace(/\u00A0/g, ' ').replace(/[ \t\u000B]+/g, ' ').trim();

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Text of a .pptx file for the analysis. */
export async function parsePptx(data: Buffer, fallbackTitle: string): Promise<ParsedDocument> {
  return (await PptxDeck.load(data)).toParsedDocument(fallbackTitle);
}
