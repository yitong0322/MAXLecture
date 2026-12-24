import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { detectSourceKind, LocalDocumentParser } from '../../src/server/parser/localDocumentParser';
import { PptxDeck } from '../../src/server/parser/pptx';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import type { SlideShape } from '../../src/shared/slides';
import { box, formula, group, line, makePptx, picture, placeholder, styledShape, table, textBox, TINY_PNG } from '../fixtures/parser/makePptx';

const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'maxlec-pptx-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A lecture deck: title slide, two content slides, a hidden backup slide. */
async function lectureDeck(title = 'Point Features') {
  return makePptx({
    title,
    files: { 'image1.png': TINY_PNG, 'image2.emf': Buffer.from('not a browser image') },
    slides: [
      { layout: 2, shapes: placeholder('ctrTitle', null, ['Point Features']) + placeholder('subTitle', 1, ['CS102 Computer Vision']) },
      {
        shapes:
          placeholder('title', null, ['Harris corner detector']) +
          placeholder(null, 1, ['Shift a window in every direction', { text: 'Flat: no change', lvl: 1 }, { text: 'Corner: change in all directions', lvl: 1 }]) +
          textBox([600, 400, 300, 40], [{ text: 'k is usually 0.04 to 0.06', pPr: '<a:lnSpc><a:spcPts val="2400"/></a:lnSpc>' }]) +
          picture('rId5', [600, 150, 200, 150], '<a:srcRect l="10000" t="0" r="10000" b="20000"/>') +
          picture('rId6', [600, 320, 80, 60]),
        media: { rId5: 'image1.png', rId6: 'image2.emf' },
        notes: 'Remind them that R avoids computing eigenvalues.\nAsk who has seen it before.',
      },
      {
        background: '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="F7F6F2"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>',
        shapes:
          placeholder('title', null, ['Matching']) +
          table(
            [66, 150, 400, 100],
            [['Method', 'Distance'], ['SSD', 'sum of squares'], ['Ratio test', 'nearest / second']],
            ' marL="0" marT="25400" anchor="ctr"><a:lnL><a:noFill/></a:lnL><a:lnB w="25400"><a:solidFill><a:srgbClr val="CCCCCC"/></a:solidFill></a:lnB>',
          ) +
          group([500, 150, 200, 100], textBox([0, 0, 400, 100], ['Inside a group'])) +
          styledShape([720, 300, 160, 60], 'roundRect', ['Keypoint']),
      },
      { hidden: true, shapes: placeholder('title', null, ['Backup slide']) + placeholder(null, 1, ['Not presented']) },
    ],
  });
}

const byKind = <K extends SlideShape['kind']>(shapes: SlideShape[], kind: K) => shapes.filter((s): s is Extract<SlideShape, { kind: K }> => s.kind === kind);
const textOf = (s: SlideShape) => (s.kind === 'shape' && s.text ? s.text.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('\n') : '');

