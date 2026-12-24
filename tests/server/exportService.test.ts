// The offline web page and the PDF: the three views of one lecture from one list of sections.
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { buildOfflineHtml, buildPrintHtml, generateWorkspacePdf } from '../../src/server/export/exportService';
import { createBox } from '../../src/shared/factories';
import type { ExportOptions, FoldBox, WorkspaceSnapshot } from '../../src/shared/types';
import { InMemoryStorageAdapter, makeSampleSnapshot, SAMPLE_IDS, SAMPLE_WS_ID } from '../helpers';

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const LOCAL_IMAGE = '/Users/someone/Documents/MaxLec/data/sources/ws_sample/page-4.png';

const options = (over: Partial<ExportOptions> = {}): ExportOptions => ({ format: 'html', view: 'read', level: 'full', ...over });

function sampleWithImage(): WorkspaceSnapshot {
  const snap = makeSampleSnapshot();
  const src = snap.boxes.find((b) => b.id === SAMPLE_IDS.sourceBox);
  if (src?.type === 'source') src.payload.imageUrl = LOCAL_IMAGE;
  return snap;
}

const resolver = async (p: string) => (p === LOCAL_IMAGE ? PNG_B64 : null);
const dom = (html: string) => new JSDOM(html).window.document;
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

/** Every remote reference that would load a script, stylesheet or font. */
function remoteAssetRefs(html: string): string[] {
  const patterns = [
    /<script\b[^>]*\bsrc\s*=\s*["']?\s*(?:https?:)?\/\//gi,
    /<link\b[^>]*\bhref\s*=\s*["']?\s*(?:https?:)?\/\//gi,
    /@import\s+(?:url\()?\s*["']?\s*(?:https?:)?\/\//gi,
    /url\(\s*["']?\s*(?:https?:)?\/\//gi,
  ];
  return patterns.flatMap((re) => html.match(re) ?? []);
}

describe('the offline web page', () => {
  it('is one file with everything in it', async () => {
    const html = await buildOfflineHtml(sampleWithImage(), options(), resolver);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html.trimEnd().endsWith('</html>')).toBe(true);
    expect(html).toContain('--sk-page:');
    expect(html).not.toMatch(/url\(fonts\//);
    expect(html).toContain('data:font/woff2;base64,');
    expect(html).toContain('class="katex"');
    expect(html).toContain(`data:image/png;base64,${PNG_B64}`);
    expect(remoteAssetRefs(html)).toEqual([]);
  });

  it('has the three views and the three amounts of text, and opens as it was exported', async () => {
    const page = dom(await buildOfflineHtml(makeSampleSnapshot(), options({ view: 'nested', level: 'takeaway' }), resolver));
    expect([page.body.dataset.view, page.body.dataset.level]).toEqual(['nested', 'takeaway']);
    const names = (key: string) => [...page.querySelectorAll(`[data-set-${key}]`)].map((b) => [b.getAttribute(`data-set-${key}`), b.textContent, b.getAttribute('aria-pressed')]);
    expect(names('view')).toEqual([['read', '通读', 'false'], ['nested', '嵌套框', 'true'], ['tree', '树状图', 'false']]);
    expect(names('level')).toEqual([['full', 'Full', 'false'], ['takeaway', 'Takeaway', 'true'], ['topic', 'Topic', 'false']]);
  });

  it('holds the lecture in its own order: sections in sections, cards with their pages, the original and what was added', async () => {
    const page = dom(await buildOfflineHtml(makeSampleSnapshot(), options(), resolver));
    expect([...page.querySelectorAll('main .mx-sec > .mx-name, main .mx-title')].map((e) => e.firstChild!.textContent)).toEqual(['约束优化', '拉格朗日乘子法', '拉格朗日乘子法', '几何直觉', 'KKT 条件']); // a section by name, then its card; one without others is its card
    const card = page.getElementById(`card-${SAMPLE_IDS.foldA}`)!;
    expect(card.querySelector('.mx-pages')!.textContent).toBe('P.3–4');
    expect(card.querySelector('.mx-take')!.textContent).toContain('在约束面上，最优点处');
    expect(card.querySelectorAll('.mx-key > li')).toHaveLength(2);
    expect([...card.querySelectorAll('.mx-original .mx-page')].map((e) => e.textContent)).toEqual(['P.3', 'P.4']);
    expect([...card.querySelectorAll('.mx-extra')].map((e) => e.getAttribute('data-box-id'))).toEqual([SAMPLE_IDS.sourceBox, SAMPLE_IDS.qa, SAMPLE_IDS.interactive, SAMPLE_IDS.annotation]);
    expect([...page.querySelectorAll('nav.mx-tree a')].map((a) => a.getAttribute('href'))).toEqual([`#sec-${SAMPLE_IDS.chapter}`, `#sec-${SAMPLE_IDS.topicA}`, `#sec-${SAMPLE_IDS.subtopicA1}`, `#card-${SAMPLE_IDS.foldB}`]);
  });

  it('marks in the original what is highlighted, noted and asked about', async () => {
    const page = dom(await buildOfflineHtml(makeSampleSnapshot(), options(), resolver));
    const card = page.getElementById(`card-${SAMPLE_IDS.foldA}`)!;
    expect([...card.querySelectorAll('.mx-original mark')].map((e) => [e.textContent, e.className])).toEqual([['最小化 f(x)', 'mx-hl mx-c-green'], ['拉格朗日乘子法', 'mx-hl mx-c-yellow'], ['引入新变量 λ', 'mx-asked']]);
    // the other views do not have the original: there the card says what is highlighted, and a block which words it is about
    expect([...card.querySelectorAll('.mx-marks > li')].map((e) => [e.textContent, e.className])).toEqual([['P.3最小化 f(x)', 'mx-in-text']]);
    const annotation = card.querySelector(`.mx-extra[data-box-id="${SAMPLE_IDS.annotation}"]`)!;
    expect([annotation.querySelector('.mx-kind')!.textContent, annotation.querySelector('blockquote')!.textContent, annotation.querySelector('.mx-md')!.textContent!.trim()]).toEqual(['批注P.4', '拉格朗日乘子法', '考试重点']);
    expect(card.querySelector(`.mx-extra[data-box-id="${SAMPLE_IDS.qa}"] blockquote`)!.textContent).toBe('引入新变量 λ');
  });

  it('draws a line under words where they are underlined, in the original and in the list of the card', async () => {
    const snap = makeSampleSnapshot();
    const marked = snap.boxes.find((b) => b.id === SAMPLE_IDS.highlight)!;
    if (marked.type === 'highlight') marked.payload.style = 'underline';
    const card = dom(await buildOfflineHtml(snap, options(), resolver)).getElementById(`card-${SAMPLE_IDS.foldA}`)!;
    expect(card.querySelector('.mx-original mark')!.className).toBe('mx-ul mx-c-green');
    expect(card.querySelector('.mx-marks > li mark')!.className).toBe('mx-ul mx-c-green');
  });

  it('lists marks in what a card says under it', async () => {
    const snap = makeSampleSnapshot();
    const quote = { text: '最优点', boxId: SAMPLE_IDS.foldA, ranges: [{ paragraphIndex: 0, start: 5, end: 8 }], written: true as const };
    snap.boxes.push(createBox({ type: 'highlight', workspaceId: snap.workspace.id, id: 'said', payload: { quote, color: 'blue' } }));
    const card = dom(await buildOfflineHtml(snap, options(), resolver)).getElementById(`card-${SAMPLE_IDS.foldA}`)!;
    expect([...card.querySelectorAll('.mx-marks > li')].map((e) => [e.textContent, e.className])).toEqual([['最优点', ''], ['P.3最小化 f(x)', 'mx-in-text']]);
    expect([...card.querySelectorAll('.mx-original mark')].map((e) => e.textContent)).not.toContain('最优点');
  });

  it('keeps a highlight whose words are not in the text of a card, or that no card is about', async () => {
    const snap = makeSampleSnapshot();
    const highlight = (text: string, sourceId: string) => createBox({ type: 'highlight', workspaceId: snap.workspace.id, payload: { quote: { text, sourceId, page: 4, rects: [] }, color: 'pink' } });
    snap.boxes.push(highlight('图里的字', SAMPLE_IDS.source), highlight('没有卡片讲的文件', 'another'));
    const page = dom(await buildOfflineHtml(snap, options(), resolver));
    expect([...page.querySelectorAll(`#card-${SAMPLE_IDS.foldA} .mx-marks > li:not(.mx-in-text)`)].map((e) => e.textContent)).toEqual(['P.4图里的字']);
    expect([...page.querySelectorAll('main > .mx-parts > .mx-extra')].map((e) => e.textContent)).toEqual(['高亮P.4没有卡片讲的文件']);
  });

  it('what was made for a page says which', async () => {
    const snap = makeSampleSnapshot();
    const note = snap.boxes.find((b) => b.id === SAMPLE_IDS.note)!;
    if (note.type !== 'fold') Object.assign(note, { homeId: null, page: { sourceId: SAMPLE_IDS.source, page: 4, y: 0.5 } });
    const page = dom(await buildOfflineHtml(snap, options(), resolver));
    const kind = (id: string) => page.querySelector(`.mx-extra[data-box-id="${id}"] .mx-kind`)!.textContent;
    expect(kind(SAMPLE_IDS.note)).toBe('我的笔记P.4');
    expect(kind(SAMPLE_IDS.qa)).toBe('追问P.4'); // its words are there
    expect(kind(SAMPLE_IDS.interactive)).toBe('互动图解');
  });

  it('names on both cards what links them', async () => {
    const page = dom(await buildOfflineHtml(makeSampleSnapshot(), options(), resolver));
    const links = (id: string) => [...page.querySelectorAll(`#card-${id} .mx-link`)].map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links(SAMPLE_IDS.foldA)).toEqual([['推导 → KKT 条件', `#card-${SAMPLE_IDS.foldB}`]]);
    expect(links(SAMPLE_IDS.foldB)).toEqual([['推导 ← 拉格朗日乘子法', `#card-${SAMPLE_IDS.foldA}`]]);
  });

  it('keeps an interactive figure in its sandbox, and a video as a link with its times', async () => {
    const html = await buildOfflineHtml(makeSampleSnapshot(), options(), resolver);
    expect(html).toContain('<iframe sandbox="allow-scripts" srcdoc="');
    expect(html).not.toContain('allow-same-origin');
    expect(html).toContain('&lt;input type=&quot;range&quot;');
    expect(html).not.toContain('player.bilibili.com');
    expect(html).toContain('02:15');
    expect(html).toContain('核心定理推导');
  });

  it('text cannot close a script, and no path on this computer or model setting gets out', async () => {
    const snap = sampleWithImage();
    const attack = '</script><script>window.pwned=1</script>';
    const note = snap.boxes.find((b) => b.id === SAMPLE_IDS.note);
    if (note?.type === 'note') note.payload.markdownContent = `看这段代码 ${attack} 结束`;
    const fold = snap.boxes.find((b) => b.id === SAMPLE_IDS.foldA) as FoldBox;
    fold.payload.title = `拉格朗日 ${attack}`;
    fold.payload.paragraphs[0].text += ' 原文存于 /Users/someone/Documents/课件/chapter3.pdf 。';
    snap.treeNodes[1].title = attack;
    snap.sources[0].storagePath = '/Users/someone/Documents/MaxLec/data/sources/ws_sample/src_pdf.pdf';
    (snap as unknown as Record<string, unknown>).modelSettings = { providers: { anthropic: { apiKey: 'sk-ant-secret-1234' } } };

    const html = await buildOfflineHtml(snap, options(), resolver);
    expect(html).not.toContain('<script>window.pwned');
    expect(count(html, /<script\b/gi)).toBe(1);
    expect(count(html, /<\/script>/gi)).toBe(1);
    expect(dom(html).getElementById(`card-${SAMPLE_IDS.foldA}`)!.querySelector('.mx-title')!.textContent).toContain(attack);
    expect(html).not.toContain('/Users/');
    expect(html).not.toContain('storagePath');
    expect(html).not.toContain('sk-ant-secret');
  });

  it('can hold only some of the cards', async () => {
    const page = dom(await buildOfflineHtml(makeSampleSnapshot(), options({ cardIds: [SAMPLE_IDS.foldB] }), resolver));
    expect([...page.querySelectorAll('[id^="card-"]')].map((e) => e.id)).toEqual([`card-${SAMPLE_IDS.foldB}`]);
    expect([...page.querySelectorAll('.mx-extra')].map((e) => e.getAttribute('data-box-id'))).toEqual([SAMPLE_IDS.note, SAMPLE_IDS.link]);
    expect(page.querySelectorAll('.mx-link')).toHaveLength(0); // the other end is not in the file
    expect(page.body.textContent).not.toContain('几何直觉');
  });

  it('leaves out the kinds a filter hides, from the cards it keeps too', async () => {
    const page = dom(await buildOfflineHtml(makeSampleSnapshot(), options({ cardIds: [SAMPLE_IDS.foldB], hidden: ['note'] }), resolver));
    expect([...page.querySelectorAll('.mx-extra')].map((e) => e.getAttribute('data-box-id'))).toEqual([SAMPLE_IDS.link]);
  });

  it('says so when there is nothing in it', async () => {
    const empty = { ...makeSampleSnapshot(), treeNodes: [], boxes: [], edges: [] };
    expect(dom(await buildOfflineHtml(empty, options(), resolver)).querySelector('main')!.textContent).toContain('没有内容');
  });
});

describe('the PDF', () => {
  it('is the view as it was exported: 通读 on A4, the others on a wide page; no scripts, no frames', async () => {
    const read = await buildPrintHtml(sampleWithImage(), options({ format: 'pdf' }), resolver);
    expect(read).toMatch(/@page\s*\{\s*size:\s*A4;/);
    expect(read).toContain('break-inside: avoid');
    expect(read).not.toMatch(/<script\b|<iframe\b/i);
    expect(read).not.toContain('/Users/');
    expect(remoteAssetRefs(read)).toEqual([]);
    expect(dom(read).querySelector('nav, .mx-bar')).toBeNull();

    const nested = await buildPrintHtml(makeSampleSnapshot(), options({ format: 'pdf', view: 'nested', level: 'topic' }), resolver);
    expect(nested).toMatch(/@page\s*\{\s*size:\s*A3 landscape;/);
    expect([dom(nested).body.dataset.view, dom(nested).body.dataset.level]).toEqual(['nested', 'topic']);
  });

  it('falls back to the print page when there is no browser to print with', async () => {
    const html = '<!doctype html><html><body>讲义</body></html>';
    expect(await generateWorkspacePdf(html, { browserPath: null })).toEqual({ printHtmlFallback: html });
  });
});

describe('export routes', () => {
  const post = async (path: string, payload: object) => {
    const app = buildServer({ storage: new InMemoryStorageAdapter([makeSampleSnapshot()]) });
    const res = await app.inject({ method: 'POST', url: `/api/workspaces/${path}`, payload });
    await app.close();
    return res;
  };

  it('the web page is a download named after the document', async () => {
    const res = await post(`${SAMPLE_WS_ID}/export/html`, { view: 'tree', level: 'topic' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/html/);
    expect(String(res.headers['content-disposition'])).toMatch(/^attachment; filename="MAXLecture-export\.html"; filename\*=UTF-8''/);
    expect(res.body).toMatch(/<body data-view="tree" data-level="topic">/);
  });

  it('refuses a view there is not, and a document there is not', async () => {
    expect((await post(`${SAMPLE_WS_ID}/export/html`, { view: 'canvas', level: 'full' })).statusCode).toBe(400);
    expect((await post('ws_missing/export/html', { view: 'read', level: 'full' })).statusCode).toBe(404);
  });

  it('the PDF route gives the print page when no browser is available', async () => {
    const prev = process.env.CHROME_PATH;
    process.env.CHROME_PATH = 'none';
    try {
      const res = await post(`${SAMPLE_WS_ID}/export/pdf`, { view: 'read', level: 'full' });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { printHtmlFallback: string }).printHtmlFallback).toMatch(/@page\s*\{\s*size:\s*A4/);
    } finally {
      if (prev === undefined) delete process.env.CHROME_PATH;
      else process.env.CHROME_PATH = prev;
    }
  });
});
