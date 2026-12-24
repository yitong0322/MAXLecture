// Local DocumentParserAdapter (route A): PDF via unpdf (text items with page numbers), Word via mammoth,
// PowerPoint slide by slide (./pptx.ts), Markdown/plain text directly, and web pages via JSDOM + Readability.
// No external services. The pages of a PDF that are pictures of words (scans) are read later, in the import's first
// step, when this computer can read them (./scans.ts, ./visionReader.ts).
import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';
import mammoth from 'mammoth';
import { extractTextItems, getDocumentProxy } from 'unpdf';
import type { DocumentParserAdapter, DocumentParseErrorCode, PageReaderAdapter } from '../../shared/adapters';
import { t } from '../../shared/i18n';
import type { ParsedDocument, ParsedImage, ParsedParagraph, PlacedWords, ScannedPage, SourceKind } from '../../shared/types';
import { figuresOfPages, findPdfFigures, readPdfPages, wordsOnPages, type PageContent } from './pdfFigures';
import { normalizeSpace, paragraphsOfLines, type Line } from './pdfLines';
import { parsePptx, PptxDeck } from './pptx';
import { figuresBesideScans, scannedPagesOf, withoutOwn, withScansRead } from './scans';

export class DocumentParseError extends Error {
  constructor(readonly code: DocumentParseErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DocumentParseError';
  }
}

/** Below this many non-space characters a document is treated as having no usable text. */
const MIN_TEXT_CHARS = 20;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_FETCH_BYTES = 15 * 1024 * 1024;

const EXT_KIND: Record<string, SourceKind> = {
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.pptx': 'pptx',
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.txt': 'markdown',
  '.html': 'html',
  '.htm': 'html',
};

/** Decide the source kind from the MIME type, falling back to the file extension. */
export function detectSourceKind(mimeType: string, fileName = ''): SourceKind | null {
  const mime = mimeType.toLowerCase().split(';')[0].trim();
  if (mime === 'application/pdf') return 'pdf';
  if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx';
  if (mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation') return 'pptx';
  if (mime === 'text/markdown' || mime === 'text/x-markdown' || mime === 'text/plain') return 'markdown';
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return 'html';
  return EXT_KIND[extname(fileName).toLowerCase()] ?? null;
}

export const KIND_MIME: Record<Exclude<SourceKind, 'url'>, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  markdown: 'text/markdown; charset=utf-8',
  html: 'text/html; charset=utf-8',
};

export class LocalDocumentParser implements DocumentParserAdapter {
  private readonly reader?: PageReaderAdapter;

  /** `reader`: reads the pages that are pictures of words; without one, a PDF of such pages is refused. */
  constructor(options: { reader?: PageReaderAdapter } = {}) {
    this.reader = options.reader;
  }

  async parseFile(filePath: string, mimeType: string): Promise<ParsedDocument> {
    const kind = detectSourceKind(mimeType, filePath);
    if (!kind || kind === 'url') {
      throw new DocumentParseError('UNSUPPORTED_FORMAT', t('不支持的文件格式（{format}），请上传 PDF、Word（.docx）、PowerPoint（.pptx）、Markdown 或网页文件。', { format: mimeType || extname(filePath) || t('未知') }));
    }
    const data = await readFile(filePath);
    const fallbackTitle = basename(filePath, extname(filePath));
    let doc: ParsedDocument;
    switch (kind) {
      case 'pdf':
        doc = await this.withPagesToRead(await parsePdf(data, fallbackTitle));
        break;
      case 'docx':
        doc = await parseDocx(data, fallbackTitle);
        break;
      case 'pptx':
        try {
          doc = await parsePptx(data, fallbackTitle);
        } catch (error) {
          throw new DocumentParseError('UNSUPPORTED_FORMAT', t('无法读取这份 PowerPoint 文件（仅支持 .pptx），文件可能已损坏。'), { cause: error });
        }
        break;
      case 'markdown':
        doc = parseMarkdown(data.toString('utf8'), fallbackTitle);
        break;
      case 'html':
        doc = parseHtml(data.toString('utf8'), undefined, fallbackTitle, 'html');
        break;
    }
    return ensureHasText(doc);
  }

