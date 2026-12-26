// The lecture as one offline web page, and as a PDF. The content comes from render.ts, its looks from style.ts.
//
// Safety rules every export follows:
// - Zero network: tokens and KaTeX CSS (fonts as base64 woff2) are inside the file, formulas are rendered here, pictures
//   of cut-outs are embedded as data URIs, remote thumbnails and video players are left out.
// - The document's text is only ever written as escaped HTML; the page's one script is ours and holds none of it.
// - Only known fields are read (sources give their title, never storagePath), and every string is cleaned of paths on
//   this computer. Model settings are never read.
// - Interactive figures stay in `<iframe sandbox="allow-scripts" srcdoc=…>`, never allow-same-origin.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { markedIn } from '../../shared/cardText';
import { getLanguage, t } from '../../shared/i18n';
import { cardsOf, filterOutline, keepCards, outlineOf, sectionsOf, shownBoxes, type Outline } from '../../shared/outline';
import type { CanvasBox, ExportOptions, WorkspaceSnapshot } from '../../shared/types';
import { linksOf, tagsOf } from '../../web/views/links';
import { katexInlineCss, smartKitTokensCss } from './assets';
import { drawnFor, type PageDrawer, type PageWish } from './pagePictures';
import { esc, lectureHtml, treeHtml, type ExportModel, type RenderTarget } from './render';
import { lectureCss, pageCss, printCss } from './style';

export type AssetResolver = (assetPath: string) => Promise<string | null>;

export interface ExportExtras {
  /** Extra absolute path prefixes to strip (e.g. the data directory). */
  localPathPrefixes?: string[];
  /** Draws pages of the stored files; without it the original is words only. */
  drawPages?: PageDrawer;
}

// ---------------------------------------------------------------------------
// Paths on this computer
// ---------------------------------------------------------------------------

/** In the language of the export. */
const pathPlaceholder = () => t('[本机路径已移除]');
const LOCAL_PATH_RE =
  /(?:file:\/\/[^\s"'<>()`]*|\/(?:Users|home|private\/var|private\/tmp|var\/folders|Volumes)\/[^\s"'<>()`]*|[A-Za-z]:\\(?:Users|Documents and Settings)\\[^\s"'<>()`]*)/g;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function scrubLocalPaths(text: string, prefixes: string[] = []): string {
  const placeholder = pathPlaceholder();
  let out = text.replace(LOCAL_PATH_RE, placeholder);
  for (const p of prefixes) {
    if (p && p.length > 1) out = out.replace(new RegExp(`${escapeRegExp(p)}[^\\s"'<>()\`]*`, 'g'), placeholder);
  }
  return out;
}

function scrubDeep<T>(value: T, prefixes: string[]): T {
  if (typeof value === 'string') return scrubLocalPaths(value, prefixes) as T;
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, prefixes)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubDeep(v, prefixes);
    return out as T;
  }
  return value;
}

// ---------------------------------------------------------------------------
// What is exported
// ---------------------------------------------------------------------------

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
};

async function embedImage(url: string, resolve: AssetResolver): Promise<string | null> {
  const u = url.trim();
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(u)) return u;
  if (/^(https?:)?\/\//i.test(u) || /^data:/i.test(u)) return null; // no network, no other data: kinds
  const b64 = await resolve(u).catch(() => null);
  if (!b64) return null;
  if (b64.startsWith('data:image/')) return b64;
  const ext = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(u)?.[1]?.toLowerCase() ?? 'png';
  return `data:${IMAGE_MIME[ext] ?? 'image/png'};base64,${b64.replace(/\s+/g, '')}`;
}

/** The pages to draw, the most needed first: those of figures and cut-outs, then all the cards speak about. The offline
 * page can be turned to any view; what is printed shows one. */
function wishesOf(outline: Outline, { view, level }: ExportOptions, target: RenderTarget): PageWish[] {
  if (target === 'print' && (view === 'tree' || level === 'topic')) return [];
  const cards = cardsOf(outline);
  const pieces = cards.flatMap(({ box: { payload: { sourceId, figures } } }) => (sourceId ? (figures ?? []).slice(0, 3).map((f) => ({ sourceId, page: f.pageNumber })) : []));
  const cuts = [...cards.flatMap((c) => c.extras), ...outline.loose.extras].flatMap((e) => (e.type === 'source' ? [{ sourceId: e.payload.sourceFileId, page: e.payload.pageNumber }] : []));
  const whole = target === 'live' || (view === 'read' && level === 'full');
  const pages = whole ? cards.flatMap(({ box: { payload: { sourceId, paragraphs } } }) => paragraphs.flatMap((p) => (sourceId && p.pageNumber !== null ? [{ sourceId, page: p.pageNumber }] : []))) : [];
  return [...pieces, ...cuts, ...pages];
}

