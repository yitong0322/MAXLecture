// The lecture as HTML for the offline page and the PDF: one tree of sections, cards and what was added to them, which
// style.ts shows as any of the three views. Everything here takes an already cleaned ExportModel (exportService.ts):
// no path on this computer, and the pictures of cut-outs inside it.
import { renderToStaticMarkup } from 'react-dom/server';
import { headingsAgain, isOnPage, paragraphsOf, piecesIn, rangesIn, type Marked, type TextPart, type TextPiece } from '../../shared/cardText';
import { t } from '../../shared/i18n';
import type { Outline, OutlineCard, OutlineNode, PageRange } from '../../shared/outline';
import type { ColorFamily, CropRect, ExtraBox, HighlightBox, LinkBoxPayload, MarkStyle, PageQuote, Quote } from '../../shared/types';
import { renderInlineMarkdown, renderMarkdown, typesetFormula } from '../../web/components/shared/markdown';
import { groundOf, SlideShapes, type MediaOf } from '../../web/components/shared/SlideDrawing';
import { figureRow } from '../../web/utils/figureRow';
import { pathOf, underOf } from '../../web/utils/pageWords';
import type { Tag } from '../../web/views/links';
import { pageKey, WHOLE, type PagePictures } from './pagePictures';

export interface ExportModel {
  title: string;
  outline: Outline;
  /** What is highlighted, noted or asked about in the original. */
  marked: Marked[];
  /** Card id → the cards it is linked with. */
  links: Map<string, Tag[]>;
  /** Source id → its title (never a path). */
  sourceTitles: Map<string, string>;
  /** Box id → the picture of a cut-out as a data: URI. */
  images: Map<string, string>;
  /** The pages of the original, those that could be drawn. */
  pictures: PagePictures;
  /** Pages shown so far in the original: the next card that speaks about one leads there. */
  shown: Map<string, string>;
}

/** 'live' runs the interactive figures; 'print' shows their name instead. */
export type RenderTarget = 'live' | 'print';

export const esc = (s: string): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const pages = (r: PageRange | null) => (r ? `<span class="mx-pages">P.${r[0]}${r[1] === r[0] ? '' : `–${r[1]}`}</span>` : '');
const pageTag = (page: number | null) => (page == null ? '' : `<span class="mx-page">P.${page}</span>`);
const pageOf = (quote: Quote | undefined) => (quote && isOnPage(quote) ? quote.page : null);
const highlighted = (text: string, color: ColorFamily, style: MarkStyle = 'highlight') => `<mark class="${style === 'underline' ? 'mx-ul' : 'mx-hl'} mx-c-${color}">${text}</mark>`;

/** Words of the original with the formulas among them typeset. */
const wordsHtml = (pieces: readonly TextPiece[]) => pieces.map(({ text, formula }) => (formula && typesetFormula(formula.tex, formula.display)) || esc(text)).join('');
/** Words said again; on a page a dollar is a dollar. */
const quoted = (quote: Quote) => (isOnPage(quote) ? esc(quote.text) : wordsHtml(piecesIn(quote.text)));

// --- a card ------------------------------------------------------------------------------------------------------------

function partHtml({ pieces, marks }: TextPart): string {
  const words = wordsHtml(pieces);
  const color = marks.findLast((m) => m.color && m.style !== 'underline')?.color;
  const under = marks.findLast((m) => m.style === 'underline')?.color;
  const marked = color ? highlighted(words, color) : marks.some((m) => !m.color) ? `<mark class="mx-asked">${words}</mark>` : words;
  return under ? highlighted(marked, under, 'underline') : marked;
}

// --- a page of the original ---------------------------------------------------------------------------------------------

const short = (n: number) => Number(n.toFixed(3));

/** What is marked on a page, as in the app: the paper takes the colour, a dark ground is lit with it. */
function marksHtml(quotes: ReadonlyArray<{ quote: PageQuote; color: ColorFamily | null; style?: MarkStyle }>, size: { w: number; h: number }): string {
  const svg = (over: string, paths: string) => (paths ? `<svg class="mx-over${over}" viewBox="0 0 ${size.w} ${size.h}" preserveAspectRatio="none" aria-hidden="true">${paths}</svg>` : '');
  const colored = (dark: boolean, step: string) =>
    quotes.map(({ quote, color, style }) => (color && style !== 'underline' && !!quote.onDark === dark ? `<path d="${pathOf(quote.rects, size)}" fill="var(--sk-${color}-${step})"/>` : '')).join('');
  // a line under words: dark on the paper, light on a dark ground (underInk in colors.ts)
  const line = ({ quote, color, style }: (typeof quotes)[number]) =>
    !color ? `<path class="mx-under" d="${underOf(quote.rects, size)}"/>` : style === 'underline' ? `<path class="mx-ul-line" d="${underOf(quote.rects, size)}" style="stroke:${quote.onDark ? `var(--sk-${color}-mid)` : `color-mix(in srgb, var(--sk-${color}-solid) 50%, var(--sk-${color}-on))`}"/>` : '';
  return svg(' mx-multiply', colored(false, 'mid')) + svg(' mx-screen', colored(true, 'on')) + svg('', quotes.map(line).join(''));
}