describe('PowerPoint import', () => {
  it('knows .pptx by its MIME type and by its extension', () => {
    expect(detectSourceKind(PPTX_MIME)).toBe('pptx');
    expect(detectSourceKind('application/octet-stream', 'Lecture 5.PPTX')).toBe('pptx');
  });

  it('reads the text slide by slide, in the deck order, with the slide number as the page', async () => {
    const file = join(dir, 'lecture.pptx');
    writeFileSync(file, await lectureDeck());
    const doc = await new LocalDocumentParser().parseFile(file, PPTX_MIME);

    expect(doc.kind).toBe('pptx');
    expect(doc.title).toBe('Point Features');
    expect(doc.pageCount).toBe(4);
    const rows = doc.paragraphs.map((p) => [p.pageNumber, p.text, p.headingLevel ?? 0]);
    expect(rows).toEqual([
      [1, 'Point Features', 1],
      [1, 'CS102 Computer Vision', 0],
      [2, 'Harris corner detector', 2],
      [2, 'Shift a window in every direction', 0],
      [2, 'Flat: no change', 0],
      [2, 'Corner: change in all directions', 0],
      [2, 'k is usually 0.04 to 0.06', 0],
      [2, '备注：Remind them that R avoids computing eigenvalues. Ask who has seen it before.', 0],
      [3, 'Matching', 2],
      [3, 'Method | Distance', 0],
      [3, 'SSD | sum of squares', 0],
      [3, 'Ratio test | nearest / second', 0],
      [3, 'Inside a group', 0],
      [3, 'Keypoint', 0],
    ]);
    expect(doc.paragraphs.map((p) => p.index)).toEqual(doc.paragraphs.map((_, i) => i));
  });

  it('takes the first title when the file has only the generic title PowerPoint gives', async () => {
    const file = join(dir, 'untitled.pptx');
    writeFileSync(file, await lectureDeck('PowerPoint Presentation'));
    expect((await new LocalDocumentParser().parseFile(file, PPTX_MIME)).title).toBe('Point Features');
  });

  it('treats the largest text near the top as the title on slides built without placeholders', async () => {
    const data = await makePptx({
      slides: [
        {
          shapes:
            textBox([40, 30, 880, 50], [{ text: 'Post-grasp repair', rPr: ' sz="3000" b="1"' }]) +
            textBox([40, 120, 400, 200], [{ text: 'Re-grasp before inserting', rPr: ' sz="1600"' }, { text: 'Keeps the whole insertion stable', rPr: ' sz="1600"' }]),
        },
      ],
    });
    const deck = await PptxDeck.load(data);
    const doc = await deck.toParsedDocument('fallback');
    expect(doc.paragraphs.map((p) => [p.text, p.headingLevel ?? 0])).toEqual([
      ['Post-grasp repair', 2],
      ['Re-grasp before inserting', 0],
      ['Keeps the whole insertion stable', 0],
    ]);
  });

  it('says plainly when a deck has no text to read', async () => {
    const file = join(dir, 'pictures.pptx');
    writeFileSync(file, await makePptx({ files: { 'image1.png': TINY_PNG }, slides: [{ shapes: picture('rId5', [0, 0, 960, 540]), media: { rId5: 'image1.png' } }] }));
    const err = await new LocalDocumentParser().parseFile(file, PPTX_MIME).catch((e) => e);
    expect(err.code).toBe('EMPTY_OR_SCANNED_DOCUMENT');
  });

  it('refuses a file that is not a PowerPoint deck', async () => {
    const file = join(dir, 'broken.pptx');
    writeFileSync(file, Buffer.from('PK not really a zip'));
    const err = await new LocalDocumentParser().parseFile(file, PPTX_MIME).catch((e) => e);
    expect(err.code).toBe('UNSUPPORTED_FORMAT');
    expect(err.message).toContain('PowerPoint');
  });
});

