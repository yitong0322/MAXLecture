// How a slide looks, from its layout alone: in the app (SlidePage.tsx) and in the exported file (src/server/export), which
// has nothing to ask a server for. Points are CSS pixels; whoever draws it scales the whole.
import type { CSSProperties, ReactNode } from 'react';
import type { SlideLayout, SlideLine, SlideParagraph, SlidePath, SlideShape, SlideTableCell, SlideText } from '../../../shared/slides';

/** A picture of the deck, by its file name: an address, or a class that has it as its background. */
export type MediaOf = (name: string) => { src: string } | { className: string };

// Latin first, so text in a font the Mac lacks keeps a Latin font's line height; Chinese falls back to PingFang
const FALLBACK_FONTS = '-apple-system, "Helvetica Neue", Arial, "PingFang SC", "Hiragino Sans GB", sans-serif';

const CJK = /[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/;

/** PowerPoint's single spacing is the font's own line height, which CSS calls normal: about 1.2 of the size for
 * Latin fonts and 1.4 for PingFang. A multiple of it has to be a number in CSS, so it is guessed from the text. */
function lineHeightOf(p: SlideParagraph): string | number {
  if (p.lineHeightPt != null) return `${p.lineHeightPt}px`;
  if (p.lineHeight == null) return 'normal';
  const natural = CJK.test(p.runs.map((r) => r.text).join('')) ? 1.4 : 1.2;
  return Math.round(p.lineHeight * natural * 1000) / 1000;
}

const DEFAULT_RULE = '0.75px solid rgba(0, 0, 0, 0.18)';
const rule = (l: SlideLine | null) => (l ? `${Math.max(0.5, l.width)}px solid ${l.color}` : undefined);

function cellBorders(cell: SlideTableCell): CSSProperties {
  if (!cell.borders) return { border: DEFAULT_RULE };
  const { l, t, r, b } = cell.borders;
  return { borderLeft: rule(l), borderTop: rule(t), borderRight: rule(r), borderBottom: rule(b) };
}

/**
 * The box of a shape, turned. Only a picture is mirrored as it is flipped: a line or an outline has the flip in its
 * points already, a box or an ellipse looks the same either way, and the words in a shape never mirror (see TextBlock).
 */
function boxStyle(s: SlideShape, mirror = false): CSSProperties {
  const t: string[] = [];
  if (s.rotate) t.push(`rotate(${s.rotate}deg)`);
  if (mirror && s.flipH) t.push('scaleX(-1)');
  if (mirror && s.flipV) t.push('scaleY(-1)');
  return { position: 'absolute', left: `${s.x}px`, top: `${s.y}px`, width: `${s.w}px`, height: `${s.h}px`, ...(t.length ? { transform: t.join(' ') } : {}) };
}

/** A dashed line around a box: dotted where the dashes are no longer than the line is wide. */
const borderStyleOf = (l: SlideLine) => (l.dash ? (l.dash[0] <= l.width * 1.5 ? 'dotted' : 'dashed') : 'solid');

/** Text running down its box, each line turned a quarter round (`up`: the other way round, see TextBlock). */
const VERTICAL: Record<NonNullable<SlideText['vertical']>, CSSProperties> = {
  down: { writingMode: 'vertical-rl', textOrientation: 'sideways' },
  up: { writingMode: 'vertical-rl', textOrientation: 'sideways' },
  eastAsian: { writingMode: 'vertical-rl', textOrientation: 'mixed' },
  stacked: { writingMode: 'vertical-rl', textOrientation: 'upright' },
};

/** A paragraph of a text; PowerPoint leaves out the space before the first. */
function Paragraph({ p, vertical, first }: { p: SlideParagraph; vertical: boolean; first: boolean }) {
  const lineHeight = lineHeightOf(p);
  const empty = !p.runs.some((r) => r.text);
  const before = first ? 0 : p.spaceBefore;
  return (
    <div
      className="mx-slide-line nopan"
      style={{
        textAlign: p.align,
        textIndent: `${p.indent}px`,
        // down the box the margins are at the head and foot of a line, the space between paragraphs at their sides
        ...(vertical
          ? { paddingInlineStart: `${p.marginLeft}px`, marginBlockStart: `${before}px`, marginBlockEnd: `${p.spaceAfter}px` }
          : { paddingLeft: `${p.marginLeft}px`, marginTop: `${before}px`, marginBottom: `${p.spaceAfter}px` }),
        lineHeight,
        fontSize: `${p.size}px`,
      }}
    >
      {p.bullet ? (
        <span
          aria-hidden
          style={{
            display: 'inline-block',
            minWidth: p.indent < 0 ? `${-p.indent}px` : undefined,
            paddingRight: p.indent < 0 ? 0 : '0.4em',
            textIndent: 0,
            fontSize: `${p.runs[0]?.size ?? p.size}px`,
            color: p.runs[0]?.color,
          }}
        >
          {p.bullet}
        </span>
      ) : null}
      {empty
        ? '\u200b'
        : p.runs.map((r, i) =>
            r.text === '\n' ? (
              <br key={i} />
            ) : (
              <span
                key={i}
                style={{
                  fontSize: `${r.size}px`,
                  fontWeight: r.bold ? 700 : undefined,
                  fontStyle: r.italic ? 'italic' : undefined,
                  textDecoration: r.underline ? 'underline' : undefined,
                  color: r.color,
                  fontFamily: r.font ? `${r.font}, ${FALLBACK_FONTS}` : undefined,
                  verticalAlign: r.baseline ? (r.baseline > 0 ? 'super' : 'sub') : undefined,
                }}
              >
                {r.text}
              </span>
            ),
          )}
    </div>
  );
}

/**
 * The words of a shape or a cell. `upsideDown`: the shape is flipped top to bottom, which in PowerPoint turns its words
 * half round (flipped side to side they stay as they are). Text that reads up its box is text that reads down it,
 * turned half round.
 */
function TextBlock({ text, upsideDown = false }: { text: SlideText; upsideDown?: boolean }) {
  const [l, t, r, b] = text.insets;
  const turned = upsideDown !== (text.vertical === 'up');
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: text.anchor === 'middle' ? 'center' : text.anchor === 'bottom' ? 'flex-end' : 'flex-start',
        padding: `${t}px ${r}px ${b}px ${l}px`,
        whiteSpace: text.wrap ? 'pre-wrap' : 'pre',
        overflowWrap: 'break-word',
        color: '#000000',
        ...(text.vertical ? VERTICAL[text.vertical] : {}),
        ...(turned ? { transform: 'rotate(180deg)' } : {}),
      }}
    >
      {text.paragraphs.map((p, i) => (
        <Paragraph key={i} p={p} vertical={!!text.vertical} first={i === 0} />
      ))}
    </div>
  );
}