  async findFigures(filePath: string, mimeType: string): Promise<ParsedImage[]> {
    const kind = detectSourceKind(mimeType, filePath);
    const data = await readFile(filePath);
    if (kind === 'pdf') return findPdfFigures(await getDocumentProxy(new Uint8Array(data)));
    if (kind === 'pptx') return (await PptxDeck.load(data)).figures();
    return [];
  }

  async wordsOn(filePath: string, mimeType: string, pages: number[]): Promise<Map<number, PlacedWords[]>> {
    if (detectSourceKind(mimeType, filePath) !== 'pdf') return new Map();
    return wordsOnPages(await getDocumentProxy(new Uint8Array(await readFile(filePath))), pages);
  }

  async parseUrl(url: string, htmlOverride?: string): Promise<ParsedDocument> {
    const html = htmlOverride ?? (await fetchHtml(url));
    const fallbackTitle = safeHost(url);
    return ensureHasText(parseHtml(html, url, fallbackTitle, 'url'));
  }

  async readScannedPages(filePath: string, doc: ParsedDocument, onPage: (doc: ParsedDocument) => void, signal?: AbortSignal): Promise<ParsedDocument> {
    const waiting = (doc.scanned ?? []).filter((s) => !s.read);
    if (!waiting.length || !this.reader || !(await this.reader.available())) return withScansRead(doc);
    // a page that could not be read before is tried again
    let current: ParsedDocument = { ...doc, scanned: doc.scanned!.map((s) => (s.read ? s : { page: s.page, own: s.own })) };
    const readOn = (page: number, change: (s: ScannedPage) => ScannedPage) => {
      current = { ...current, scanned: current.scanned!.map((s) => (s.page === page ? change(s) : s)) };
      onPage(current);
    };
    await this.reader.readPages(
      filePath,
      waiting.map((s) => s.page),
      (reading) =>
        readOn(reading.page, ({ page, own }) =>
          'error' in reading ? { page, own, failed: reading.error } : { page, own, read: { size: reading.size, lines: withoutOwn(reading.lines, own) } },
        ),
      signal,
    );
    return withScansRead(current);
  }