async function buildModel(target: RenderTarget, snapshot: WorkspaceSnapshot, options: ExportOptions, resolve: AssetResolver, extras: ExportExtras = {}): Promise<ExportModel> {
  // Pictures are embedded before the text is cleaned: their paths are only read here, never written.
  const images = new Map<string, string>();
  for (const b of snapshot.boxes) {
    if (b.type !== 'source' || !b.payload.imageUrl) continue;
    const uri = await embedImage(b.payload.imageUrl, resolve);
    if (uri) images.set(b.id, uri);
  }
  const prefixes = [...(extras.localPathPrefixes ?? []), homedir()].filter((p) => p && p !== '/');
  const clean = scrubDeep({ workspace: snapshot.workspace, treeNodes: snapshot.treeNodes, boxes: snapshot.boxes as CanvasBox[], edges: snapshot.edges }, prefixes);

  const whole = outlineOf(clean);
  const only = options.cardIds && new Set(options.cardIds);
  const outline = filterOutline(only ? keepCards(whole, (c) => only.has(c.box.id)) : whole, options.hidden ?? []);
  return {
    title: clean.workspace.title || 'MAXLecture',
    outline,
    marked: markedIn(shownBoxes(clean.boxes, options.hidden ?? [])),
    // every link is written on the cards: there are no lines here
    links: tagsOf(outline, linksOf(outline, clean.edges, 'nested').map((l) => ({ ...l, far: true }))),
    sourceTitles: new Map(snapshot.sources.map((s) => [s.id, scrubLocalPaths(s.title || s.fileName || '', prefixes)])),
    images,
    pictures: await drawnFor(wishesOf(outline, options, target), snapshot.sources, extras.drawPages, (slide) => scrubDeep(slide, prefixes)),
    shown: new Map(),
  };
}

const headHtml = ({ title, pictures }: ExportModel, css: string) =>
  `<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><meta name="generator" content="MAXLecture" />` +
  `<title>${esc(title)}</title><style>${smartKitTokensCss()}</style><style>${katexInlineCss()}</style><style>${lectureCss}${css}</style><style>${pictures.css}</style></head>`;

// ---------------------------------------------------------------------------
// The offline page
// ---------------------------------------------------------------------------

const views = () => [['read', t('通读')], ['nested', t('嵌套框')], ['tree', t('树状图')]] as const;
/** The page is in the language of the interface when it is exported. */
const htmlLang = () => (getLanguage() === 'en' ? 'en' : 'zh-CN');
const LEVELS = [['full', 'Full'], ['takeaway', 'Takeaway'], ['topic', 'Topic']] as const;

/** Plain ES2017, no network, no storage. Keys 1–3 for the view, [ and ] for less and more text, as in the app. */
const SCRIPT = `(function(){
var body=document.body;
function all(sel){return Array.prototype.slice.call(document.querySelectorAll(sel));}
function set(key,value){body.setAttribute('data-'+key,value);all('[data-set-'+key+']').forEach(function(b){b.setAttribute('aria-pressed',String(b.getAttribute('data-set-'+key)===value));});fit();}
/* a page of the original is as wide as its column */
var main=document.querySelector('main');
function fit(){var o=document.querySelector('.mx-paged>.mx-original');if(o&&o.clientWidth)main.style.setProperty('--page',o.clientWidth-16);}
new ResizeObserver(fit).observe(main);
['view','level'].forEach(function(key){all('[data-set-'+key+']').forEach(function(b){b.addEventListener('click',function(){set(key,b.getAttribute('data-set-'+key));});});});
var views=['read','nested','tree'],levels=['full','takeaway','topic'];
document.addEventListener('keydown',function(e){
  if(/^(INPUT|TEXTAREA)$/.test(e.target.tagName)||e.metaKey||e.ctrlKey||e.altKey)return;
  var view=views['123'.indexOf(e.key)],step=e.key==='['?1:e.key===']'?-1:0;
  if(view)set('view',view);
  else if(step)set('level',levels[Math.max(0,Math.min(2,levels.indexOf(body.getAttribute('data-level'))+step))]);
});
document.getElementById('mx-search').addEventListener('input',function(e){
  var q=e.target.value.trim().toLowerCase();
  all('.mx-part').forEach(function(p){p.classList.toggle('mx-miss',!!q&&p.textContent.toLowerCase().indexOf(q)<0);});
});
})();`;