/** The outline of a shape that is not a plain box, in points within its box; it may reach out of the box (a line). */
function Outline({ paths, fill, line }: { paths: SlidePath[]; fill: string | null; line: SlideLine | null }) {
  const fillOf = (p: SlidePath) => (p.fill === 'shape' ? fill : p.fill === 'line' ? (line?.color ?? null) : null) ?? 'none';
  const pen = line ? { stroke: line.color, strokeWidth: Math.max(0.5, line.width), strokeDasharray: line.dash?.join(' '), strokeLinejoin: 'round' as const } : null;
  return (
    <svg aria-hidden width="100%" height="100%" style={{ position: 'absolute', left: 0, top: 0, minWidth: 1, minHeight: 1, overflow: 'visible' }}>
      {paths.map((p, i) => {
        // PowerPoint shades part of an outline darker or lighter: the top of a can, the side of a cube
        const shaded = !!p.shade && p.fill === 'shape' && !!fill;
        const stroked = p.stroke && pen ? pen : { stroke: 'none' };
        return (
          <g key={i}>
            <path d={p.d} fill={fillOf(p)} {...(shaded ? { stroke: 'none' } : stroked)} />
            {shaded ? <path d={p.d} fill={p.shade! < 0 ? '#000000' : '#FFFFFF'} fillOpacity={Math.abs(p.shade!)} stroke="none" /> : null}
            {shaded && p.stroke && pen ? <path d={p.d} fill="none" {...pen} /> : null}
          </g>
        );
      })}
    </svg>
  );
}

const missingStyle: CSSProperties = {
  boxSizing: 'border-box',
  border: '1px dashed rgba(0, 0, 0, 0.25)',
  background: 'rgba(0, 0, 0, 0.04)',
};

