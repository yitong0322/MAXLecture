// A PDF whose pages are pictures of words (scans): taken in, its pages read in the import's first step, what was read in
// the cards, and the words of a page for the page's words layer.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDocumentProxy } from 'unpdf';
import { afterAll, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { LocalDocumentParser } from '../../src/server/parser/localDocumentParser';
import { readPdfPages } from '../../src/server/parser/pdfFigures';
import { createIngestPipeline, SKELETON_SYSTEM_PROMPT } from '../../src/server/pipeline/ingestPipeline';
import type { IngestSseEvent, ParsedDocument, SourceDocument } from '../../src/shared/types';
import { FakeModelGateway, InMemoryStorageAdapter } from '../helpers';
import { FakePageReader, linesOf } from '../helpers/fakePageReader';
import { makePdf } from '../fixtures/parser/makePdf';

const dir = mkdtempSync(join(tmpdir(), 'maxlec-scans-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A page that is one picture over the whole of it (a scan), with no words of its own. */
const SCAN = 'q 612 0 0 792 0 0 cm BI /W 1 /H 1 /CS /G /BPC 8 ID \x7f EI Q';
const TEXT = ['Gradient descent takes a step against the gradient each time.', 'The step size is called the learning rate.'];

function pdfFile(name: string, pages: string[][], drawing: Record<number, string>): string {
  const file = join(dir, name);
  writeFileSync(file, makePdf(pages, drawing));
  return file;
}

describe('LocalDocumentParser and pages that are pictures', () => {
  it('still refuses a PDF of pictures when pages cannot be read on this computer', async () => {
    const file = pdfFile('scan-only.pdf', [[], []], { 1: SCAN, 2: SCAN });
    for (const parser of [new LocalDocumentParser(), new LocalDocumentParser({ reader: Object.assign(new FakePageReader(), { canRead: false }) })]) {
      const err = await parser.parseFile(file, 'application/pdf').catch((e) => e);
      expect(err.code).toBe('EMPTY_OR_SCANNED_DOCUMENT');
    }
  });

  it('takes a PDF of pictures when pages can be read, with the pages to read', async () => {
    const parser = new LocalDocumentParser({ reader: new FakePageReader() });
    const doc = await parser.parseFile(pdfFile('scan-taken.pdf', [[], []], { 1: SCAN, 2: SCAN }), 'application/pdf');
    expect(doc.paragraphs).toEqual([]);
    expect(doc.scanned).toEqual([{ page: 1, own: [] }, { page: 2, own: [] }]);
  });

  it('marks only the pages that are pictures, and the picture of a page is not a figure on it', async () => {
    const parser = new LocalDocumentParser({ reader: new FakePageReader() });
    const doc = await parser.parseFile(pdfFile('scan-some.pdf', [[], TEXT], { 1: SCAN }), 'application/pdf');
    expect(doc.scanned?.map((s) => s.page)).toEqual([1]);
    expect(new Set(doc.paragraphs.map((p) => p.pageNumber))).toEqual(new Set([2]));
    expect(doc.paragraphs.map((p) => p.text).join(' ')).toContain('learning rate');
    expect(doc.images.filter((i) => i.pageNumber === 1)).toEqual([]);
  });

  it('still refuses blank pages: there is nothing on them to read', async () => {
    const err = await new LocalDocumentParser({ reader: new FakePageReader() }).parseFile(pdfFile('blank.pdf', [[], []], {}), 'application/pdf').catch((e) => e);
    expect(err.code).toBe('EMPTY_OR_SCANNED_DOCUMENT');
  });

  it('takes a scan with a library notice on every page, which is all the text there is', async () => {
    const notice = ['ATTENTION: The Singapore Copyright Act applies to the use of this document. University Library'];
    const doc = await new LocalDocumentParser({ reader: new FakePageReader() }).parseFile(pdfFile('stamped.pdf', [notice, notice, notice], { 1: SCAN, 2: SCAN }), 'application/pdf');
    expect(doc.scanned?.map((s) => [s.page, s.own.length])).toEqual([[1, 1], [2, 1]]); // the third has only the notice
  });

  it('decodes the pictures scanners make, and says which could not be decoded', async () => {
    // one page with a picture over the whole of it, kept in this format
    const pictured = (filter: string, hex: string) => {
      const content = 'q 612 0 0 792 0 0 cm /Im Do Q';
      return new Uint8Array(Buffer.from(`%PDF-1.5
1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj
2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj
3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im 5 0 R >> >> /Contents 4 0 R >>\nendobj
4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj
5 0 obj\n<< /Type /XObject /Subtype /Image /Width 8 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter [/ASCIIHexDecode ${filter} /Length ${hex.length + 1} >>\nstream\n${hex}>\nendstream\nendobj
trailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1'));
    };
    const look = async (data: Uint8Array) => (await readPdfPages(await getDocumentProxy(data)))[0];
    // a black line over a white one, as fax machines write it
    const fax = await look(pictured('/CCITTFaxDecode] /DecodeParms [null << /K -1 /Columns 8 /Rows 2 >>]', '26A288'));
    expect([fax.images.length, fax.unread?.length]).toEqual([1, 0]);
    const broken = await look(pictured('/JPXDecode]', 'DEADBEEF'));
    expect([broken.images.length, broken.unread?.length]).toEqual([0, 1]);
  });

  it('reads the pages, page after page, and puts what was read among the paragraphs', async () => {
    const reader = new FakePageReader({ 1: ['Read on page one.'], 3: new Error('Vision failed') });
    const parser = new LocalDocumentParser({ reader });
    const doc: ParsedDocument = {
      title: 'scan',
      kind: 'pdf',
      pageCount: 3,
      paragraphs: [{ index: 0, text: 'Page two has words of its own.', pageNumber: 2 }],
      images: [],
      scanned: [{ page: 1, own: [] }, { page: 3, own: [], failed: 'an earlier try' }],
    };
    const seen: ParsedDocument[] = [];
    const read = await parser.readScannedPages('/x.pdf', doc, (d) => seen.push(d));
    expect(reader.calls).toEqual([[1, 3]]);
    expect(seen.map((d) => d.scanned!.map((s) => (s.read ? 'read' : s.failed ?? 'waiting')))).toEqual([
      ['read', 'waiting'],
      ['read', 'Vision failed'],
    ]);
    expect(read.paragraphs).toEqual([
      { index: 0, text: 'Read on page one.', pageNumber: 1, recognized: true },
      { index: 1, text: 'Page two has words of its own.', pageNumber: 2 },
    ]);
    // a page read before is not read again
    await parser.readScannedPages('/x.pdf', read, () => {});
    expect(reader.calls).toEqual([[1, 3], [3]]);
  });

  it('does not take what was read again where the page has words of its own', async () => {
    const stamp = linesOf(['Scanned by X'], 0.95, 0.01);
    const reader = new FakePageReader({ 1: [...linesOf(['The body of the page.']), ...stamp] });
    const doc: ParsedDocument = {
      title: 'scan', kind: 'pdf', pageCount: 1, images: [],
      paragraphs: [{ index: 0, text: 'Scanned by X', pageNumber: 1 }],
      scanned: [{ page: 1, own: [{ x: 0.1, y: 0.949, w: 0.8, h: 0.012 }] }],
    };
    const read = await new LocalDocumentParser({ reader }).readScannedPages('/x.pdf', doc, () => {});
    expect(read.paragraphs.map((p) => p.text)).toEqual(['Scanned by X', 'The body of the page.']);
    expect(read.scanned![0].read!.lines.map((l) => l.text)).toEqual(['The body of the page.']);
  });
});

describe('importing a scanned PDF', () => {
  const skeleton = (n: number) => JSON.stringify({ title: 'scan', nodes: [{ title: '全部', paragraphRange: [0, n - 1] }] });
  const card = JSON.stringify({ takeaway: '一句话', key: [], interactiveSuggestion: null });

  async function setup(pages: Record<number, string[] | Error>, scanned = [1, 2]) {
    const storage = new InMemoryStorageAdapter();
    const ws = await storage.createWorkspace({ title: 'scan' });
    const source: SourceDocument = {
      id: 'src_scan', workspaceId: ws.id, kind: 'pdf', title: 'scan', fileName: 'scan.pdf', mimeType: 'application/pdf',
      url: null, storagePath: '/data/sources/scan.pdf', pageCount: 2, createdAt: new Date().toISOString(),
    };
    await storage.saveSourceDocument(source);
    await storage.saveParsedDocument(source.id, { title: 'scan', kind: 'pdf', pageCount: 2, paragraphs: [], images: [], scanned: scanned.map((page) => ({ page, own: [] })) });
    const reader = new FakePageReader(pages);
    const gateway = new FakeModelGateway().respondWith((req) => (req.system?.startsWith(SKELETON_SYSTEM_PROMPT) ? skeleton(2) : card));
    const pipeline = createIngestPipeline({ storage, gateway, parser: new LocalDocumentParser({ reader }) });
    const events: IngestSseEvent[] = [];
    const watchers: Array<(e: IngestSseEvent) => void> = [];
    const run = () => pipeline.runDocumentIngest({ workspaceId: ws.id, sourceId: source.id, onEvent: (e) => (events.push(e), watchers.forEach((w) => w(e))) });
    return { storage, ws, reader, gateway, events, watchers, run };
  }

  it('reads the pages first, telling how far it is, and makes the cards of what was read', async () => {
    const { storage, ws, events, run } = await setup({ 1: ['第一页扫描出来的字。'], 2: ['Words read off page two.'] });
    await run();
    const scans = events.filter((e) => e.type === 'scan_progress');
    expect(scans).toEqual([
      { type: 'scan_progress', sourceId: 'src_scan', done: 0, total: 2, failed: [] },
      { type: 'scan_progress', sourceId: 'src_scan', done: 1, total: 2, failed: [] },
      { type: 'scan_progress', sourceId: 'src_scan', done: 2, total: 2, failed: [] },
    ]);
    expect(events.findIndex((e) => e.type === 'parse_done')).toBe(3);
    expect(events[3]).toMatchObject({ type: 'parse_done', paragraphCount: 2 });
    const box = (await storage.getWorkspaceSnapshot(ws.id))!.boxes.find((b) => b.type === 'fold')!;
    expect(box.type === 'fold' && box.payload.paragraphs.map((p) => [p.pageNumber, p.text])).toEqual([
      [1, '第一页扫描出来的字。'],
      [2, 'Words read off page two.'],
    ]);
    const saved = (await storage.getParsedDocument('src_scan'))!;
    expect(saved.scanned!.every((s) => s.read)).toBe(true);
    expect(saved.paragraphs.map((p) => p.recognized)).toEqual([true, true]);
  });

  it('says all pages are read once what was read is kept, so that pages shown meanwhile find their words', async () => {
    const { storage, watchers, run } = await setup({ 1: ['第一页扫描出来的字。'], 2: ['Words read off page two.'] });
    let keptWhenOver: Promise<ParsedDocument | null> | undefined;
    watchers.push((e) => {
      if (e.type === 'scan_progress' && e.done === e.total) keptWhenOver = storage.getParsedDocument('src_scan');
    });
    await run();
    expect((await keptWhenOver)?.scanned?.map((s) => !!s.read)).toEqual([true, true]);
  });

  it('goes on when a page cannot be read, and says which', async () => {
    const { events, run } = await setup({ 1: ['第一页扫描出来的字，够长才算有字。'], 2: new Error('Vision failed') });
    await run();
    expect(events.filter((e) => e.type === 'scan_progress').at(-1)).toEqual({ type: 'scan_progress', sourceId: 'src_scan', done: 2, total: 2, failed: [2] });
    expect(events.at(-1)).toMatchObject({ type: 'done' });
  });

  it('says the document has no words when none could be read', async () => {
    const { run } = await setup({ 1: new Error('Vision failed'), 2: [] });
    await expect(run()).rejects.toMatchObject({ code: 'EMPTY_OR_SCANNED_DOCUMENT' });
  });

  it('does not read the pages again when the import runs again', async () => {
    const { reader, events, run } = await setup({ 1: ['第一页扫描出来的字。'], 2: ['Words read off page two.'] });
    await run();
    events.length = 0;
    await run();
    expect(reader.calls).toEqual([[1, 2]]);
    expect(events.some((e) => e.type === 'scan_progress')).toBe(false);
    expect(events.find((e) => e.type === 'parse_done')).toMatchObject({ paragraphCount: 2 });
  });
});

describe('the words read on a page', () => {
  it('are given for the page words layer, and none for a page not read', async () => {
    const storage = new InMemoryStorageAdapter();
    const ws = await storage.createWorkspace({ title: 'scan' });
    await storage.saveSourceDocument({
      id: 'src_w', workspaceId: ws.id, kind: 'pdf', title: 'scan', fileName: 'scan.pdf', mimeType: 'application/pdf',
      url: null, storagePath: null, pageCount: 2, createdAt: new Date().toISOString(),
    });
    const lines = linesOf(['Read off page one.']);
    await storage.saveParsedDocument('src_w', {
      title: 'scan', kind: 'pdf', pageCount: 2, images: [],
      paragraphs: [{ index: 0, text: 'Read off page one.', pageNumber: 1, recognized: true }],
      scanned: [{ page: 1, own: [], read: { size: { w: 600, h: 800 }, lines } }, { page: 2, own: [], failed: 'Vision failed' }],
    });
    const app = buildServer({ storage, dataDir: dir });
    const one = await app.inject({ method: 'GET', url: '/api/sources/src_w/words/1' });
    expect(one.statusCode).toBe(200);
    expect(one.json()).toEqual({ lines });
    expect((await app.inject({ method: 'GET', url: '/api/sources/src_w/words/2' })).json()).toEqual({ lines: [] });
    expect((await app.inject({ method: 'GET', url: '/api/sources/nope/words/1' })).statusCode).toBe(404);
    await app.close();
  });
});
