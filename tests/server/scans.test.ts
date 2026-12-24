import { describe, expect, it } from 'vitest';
import type { PageContent } from '../../src/server/parser/pdfFigures';
import { paragraphsOfRead, scannedPagesOf, withoutOwn, withScansRead } from '../../src/server/parser/scans';
import type { Corners, ParsedDocument, ReadLine } from '../../src/shared/types';

const page = (n: number, parts: Partial<PageContent> = {}): PageContent => ({ n, W: 600, H: 800, images: [], paths: [], text: [], ...parts });

/** A level line read at x, y (fractions of the page), so long and so high; its words share the length by their letters. */
function line(text: string, x: number, y: number, w: number, h: number): ReadLine {
  const corners = (from: number, to: number): Corners => [x + from * w, y, x + to * w, y, x + from * w, y + h];
  let at = 0;
  const words = text.split(' ').map((word) => {
    const from = at / text.length;
    at += word.length + 1;
    return { text: word, corners: corners(from, (at - 1) / text.length) };
  });
  return { text, confidence: 1, corners: corners(0, 1), words };
}

/** The same line on a page turned a quarter to the right: it runs down the page, its top to the right. */
function turned({ text, confidence, corners: c, words }: ReadLine): ReadLine {
  // a point (x, y) of the level page is at (1 - y, x) on the turned one
  const turn = (k: Corners): Corners => [1 - k[1], k[0], 1 - k[3], k[2], 1 - k[5], k[4]];
  return { text, confidence, corners: turn(c), words: words.map((w) => ({ ...w, corners: turn(w.corners) })) };
}

