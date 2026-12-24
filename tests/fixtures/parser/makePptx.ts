// Builds small .pptx files for tests, shaped like decks PowerPoint saves: a master with title and body placeholders,
// text styles and a decoration bar, two layouts that inherit the master's placeholder positions, a theme, and slides
// with placeholders, text boxes, pictures, tables, groups and notes.
import JSZip from 'jszip';

const NS = [
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"',
].join(' ');
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const EMU = 12700; // per point

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const xfrm = (x: number, y: number, w: number, h: number, extra = '') =>
  `<a:xfrm${extra}><a:off x="${x * EMU}" y="${y * EMU}"/><a:ext cx="${w * EMU}" cy="${h * EMU}"/></a:xfrm>`;

let nextId = 10;

/** A paragraph: plain text, or text with run properties and paragraph properties. */
export type Para = string | { text: string; lvl?: number; rPr?: string; pPr?: string };

function paras(list: Para[]): string {
  return list
    .map((p) => {
      const o = typeof p === 'string' ? { text: p } : p;
      const lvl = o.lvl ? ` lvl="${o.lvl}"` : '';
      const pPr = o.pPr || lvl ? `<a:pPr${lvl}>${o.pPr ?? ''}</a:pPr>` : '';
      const runs = o.text
        .split('\n')
        .map((t) => `<a:r><a:rPr lang="en-US"${o.rPr ?? ''}/><a:t>${esc(t)}</a:t></a:r>`)
        .join('<a:br><a:rPr lang="en-US"/></a:br>');
      return `<a:p>${pPr}${o.text ? runs : '<a:endParaRPr lang="en-US"/>'}</a:p>`;
    })
    .join('');
}

/** A placeholder shape. Without a position it takes the one its layout or master gives. */
export function placeholder(type: string | null, idx: number | null, text: Para[], at?: [number, number, number, number]): string {
  const id = nextId++;
  const ph = `<p:ph${type ? ` type="${type}"` : ''}${idx != null ? ` idx="${idx}"` : ''}/>`;
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Placeholder ${id}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${ph}</p:nvPr></p:nvSpPr>` +
    `<p:spPr>${at ? xfrm(...at) : ''}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${paras(text)}</p:txBody></p:sp>`
  );
}

/** A text box; `bodyPr` adds attributes to its <a:bodyPr> (such as ` vert="eaVert"`), `xfrm` to its <a:xfrm> (` rot="5400000"`). */
export function textBox(at: [number, number, number, number], text: Para[], spPr = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/>', o: { bodyPr?: string; xfrm?: string } = {}): string {
  const id = nextId++;
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="TextBox ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr>${xfrm(...at, o.xfrm)}${spPr}</p:spPr><p:txBody><a:bodyPr wrap="square" rtlCol="0"${o.bodyPr ?? ''}><a:spAutoFit/></a:bodyPr><a:lstStyle/>${paras(text)}</p:txBody></p:sp>`
  );
}

const solid = (hex: string) => `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;

/** A shape of one of PowerPoint's presets with a plain fill and outline (null: none), and its id, for a connector to name. */
export function box(
  at: [number, number, number, number],
  o: { id?: number; prst?: string; fill?: string | null; line?: string | null; text?: Para[]; xfrm?: string; avLst?: string } = {},
): string {
  const id = o.id ?? nextId++;
  const fill = o.fill === undefined ? 'FFFF00' : o.fill;
  const line = o.line === undefined ? '0000FF' : o.line;
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr>${xfrm(...at, o.xfrm)}<a:prstGeom prst="${o.prst ?? 'rect'}"><a:avLst>${o.avLst ?? ''}</a:avLst></a:prstGeom>${fill ? solid(fill) : '<a:noFill/>'}${line ? `<a:ln w="12700">${solid(line)}</a:ln>` : '<a:ln><a:noFill/></a:ln>'}</p:spPr>` +
    `<p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/>${paras(o.text?.length ? o.text : [''])}</p:txBody></p:sp>`
  );
}

export interface LineOptions {
  /** prst: `line` by default, or a connector such as `bentConnector3`. */
  prst?: string;
  flipH?: boolean;
  flipV?: boolean;
  /** Degrees clockwise. */
  rot?: number;
  /** Line ends: `triangle`, `stealth`, `arrow`, `diamond`, `oval`, with an optional size (`stealth lg`). */
  head?: string;
  tail?: string;
  color?: string;
  /** Points. */
  width?: number;
  /** A preset dash, such as `dash` or `sysDot`. */
  dash?: string;
  /** Drawn as a connector (<p:cxnSp>) between the shapes with these ids. */
  connect?: { from?: number; to?: number };
  avLst?: string;
}

