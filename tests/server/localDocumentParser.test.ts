import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DocumentParseError, LocalDocumentParser } from '../../src/server/parser/localDocumentParser';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import { buildServer } from '../../src/server/index';
import { makePdf } from '../fixtures/parser/makePdf';

const fixtures = resolve(__dirname, '../fixtures/parser');
let dir: string;
const parser = new LocalDocumentParser();

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'maxlec-parser-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function writePdf(name: string, pages: string[][]): string {
  const p = join(dir, name);
  writeFileSync(p, makePdf(pages));
  return p;
}

describe('LocalDocumentParser', () => {
  it('extracts PDF paragraphs with the page each one came from', async () => {
    const file = writePdf('two-pages.pdf', [
      ['Chapter 3 Constrained Optimization', '', 'We minimize f(x) subject to g(x) = 0.', 'The feasible set is a surface.'],
      ['Lagrange multipliers introduce lambda.', '', 'At the optimum grad f is parallel to grad g.'],
    ]);
    const doc = await parser.parseFile(file, 'application/pdf');
    expect(doc.kind).toBe('pdf');
    expect(doc.pageCount).toBe(2);
    expect(doc.paragraphs.length).toBeGreaterThanOrEqual(2);
    for (const p of doc.paragraphs) {
      expect([1, 2]).toContain(p.pageNumber);
      expect(p.text.trim().length).toBeGreaterThan(0);
    }
    expect(doc.paragraphs.map((p) => p.index)).toEqual(doc.paragraphs.map((_, i) => i));
    const page2 = doc.paragraphs.filter((p) => p.pageNumber === 2).map((p) => p.text).join(' ');
    expect(page2).toContain('Lagrange multipliers');
    expect(page2).not.toContain('Chapter 3');
    expect(doc.paragraphs.find((p) => p.text.includes('Chapter 3'))!.pageNumber).toBe(1);
  });

  it('splits heading / paragraph blocks separated by blank lines even on short pages', async () => {
    const file = writePdf('blocks.pdf', [['3. Gradient descent', '', 'First paragraph line one.', 'line two.', '', 'Second paragraph line one.', 'line two.']]);
    const doc = await parser.parseFile(file, 'application/pdf');
    expect(doc.paragraphs.map((p) => p.text)).toEqual([
      '3. Gradient descent',
      'First paragraph line one. line two.',
      'Second paragraph line one. line two.',
    ]);
  });

  it('keeps a space the PDF draws by itself, as Chrome does before the ligature of 「fi」', async () => {
    // Chrome prints "Gaussian filter" as three pieces: "Gaussian", " ", "fi" + "lter"
    // each piece where the one before it ends (Helvetica: a space is 0.278 of the size, "fi" 0.5; a word is wider)
    const advance: Record<string, number> = { ' ': 0.278, fi: 0.5 };
    const pieces = (y: number, size: number, words: string[]) =>
      `BT /F1 ${size} Tf 72 ${y} Td ${words.map((w, i) => `${i ? `${size * (advance[words[i - 1]] ?? 0.6 * words[i - 1].length)} 0 Td ` : ''}(${w}) Tj`).join(' ')} ET\n`;
    const file = join(dir, 'chrome.pdf');
    writeFileSync(file, makePdf([[]], { 1: pieces(700, 24, ['Gaussian', ' ', 'fi', 'lter']) + pieces(660, 12, ['The Gaussian', ' ', 'fi', 'lter weighs nearby pixels more.']) }));
    const doc = await parser.parseFile(file, 'application/pdf');
    expect(doc.paragraphs.map((p) => p.text)).toEqual(['Gaussian filter', 'The Gaussian filter weighs nearby pixels more.']);
  });

  it('rejects a PDF with no text layer (blank or scanned) with EMPTY_OR_SCANNED_DOCUMENT', async () => {
    const file = writePdf('blank.pdf', [[], [], []]);
    const err = await parser.parseFile(file, 'application/pdf').catch((e) => e);
    expect(err).toBeInstanceOf(DocumentParseError);
    expect(err.code).toBe('EMPTY_OR_SCANNED_DOCUMENT');
    expect(err.message).toMatch(/文字层|text layer/);
  });

  it('rejects a corrupt PDF without crashing', async () => {
    const file = join(dir, 'corrupt.pdf');
    writeFileSync(file, 'not a pdf at all');
    const err = await parser.parseFile(file, 'application/pdf').catch((e) => e);
    expect(err).toBeInstanceOf(DocumentParseError);
    expect(['EMPTY_OR_SCANNED_DOCUMENT', 'UNSUPPORTED_FORMAT']).toContain(err.code);
  });

  it('parses Markdown into headings and paragraphs, keeping formulas verbatim', async () => {
    const doc = await parser.parseFile(join(fixtures, 'notes.md'), 'text/markdown');
    expect(doc.kind).toBe('markdown');
    expect(doc.title).toBe('第 3 章 约束优化');
    expect(doc.paragraphs[0]).toMatchObject({ text: '第 3 章 约束优化', headingLevel: 1, pageNumber: null });
    expect(doc.paragraphs.some((p) => p.text === '拉格朗日乘子法' && p.headingLevel === 2)).toBe(true);
    expect(doc.paragraphs.some((p) => p.text.includes('$\\nabla L(\\theta)=0$'))).toBe(true);
  });

  it('keeps only the article body of a web page (no nav, sidebar or footer)', async () => {
    const html = readFileSync(join(fixtures, 'article.html'), 'utf8');
    const doc = await parser.parseUrl('https://example.com/lagrange', html);
    const all = doc.paragraphs.map((p) => p.text).join('\n');
    expect(doc.title).toBe('Lagrange Multipliers Explained');
    expect(all).toContain('The geometric picture');
    expect(all).toContain('grad f = lambda grad g');
    expect(all).not.toMatch(/Login|newsletter|Copyright|Ten tricks/);
    expect(doc.paragraphs.find((p) => p.text === 'A worked example')?.headingLevel).toBe(2);
  });

  it('reports FETCH_FAILED when the page cannot be fetched', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('nope', { status: 404 }));
    const err = await parser.parseUrl('https://example.com/missing').catch((e) => e);
    expect(err.code).toBe('FETCH_FAILED');
    fetchMock.mockRestore();
  });

  it('rejects unknown formats with UNSUPPORTED_FORMAT', async () => {
    const file = join(dir, 'a.bin');
    writeFileSync(file, Buffer.from([0, 1, 2]));
    const err = await parser.parseFile(file, 'application/octet-stream').catch((e) => e);
    expect(err.code).toBe('UNSUPPORTED_FORMAT');
  });
});