/** A page, or a piece of it, as wide as the variable --w says where it stands (or `width`); '' when it is not in the file. */
function pictureHtml(model: ExportModel, sourceId: string, page: number, { crop = WHOLE, width, marks = false }: { crop?: CropRect; width?: number; marks?: boolean } = {}): string {
  const drawn = model.pictures.pages.get(pageKey(sourceId, page));
  if (!drawn) return '';
  const { size } = drawn;
  let inside: string;
  if ('image' in drawn) {
    const at = (from: number, part: number) => (part < 1 ? `${short((from / (1 - part)) * 100)}%` : '0%');
    inside = `<div class="mx-paper ${model.pictures.looks.get(drawn.image)}" style="background-size:${short(100 / crop.w)}% ${short(100 / crop.h)}%;background-position:${at(crop.x, crop.w)} ${at(crop.y, crop.h)}"></div>`;
  } else {
    const media: MediaOf = (name) => ({ className: model.pictures.looks.get(drawn.media.get(name) ?? '') ?? '' });
    const { className = '', style } = groundOf(drawn.slide, media);
    inside = renderToStaticMarkup(
      <div className={`mx-slide ${className}`} style={{ ...style, transform: `scale(calc(var(--w) / ${short(size.w * crop.w)})) translate(${short(-crop.x * size.w)}px, ${short(-crop.y * size.h)}px)` }}>
        <SlideShapes slide={drawn.slide} media={media} />
      </div>,
    );
  }
  const here = marks ? model.marked.flatMap(({ quote, color, style }) => (isOnPage(quote) && quote.sourceId === sourceId && quote.page === page ? [{ quote, color, style }] : [])) : [];
  return `<div class="mx-pic" role="img" aria-label="P.${page}" style="${width ? `--w:${width};` : ''}--r:${short((size.h * crop.h) / (size.w * crop.w))}">${inside}${marksHtml(here, size)}</div>`;
}

/** The first figures of a card in a row, as under a card in the app. */
function figuresHtml({ box: { payload } }: OutlineCard, model: ExportModel): string {
  const { sourceId, figures = [] } = payload;
  const row = figureRow(figures.slice(0, 3), FIGURES.width, FIGURES.height);
  const pieces = row.map(({ pw, figure }) => (sourceId ? pictureHtml(model, sourceId, figure.pageNumber, { crop: figure.crop, width: pw }) : '')).join('');
  return pieces && `<div class="mx-figs">${pieces}</div>`;
}
/** Across the narrowest card, the one of the nested boxes, as on the canvas; a tall one stops at this height. */
const FIGURES = { width: 226, height: 240 };

/** The pages a card speaks about where they are in the file, and its words, with the page in front of the first paragraph
 * of each, where they are not. `above`: the names that stand over it. */
function originalHtml({ box }: OutlineCard, model: ExportModel, target: RenderTarget, above: readonly string[]): string {
  const { sourceId } = box.payload;
  const again = headingsAgain(box, above, model.sourceTitles.get(sourceId ?? '') ?? '');
  let page: number | null = null;
  let original = '';
  let words = '';
  for (const p of paragraphsOf(box, model.marked)) {
    if (again.includes(p.index) && !p.parts.some((part) => part.marks.length)) continue;
    const next = p.pageNumber !== page;
    page = p.pageNumber;
    const key = sourceId && page !== null ? pageKey(sourceId, page) : '';
    const drawn = model.pictures.pages.has(key);
    const text = `<p>${next ? pageTag(page) : ''}${p.parts.map(partHtml).join('')}</p>`;
    if (!drawn) original += text;
    else words += text;
    if (!drawn || !next) continue;
    const there = model.shown.get(key);
    if (!there) model.shown.set(key, `page-${model.shown.size + 1}`);
    original += there
      ? `<a class="mx-page" href="#${there}">P.${page}</a>`
      : `<div id="${model.shown.get(key)}">${pageTag(page)}${pictureHtml(model, sourceId!, page!, { marks: true })}</div>`;
  }
  return original + (words && target === 'live' ? `<details><summary>${t('文字')}</summary>${words}</details>` : '');
}

/** What is highlighted, for the views without the original. */
function markHtml({ payload: { quote, color, style } }: HighlightBox, { box }: OutlineCard): string {
  return `<li${rangesIn(box, quote).length ? ' class="mx-in-text"' : ''}>${pageTag(pageOf(quote))}${highlighted(quoted(quote), color, style)}</li>`;
}