/** A line or a connector, as PowerPoint saves one drawn from its top left to its bottom right (flips turn it). */
export function line(at: [number, number, number, number], o: LineOptions = {}): string {
  const id = nextId++;
  const end = (tag: string, spec?: string) => {
    if (!spec) return '';
    const [type, size] = spec.split(' ');
    return `<a:${tag} type="${type}"${size ? ` w="${size}" len="${size}"` : ''}/>`;
  };
  const extra = `${o.rot ? ` rot="${o.rot * 60000}"` : ''}${o.flipH ? ' flipH="1"' : ''}${o.flipV ? ' flipV="1"' : ''}`;
  const spPr =
    `<p:spPr>${xfrm(...at, extra)}<a:prstGeom prst="${o.prst ?? 'line'}"><a:avLst>${o.avLst ?? ''}</a:avLst></a:prstGeom>` +
    `<a:ln w="${Math.round((o.width ?? 1) * EMU)}">${solid(o.color ?? '000000')}${o.dash ? `<a:prstDash val="${o.dash}"/>` : ''}${end('headEnd', o.head)}${end('tailEnd', o.tail)}</a:ln></p:spPr>`;
  if (o.connect) {
    const ends = `${o.connect.from != null ? `<a:stCxn id="${o.connect.from}" idx="0"/>` : ''}${o.connect.to != null ? `<a:endCxn id="${o.connect.to}" idx="0"/>` : ''}`;
    return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="Connector ${id}"/><p:cNvCxnSpPr>${ends}</p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr>${spPr}</p:cxnSp>`;
  }
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Line ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>${spPr}<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`;
}

/** A freeform: `path` is the inside of its <a:pathLst> (a path w × h). */
export function freeform(at: [number, number, number, number], path: string, o: { fill?: string | null; line?: string } = {}): string {
  const id = nextId++;
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Freeform ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr>${xfrm(...at)}<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst>${path}</a:pathLst></a:custGeom>` +
    `${o.fill ? solid(o.fill) : '<a:noFill/>'}<a:ln w="12700">${solid(o.line ?? '000000')}</a:ln></p:spPr></p:sp>`
  );
}

/** A text box with a formula, as PowerPoint saves one: the formula for PowerPoint 2010 and later, and a picture of the
 * box (relationship `rId`) for those before. `before` is plain text in front of the formula. */
export function formula(at: [number, number, number, number], rId: string, math: string, before = ''): string {
  const id = nextId++;
  const spPr = (fill: string) => `<p:spPr>${xfrm(...at)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill}</p:spPr>`;
  const run = before ? `<a:r><a:rPr lang="en-US"/><a:t>${esc(before)}</a:t></a:r>` : '';
  return (
    `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main"><mc:Choice Requires="a14">` +
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="TextBox ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>${spPr('<a:noFill/>')}` +
    `<p:txBody><a:bodyPr wrap="none"><a:spAutoFit/></a:bodyPr><a:lstStyle/><a:p>${run}<a14:m><m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:oMath><m:r><m:t>${esc(math)}</m:t></m:r></m:oMath></m:oMathPara></a14:m><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>` +
    `</mc:Choice><mc:Fallback>` +
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="TextBox ${id}"/><p:cNvSpPr txBox="1"><a:spLocks noRot="1" noChangeAspect="1" noMove="1" noResize="1" noEditPoints="1" noAdjustHandles="1" noChangeArrowheads="1" noChangeShapeType="1" noTextEdit="1"/></p:cNvSpPr><p:nvPr/></p:nvSpPr>` +
    `${spPr(`<a:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect b="-20000"/></a:stretch></a:blipFill>`)}` +
    `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"><a:noFill/></a:rPr><a:t> </a:t></a:r></a:p></p:txBody></p:sp>` +
    `</mc:Fallback></mc:AlternateContent>`
  );
}

/** A shape drawn with PowerPoint's default style: accent1 fill, darker outline, light text. */
export function styledShape(at: [number, number, number, number], prst: string, text: Para[] = []): string {
  const id = nextId++;
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr>${xfrm(...at)}<a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom></p:spPr>` +
    `<p:style><a:lnRef idx="2"><a:schemeClr val="accent1"><a:shade val="50000"/></a:schemeClr></a:lnRef><a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef>` +
    `<a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style>` +
    `<p:txBody><a:bodyPr rtlCol="0" anchor="ctr"/><a:lstStyle/>${paras(text.length ? text : [''])}</p:txBody></p:sp>`
  );
}

export function picture(rId: string, at: [number, number, number, number], srcRect = ''): string {
  const id = nextId++;
  return (
    `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Picture ${id}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
    `<p:blipFill><a:blip r:embed="${rId}"/>${srcRect}<a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
    `<p:spPr>${xfrm(...at)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
  );
}