  /** The PDF with the pages to read marked, when this computer can read them; otherwise as it was. */
  private async withPagesToRead(doc: ParsedDocument): Promise<ParsedDocument> {
    const { scanned, ...rest } = doc;
    if (!scanned?.length || !this.reader || !(await this.reader.available())) return rest;
    return { ...rest, scanned, images: figuresBesideScans(rest.images, scanned) };
  }
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function ensureHasText(doc: ParsedDocument): ParsedDocument {
  const chars = doc.paragraphs.reduce((n, p) => n + p.text.replace(/\s+/g, '').length, 0);
  // the words of pages that are pictures are read in the import's first step
  if (chars < MIN_TEXT_CHARS && !doc.scanned?.length) {
    throw new DocumentParseError(
      'EMPTY_OR_SCANNED_DOCUMENT',
      doc.kind === 'pdf'
        ? t('这份 PDF 没有可提取的文字层（可能是空白页、扫描件或图片 PDF），暂时无法自动拆解。请换一份带文字的 PDF，或先用 OCR 工具识别后再上传。')
        : doc.kind === 'pptx'
          ? t('这份 PPT 里没有可提取的文字（幻灯片可能全是图片），暂时无法自动拆解。')
          : t('文档里没有可提取的文字内容。'),
    );
  }
  doc.paragraphs = doc.paragraphs.map((p, index) => ({ ...p, index }));
  return doc;
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

async function parsePdf(data: Buffer, fallbackTitle: string): Promise<ParsedDocument> {
  let items: Awaited<ReturnType<typeof extractTextItems>>;
  let pages: PageContent[] | null = null;
  let title = fallbackTitle;
  try {
    const pdf = await getDocumentProxy(new Uint8Array(data));
    items = await extractTextItems(pdf);
    try {
      const meta = await pdf.getMetadata();
      const metaTitle = (meta.info as { Title?: unknown } | undefined)?.Title;
      if (typeof metaTitle === 'string' && metaTitle.trim()) title = metaTitle.trim();
    } catch {
      /* metadata is optional */
    }
    try {
      pages = await readPdfPages(pdf);
    } catch {
      /* the text is what the import needs; a document without figures is still a document */
    }
  } catch (error) {
    const name = (error as { name?: string }).name ?? '';
    if (name === 'PasswordException') {
      throw new DocumentParseError('EMPTY_OR_SCANNED_DOCUMENT', t('这份 PDF 已加密，无法读取文字层。请先移除密码保护再上传。'), { cause: error });
    }
    throw new DocumentParseError('UNSUPPORTED_FORMAT', t('无法读取这份 PDF，文件可能已损坏。'), { cause: error });
  }

  const paragraphs = items.items.flatMap((pageItems, pageIndex) => paragraphsOfLines(groupLines(pageItems), pageIndex + 1));
  let images: ParsedImage[] = [];
  try {
    images = pages ? figuresOfPages(pages) : [];
  } catch {
    /* as above */
  }
  // a page that could not be looked at is counted as one to read: it may be a picture of words
  const text = (n: number) => (items.items[n - 1] ?? []).map((t) => t.str).join('');
  const scanned = scannedPagesOf(pages ?? [], text, items.totalPages);

  if (title === fallbackTitle) {
    const h = paragraphs.find((p) => p.headingLevel === 1);
    if (h) title = h.text;
  }
  return { title, kind: 'pdf', pageCount: items.totalPages, paragraphs, images, figuresFound: true, ...(scanned.length ? { scanned } : {}) };
}

function groupLines(pageItems: { str: string; y: number; fontSize: number; hasEOL: boolean }[]): Line[] {
  const lines: Line[] = [];
  let cur: Line | null = null;
  for (const item of pageItems) {
    const str = item.str;
    if (cur && Math.abs(cur.y - item.y) > Math.max(2, item.fontSize * 0.5)) {
      lines.push(cur);
      cur = null;
    }
    if (str.trim()) {
      if (!cur) cur = { text: str, y: item.y, fontSize: item.fontSize };
      else {
        cur.text += str;
        cur.fontSize = Math.max(cur.fontSize, item.fontSize);
      }
    } else if (str && cur) {
      // a space drawn by itself (Chrome does, before the ligature of "fi"): the words around it are two
      cur.text += ' ';
    }
    if (item.hasEOL && cur) {
      lines.push(cur);
      cur = null;
    }
  }
  if (cur) lines.push(cur);
  return lines.map((l) => ({ ...l, text: normalizeSpace(l.text) })).filter((l) => l.text);
}

// ---------------------------------------------------------------------------
// Markdown / plain text
// ---------------------------------------------------------------------------

export function parseMarkdown(text: string, fallbackTitle: string): ParsedDocument {
  const paragraphs: ParsedParagraph[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let block: string[] = [];
  let inFence = false;
  const flush = () => {
    const t = block.join('\n').trim();
    if (t) paragraphs.push({ index: 0, text: t, pageNumber: null });
    block = [];
  };
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      if (inFence) {
        block.push(line);
        flush();
        inFence = false;
      } else {
        flush();
        inFence = true;
        block.push(line);
      }
      continue;
    }
    if (inFence) {
      block.push(line);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flush();
      paragraphs.push({ index: 0, text: heading[2], pageNumber: null, headingLevel: heading[1].length });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    block.push(line);
  }
  flush();
  const h1 = paragraphs.find((p) => p.headingLevel === 1);
  return { title: h1?.text ?? fallbackTitle, kind: 'markdown', pageCount: null, paragraphs, images: [] };
}

// ---------------------------------------------------------------------------
// HTML (web pages, Word via mammoth)
// ---------------------------------------------------------------------------

const BLOCK_SELECTOR = 'h1, h2, h3, h4, h5, h6, p, li, pre, blockquote, figcaption, td, th, dt, dd';
const NOISE_SELECTOR = 'script, style, noscript, nav, header, footer, aside, form, iframe, svg, button';

/** Paragraphs from an HTML fragment: leaf-most block elements in document order. */
export function htmlToParagraphs(root: Element): ParsedParagraph[] {
  const out: ParsedParagraph[] = [];
  for (const el of Array.from(root.querySelectorAll(BLOCK_SELECTOR))) {
    // skip blocks that contain other blocks (their children are emitted on their own)
    if (el.querySelector(BLOCK_SELECTOR)) continue;
    const text = el.tagName === 'PRE' ? (el.textContent ?? '').trim() : normalizeSpace(el.textContent ?? '');
    if (!text) continue;
    const h = /^H([1-6])$/.exec(el.tagName);
    out.push({ index: 0, text, pageNumber: null, ...(h ? { headingLevel: Number(h[1]) } : {}) });
  }
  if (!out.length) {
    const text = normalizeSpace(root.textContent ?? '');
    if (text) out.push({ index: 0, text, pageNumber: null });
  }
  return out;
}

function parseHtml(html: string, url: string | undefined, fallbackTitle: string, kind: 'html' | 'url'): ParsedDocument {
  const dom = new JSDOM(html, { url: url ?? 'https://localhost/' });
  const document = dom.window.document;
  const pageTitle = normalizeSpace(document.title ?? '');

  let paragraphs: ParsedParagraph[] = [];
  let title = '';
  const article = new Readability(document.cloneNode(true) as Document, { charThreshold: 200 }).parse();
  if (article?.content) {
    const frag = new JSDOM(`<body>${article.content}</body>`).window.document.body;
    paragraphs = htmlToParagraphs(frag);
    title = normalizeSpace(article.title ?? '');
  }
  if (!paragraphs.length) {
    const body = document.body;
    if (body) {
      body.querySelectorAll(NOISE_SELECTOR).forEach((el) => el.remove());
      const main = body.querySelector('article, main, [role="main"]') ?? body;
      paragraphs = htmlToParagraphs(main);
    }
  }
  title ||= pageTitle || paragraphs.find((p) => p.headingLevel === 1)?.text || fallbackTitle;
  // Readability usually drops the <h1> that repeats the title; keep the body starting with content.
  return { title, kind, pageCount: null, paragraphs, images: [] };
}

async function parseDocx(data: Buffer, fallbackTitle: string): Promise<ParsedDocument> {
  let html: string;
  try {
    html = (await mammoth.convertToHtml({ buffer: data })).value;
  } catch (error) {
    throw new DocumentParseError('UNSUPPORTED_FORMAT', t('无法读取这份 Word 文档（仅支持 .docx）。'), { cause: error });
  }
  const body = new JSDOM(`<body>${html}</body>`).window.document.body;
  const paragraphs = htmlToParagraphs(body);
  const h1 = paragraphs.find((p) => p.headingLevel === 1);
  return { title: h1?.text ?? fallbackTitle, kind: 'docx', pageCount: null, paragraphs, images: [] };
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

async function fetchHtml(url: string): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new DocumentParseError('FETCH_FAILED', t('网址无效：{url}', { url }));
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new DocumentParseError('FETCH_FAILED', t('只支持 http 和 https 网址。'));
  }
  let res: Response;
  try {
    res = await fetch(parsed, {
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; MaxLec/0.1)', accept: 'text/html,application/xhtml+xml' },
    });
  } catch (error) {
    throw new DocumentParseError('FETCH_FAILED', t('无法打开这个网址：{why}', { why: (error as Error).message }), { cause: error });
  }
  if (!res.ok) throw new DocumentParseError('FETCH_FAILED', t('网页返回 {status}，无法抓取正文。', { status: res.status }));
  const type = res.headers.get('content-type') ?? '';
  if (type && !/html|xml|text\/plain/i.test(type)) {
    throw new DocumentParseError('UNSUPPORTED_FORMAT', t('这个网址不是网页（{type}）。如果是 PDF，请下载后上传。', { type: type.split(';')[0] }));
  }
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_FETCH_BYTES) throw new DocumentParseError('FETCH_FAILED', t('网页太大，无法抓取。'));
  return new TextDecoder().decode(buf);
}
