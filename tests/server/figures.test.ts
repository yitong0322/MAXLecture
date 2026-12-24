// Figures in the original: found when a file is read, given to the card about their page, shown without importing again.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getResolvedPDFJS } from 'unpdf';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildServer } from '../../src/server/index';
import { LocalDocumentParser } from '../../src/server/parser/localDocumentParser';
import { figuresOfPages, findPdfFigures } from '../../src/server/parser/pdfFigures';
import { assignFigures } from '../../src/server/pipeline/figures';
import { createBox } from '../../src/shared/factories';
import { FoldBoxPayloadSchema } from '../../src/shared/schemas';
import type { ParsedImage, SourceDocument } from '../../src/shared/types';
import { InMemoryStorageAdapter } from '../helpers';
import { makePdf } from '../fixtures/parser/makePdf';
import { png } from '../fixtures/parser/makePng';
import { box, formula, group, line, makePptx, picture, placeholder, table, textBox, TINY_PNG } from '../fixtures/parser/makePptx';
import { PptxDeck } from '../../src/server/parser/pptx';

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'maxlec-figures-')); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const save = (name: string, data: Buffer) => { const p = join(dir, name); writeFileSync(p, data); return p; };

// an inline image 2x1, black and white; and one of a single grey
const inline = (x: number, y: number, w: number, h: number, hex = '00FF') =>
  `q ${w} 0 0 ${h} ${x} ${y} cm BI /W 2 /H 1 /CS /G /BPC 8 /F /AHx ID ${hex}> EI Q\n`;
const LINES = ['A page with enough words on it to be read as a lecture slide.'];
const full: ParsedImage['crop'] = { x: 0, y: 0, w: 1, h: 1 };
const fig = (pageNumber: number): ParsedImage => ({ pageNumber, crop: full, size: { w: 612, h: 792 } });

describe('figures in a PDF', () => {
  it('gives the place of a picture as fractions of its page, measured from the top', async () => {
    const doc = await new LocalDocumentParser().parseFile(save('one.pdf', makePdf([LINES, LINES], { 2: inline(100, 300, 306, 198) })), 'application/pdf');
    expect(doc.images).toHaveLength(1);
    expect(doc.images[0].pageNumber).toBe(2);
    const { x, y, w, h } = doc.images[0].crop;
    expect(x).toBeCloseTo(96 / 612, 3); // 4 points of margin on each side
    expect(y).toBeCloseTo((792 - 498 - 4) / 792, 3);
    expect(w).toBeCloseTo(314 / 612, 3);
    expect(h).toBeCloseTo(206 / 792, 3);
    expect(doc.figuresFound).toBe(true);
  });

  it('makes one figure of pictures side by side', async () => {
    const doc = await new LocalDocumentParser().parseFile(save('pair.pdf', makePdf([LINES], { 1: inline(100, 300, 100, 100) + inline(220, 300, 100, 100) })), 'application/pdf');
    expect(doc.images).toHaveLength(1);
    expect(doc.images[0].crop.w).toBeCloseTo(228 / 612, 3);
  });

  it('leaves out a logo that is on every page, a background and a rule', async () => {
    const extra = inline(480, 40, 90, 50) + inline(0, 0, 612, 792) + '72 600 m 500 600 l S\n';
    const doc = await new LocalDocumentParser().parseFile(save('logo.pdf', makePdf([LINES, LINES, LINES], { 1: extra, 2: extra, 3: extra })), 'application/pdf');
    expect(doc.images).toEqual([]);
  });

  it('finds a drawing made of shapes', async () => {
    const doc = await new LocalDocumentParser().parseFile(save('drawing.pdf', makePdf([LINES], { 1: '100 300 80 60 re S 190 300 80 60 re S\n' })), 'application/pdf');
    expect(doc.images).toHaveLength(1);
  });
});