/** A table; `tcPr` is the inside of every cell's <a:tcPr> (margins, anchor, borders). */
export function table(at: [number, number, number, number], rows: string[][], tcPr = ''): string {
  const id = nextId++;
  const cols = rows[0].length;
  const colW = Math.round((at[2] / cols) * EMU);
  const rowH = Math.round((at[3] / rows.length) * EMU);
  const grid = Array.from({ length: cols }, () => `<a:gridCol w="${colW}"/>`).join('');
  const trs = rows
    .map((r) => `<a:tr h="${rowH}">${r.map((c) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${paras([c])}</a:txBody>${tcPr ? `<a:tcPr${tcPr}</a:tcPr>` : '<a:tcPr/>'}</a:tc>`).join('')}</a:tr>`)
    .join('');
  return (
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>` +
    `<p:xfrm><a:off x="${at[0] * EMU}" y="${at[1] * EMU}"/><a:ext cx="${at[2] * EMU}" cy="${at[3] * EMU}"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>${grid}</a:tblGrid>${trs}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
  );
}

/** A group whose children are drawn in a child space twice as large as the group's box. */
export function group(at: [number, number, number, number], children: string): string {
  const id = nextId++;
  const [x, y, w, h] = at;
  return (
    `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id}" name="Group ${id}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
    `<p:grpSpPr><a:xfrm><a:off x="${x * EMU}" y="${y * EMU}"/><a:ext cx="${w * EMU}" cy="${h * EMU}"/><a:chOff x="0" y="0"/><a:chExt cx="${w * 2 * EMU}" cy="${h * 2 * EMU}"/></a:xfrm></p:grpSpPr>` +
    `${children}</p:grpSp>`
  );
}

export interface FixtureSlide {
  shapes: string;
  /** 1 = title and content (default), 2 = title slide. */
  layout?: 1 | 2;
  notes?: string;
  hidden?: boolean;
  /** Relationship id → media file name, for pictures on this slide. */
  media?: Record<string, string>;
  /** Raw XML placed in <p:cSld> before the shape tree, such as a background. */
  background?: string;
}

export interface FixtureDeck {
  title?: string;
  slides: FixtureSlide[];
  /** Media file name → bytes. */
  files?: Record<string, Buffer>;
}

const spTree = (shapes: string) =>
  `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes}</p:spTree>`;

const rels = (list: [string, string, string][]) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`)
    .join('')}</Relationships>`;

const lvl = (n: number, sz: number, extra = '') =>
  `<a:lvl${n}pPr marL="${(n - 1) * 457200 + 228600}" indent="-228600" algn="l">${extra}<a:defRPr sz="${sz}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/></a:defRPr></a:lvl${n}pPr>`;

const MASTER =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>` +
  spTree(
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(66, 29, 828, 104)}</p:spPr><p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0" anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Click to edit Master title style</a:t></a:r></a:p></p:txBody></p:sp>` +
      `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Text Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(66, 144, 828, 343)}</p:spPr><p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Edit Master text styles</a:t></a:r></a:p></p:txBody></p:sp>` +
      `<p:sp><p:nvSpPr><p:cNvPr id="7" name="Footer bar"/><p:cNvSpPr/><p:nvPr userDrawn="1"/></p:nvSpPr><p:spPr>${xfrm(0, 520, 960, 20)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="1F4E79"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`,
  ) +
  `</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>` +
  `<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst>` +
  `<p:txStyles><p:titleStyle><a:lvl1pPr algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPct val="0"/></a:spcBef><a:buNone/><a:defRPr sz="4400" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/></a:defRPr></a:lvl1pPr></p:titleStyle>` +
  `<p:bodyStyle>${lvl(1, 2800, '<a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="1000"/></a:spcBef><a:buFont typeface="Arial"/><a:buChar char="•"/>')}${lvl(2, 2400, '<a:spcBef><a:spcPts val="500"/></a:spcBef><a:buFont typeface="Arial"/><a:buChar char="•"/>')}${lvl(3, 2000, '<a:buFont typeface="Arial"/><a:buChar char="•"/>')}</p:bodyStyle>` +
  `<p:otherStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr>${lvl(1, 1800)}</p:otherStyle></p:txStyles></p:sldMaster>`;