export async function buildOfflineHtml(snapshot: WorkspaceSnapshot, options: ExportOptions, resolve: AssetResolver, extras: ExportExtras = {}): Promise<string> {
  const model = await buildModel('live', snapshot, options, resolve, extras);
  const buttons = (key: 'view' | 'level', list: ReadonlyArray<readonly [string, string]>) =>
    list.map(([value, label]) => `<button type="button" data-set-${key}="${value}" aria-pressed="${options[key] === value}">${label}</button>`).join('');
  return (
    `<!doctype html>\n<html lang="${htmlLang()}">${headHtml(model, pageCss)}<body data-view="${options.view}" data-level="${options.level}">` +
    `<header class="mx-top"><h1>${esc(model.title)}</h1><input id="mx-search" type="search" placeholder="${t('搜索')}" aria-label="${t('搜索')}" /></header>` +
    `<div class="mx-page-area"><div class="mx-scroll">${lectureHtml(model, 'live')}</div>${treeHtml(model)}</div>` +
    `<div class="mx-bar">${buttons('view', views())}<i></i>${buttons('level', LEVELS)}</div><script>${SCRIPT}</script></body></html>\n`
  );
}

// ---------------------------------------------------------------------------
// The PDF
// ---------------------------------------------------------------------------

/** The width of A3 across without its margins, and what one level of the tree takes, in px. */
const PAPER_WIDTH = 1490;
const TREE_LEVEL = 300;

/** The page that is printed: the lecture as `options.view` and `options.level` show it, without any script. */
export async function buildPrintHtml(snapshot: WorkspaceSnapshot, options: ExportOptions, resolve: AssetResolver, extras: ExportExtras = {}): Promise<string> {
  const model = await buildModel('print', snapshot, options, resolve, extras);
  const levels = 2 + Math.max(0, ...sectionsOf(model.outline).map((s) => s.depth));
  const zoom = options.view === 'tree' ? Math.min(1, PAPER_WIDTH / (levels * TREE_LEVEL)) : 1;
  return (
    `<!doctype html>\n<html lang="${htmlLang()}" data-theme="light">${headHtml(model, printCss(options.view, zoom))}` +
    `<body data-view="${options.view}" data-level="${options.level}">${lectureHtml(model, 'print')}</body></html>\n`
  );
}

// ---------------------------------------------------------------------------
// Headless Chromium
// ---------------------------------------------------------------------------

const MAC_BROWSERS = [
  'Google Chrome.app/Contents/MacOS/Google Chrome',
  'Chromium.app/Contents/MacOS/Chromium',
  'Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  'Brave Browser.app/Contents/MacOS/Brave Browser',
  'Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
];
const LINUX_BROWSERS = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
const WIN_BROWSERS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

/** CHROME_PATH (set to "none" to disable), else the usual Chrome / Chromium / Edge install paths. */
export function findLocalChromium(): string | null {
  const env = process.env.CHROME_PATH;
  if (env !== undefined) {
    if (env.trim() === '' || env.trim().toLowerCase() === 'none') return null;
    if (existsSync(env)) return env;
  }
  const candidates =
    process.platform === 'darwin'
      ? [...MAC_BROWSERS.map((p) => `/Applications/${p}`), ...MAC_BROWSERS.map((p) => join(homedir(), 'Applications', p))]
      : process.platform === 'win32'
        ? [...WIN_BROWSERS, join(homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe')]
        : LINUX_BROWSERS;
  return candidates.find((p) => existsSync(p)) ?? null;
}

const run = (file: string, args: string[], timeout: number) =>
  new Promise<void>((resolve, reject) => {
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err) => (err ? reject(err) : resolve()));
  });

export interface PdfGenerateOptions {
  /** Browser executable; null forces the print fallback; undefined auto-detects. */
  browserPath?: string | null;
  timeoutMs?: number;
}

/**
 * Print `html` (from buildPrintHtml) to a vector PDF with a local headless Chromium. When no browser is found or
 * printing fails, returns `printHtmlFallback` so the web can open it and call print().
 */
export async function generateWorkspacePdf(
  html: string,
  opts: PdfGenerateOptions = {},
): Promise<{ pdfBuffer?: Buffer; printHtmlFallback?: string }> {
  const browser = opts.browserPath === undefined ? findLocalChromium() : opts.browserPath;
  if (!browser) return { printHtmlFallback: html };
  const dir = await mkdtemp(join(tmpdir(), 'maxlec-pdf-'));
  try {
    const input = join(dir, 'lecture.html');
    const output = join(dir, 'lecture.pdf');
    await writeFile(input, html, 'utf8');
    await run(
      browser,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-sync',
        '--hide-scrollbars',
        '--mute-audio',
        `--user-data-dir=${join(dir, 'profile')}`,
        '--no-pdf-header-footer',
        '--print-to-pdf-no-header',
        `--print-to-pdf=${output}`,
        '--virtual-time-budget=10000',
        pathToFileURL(input).href,
      ],
      opts.timeoutMs ?? 90_000,
    );
    const pdf = await readFile(output);
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('Browser did not write a PDF');
    return { pdfBuffer: pdf };
  } catch {
    return { printHtmlFallback: html };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