describe('scannedPagesOf', () => {
  it('takes the pages that have a picture and no words of their own', () => {
    const pages = [
      page(1, { images: [{ x: 0, y: 0, w: 600, h: 800 }] }),
      page(2, { images: [{ x: 0, y: 0, w: 600, h: 800 }], text: [{ x: 50, y: 50, w: 500, h: 12, str: 'A page of a lecture with a good many words of its own on it.' }] }),
      page(3, { images: [{ x: 0, y: 0, w: 600, h: 800 }] }),
    ];
    const text = (n: number) => pages[n - 1].text.map((t) => t.str).join(' ');
    expect(scannedPagesOf(pages, text, 3).map((p) => p.page)).toEqual([1, 3]);
  });

  it('leaves out a page with nothing drawn on it', () => {
    expect(scannedPagesOf([page(1)], () => '', 1)).toEqual([]);
  });

  it('counts a drawing as something to read too, and a page it could not look at', () => {
    const pages = [page(1, { paths: [{ x: 100, y: 100, w: 300, h: 200 }] })];
    expect(scannedPagesOf(pages, () => '', 2).map((p) => p.page)).toEqual([1, 2]);
  });

  const whole = { x: 0, y: 0, w: 600, h: 800 };
  const stamp = (n: number) => ({ x: 20, y: 780, w: 560, h: 8, str: `ATTENTION: The Copyright Act applies to the use of this document. University Library, page ${n}` });
  const textOf = (pages: PageContent[]) => (n: number) => pages[n - 1].text.map((t) => t.str).join(' ');

  it('takes a scan with a notice on its pages, on some of them only too: the notice is no text of the page', () => {
    const pages = [1, 2, 3, 4, 5, 6, 7].map((n) => page(n, { images: [whole], text: n <= 2 ? [stamp(n)] : [] }));
    expect(scannedPagesOf(pages, textOf(pages), 7).map((p) => p.page)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('takes a page scanned in strips, and leaves out a stamped one with nothing drawn on it', () => {
    const strips = [0, 200, 400, 600].map((y) => ({ x: 0, y, w: 600, h: 200 }));
    const pages = [page(1, { images: strips, text: [stamp(1)] }), page(2, { text: [stamp(2)] })];
    expect(scannedPagesOf(pages, textOf(pages), 2).map((p) => p.page)).toEqual([1]);
  });

  it('leaves slides alone that have words besides their footer, or a picture on a part of them only', () => {
    const own = (n: number) => ({ x: 50, y: 50, w: 500, h: 12, str: `${'abcdef'[n]} slide of a lecture with a good many words of its own on it.` });
    const slides = [1, 2, 3].map((n) => page(n, { images: [whole], text: [own(n), stamp(n)] }));
    expect(scannedPagesOf(slides, textOf(slides), 3)).toEqual([]);
    const figures = [1, 2].map((n) => page(n, { images: [{ x: 100, y: 200, w: 300, h: 200 }], text: [stamp(n)] }));
    expect(scannedPagesOf(figures, textOf(figures), 2)).toEqual([]);
  });

  it('takes a page whose picture could not be decoded: there may be words on it', () => {
    const pages = [1, 2].map((n) => page(n, { unread: [whole], text: [stamp(n)] }));
    expect(scannedPagesOf(pages, textOf(pages), 2).map((p) => p.page)).toEqual([1, 2]);
    expect(scannedPagesOf([page(1, { unread: [whole] })], () => '', 1).map((p) => p.page)).toEqual([1]);
  });

  it('keeps where the few words of its own stand, as fractions of the page', () => {
    const pages = [page(1, { images: [{ x: 0, y: 0, w: 600, h: 800 }], text: [{ x: 60, y: 760, w: 120, h: 8, str: 'Scanned by X' }] })];
    const [scan] = scannedPagesOf(pages, () => 'Scanned by X', 1);
    expect(scan).toEqual({ page: 1, own: [{ x: 0.1, y: 0.95, w: 0.2, h: 0.01 }] });
  });
});

describe('withoutOwn', () => {
  it('leaves out a line that stands on words the page has of its own, and keeps the others', () => {
    const stamp = line('Scanned by X', 0.1, 0.95, 0.2, 0.01);
    const body = line('The gradient points uphill.', 0.1, 0.2, 0.6, 0.02);
    expect(withoutOwn([body, stamp], [{ x: 0.1, y: 0.948, w: 0.205, h: 0.014 }])).toEqual([body]);
  });
});

describe('paragraphsOfRead', () => {
  const size = { w: 600, h: 800 };

  it('puts the lines of a paragraph together and starts another after a gap', () => {
    const lines = [
      line('图像滤波是计算机视觉里最基本的', 0.1, 0.1, 0.8, 0.02),
      line('操作之一。', 0.1, 0.125, 0.2, 0.02),
      line('An edge is a place where the', 0.1, 0.2, 0.8, 0.02),
      line('intensity changes sharply.', 0.1, 0.225, 0.7, 0.02),
    ];
    expect(paragraphsOfRead({ size, lines }, 4)).toEqual([
      { index: 0, text: '图像滤波是计算机视觉里最基本的操作之一。', pageNumber: 4, recognized: true },
      { index: 0, text: 'An edge is a place where the intensity changes sharply.', pageNumber: 4, recognized: true },
    ]);
  });

  it('takes a line in larger letters for a heading', () => {
    const lines = [
      line('Lecture 3: Edge Detection', 0.1, 0.05, 0.6, 0.04),
      line('An edge is a place where the', 0.1, 0.12, 0.8, 0.02),
      line('intensity changes sharply.', 0.1, 0.145, 0.7, 0.02),
    ];
    const [head, body] = paragraphsOfRead({ size, lines }, 1);
    expect(head).toMatchObject({ text: 'Lecture 3: Edge Detection', headingLevel: 1 });
    expect(body.headingLevel).toBeUndefined();
  });

  it('reads a page that was scanned sideways the way its lines run', () => {
    const lines = [
      line('Lecture 3: Edge Detection', 0.1, 0.05, 0.6, 0.04),
      line('An edge is a place where the', 0.1, 0.12, 0.8, 0.02),
      line('intensity changes sharply.', 0.1, 0.145, 0.7, 0.02),
      line('Noise makes edges hard', 0.1, 0.22, 0.8, 0.02),
      line('to find.', 0.1, 0.245, 0.2, 0.02),
    ];
    const level = paragraphsOfRead({ size, lines }, 2);
    expect(level.map((p) => p.text)).toEqual(['Lecture 3: Edge Detection', 'An edge is a place where the intensity changes sharply.', 'Noise makes edges hard to find.']);
    expect(paragraphsOfRead({ size: { w: 800, h: 600 }, lines: lines.map(turned) }, 2)).toEqual(level);
  });
});

describe('withScansRead', () => {
  const doc: ParsedDocument = {
    title: 'scan',
    kind: 'pdf',
    pageCount: 3,
    paragraphs: [
      { index: 0, text: 'Page one has words of its own.', pageNumber: 1 },
      { index: 1, text: 'Page three too.', pageNumber: 3 },
    ],
    images: [],
    scanned: [{ page: 2, own: [], read: { size: { w: 600, h: 800 }, lines: [line('Read off the picture of page two.', 0.1, 0.1, 0.8, 0.02)] } }],
  };

  it('puts what was read among the paragraphs, in the order of the pages, numbered again', () => {
    expect(withScansRead(doc).paragraphs).toEqual([
      { index: 0, text: 'Page one has words of its own.', pageNumber: 1 },
      { index: 1, text: 'Read off the picture of page two.', pageNumber: 2, recognized: true },
      { index: 2, text: 'Page three too.', pageNumber: 3 },
    ]);
  });

  it('puts it after the words a page has of its own, and once however often it is asked', () => {
    const own = { ...doc, paragraphs: [...doc.paragraphs.slice(0, 1), { index: 1, text: 'Scanned by X', pageNumber: 2 }, { ...doc.paragraphs[1], index: 2 }] };
    const once = withScansRead(own);
    expect(once.paragraphs.map((p) => p.text)).toEqual(['Page one has words of its own.', 'Scanned by X', 'Read off the picture of page two.', 'Page three too.']);
    expect(withScansRead(once)).toEqual(once);
  });

  it('adds nothing for a page that could not be read', () => {
    const failed = { ...doc, scanned: [{ page: 2, own: [], failed: 'Vision failed' }] };
    expect(withScansRead(failed).paragraphs.map((p) => p.text)).toEqual(['Page one has words of its own.', 'Page three too.']);
  });
});