describe('source routes', () => {
  it('uploads a PDF, stores and caches the parse, streams the original back', async () => {
    const storage = new SqliteStorageAdapter({ filename: join(dir, 'routes.db'), sourcesDir: join(dir, 'data', 'sources') });
    const app = buildServer({ storage, parser, dataDir: join(dir, 'data') });
    const ws = (await app.inject({ method: 'POST', url: '/api/workspaces', payload: { title: 'w' } })).json().workspace;

    const pdf = makePdf([['Page one text here.'], ['Page two text here.']]);
    const boundary = '----maxlec';
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="lecture 1.pdf"\r\nContent-Type: application/pdf\r\n\r\n`),
      pdf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${ws.id}/sources/upload`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(res.statusCode).toBe(201);
    const { source, paragraphCount, pageCount } = res.json();
    expect(source).toMatchObject({ kind: 'pdf', title: 'lecture 1', fileName: 'lecture 1.pdf', mimeType: 'application/pdf', pageCount: 2 });
    expect(paragraphCount).toBe(2);
    expect(pageCount).toBe(2);
    expect((await storage.getParsedDocument(source.id))!.paragraphs[1].pageNumber).toBe(2);
    expect((await storage.getWorkspaceSnapshot(ws.id))!.sources.map((s) => s.id)).toEqual([source.id]);

    const raw = await app.inject({ method: 'GET', url: `/api/sources/${source.id}/raw` });
    expect(raw.statusCode).toBe(200);
    expect(raw.headers['content-type']).toContain('application/pdf');
    expect(raw.rawPayload.equals(pdf)).toBe(true);

    // blank PDF → 422 with the structured code
    const blank = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="scan.pdf"\r\nContent-Type: application/pdf\r\n\r\n`),
      makePdf([[], []]),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const bad = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${ws.id}/sources/upload`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: blank,
    });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.code).toBe('EMPTY_OR_SCANNED_DOCUMENT');
    expect((await storage.getWorkspaceSnapshot(ws.id))!.sources).toHaveLength(1);

    // URL source with pasted HTML
    const html = readFileSync(join(fixtures, 'article.html'), 'utf8');
    const urlRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${ws.id}/sources/url`,
      payload: { url: 'https://example.com/lagrange', html },
    });
    expect(urlRes.statusCode).toBe(201);
    expect(urlRes.json().source).toMatchObject({ kind: 'url', url: 'https://example.com/lagrange', title: 'Lagrange Multipliers Explained' });

    expect((await app.inject({ method: 'GET', url: '/api/sources/nope/raw' })).statusCode).toBe(404);
    await app.close();
    storage.close();
  });
});