describe('laying out a slide to draw it', () => {
  it('puts placeholders where the layout or master puts them, with the master text styles', async () => {
    const deck = await PptxDeck.load(await lectureDeck());
    expect(deck.count).toBe(4);
    const s2 = deck.slide(2);
    expect(s2).toMatchObject({ number: 2, count: 4, width: 960, height: 540, hidden: false, background: null });

    const title = byKind(s2.shapes, 'shape').find((s) => s.role === 'title')!;
    expect([title.x, title.y, title.w, title.h]).toEqual([66, 29, 828, 104]);
    expect(title.text!.anchor).toBe('middle');
    expect(title.text!.paragraphs[0].runs[0]).toMatchObject({ text: 'Harris corner detector', size: 44, color: '#000000', font: '"Calibri Light"' });
    expect(title.text!.paragraphs[0].bullet).toBeNull();

    const body = byKind(s2.shapes, 'shape').find((s) => s.role === 'body')!;
    expect([body.x, body.y, body.w, body.h]).toEqual([66, 144, 828, 343]);
    const [p1, p2] = body.text!.paragraphs;
    expect(p1).toMatchObject({ level: 0, bullet: '•', marginLeft: 18, indent: -18, lineHeight: 0.9, spaceBefore: 10 });
    const exact = byKind(s2.shapes, 'shape').find((s) => textOf(s) === 'k is usually 0.04 to 0.06')!;
    expect(exact.text!.paragraphs[0]).toMatchObject({ lineHeight: null, lineHeightPt: 24 });
    expect(p1.runs[0]).toMatchObject({ size: 28, font: '"Calibri"' });
    expect(p2).toMatchObject({ level: 1, bullet: '•', marginLeft: 54 });
    expect(p2.runs[0].size).toBe(24);
  });

  it('uses the title slide layout for a title slide', async () => {
    const s1 = (await PptxDeck.load(await lectureDeck())).slide(1);
    const [title, sub] = byKind(s1.shapes, 'shape').filter((s) => !s.inherited);
    expect([title.x, title.y, title.w, title.h, title.role]).toEqual([120, 88, 720, 188, 'title']);
    expect(title.text!.anchor).toBe('bottom');
    expect(title.text!.paragraphs[0]).toMatchObject({ align: 'center' });
    expect(title.text!.paragraphs[0].runs[0].size).toBe(60);
    expect(sub.role).toBe('subtitle');
    expect(sub.text!.paragraphs[0]).toMatchObject({ align: 'center', bullet: null });
    expect(sub.text!.paragraphs[0].runs[0].size).toBe(24);
  });

  it('draws what the master adds to every slide under the slide’s own shapes', async () => {
    const s2 = (await PptxDeck.load(await lectureDeck())).slide(2);
    const first = s2.shapes[0];
    expect(first).toMatchObject({ kind: 'shape', inherited: true, fill: '#1F4E79', x: 0, y: 520, w: 960, h: 20 });
    // the master's own placeholders are templates, not drawn
    expect(s2.shapes.map(textOf).join(' ')).not.toContain('Click to edit');
  });

  it('places pictures with their crop, and marks images a browser cannot show', async () => {
    const s2 = (await PptxDeck.load(await lectureDeck())).slide(2);
    const [png, emf] = byKind(s2.shapes, 'picture');
    expect(png).toMatchObject({ media: 'image1.png', x: 600, y: 150, w: 200, h: 150, crop: { l: 0.1, t: 0, r: 0.1, b: 0.2 } });
    expect(emf).toMatchObject({ media: null, x: 600, y: 320 });
  });

  it('lays out tables, groups, theme colours and the slide background', async () => {
    const s3 = (await PptxDeck.load(await lectureDeck())).slide(3);
    expect(s3.background).toEqual({ color: '#F7F6F2' });

    const [tbl] = byKind(s3.shapes, 'table');
    expect([tbl.x, tbl.y, tbl.w, tbl.h]).toEqual([66, 150, 400, 100]);
    expect(tbl.columns).toEqual([200, 200]);
    expect(tbl.rows).toHaveLength(3);
    const ssd = tbl.rows[1].cells[0];
    expect(ssd.text.paragraphs[0].runs[0].text).toBe('SSD');
    // a cell's margins, anchor and borders are the cell's own, not its text body's
    expect(ssd.text).toMatchObject({ anchor: 'middle', insets: [0, 2, 7.2, 3.6] });
    expect(ssd.borders).toEqual({ l: null, t: null, r: null, b: { color: '#CCCCCC', width: 2 } });

    const grouped = byKind(s3.shapes, 'shape').find((s) => textOf(s) === 'Inside a group')!;
    expect([grouped.x, grouped.y, grouped.w, grouped.h]).toEqual([500, 150, 200, 50]);

    const styled = byKind(s3.shapes, 'shape').find((s) => textOf(s) === 'Keypoint')!;
    expect(styled).toMatchObject({ geometry: 'roundRect', fill: '#4472C4' });
    expect(styled.line?.color).toBe('#223962');
    expect(styled.text!.paragraphs[0].runs[0].color).toBe('#FFFFFF');
  });

  it('gives back the deck’s media by name and nothing outside the media folder', async () => {
    const deck = await PptxDeck.load(await lectureDeck());
    expect((await deck.media('image1.png'))!.equals(TINY_PNG)).toBe(true);
    expect(await deck.media('../slides/slide1.xml')).toBeNull();
    expect(await deck.media('missing.png')).toBeNull();
    expect(() => deck.slide(5)).toThrow();
  });
});