function Shape({ s, media }: { s: SlideShape; media: MediaOf }): ReactNode {
  switch (s.kind) {
    case 'shape': {
      const text = s.text ? <TextBlock text={s.text} upsideDown={!!s.flipV} /> : null;
      if (s.paths?.length) {
        return (
          <div style={boxStyle(s)}>
            <Outline paths={s.paths} fill={s.fill} line={s.line} />
            {text}
          </div>
        );
      }
      const radius = s.geometry === 'ellipse' ? '50%' : s.geometry === 'roundRect' ? `${Math.min(s.w, s.h) * 0.1667}px` : undefined;
      // the line is drawn on the edge, half in and half out, as PowerPoint draws it: a border would take its width
      // from the room of the words, and a word that just fits would break
      const line = s.line ? Math.max(0.5, s.line.width) : 0;
      return (
        <div
          style={{
            ...boxStyle(s),
            boxSizing: 'border-box',
            background: s.fill ?? undefined,
            ...(s.line ? { outline: `${line}px ${borderStyleOf(s.line)} ${s.line.color}`, outlineOffset: `${-line / 2}px` } : {}),
            borderRadius: radius,
          }}
        >
          {text}
        </div>
      );
    }
    case 'picture': {
      if (!s.media) return <div data-slide-missing="" style={{ ...boxStyle(s), ...missingStyle }} />;
      const c = s.crop ?? { l: 0, t: 0, r: 0, b: 0 };
      const fw = Math.max(0.01, 1 - c.l - c.r);
      const fh = Math.max(0.01, 1 - c.t - c.b);
      const w = s.w / fw;
      const h = s.h / fh;
      const look = media(s.media);
      const place: CSSProperties = { position: 'absolute', left: `${-c.l * w}px`, top: `${-c.t * h}px`, width: `${w}px`, height: `${h}px` };
      return (
        <div style={{ ...boxStyle(s, true), overflow: 'hidden' }}>
          {'src' in look ? <img src={look.src} alt="" draggable={false} style={{ ...place, maxWidth: 'none' }} /> : <div className={look.className} style={{ ...place, backgroundSize: '100% 100%' }} />}
        </div>
      );
    }
    case 'table':
      return (
        <table style={{ ...boxStyle(s), height: undefined, borderCollapse: 'collapse', tableLayout: 'fixed' }}>
          <colgroup>
            {s.columns.map((w, i) => (
              <col key={i} style={{ width: `${w}px` }} />
            ))}
          </colgroup>
          <tbody>
            {s.rows.map((row, i) => (
              <tr key={i} style={{ height: `${row.height}px` }}>
                {row.cells.map((cell, j) => (
                  <td key={j} style={{ position: 'relative', padding: 0, ...cellBorders(cell), backgroundColor: cell.fill ?? undefined, verticalAlign: 'top' }}>
                    <div style={{ position: 'relative', minHeight: `${row.height}px` }}>
                      <TextBlock text={cell.text} />
                      {/* the cell grows with its text: an invisible copy in the flow gives it the height */}
                      <div aria-hidden style={{ visibility: 'hidden' }}>
                        <TextBlock text={{ ...cell.text, anchor: 'top' }} />
                      </div>
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case 'object':
      return <div data-slide-missing="" style={{ ...boxStyle(s), ...missingStyle }} />;
  }
}

/** The slide itself, at its own size. */
export function groundOf({ width, height, background }: SlideLayout, media: MediaOf): { className?: string; style: CSSProperties } {
  const look = background && 'media' in background ? media(background.media) : null;
  return {
    className: look && 'className' in look ? look.className : undefined,
    style: {
      width: `${width}px`,
      height: `${height}px`,
      overflow: 'hidden',
      backgroundColor: background && 'color' in background ? background.color : '#FFFFFF',
      backgroundImage: look && 'src' in look ? `url("${look.src}")` : undefined,
      backgroundSize: '100% 100%',
      fontFamily: FALLBACK_FONTS,
      color: '#000000',
    },
  };
}

export const SlideShapes = ({ slide, media }: { slide: SlideLayout; media: MediaOf }) => slide.shapes.map((s, i) => <Shape key={i} s={s} media={media} />);