const ARROW: Record<Tag['way'], string> = { to: '→', from: '←', both: '↔' };
const linkHtml = (t: Tag) => `<a class="mx-link mx-l-${t.kind}" href="#card-${esc(t.cardId)}"><b>${esc(t.label)}</b> ${ARROW[t.way]} ${esc(t.title)}</a>`;

/** `own`: it speaks for a section that has others in it, and has its name. */
function cardHtml(card: OutlineCard, model: ExportModel, target: RenderTarget, own: boolean, above: readonly string[] = []): string {
  const { id, payload } = card.box;
  const { takeaway, key } = payload.levels;
  const points = key.filter((k) => k.trim()).map((k) => `<li>${renderInlineMarkdown(k)}</li>`).join('');
  const marks = card.highlights.map((h) => markHtml(h, card)).join('');
  const links = (model.links.get(id) ?? []).map(linkHtml).join('');
  const original = originalHtml(card, model, target, above);
  // beside its pages its figures are there already
  const paged = model.pictures.pages.size > 0 && !original.startsWith('<p>');
  return (
    `<div class="mx-part${paged ? ' mx-paged' : ''}${own ? ' mx-own' : ''}" id="card-${esc(id)}"><div class="mx-original">${original}</div><div class="mx-side">` +
    `<article class="mx-card"><h4 class="mx-title">${esc(payload.title)}${pages(card.pages)}</h4>` +
    (takeaway.trim() ? `<p class="mx-take">${renderInlineMarkdown(takeaway)}</p>` : '') +
    (points ? `<ul class="mx-key">${points}</ul>` : '') +
    figuresHtml(card, model) +
    (marks ? `<ul class="mx-marks">${marks}</ul>` : '') +
    (links ? `<div class="mx-links">${links}</div>` : '') +
    `</article>${card.extras.map((e) => extraHtml(e, model, target)).join('')}</div></div>`
  );
}

// --- what was added to it ----------------------------------------------------------------------------------------------

export function formatTimestamp(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

/** A link that opens the video at `seconds` where the site supports it, otherwise null. */
export function timestampUrl(url: string, seconds: number): string | null {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return null;
    const host = u.hostname.toLowerCase();
    if (host.includes('youtube.com') || host === 'youtu.be') u.searchParams.set('t', `${Math.floor(seconds)}s`);
    else if (host.includes('bilibili.com')) u.searchParams.set('t', String(Math.floor(seconds)));
    else return null;
    return u.toString();
  } catch {
    return null;
  }
}

const anchor = (href: string, text: string) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;

function linkBody(p: LinkBoxPayload): string {
  const url = /^https?:\/\//i.test(p.url.trim()) ? p.url : '';
  const times = [...p.timestamps]
    .sort((a, b) => a.seconds - b.seconds)
    .map((t) => {
      const href = url && timestampUrl(url, t.seconds);
      return `<li>${href ? anchor(href, formatTimestamp(t.seconds)) : formatTimestamp(t.seconds)} ${esc(t.note)}</li>`;
    })
    .join('');
  return `<p><b>${esc(p.title || p.url)}</b></p><p class="mx-url">${url ? anchor(url, url) : esc(p.url)}</p>${p.description ? `<p>${esc(p.description)}</p>` : ''}${times ? `<ul class="mx-times">${times}</ul>` : ''}`;
}

function extraBody(box: ExtraBox, model: ExportModel, target: RenderTarget): string {
  switch (box.type) {
    case 'note': {
      const { quote, colorTheme, markdownContent, tags: names } = box.payload;
      const tags = names.map((t) => `<span class="mx-tag">#${esc(t)}</span>`).join('');
      return `${quote ? `<blockquote>${highlighted(quoted(quote), colorTheme)}</blockquote>` : ''}<div class="mx-md">${renderMarkdown(markdownContent)}</div>${tags ? `<div>${tags}</div>` : ''}`;
    }
    case 'qa': {
      const { quote, messages } = box.payload;
      return (quote ? `<blockquote>${quoted(quote)}</blockquote>` : '') + messages.map((m) => (m.role === 'user' ? `<p class="mx-ask">${esc(m.content)}</p>` : `<div class="mx-md">${renderMarkdown(m.content)}</div>`)).join('');
    }
    case 'interactive': {
      const { title, prompt, htmlBundle } = box.payload;
      const name = esc(title || prompt);
      if (target === 'print' || !htmlBundle) return `<p><b>${name}</b></p>`;
      // sandbox="allow-scripts" only: the figure runs in an origin of its own and cannot reach this page
      return `<p><b>${name}</b></p><iframe sandbox="allow-scripts" srcdoc="${esc(htmlBundle)}" title="${name}" loading="lazy" referrerpolicy="no-referrer"></iframe>`;
    }
    case 'source': {
      const { pageNumber, caption, sourceFileId, cropRect } = box.payload;
      const image = model.images.get(box.id);
      const from = [model.sourceTitles.get(sourceFileId), `P.${pageNumber}`].filter((x): x is string => Boolean(x)).map(esc).join(' · ');
      const picture = image ? `<img src="${esc(image)}" alt="${esc(caption || `P.${pageNumber}`)}" />` : pictureHtml(model, sourceFileId, pageNumber, { crop: cropRect ?? WHOLE });
      return `${picture}${caption ? `<p>${esc(caption)}</p>` : ''}<p class="mx-url">${from}</p>`;
    }
    case 'link':
      return linkBody(box.payload);
  }
}