describe('drawing lines, arrows and shapes that are not boxes', () => {
  const own = async (shapes: string, extra: { media?: Record<string, string>; files?: Record<string, Buffer> } = {}) => {
    const deck = await PptxDeck.load(await makePptx({ files: extra.files, slides: [{ shapes, media: extra.media }] }));
    return deck.slide(1).shapes.filter((s) => !('inherited' in s && s.inherited));
  };

  it('reads a line as its path, flipped as the deck has it, with its dashes and the arrowhead at its end', async () => {
    const [s] = await own(line([100, 100, 200, 50], { flipH: true, tail: 'stealth lg', width: 2, color: 'FF0000', dash: 'dash' }));
    expect(s).toMatchObject({ kind: 'shape', x: 100, y: 100, w: 200, h: 50, geometry: 'other', fill: null, line: { color: '#FF0000', width: 2, dash: [8, 6] } });
    if (s.kind !== 'shape') throw new Error('not a shape');
    // from the top right corner to the bottom left one, stopping under the arrowhead, which points that way
    expect(s.paths![0]).toMatchObject({ fill: null, stroke: true });
    expect(s.paths![0].d).toMatch(/^M200 0L4\.\d+ 48\.\d+$/);
    expect(s.paths![1]).toMatchObject({ fill: 'line', stroke: false });
    expect(s.paths![1].d).toMatch(/^M0 50L/);
    // the flip is in the path already; the box keeps it for the text in it
    expect(s.flipH).toBe(true);
  });

  it('reads connectors, which have no text of their own', async () => {
    const [a, b, c] = await own(
      box([100, 100, 80, 40], { id: 41 }) + box([300, 200, 80, 40], { id: 42 }) + line([180, 120, 120, 100], { prst: 'bentConnector3', tail: 'triangle', connect: { from: 41, to: 42 } }),
    );
    expect([a.kind, b.kind]).toEqual(['shape', 'shape']);
    expect(c).toMatchObject({ kind: 'shape', geometry: 'other', text: null, line: { color: '#000000' } });
    if (c.kind !== 'shape') throw new Error('not a shape');
    expect(c.paths![0].d).toMatch(/^M0 0L60 0L60 100L\d/);
  });

  it('draws a preset shape it knows by its outline, and one it does not as its box', async () => {
    const [arrow, scroll] = await own(box([100, 100, 100, 50], { prst: 'rightArrow' }) + box([300, 100, 100, 50], { prst: 'verticalScroll' }));
    expect(arrow).toMatchObject({ geometry: 'other', fill: '#FFFF00', line: { color: '#0000FF' } });
    if (arrow.kind !== 'shape' || scroll.kind !== 'shape') throw new Error('not shapes');
    expect(arrow.paths).toEqual([{ d: 'M0 12.5L75 12.5L75 0L100 25L75 50L75 37.5L0 37.5Z', fill: 'shape', stroke: true }]);
    expect(scroll.paths).toBeUndefined();
  });

  it('keeps text that runs down the box, and the box turned', async () => {
    const [up, east] = await own(
      textBox([40, 100, 30, 80], ['Entropy'], undefined, { bodyPr: ' vert="vert270"' }) + textBox([90, 100, 30, 80], ['Entropy'], undefined, { bodyPr: ' vert="eaVert"', xfrm: ' rot="10800000"' }),
    );
    if (up.kind !== 'shape' || east.kind !== 'shape') throw new Error('not shapes');
    expect(up.text!.vertical).toBe('up');
    expect(east.text!.vertical).toBe('eastAsian');
    expect(east.rotate).toBe(180);
  });

  it('draws a formula as the picture PowerPoint keeps of it, and still reads the words beside it', async () => {
    const deck = await makePptx({
      files: { 'image9.png': TINY_PNG },
      slides: [{ shapes: placeholder('title', null, ['Entropy']) + formula([100, 200, 300, 40], 'rId7', 'H(X)', 'The entropy is'), media: { rId7: 'image9.png' } }],
    });
    const loaded = await PptxDeck.load(deck);
    const shapes = loaded.slide(1).shapes.filter((s) => !('inherited' in s && s.inherited));
    const pic = shapes.find((s) => s.kind === 'picture');
    // the picture is stretched a fifth further down than the box, so the box shows the top of it
    expect(pic).toMatchObject({ kind: 'picture', x: 100, y: 200, w: 300, h: 40, media: 'image9.png' });
    if (pic?.kind !== 'picture') throw new Error('no picture');
    expect(pic.crop!.b).toBeCloseTo(0.2 / 1.2, 4);
    expect(shapes.filter((s) => s.kind === 'shape' && s.role === 'other')).toHaveLength(0);
    const doc = await loaded.toParsedDocument('x');
    expect(doc.paragraphs.map((p) => p.text)).toEqual(['Entropy', 'The entropy is']);
  });
});

describe('PowerPoint routes', () => {
  it('uploads a deck and serves each slide’s layout and its pictures', async () => {
    const storage = new SqliteStorageAdapter({ filename: join(dir, 'routes.db'), sourcesDir: join(dir, 'data', 'sources') });
    const app = buildServer({ storage, parser: new LocalDocumentParser(), dataDir: join(dir, 'data') });
    const ws = (await app.inject({ method: 'POST', url: '/api/workspaces', payload: { title: 'w' } })).json().workspace;

    const boundary = '----maxlec';
    const res = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${ws.id}/sources/upload`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="lecture 5.pptx"\r\nContent-Type: ${PPTX_MIME}\r\n\r\n`),
        await lectureDeck(),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
    expect(res.statusCode).toBe(201);
    const { source, pageCount } = res.json();
    expect(source).toMatchObject({ kind: 'pptx', fileName: 'lecture 5.pptx', mimeType: PPTX_MIME, pageCount: 4 });
    expect(pageCount).toBe(4);

    const slide = await app.inject({ method: 'GET', url: `/api/sources/${source.id}/slides/2` });
    expect(slide.statusCode).toBe(200);
    expect(slide.json()).toMatchObject({ number: 2, count: 4, width: 960 });

    const img = await app.inject({ method: 'GET', url: `/api/sources/${source.id}/media/image1.png` });
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.rawPayload.equals(TINY_PNG)).toBe(true);

    expect((await app.inject({ method: 'GET', url: `/api/sources/${source.id}/slides/9` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/sources/${source.id}/media/..%2Fslides%2Fslide1.xml` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/sources/${source.id}/media/image2.emf` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/sources/nope/slides/1' })).statusCode).toBe(404);
    await app.close();
    storage.close();
  });
});