const LAYOUT_CONTENT =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout ${NS} type="obj" preserve="1"><p:cSld name="Title and Content">` +
  spTree(
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Click to edit Master title style</a:t></a:r></a:p></p:txBody></p:sp>` +
      `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Content Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Edit Master text styles</a:t></a:r></a:p></p:txBody></p:sp>`,
  ) +
  `</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

const LAYOUT_TITLE =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout ${NS} type="title" preserve="1"><p:cSld name="Title Slide">` +
  spTree(
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(120, 88, 720, 188)}</p:spPr><p:txBody><a:bodyPr anchor="b"><a:normAutofit/></a:bodyPr><a:lstStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="6000"/></a:lvl1pPr></a:lstStyle><a:p><a:r><a:rPr lang="en-US"/><a:t>Click to edit Master title style</a:t></a:r></a:p></p:txBody></p:sp>` +
      `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Subtitle 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="subTitle" idx="1"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(120, 284, 720, 130)}</p:spPr><p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle><a:lvl1pPr marL="0" indent="0" algn="ctr"><a:buNone/><a:defRPr sz="2400"/></a:lvl1pPr></a:lstStyle><a:p><a:r><a:rPr lang="en-US"/><a:t>Click to edit Master subtitle style</a:t></a:r></a:p></p:txBody></p:sp>`,
  ) +
  `</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

const THEME =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements>` +
  `<a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2>` +
  `<a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>` +
  `<a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>` +
  `<a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>` +
  `</a:themeElements></a:theme>`;

const notesXml = (text: string) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:notes ${NS}><p:cSld>` +
  spTree(
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr/><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>` +
      `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paras(text.split('\n'))}</p:txBody></p:sp>` +
      `<p:sp><p:nvSpPr><p:cNvPr id="4" name="Slide Number Placeholder 3"/><p:cNvSpPr/><p:nvPr><p:ph type="sldNum" idx="5"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="{1}" type="slidenum"><a:rPr lang="en-US"/><a:t>1</a:t></a:fld></a:p></p:txBody></p:sp>`,
  ) +
  `</p:cSld></p:notes>`;

/** A 1×1 PNG. */
export const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

export async function makePptx(deck: FixtureDeck): Promise<Buffer> {
  const zip = new JSZip();
  const slides = deck.slides;
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="emf" ContentType="image/x-emf"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/></Types>`,
  );
  zip.file('_rels/.rels', rels([['rId1', 'officeDocument', 'ppt/presentation.xml'], ['rId2', 'metadata/core-properties', 'docProps/core.xml']]).replace(`${REL}/metadata/core-properties`, 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties'));
  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(deck.title ?? 'PowerPoint Presentation')}</dc:title></cp:coreProperties>`,
  );
  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
      `<p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 10}"/>`).join('')}</p:sldIdLst>` +
      `<p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/>` +
      `<p:defaultTextStyle><a:lvl1pPr marL="0" algn="l"><a:defRPr sz="1800" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:defaultTextStyle></p:presentation>`,
  );
  // slides are listed in reverse in the relationships, so the order must come from the sldIdLst
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'theme', 'theme/theme1.xml'], ...slides.map((_, i) => [`rId${i + 10}`, 'slide', `slides/slide${i + 1}.xml`] as [string, string, string]).reverse()]),
  );
  zip.file('ppt/slideMasters/slideMaster1.xml', MASTER);
  zip.file('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'slideLayout', '../slideLayouts/slideLayout2.xml'], ['rId3', 'theme', '../theme/theme1.xml']]));
  zip.file('ppt/slideLayouts/slideLayout1.xml', LAYOUT_CONTENT);
  zip.file('ppt/slideLayouts/slideLayout2.xml', LAYOUT_TITLE);
  zip.file('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]));
  zip.file('ppt/slideLayouts/_rels/slideLayout2.xml.rels', rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]));
  zip.file('ppt/theme/theme1.xml', THEME);
  slides.forEach((s, i) => {
    const n = i + 1;
    zip.file(
      `ppt/slides/slide${n}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld ${NS}${s.hidden ? ' show="0"' : ''}><p:cSld>${s.background ?? ''}${spTree(s.shapes)}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
    );
    const list: [string, string, string][] = [['rId1', 'slideLayout', `../slideLayouts/slideLayout${s.layout ?? 1}.xml`]];
    if (s.notes != null) list.push(['rId2', 'notesSlide', `../notesSlides/notesSlide${n}.xml`]);
    for (const [id, file] of Object.entries(s.media ?? {})) list.push([id, 'image', `../media/${file}`]);
    zip.file(`ppt/slides/_rels/slide${n}.xml.rels`, rels(list));
    if (s.notes != null) zip.file(`ppt/notesSlides/notesSlide${n}.xml`, notesXml(s.notes));
  });
  for (const [name, data] of Object.entries(deck.files ?? {})) zip.file(`ppt/media/${name}`, data);
  return zip.generateAsync({ type: 'nodebuffer' });
}