/** In the language of the export. */
const extraName = (type: ExtraBox['type']): string => ({ note: t('我的笔记'), qa: t('追问'), interactive: t('互动图解'), source: t('原文截图'), link: t('链接') })[type];

const blockHtml = (id: string, look: string, name: string, page: number | null, body: string) =>
  `<div class="mx-extra${look}" data-box-id="${esc(id)}"><div class="mx-kind">${name}${pageTag(page)}</div>${body}</div>`;

function extraHtml(box: ExtraBox, model: ExportModel, target: RenderTarget): string {
  const quote = box.type === 'note' || box.type === 'qa' ? box.payload.quote : undefined;
  const look = box.type === 'note' ? ` mx-tint mx-c-${box.payload.colorTheme}` : box.type === 'qa' ? ' mx-c-pink' : '';
  return blockHtml(box.id, look, box.type === 'note' && quote ? t('批注') : extraName(box.type), pageOf(quote) ?? box.page?.page ?? null, extraBody(box, model, target));
}

/** A highlight that no card is about. */
const looseHtml = ({ id, payload: { quote, color, style } }: HighlightBox) => blockHtml(id, ` mx-c-${color}`, style === 'underline' ? t('下划线') : t('高亮'), pageOf(quote), `<p>${highlighted(quoted(quote), color, style)}</p>`);

// --- the sections ------------------------------------------------------------------------------------------------------

/** A section without others in it is its card. */
const isCard = (n: OutlineNode) => !n.kids.length && n.cards.length === 1;

/** `above`: the names over it that stand above the original: in 通读 only those of the chapters do. */
function sectionHtml(n: OutlineNode, model: ExportModel, target: RenderTarget, above: readonly string[]): string {
  const color = `mx-c-${n.color}`;
  if (isCard(n) && n.depth > 0) return cardHtml(n.cards[0], model, target, false, above);
  const over = n.depth ? above : [...above, n.title];
  const h = Math.min(n.depth + 2, 4);
  return (
    `<section class="mx-sec ${color}${isCard(n) ? ' mx-single' : ''}" data-depth="${n.depth}" id="sec-${esc(n.id)}"><h${h} class="mx-name">${esc(n.title)}${pages(n.pages)}</h${h}>` +
    (n.takeaway ? `<p class="mx-says">${renderInlineMarkdown(n.takeaway)}</p>` : '') +
    `<div class="mx-parts">${n.cards.map((c, i) => cardHtml(c, model, target, c.box.payload.title === n.title, i ? [] : over)).join('')}${n.kids.map((k, i) => sectionHtml(k, model, target, i || n.cards.length ? [] : over)).join('')}</div></section>`
  );
}

export function lectureHtml(model: ExportModel, target: RenderTarget): string {
  const { chapters, loose } = model.outline;
  const rest = loose.cards.map((c) => cardHtml(c, model, target, false)).join('') + loose.extras.map((e) => extraHtml(e, model, target)).join('') + loose.highlights.map(looseHtml).join('');
  const all = chapters.map((c) => sectionHtml(c, model, target, target === 'live' ? [model.title] : [])).join('') + rest;
  return `<main class="mx-lecture"><h1 class="mx-root">${esc(model.title)}</h1><div class="mx-parts">${all || `<p class="mx-empty">${t('没有内容。')}</p>`}</div></main>`;
}

/** The framework beside it; every line leads to its place. */
export function treeHtml({ outline }: ExportModel): string {
  const line = (n: OutlineNode): string => {
    const href = isCard(n) && n.depth > 0 ? `#card-${esc(n.cards[0].box.id)}` : `#sec-${esc(n.id)}`;
    return `<li><a href="${href}">${esc(n.title)}</a>${n.kids.length ? `<ul>${n.kids.map(line).join('')}</ul>` : ''}</li>`;
  };
  return `<nav class="mx-tree" aria-label="${t('知识框架')}"><ul>${outline.chapters.map(line).join('')}</ul></nav>`;
}
