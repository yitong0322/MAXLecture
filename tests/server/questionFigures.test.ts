// The figures of a paper go to the question they stand by; those on no question's page go nowhere.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { LocalDocumentParser } from '../../src/server/parser/localDocumentParser';
import { assignQuestionFigures } from '../../src/server/pipeline/questionFigures';
import { createBox } from '../../src/shared/factories';
import type { FoldBox, ParsedImage, PlacedWords, SourceDocument } from '../../src/shared/types';
import { makePdf } from '../fixtures/parser/makePdf';
import { InMemoryStorageAdapter } from '../helpers';

const fig = (pageNumber: number, y = 0.3, h = 0.2): ParsedImage => ({ pageNumber, crop: { x: 0.2, y, w: 0.6, h }, size: { w: 300, h: 150 } });
const para = (pageNumber: number, text: string) => ({ sourceParagraphIndex: 0, pageNumber, text });
const at = (y: number, text: string): PlacedWords => ({ text, x: 0.1, y, w: 0.8, h: 0.02 });

describe('which question a figure goes to', () => {
  const one = [para(2, '1. Find the voltage in Figure 1.')];
  const two = [para(2, '2. A much longer question that has most of the words on this page, about the current in the circuit.')];

  it('is none for a cover, and for what is behind the last question', () => {
    expect(assignQuestionFigures([fig(1), fig(2), fig(3), fig(9)], [one])).toEqual([[fig(2)]]);
  });

  it('is the one whose words stand above it, not the one with most of the page', () => {
    const words = new Map([[2, [at(0.1, '1. Find the voltage'), at(0.13, 'in Figure 1.'), at(0.6, two[0].text)]]]);
    expect(assignQuestionFigures([fig(2), fig(2, 0.7)], [one, two], words)).toEqual([[fig(2)], [fig(2, 0.7)]]);
  });

  it('is the one above although the labels in it are among the words of the next', () => {
    const next = [para(2, '10 V R1 Figure 1'), para(2, two[0].text)];
    const words = new Map([[2, [at(0.1, one[0].text), at(0.35, '10 V R1'), at(0.45, 'Figure 1'), at(0.6, two[0].text)]]]);
    expect(assignQuestionFigures([fig(2)], [one, next], words)).toEqual([[fig(2)], []]);
  });

  it('is the one whose sentences are in it, when a part of the page was cut out with its words', () => {
    const words = new Map([[2, [at(0.1, one[0].text), at(0.35, two[0].text)]]]);
    expect(assignQuestionFigures([fig(2)], [one, two], words)).toEqual([[], [fig(2)]]);
  });

  it('is the one with most of the page when nothing says where the words stand', () => {
    expect(assignQuestionFigures([fig(2)], [one, two])).toEqual([[], [fig(2)]]);
  });

  it('is the question before it for a page of its own among the questions, and the one that names it for a page behind them', () => {
    const last = [para(5, '3. Use the Bode plot in Figure Q3(a).')];
    const words = new Map([[6, [at(0.6, 'Figure Q3 (a)')]], [7, [at(0.6, 'Figure 8')]]]);
    expect(assignQuestionFigures([fig(3), fig(6), fig(7)], [one, last], words)).toEqual([[fig(3)], [fig(6)]]);
  });
});

describe('a paper imported when its figures went by the rule for lectures', () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'maxlec-papers-')); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('has them moved once when it is opened, with all else in its cards as it was', async () => {
    const storage = new InMemoryStorageAdapter();
    const ws = await storage.createWorkspace({ title: 'Paper' });
    const [first, second] = ['1. Find the voltage of the source.', '2. Explain at length what happens to the current when the switch is closed.'];
    const path = join(dir, 'paper.pdf');
    writeFileSync(path, makePdf([[first, second], ['Appendix with formulas']]));
    const words = (await new LocalDocumentParser().wordsOn(path, 'application/pdf', [1])).get(1)!;
    expect(words.map((w) => w.text)).toEqual([first, second]);
    // between the two lines
    const [a, b] = words.map((w) => w.y + w.h / 2);
    const between: ParsedImage = { pageNumber: 1, crop: { x: 0.1, y: a + (b - a) * 0.4, w: 0.8, h: (b - a) * 0.2 }, size: { w: 300, h: 10 } };
    const appendix = fig(2);
    const source: SourceDocument = { id: 'src_paper', workspaceId: ws.id, kind: 'pdf', title: 'Paper', fileName: 'paper.pdf', mimeType: 'application/pdf', url: null, storagePath: path, pageCount: 2, createdAt: new Date().toISOString() };
    await storage.saveSourceDocument(source);
    await storage.saveParsedDocument(source.id, { title: 'Paper', kind: 'pdf', pageCount: 2, paragraphs: [first, second].map((text, index) => ({ index, text, pageNumber: 1 })), images: [between, appendix], figuresFound: true });
    const card = (number: string, text: string, figures?: ParsedImage[]) =>
      createBox({ type: 'fold', workspaceId: ws.id, payload: { title: `Q${number}`, sourceId: source.id, status: 'ready', userEdited: true, levels: { takeaway: 'mine', key: [] }, paragraphs: [para(1, text)], question: { year: '2024', exam: 'Final', number }, ...(figures ? { figures } : {}) } });
    const boxes = [card('1', first), card('2', second, [between, appendix])];
    await storage.saveWorkspaceSnapshot({ ...(await storage.getWorkspaceSnapshot(ws.id))!, boxes });
    const app = buildServer({ storage, parser: new LocalDocumentParser(), dataDir: dir });
    const open = async (): Promise<FoldBox[]> => (await app.inject({ method: 'GET', url: `/api/workspaces/${ws.id}` })).json().snapshot.boxes;
    const opened = await open();
    expect(opened.map((c) => c.payload.figures)).toEqual([[between], undefined]);
    const rest = (all: FoldBox[]) => all.map(({ payload: { figures: _, ...payload } }) => payload);
    expect(rest(opened)).toEqual(rest(boxes as FoldBox[]));
    expect((await storage.getParsedDocument(source.id))!.figuresPlaced).toBe(true);
    expect((await open()).map((c) => c.payload.figures)).toEqual([[between], undefined]);
    await app.close();
  });
});