// What a real lecture page asks for. Pages are 612 x 792; PDF measures from the bottom, crops from the top.
describe('where a figure is cut', () => {
  const words = (x: number, y: number, text: string, size = 12) => `BT /F1 ${size} Tf ${x} ${y} Td (${text}) Tj ET\n`;
  const RUNNING = 'A line of running text that goes on over most of the width of this page, as notes do.';
  const find = async (name: string, drawing: string, pages = 1, on = [1]) => {
    const pdf = makePdf(Array.from({ length: pages }, () => LINES), Object.fromEntries(on.map((n) => [n, drawing])));
    const { images } = await new LocalDocumentParser().parseFile(save(name, pdf), 'application/pdf');
    // back to points, edges measured from the bottom like the drawing
    return images.map((f) => ({
      page: f.pageNumber, size: f.size,
      left: f.crop.x * 612, right: (f.crop.x + f.crop.w) * 612, top: 792 - f.crop.y * 792, bottom: 792 - (f.crop.y + f.crop.h) * 792,
    }));
  };

  it('does not take a clip path for a drawing, and cuts a picture where the page clips it', async () => {
    expect(await find('clip.pdf', 'q 100 300 80 60 re W n 190 300 80 60 re W n Q\n')).toEqual([]);
    const [f] = await find('clipped.pdf', `q 100 300 150 100 re W n ${inline(50, 250, 400, 300)}Q\n`);
    expect(f.left).toBeCloseTo(96, 0);
    expect(f.right).toBeCloseTo(254, 0);
    expect(f.bottom).toBeCloseTo(296, 0);
    expect(f.top).toBeCloseTo(404, 0);
  });

  it('gives the size of the figure in points', async () => {
    const [f] = await find('size.pdf', inline(100, 300, 306, 198));
    expect(f.size.w).toBeCloseTo(314, 0);
    expect(f.size.h).toBeCloseTo(206, 0);
  });

  it('finds a chart of thin bars and a cloud of dots', async () => {
    const bars = [57, 77, 38, 48, 89, 25].map((h, i) => `${100 + i * 19} 300 12 ${h} re f\n`).join('');
    expect(await find('bars.pdf', bars)).toHaveLength(1);
    const dots = [[0, 0], [12, 20], [25, 8], [38, 30], [50, 14], [62, 40], [74, 22], [86, 46]].map(([x, y]) => `${100 + x} ${300 + y} 7 7 re f\n`).join('');
    expect(await find('dots.pdf', dots)).toHaveLength(1);
  });

  it('keeps the arrow between two pictures, and with it makes them one figure', async () => {
    const found = await find('arrow.pdf', `${inline(60, 300, 150, 150)}235 365 105 20 re f\n${inline(365, 300, 150, 150)}`);
    expect(found).toHaveLength(1);
    expect(found[0].right).toBeGreaterThan(515);
  });

  it('does not join figures over a line of running text', async () => {
    const found = await find('between.pdf', `${inline(100, 400, 300, 100)}${words(72, 378, RUNNING)}${inline(100, 260, 300, 100)}`);
    expect(found).toHaveLength(2);
    expect(found[0].bottom).toBeGreaterThan(390);
    expect(found[1].top).toBeLessThan(376);
  });

  it('takes a short label in whole, and leaves running text out in whole', async () => {
    const [f] = await find('labels.pdf', `${inline(100, 300, 300, 150)}${words(180, 458, 'Depth changes')}${words(72, 290, RUNNING)}`);
    expect(f.top).toBeGreaterThan(467); // the letters of the label reach from 458 to 467
    expect(f.bottom).toBeGreaterThanOrEqual(298.6); // those of the line below from 290 to 298.6
    expect(f.bottom).toBeLessThanOrEqual(301);
  });

  it('leaves out a short point of a list above a figure', async () => {
    const [f] = await find('bullet.pdf', `${inline(100, 300, 300, 150)}${words(72, 456, '- Similar idea')}`);
    expect(f.top).toBeLessThan(456);
  });

  it('reads figures of one row from left to right', async () => {
    const found = await find('row.pdf', `${inline(60, 300, 100, 100)}${inline(240, 306, 100, 100)}${inline(420, 303, 100, 100)}`);
    expect(found.map((f) => Math.round(f.left))).toEqual([56, 236, 416]);
  });

  it('keeps a figure that comes back on three slides of a long deck', async () => {
    expect(await find('build.pdf', inline(100, 300, 300, 150), 20, [4, 5, 6])).toHaveLength(3);
  });

  it('takes the caption in the middle above a figure, a little further away than a label at its side', async () => {
    const [f] = await find('caption.pdf', `${inline(200, 300, 130, 150)}${words(206, 468, 'Large change in all')}${words(350, 380, 'Other')}`);
    expect(f.top).toBeGreaterThan(477);
    expect(f.right).toBeLessThan(340);
  });

  it('takes the closing bracket along with the numbers it closes', async () => {
    const bracket = `${words(260, 340, '1 2 1')}296 320 m 302 340 l 302 360 l 296 380 l S\n`;
    const [f] = await find('bracket.pdf', `${inline(100, 300, 150, 150)}${bracket}`);
    expect(f.right).toBeGreaterThan(302);
  });

  it('is not pulled over running text by what is written on the page by hand', async () => {
    const crossing = { n: 1, W: 800, H: 600, paths: [], images: [{ x: 300, y: 200, w: 300, h: 200 }], text: [{ x: 50, y: 165, w: 500, h: 14, str: RUNNING }] };
    const [note, marker] = [{ x: 400, y: 185, w: 100, h: 40 }, { x: 320, y: 160, w: 80, h: 45 }];
    const top = (ink: { x: number; y: number; w: number; h: number }[]) => figuresOfPages([{ ...crossing, ink }])[0].crop.y * 600;
    expect(top([note])).toBeLessThanOrEqual(185);
    expect(top([marker])).toBeGreaterThanOrEqual(179);
  });

  it('waits for a picture that is decoded after the page is read, and leaves out one that cannot be', async () => {
    const { OPS } = (await getResolvedPDFJS()) as unknown as { OPS: Record<string, number> };
    const late = (data: Uint8Array | null) => {
      let there = false;
      return {
        has: () => there,
        get: (_id: string, then?: (o: unknown) => void) => {
          if (!there && !then) throw new Error('not decoded yet');
          if (then) setTimeout(() => { there = true; then(data && { data }); }, 5);
          return data && { data };
        },
      };
    };
    const page = (data: Uint8Array | null) => ({
      getViewport: () => ({ width: 612, height: 792, transform: [1, 0, 0, -1, 0, 792] }),
      getOperatorList: async () => ({ fnArray: [OPS.transform, OPS.paintImageXObject], argsArray: [[300, 0, 0, 200, 100, 300], ['img_1', 2, 1]] }),
      getTextContent: async () => ({ items: [] }),
      objs: late(data), commonObjs: late(data), cleanup: () => {},
    });
    const found = (data: Uint8Array | null) => findPdfFigures({ numPages: 1, getPage: async () => page(data) });
    expect(await found(new Uint8Array([0, 255, 0, 255]))).toHaveLength(1);
    expect(await found(null)).toEqual([]);
  });

  it('does not join figures over running text that reaches past one of them', async () => {
    const found = await find('reaches.pdf', `${inline(400, 400, 150, 60)}${words(40, 378, RUNNING)}${inline(260, 290, 200, 80)}`);
    expect(found).toHaveLength(2);
  });

  it('is not eaten away by the lines of a paragraph it stands on', async () => {
    const lines = [0, 1, 2, 3, 4, 5].map((i) => words(40, 440 - i * 20, `Some running words that end a little further ${'on'.repeat(i)}`)).join('');
    const [f] = await find('covers.pdf', `${lines}${inline(260, 300, 300, 200)}`);
    expect(f.left).toBeGreaterThanOrEqual(255);
    expect(f.left).toBeLessThanOrEqual(260);
  });

  it('does not take the lower half of a fraction above a figure for a label', async () => {
    const [f] = await find('fraction.pdf', `${inline(100, 300, 300, 150)}${words(140, 480, 'f(x)-f(y)')}${words(150, 466, 'dx')}`);
    expect(f.top).toBeLessThan(460);
  });

  it('leaves out whole what the edge would cut after the running text above it has gone', async () => {
    const [f] = await find('under.pdf', `${words(60, 478, RUNNING, 20)}${words(245, 466, 'x,y')}${inline(100, 300, 300, 150)}`);
    expect(f.top).toBeLessThanOrEqual(464);
    expect(f.top).toBeGreaterThanOrEqual(450);
  });

  it('does not take a paragraph in because the pictures around it have frames', async () => {
    const framed = (x: number, y: number, w: number, h: number) => `${inline(x, y, w, h)}${x} ${y} ${w} ${h} re S\n`;
    const paragraph = [0, 1, 2].map((i) => words(40, 440 - i * 20, 'Some running words beside the upper picture, as notes do')).join('');
    const found = await find('frames.pdf', `${paragraph}${framed(40, 200, 160, 120)}${framed(210, 200, 160, 120)}${framed(380, 200, 180, 120)}${framed(380, 330, 180, 130)}`);
    expect(found).toHaveLength(2);
  });

  it('makes one figure of what a sign stands between', async () => {
    const grid = (x: number) => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => `${x + c * 30} ${300 + r * 30} 30 30 re S\n${words(x + 8 + c * 30, 310 + r * 30, '12', 14)}`)).join('');
    const pair = `${grid(60)}${grid(218)}`;
    expect(await find('two.pdf', pair)).toHaveLength(2);
    expect(await find('sum.pdf', `${pair}${words(178, 340, '+', 18)}`)).toHaveLength(1);
    expect(await find('minus.pdf', `${inline(60, 300, 90, 90)}${inline(218, 300, 90, 90)}${words(180, 340, '-', 18)}`)).toHaveLength(1);
  });

  it('takes the caption of each part of a figure, also when the parts stand wide apart', async () => {
    const grid = (x: number) => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => `${x + c * 30} ${300 + r * 30} 30 30 re S\n${words(x + 8 + c * 30, 310 + r * 30, '12', 14)}`)).join('');
    const found = await find('parts.pdf', `${grid(60)}${words(196, 340, '=', 18)}${grid(250)}${words(100, 408, 'B', 14)}${words(290, 408, 'C', 14)}`);
    expect(found).toHaveLength(1);
    expect(found[0].top).toBeGreaterThanOrEqual(419);
  });

  it('takes a picture from edge to edge for a figure, unless the title stands on it or it is a strip', async () => {
    const title = words(330, 600, 'Big title', 40);
    expect(await find('wide.pdf', inline(0, 200, 612, 300))).toHaveLength(1);
    expect(await find('cover.pdf', `${inline(0, 400, 612, 300)}${title}`)).toEqual([]);
    expect(await find('half.pdf', `${inline(300, 0, 312, 792)}${title}`)).toEqual([]);
    expect(await find('strip.pdf', inline(0, 0, 612, 60))).toEqual([]);
  });

  it('does not take the footer of the pages for a caption', async () => {
    const footer = words(250, 30, 'Lecture 4, page 3');
    const drawings = Object.fromEntries([1, 2, 3, 4].map((n) => [n, n === 2 ? `${inline(200, 60, 200, 150)}${footer}` : footer]));
    const { images } = await new LocalDocumentParser().parseFile(save('footer.pdf', makePdf([LINES, LINES, LINES, LINES], drawings)), 'application/pdf');
    expect(images).toHaveLength(1);
    expect(images[0].size.h).toBeLessThanOrEqual(158);
  });

  it('leaves out a label that would pull the figure over running text', async () => {
    const [f] = await find('pull.pdf', `${inline(300, 300, 200, 100)}${words(60, 380, '- A possible table for this example')}${words(230, 285, 'a formula wider than the figure is')}`);
    expect(f.left).toBeGreaterThanOrEqual(290);
  });

  it('takes a line of text in whole when the figure stands on it and it is not much wider', async () => {
    const [f] = await find('stands.pdf', `${inline(200, 300, 200, 100)}${words(180, 304, 'a line of text a little wider than the figure')}`);
    expect(f.left).toBeLessThanOrEqual(180);
    expect(f.right).toBeGreaterThanOrEqual(403.9);
  });

  it('does not take marks on a line of text for a drawing', async () => {
    expect(await find('marks.pdf', `200 396 50 20 re S\n240 370 40 36 re S\n${words(60, 400, RUNNING)}`)).toEqual([]);
  });

  it('does not take formulas in a line of text for a figure, but one on its own', async () => {
    const beside = `${inline(60, 400, 100, 30)}${words(168, 410, ': a random noise image')}${inline(60, 360, 110, 30)}${words(178, 370, 'is a constant')}`;
    expect(await find('beside.pdf', beside)).toEqual([]);
    expect(await find('own.pdf', inline(100, 400, 300, 30))).toHaveLength(1);
  });

  it('finds a flat diagram of two boxes and an arrow, its boxes full of words', async () => {
    const boxes = '100 300 95 36 re S\n370 300 105 36 re S\n195 318 m 370 318 l S\n';
    expect(await find('flat.pdf', `${boxes}${words(104, 313, 'Experience', 18)}${words(250, 321, 'learning', 18)}${words(374, 313, 'Policy/Value', 18)}`)).toHaveLength(1);
  });

  it('cuts off the white margin of a picture', async () => {
    const { OPS } = (await getResolvedPDFJS()) as unknown as { OPS: Record<string, number> };
    // 10 x 10 pixels: white, with a black square in columns 2-7 and rows 1-4
    const data = new Uint8Array(300).fill(255);
    for (let y = 1; y <= 4; y++) for (let x = 2; x <= 7; x++) data.fill(0, (y * 10 + x) * 3, (y * 10 + x) * 3 + 3);
    const store = { has: () => true, get: (_id: string, then?: (o: unknown) => void) => { const o = { width: 10, height: 10, kind: 2, data }; then?.(o); return o; } };
    const page = {
      getViewport: () => ({ width: 612, height: 792, transform: [1, 0, 0, -1, 0, 792] }),
      getOperatorList: async () => ({ fnArray: [OPS.transform, OPS.paintImageXObject], argsArray: [[400, 0, 0, 400, 100, 300], ['img_1', 10, 10]] as unknown[][] }),
      getTextContent: async () => ({ items: [] }),
      objs: store, commonObjs: store, cleanup: () => {},
    };
    const found = (drawn: typeof page) => findPdfFigures({ numPages: 1, getPage: async () => drawn });
    const [f] = await found(page);
    // the square is 240 x 160 of the 400 x 400, from 80 to the right and 40 down from its top left corner
    expect(f.size.w).toBeCloseTo(248, 0);
    expect(f.size.h).toBeCloseTo(168, 0);
    expect(f.crop.x * 612).toBeCloseTo(176, 0);
    expect(f.crop.y * 792).toBeCloseTo(792 - 700 + 40 - 4, 0);
    // not when a frame is drawn around it
    const ops = await page.getOperatorList();
    const framed = { fnArray: [...ops.fnArray, OPS.constructPath], argsArray: [...ops.argsArray, [OPS.stroke, [], [0, 0, 1, 1]]] };
    expect((await found({ ...page, getOperatorList: async () => framed }))[0].size.w).toBeCloseTo(408, 0);
  });

  it('takes a caption of four lines whole', async () => {
    // each line in the middle under the picture; an n of Helvetica is 0.556 wide
    const line = (count: number, y: number) => words(300 - (count * 0.556 * 12) / 2, y, 'n'.repeat(count), 12);
    const [f] = await find('caption4.pdf', `${inline(200, 400, 200, 150)}${line(12, 384)}${line(16, 370)}${line(10, 356)}${line(14, 342)}`);
    expect(f.bottom).toBeLessThanOrEqual(339.5);
  });

  it('keeps an axis that is a picture itself, and the number at its end', async () => {
    const [f] = await find('axis.pdf', `${inline(100, 300, 9, 200)}${inline(100, 296, 340, 9)}${words(84, 286, '0', 20)}`);
    expect(f.bottom).toBeLessThanOrEqual(281.7);
  });

  it('joins two figures with an arrow between them, also when they stand wide apart', async () => {
    const pair = `${inline(60, 300, 100, 100)}${inline(340, 300, 100, 100)}`;
    expect(await find('wide.pdf', pair)).toHaveLength(2);
    expect(await find('wide-arrow.pdf', `${pair}200 340 60 20 re f\n`)).toHaveLength(1);
  });

  it('does not join two figures around the title of the page', async () => {
    // a sign between a tall picture and the next one, the title over both
    const beside = `${inline(60, 420, 100, 250)}200 450 40 40 re f\n${inline(320, 420, 120, 100)}${words(170, 620, 'What about three', 28)}`;
    const found = await find('over-title.pdf', beside);
    expect(found).toHaveLength(2);
    expect(found[0].right).toBeLessThanOrEqual(165);
    // a table at the end of the title, and a wider picture under it; the last words in the table are not the picture's caption
    const table = `${inline(350, 592, 200, 108)}${words(390, 596, 'Coat', 12)}`;
    expect(await find('beside-title.pdf', `${table}${inline(250, 380, 300, 200)}${words(60, 640, 'Fashion MNIST 2017', 28)}`)).toHaveLength(2);
  });

  it('does not take the brackets of a formula for a drawing', async () => {
    const brackets = '220 360 110 80 re S\n235 365 60 70 re S\n';
    expect(await find('brackets.pdf', `${brackets}${words(185, 394.8, '= s', 18)}${words(245, 394.8, 'z', 18)}`)).toEqual([]);
  });

  it('takes a table that has rules only above, below and under its head', async () => {
    const rules = [400, 480, 500].map((y) => `100 ${y} m 400 ${y} l S\n`).join('');
    const rows = [486, 462, 444, 426, 408].map((y) => `${words(110, y, 'Label', 12)}${words(250, y, 'Sneaker', 12)}`).join('');
    const found = await find('rules.pdf', rules + rows);
    expect(found).toHaveLength(1);
    expect(found[0].top).toBeGreaterThanOrEqual(500);
    expect(found[0].bottom).toBeLessThanOrEqual(400);
  });

  it('keeps a label whole when what stands lower on the page reaches up to it', async () => {
    const under = `${words(270, 186, 'Outputs', 14)}${words(530, 176, '28', 12)}${words(30, 167, 'Source: github.com', 12)}`;
    const [f] = await find('reaches.pdf', `${inline(40, 200, 510, 150)}${under}`);
    expect(f.bottom).toBeLessThanOrEqual(182.9);
  });

  it('takes the long caption of one picture in whole sooner than cut the short one of the next', async () => {
    const captions = `${words(420, 188, 'Samples', 16)}${words(80, 178, 'Finetuned with only nine images', 16)}${words(80, 158, 'Visualized every 500 steps', 16)}`;
    const [f] = await find('captions.pdf', `${inline(80, 198, 200, 202)}${inline(315, 206, 250, 194)}${captions}`);
    expect(f.bottom).toBeLessThanOrEqual(154.5);
  });

  it('keeps a table drawn cell by cell, however full its cells are', async () => {
    const cells = [0, 1, 2].flatMap((r) => [0, 1, 2, 3].map((c) => `${100 + c * 37} ${300 + r * 27} ${c % 2 ? 37 : 36} ${r === 1 ? 28 : 27} re S\n${words(104 + c * 37, 307 + r * 27, 'A1,1', 16)}`)).join('');
    expect(await find('cells.pdf', cells)).toHaveLength(1);
  });

  it('keeps a table drawn with lines', async () => {
    const rows = [0, 1, 2, 3, 4].map((i) => `100 ${300 + i * 26} m 360 ${300 + i * 26} l S\n`).join('');
    const columns = [100, 190, 280, 360].map((x) => `${x} 300 m ${x} 404 l S\n`).join('');
    const cells = [0, 1, 2, 3].flatMap((r) => [108, 198, 288].map((x) => words(x, 308 + r * 26, 'True Class', 14))).join('');
    expect(await find('table.pdf', rows + columns + cells)).toHaveLength(1);
  });
});

describe('figures in a PowerPoint deck', () => {
  it('gives the place of a picture on its slide, and leaves out one a browser cannot draw', async () => {
    const deck = await makePptx({
      title: 'Deck',
      files: { 'image1.png': TINY_PNG, 'image2.emf': Buffer.from('no') },
      slides: [{
        shapes: placeholder('title', null, ['Harris corner detector']) + picture('rId5', [500, 150, 200, 150]) + picture('rId6', [60, 320, 80, 60]),
        media: { rId5: 'image1.png', rId6: 'image2.emf' },
      }],
    });
    const doc = await new LocalDocumentParser().parseFile(save('deck.pptx', deck), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    expect(doc.images).toHaveLength(1);
    expect(doc.images[0].pageNumber).toBe(1);
    expect(doc.images[0].crop.x).toBeCloseTo(496 / 960, 2);
  });

  // the picture PowerPoint keeps of a text box with formulas, 880 × 300 points: ten points a pixel, two lines of words
  // on the left and nothing else
  const BODY = png(Array.from({ length: 30 }, (_, y) => Array.from({ length: 88 }, (_, x) => ((y >= 2 && y < 5 && x < 40) || (y >= 7 && y < 10 && x < 30) ? '#' : '.')).join('')));
  /** The figures of a deck of these slides, as boxes in points on the 960 × 540 slide. */
  const figuresOf = async (...slides: { shapes: string; media?: Record<string, string> }[]) => {
    const deck = await PptxDeck.load(await makePptx({ files: { 'image1.png': TINY_PNG, 'image2.png': TINY_PNG, 'image3.png': BODY }, slides }));
    return (await deck.figures()).map((f) => ({ page: f.pageNumber, x: f.crop.x * 960, y: f.crop.y * 540, right: (f.crop.x + f.crop.w) * 960, bottom: (f.crop.y + f.crop.h) * 540 }));
  };
  const leaf = (x: number, y: number, label: string) => box([x, y, 80, 36], { prst: 'roundRect', fill: '33CCFF', line: null }) + textBox([x, y, 80, 36], [label]);
  /** A decision tree on the right half of a slide: two tests, three leaves, the branches as arrows with their values. */
  const TREE =
    box([620, 150, 100, 36], { text: ['Assets'] }) +
    box([540, 240, 100, 36], { text: ['Income'] }) +
    leaf(720, 240, 'Yes') +
    leaf(480, 330, 'No') +
    leaf(620, 330, 'Yes') +
    line([590, 186, 80, 54], { flipH: true, tail: 'stealth lg', width: 2 }) +
    line([670, 186, 90, 54], { tail: 'stealth lg', width: 2 }) +
    line([520, 276, 70, 54], { flipH: true, tail: 'stealth lg', width: 2 }) +
    line([590, 276, 70, 54], { tail: 'stealth lg', width: 2 }) +
    textBox([548, 196, 60, 24], ['Low']) +
    formula([712, 196, 70, 24], 'rId7', '≥85K');
  const BULLETS = ['Each node tests one attribute of the example', 'Each branch is one value of that attribute', 'Each leaf gives the class of the examples that reach it'];

  it('finds a decision tree drawn with boxes, arrows and labels, and leaves the bullet points beside it out', async () => {
    const found = await figuresOf({ shapes: placeholder('title', null, ['Decision trees']) + placeholder(null, 1, BULLETS, [40, 140, 400, 320]) + TREE, media: { rId7: 'image1.png' } });
    expect(found).toHaveLength(1);
    const [f] = found;
    expect(f.page).toBe(1);
    // all of the tree, with the leaves at its foot and the label at its right
    expect(f.x).toBeLessThanOrEqual(480);
    expect(f.right).toBeGreaterThanOrEqual(800);
    expect(f.y).toBeLessThanOrEqual(150);
    expect(f.bottom).toBeGreaterThanOrEqual(366);
    // none of the bullet points, nor the title
    expect(f.x).toBeGreaterThan(440);
    expect(f.y).toBeGreaterThan(110);
  });

  it('knows where the words of a formula are in its picture, and keeps the figure beside them whole', async () => {
    const found = await figuresOf({ shapes: placeholder('title', null, ['Decision trees']) + formula([40, 120, 880, 300], 'rId8', 'f(x)', 'Regression:') + TREE, media: { rId7: 'image1.png', rId8: 'image3.png' } });
    expect(found).toHaveLength(1);
    const [f] = found;
    expect(f.x).toBeLessThanOrEqual(480);
    expect(f.right).toBeGreaterThanOrEqual(800);
    expect(f.y).toBeLessThanOrEqual(150);
    expect(f.bottom).toBeGreaterThanOrEqual(366);
    // none of the words of the formula, which end 440 points from the left
    expect(f.x).toBeGreaterThan(440);
  });

  it('does not take a line under the title, a frame around text, a table or a mark on it for a figure', async () => {
    const found = await figuresOf({
      shapes:
        placeholder('title', null, ['Results']) +
        line([66, 130, 828, 0], { color: '1F4E79', width: 2 }) +
        placeholder(null, 1, ['Accuracy went up by four points on every split of the data'], [66, 150, 828, 100]) +
        box([60, 152, 820, 50], { fill: null, line: 'FF0000', prst: 'roundRect' }) +
        table([200, 300, 400, 120], [['Split', 'Accuracy'], ['A', '0.91'], ['B', '0.88']]) +
        box([400, 296, 120, 128], { fill: null, line: 'FF0000' }) +
        box([700, 300, 120, 80], { fill: 'FFFF00', text: ['Note'] }) +
        // a frame around a word in a line, and an arrow from it to what the word means
        textBox([100, 440, 400, 30], ['Maximum: log C over all classes']) +
        box([200, 436, 24, 36], { fill: null, line: 'FF0000' }) +
        line([212, 472, 0, 28], { tail: 'triangle', color: 'FF0000' }) +
        textBox([150, 500, 200, 24], ['Total number of classes']),
    });
    expect(found).toEqual([]);
  });

  it('takes the caption under a picture where PowerPoint puts it, with no space before its first line', async () => {
    const found = await figuresOf({
      shapes:
        placeholder('title', null, ['Clusters']) +
        picture('rId5', [300, 150, 300, 200]) +
        textBox([350, 355, 200, 40], [{ text: 'Original Points', pPr: '<a:spcBef><a:spcPts val="3000"/></a:spcBef>', rPr: ' sz="2400"' }]),
      media: { rId5: 'image2.png' },
    });
    expect(found).toHaveLength(1);
    expect(found[0].bottom).toBeGreaterThanOrEqual(380);
  });

  it('does not take the last line of a point of a list for a label of the drawing under it', async () => {
    const found = await figuresOf({
      shapes:
        placeholder('title', null, ['Binary split']) +
        placeholder(null, 1, ['To find the best split one has to try every way of dividing the values in two, all of them'], [40, 120, 880, 100]) +
        box([100, 200, 160, 36], { text: ['Occupation'] }) +
        line([20, 236, 160, 50], { flipH: true, tail: 'triangle' }) +
        line([180, 236, 160, 50], { tail: 'triangle' }),
    });
    expect(found).toHaveLength(1);
    expect(found[0].y).toBeGreaterThanOrEqual(190);
  });

  it('keeps a frame around a label in the drawing, though the words reach a little past it or another touches it', async () => {
    const found = await figuresOf({
      shapes:
        placeholder('title', null, ['Deduction']) +
        TREE +
        box([300, 120, 80, 100], { fill: null, line: 'C00000' }) +
        textBox([290, 150, 120, 40], ['Deduction']) +
        textBox([370, 108, 100, 24], ['< 85K']) +
        line([380, 168, 240, 0], { tail: 'triangle' }),
      media: { rId7: 'image1.png' },
    });
    expect(found).toHaveLength(1);
    expect(found[0].x).toBeLessThanOrEqual(300);
    expect(found[0].y).toBeLessThanOrEqual(120);
    expect(found[0].right).toBeGreaterThanOrEqual(800);
  });

  it('makes one figure of a group, however far apart its parts are', async () => {
    const found = await figuresOf({
      shapes: placeholder('title', null, ['Pipeline']) + group([100, 150, 300, 200], box([0, 0, 200, 100], { text: ['Input'] }) + box([400, 300, 200, 100], { prst: 'ellipse', text: ['Output'] })),
    });
    expect(found).toHaveLength(1);
    expect(found[0].x).toBeLessThanOrEqual(100);
    expect(found[0].right).toBeGreaterThanOrEqual(400);
  });

  it('makes one figure of a picture and the arrows drawn on it', async () => {
    const found = await figuresOf({
      shapes:
        placeholder('title', null, ['Where the corners are']) +
        picture('rId5', [300, 150, 300, 200]) +
        line([560, 120, 80, 60], { flipH: true, tail: 'triangle', color: 'FF0000', width: 3 }) +
        line([240, 300, 100, 20], { tail: 'triangle', color: 'FF0000', width: 3 }),
      media: { rId5: 'image2.png' },
    });
    expect(found).toHaveLength(1);
    expect(found[0].x).toBeLessThanOrEqual(240);
    expect(found[0].right).toBeGreaterThanOrEqual(640);
    expect(found[0].y).toBeLessThanOrEqual(120);
  });

  it('joins boxes by the connector between them', async () => {
    const found = await figuresOf({
      shapes:
        placeholder('title', null, ['Training']) +
        box([100, 200, 120, 60], { id: 101, text: ['Data'] }) +
        box([400, 200, 120, 60], { id: 102, text: ['Model'] }) +
        line([220, 230, 180, 0], { prst: 'straightConnector1', tail: 'triangle', connect: { from: 101, to: 102 } }),
    });
    expect(found).toHaveLength(1);
    expect(found[0].x).toBeLessThanOrEqual(100);
    expect(found[0].right).toBeGreaterThanOrEqual(520);
  });

  it('keeps a figure that is on a few slides as a lecture builds it up, and leaves out shapes on every slide', async () => {
    const corner = box([900, 20, 30, 30], { prst: 'ellipse' }) + box([880, 40, 30, 30], { prst: 'ellipse' });
    const slides = Array.from({ length: 8 }, (_, i) => ({ shapes: placeholder('title', null, [`Step ${i + 1}`]) + corner + (i < 3 ? TREE : ''), media: { rId7: 'image1.png' } }));
    const found = await figuresOf(...slides);
    expect(found.map((f) => f.page)).toEqual([1, 2, 3]);
  });
});

describe('which card a figure goes to', () => {
  const para = (pageNumber: number, text: string) => ({ sourceParagraphIndex: 0, pageNumber, text });
  it('is the card with the most text from that page; a page without text goes with the page before', () => {
    const cards = [[para(1, 'long text about page one'), para(2, 'a')], [para(2, 'most of page two is here')]];
    expect(assignFigures([fig(1), fig(2), fig(3)], cards)).toEqual([[fig(1)], [fig(2), fig(3)]]);
  });
  it('gives nothing to a document without cards', () => {
    expect(assignFigures([fig(1)], [])).toEqual([]);
  });
});

describe('a document imported before figures were cut out', () => {
  it('gets them when it is opened, once, and keeps them through a save', async () => {
    const storage = new InMemoryStorageAdapter();
    const ws = await storage.createWorkspace({ title: 'Old' });
    const path = save('old.pdf', makePdf([LINES], { 1: inline(100, 300, 306, 198) }));
    const source: SourceDocument = { id: 'src_old', workspaceId: ws.id, kind: 'pdf', title: 'Old', fileName: 'old.pdf', mimeType: 'application/pdf', url: null, storagePath: path, pageCount: 1, createdAt: new Date().toISOString() };
    await storage.saveSourceDocument(source);
    await storage.saveParsedDocument(source.id, { title: 'Old', kind: 'pdf', pageCount: 1, paragraphs: [{ index: 0, text: LINES[0], pageNumber: 1 }], images: [] });
    const box = createBox({ type: 'fold', workspaceId: ws.id, payload: { title: 'Card', sourceId: source.id, status: 'ready', paragraphs: [{ sourceParagraphIndex: 0, text: LINES[0], pageNumber: 1 }] } });
    await storage.saveWorkspaceSnapshot({ ...(await storage.getWorkspaceSnapshot(ws.id))!, boxes: [box] });
    const parser = new LocalDocumentParser();
    const find = vi.spyOn(parser, 'findFigures');
    const app = buildServer({ storage, parser, dataDir: dir });
    const open = async () => (await app.inject({ method: 'GET', url: `/api/workspaces/${ws.id}` })).json().snapshot.boxes[0];
    expect((await open()).payload.figures).toHaveLength(1);
    const again = await open();
    expect(again.payload.figures).toHaveLength(1);
    expect(find).toHaveBeenCalledTimes(1);
    expect(FoldBoxPayloadSchema.parse(again.payload).figures).toEqual(again.payload.figures);
    await app.close();
  });

  it('looks at a deck again when drawings were not looked for in it, and gives its cards what is found now', async () => {
    const storage = new InMemoryStorageAdapter();
    const ws = await storage.createWorkspace({ title: 'Deck' });
    const deck = await makePptx({
      slides: [
        { shapes: placeholder('title', null, ['Training']) + box([100, 200, 120, 60], { text: ['Data'] }) + box([400, 200, 120, 60], { text: ['Model'] }) + line([220, 230, 180, 0], { tail: 'triangle' }) },
      ],
    });
    const path = save('old.pptx', deck);
    const mime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    const source: SourceDocument = { id: 'src_deck', workspaceId: ws.id, kind: 'pptx', title: 'Deck', fileName: 'old.pptx', mimeType: mime, url: null, storagePath: path, pageCount: 1, createdAt: new Date().toISOString() };
    await storage.saveSourceDocument(source);
    // read before drawings were looked for: pictures only, and none on this slide
    await storage.saveParsedDocument(source.id, { title: 'Deck', kind: 'pptx', pageCount: 1, paragraphs: [{ index: 0, text: 'Training', pageNumber: 1 }], images: [], figuresFound: true });
    const box1 = createBox({ type: 'fold', workspaceId: ws.id, payload: { title: 'Card', sourceId: source.id, status: 'ready', paragraphs: [{ sourceParagraphIndex: 0, text: 'Training', pageNumber: 1 }] } });
    await storage.saveWorkspaceSnapshot({ ...(await storage.getWorkspaceSnapshot(ws.id))!, boxes: [box1] });
    const parser = new LocalDocumentParser();
    const find = vi.spyOn(parser, 'findFigures');
    const app = buildServer({ storage, parser, dataDir: dir });
    const open = async () => (await app.inject({ method: 'GET', url: `/api/workspaces/${ws.id}` })).json().snapshot.boxes[0];
    expect((await open()).payload.figures).toHaveLength(1);
    expect((await open()).payload.figures).toHaveLength(1);
    expect(find).toHaveBeenCalledTimes(1);
    // a deck read now is not looked at again
    expect((await (await PptxDeck.load(deck)).toParsedDocument('Deck')).figuresVersion).toBeGreaterThan(1);
    await app.close();
  });
});
