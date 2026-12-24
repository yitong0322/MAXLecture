// The pages of the original in the exports: each once in the file, figures and cut-outs as pieces of them.
import { JSDOM } from 'jsdom';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildOfflineHtml, buildPrintHtml } from '../../src/server/export/exportService';
import { drawPdfPages, type DrawnPage, type PageDrawer } from '../../src/server/export/pagePictures';
import { createBox } from '../../src/shared/factories';
import type { ExportOptions, FoldBox, WorkspaceSnapshot } from '../../src/shared/types';
import type { SlideLayout } from '../../src/shared/slides';
import { makeSampleSnapshot, SAMPLE_IDS } from '../helpers';
import { makeLecture } from '../helpers/lecture';

const options = (over: Partial<ExportOptions> = {}): ExportOptions => ({ format: 'html', view: 'read', level: 'full', ...over });
const dom = (html: string) => new JSDOM(html).window.document;
const count = (s: string, part: string) => s.split(part).length - 1;
const picture = (n: number) => `data:image/jpeg;base64,PAGE${n}`;

/** Draws every page asked for, and keeps which. */
function drawer(size = 0) {
  const asked: number[] = [];
  const draw: PageDrawer = async function* (_source, pages) {
    for (const page of pages) {
      asked.push(page);
      yield { page, size: { w: 800, h: 600 }, image: picture(page) + 'A'.repeat(size) };
    }
  };
  return { asked, draw };
}

function sample(): WorkspaceSnapshot {
  const snap = makeSampleSnapshot();
  const card = snap.boxes.find((b) => b.id === SAMPLE_IDS.foldA) as FoldBox;
  card.payload.sourceId = SAMPLE_IDS.source;
  card.payload.figures = [{ pageNumber: 4, crop: { x: 0.5, y: 0.25, w: 0.25, h: 0.5 }, size: { w: 200, h: 300 } }];
  const cut = snap.boxes.find((b) => b.id === SAMPLE_IDS.sourceBox);
  if (cut?.type === 'source') Object.assign(cut.payload, { sourceFileId: SAMPLE_IDS.source, pageNumber: 3, cropRect: { x: 0, y: 0, w: 0.5, h: 0.5 }, imageUrl: null });
  return snap;
}
const html = (snap: WorkspaceSnapshot, draw: PageDrawer, over: Partial<ExportOptions> = {}) => buildOfflineHtml(snap, options(over), async () => null, { drawPages: draw });

describe('the pages of the original in the offline page', () => {
  it('stand where its words were, each page once in the file, with the words at hand', async () => {
    const out = await html(sample(), drawer().draw);
    for (const n of [3, 4]) expect(count(out, picture(n))).toBe(1);
    const original = dom(out).querySelector(`#card-${SAMPLE_IDS.foldA} .mx-original`)!;
    expect([...original.querySelectorAll('.mx-pic')].map((p) => p.getAttribute('aria-label'))).toEqual(['P.3', 'P.4']);
    expect(original.querySelector(':scope > p')).toBeNull();
    expect(original.querySelector('details')!.textContent).toContain('最小化 f(x)');
  });

  it('a page two cards speak about is there once; the second leads to it', async () => {
    const snap = sample();
    const b = snap.boxes.find((x) => x.id === SAMPLE_IDS.foldB) as FoldBox;
    b.payload.sourceId = SAMPLE_IDS.source;
    b.payload.paragraphs = [{ sourceParagraphIndex: 9, text: '还是第四页', pageNumber: 4 }];
    const page = dom(await html(snap, drawer().draw));
    const original = page.querySelector(`#card-${SAMPLE_IDS.foldB} .mx-original`)!;
    expect(original.querySelector('.mx-pic')).toBeNull();
    const link = original.querySelector('a')!;
    expect(link.textContent).toBe('P.4');
    expect(page.getElementById(link.getAttribute('href')!.slice(1))!.querySelector('.mx-pic')).not.toBeNull();
  });

  it('what is marked on a page is drawn over it', async () => {
    const snap = sample();
    const quote = { text: 'x', sourceId: SAMPLE_IDS.source, page: 4, rects: [{ x: 0.1, y: 0.1, w: 0.5, h: 0.1 }] };
    snap.boxes.push(createBox({ type: 'highlight', workspaceId: snap.workspace.id, payload: { quote, color: 'pink' } }));
    const pics = dom(await html(snap, drawer().draw)).querySelectorAll(`#card-${SAMPLE_IDS.foldA} .mx-original .mx-pic`);
    expect([...pics].map((p) => [...p.querySelectorAll('path')].filter((d) => d.getAttribute('fill') === 'var(--sk-pink-mid)').length)).toEqual([0, 1]);
  });

  it('a line under words on a page is drawn under them, dark on the paper and light on a dark ground', async () => {
    const snap = sample();
    const quote = (onDark: boolean) => ({ text: 'x', sourceId: SAMPLE_IDS.source, page: 4, rects: [{ x: 0.1, y: 0.1, w: 0.5, h: 0.1 }], ...(onDark ? { onDark } : {}) });
    for (const onDark of [false, true]) snap.boxes.push(createBox({ type: 'highlight', workspaceId: snap.workspace.id, payload: { quote: quote(onDark), color: 'blue', style: 'underline' } }));
    const pic = dom(await html(snap, drawer().draw)).querySelectorAll(`#card-${SAMPLE_IDS.foldA} .mx-original .mx-pic`)[1];
    expect([...pic.querySelectorAll('path.mx-ul-line')].map((p) => p.getAttribute('style'))).toEqual(['stroke:color-mix(in srgb, var(--sk-blue-solid) 50%, var(--sk-blue-on))', 'stroke:var(--sk-blue-mid)']);
    expect([...pic.querySelectorAll('path[fill]')].filter((p) => p.getAttribute('fill')!.includes('blue'))).toHaveLength(0);
  });

  it('figures and cut-outs are pieces of the page', async () => {
    const page = dom(await html(sample(), drawer().draw));
    const card = page.getElementById(`card-${SAMPLE_IDS.foldA}`)!;
    const figure = card.querySelector('.mx-figs > .mx-pic') as HTMLElement;
    expect([figure.style.getPropertyValue('--w'), figure.style.getPropertyValue('--r')]).toEqual(['160', '1.5']); // a tall one: as high as a figure may be, as on the canvas
    expect((figure.firstElementChild as HTMLElement).style.backgroundSize).toBe('400% 200%');
    expect((figure.firstElementChild as HTMLElement).style.backgroundPosition).toBe('66.667% 50%');
    expect(card.querySelector(`[data-box-id="${SAMPLE_IDS.sourceBox}"] .mx-pic`)).not.toBeNull();
  });

  it('when there is no room for all of them, figures and cut-outs come first, and the rest stays words', async () => {
    const { draw, asked } = drawer(9_000_000);
    const snap = sample();
    (snap.boxes.find((b) => b.id === SAMPLE_IDS.foldA) as FoldBox).payload.paragraphs.push({ sourceParagraphIndex: 20, text: '第五页的字', pageNumber: 5 }, { sourceParagraphIndex: 21, text: '第六页的字', pageNumber: 6 });
    const out = await html(snap, draw);
    expect(out.length).toBeLessThan(22_000_000);
    expect(asked.slice(0, 2).sort()).toEqual([3, 4]);
    expect(out).toContain('<p><span class="mx-page">P.5</span>第五页的字</p>');
  });

  it('when a file cannot be drawn its words are there as before', async () => {
    const broken: PageDrawer = async function* () {
      throw new Error('no such file /Users/someone/x.pdf');
    };
    const page = dom(await html(sample(), broken));
    expect(page.querySelector('.mx-pic')).toBeNull();
    expect(page.querySelector(`#card-${SAMPLE_IDS.foldA} .mx-original > p`)).not.toBeNull();
  });

  it('a slide is drawn from its layout, its words escaped and its pictures once in the file', async () => {
    const at = { x: 10, y: 10, w: 100, h: 50 };
    const text = { insets: [0, 0, 0, 0], anchor: 'top', wrap: true, paragraphs: [{ align: 'left', indent: 0, marginLeft: 0, spaceBefore: 0, spaceAfter: 0, lineHeight: null, lineHeightPt: null, size: 20, bullet: null, runs: [{ text: '</script><b>见 /Users/someone/a.txt', size: 20, color: '#000000' }] }] };
    const slide = { number: 3, count: 9, width: 960, height: 540, hidden: false, background: null, shapes: [{ kind: 'shape', ...at, text, fill: null, line: null, geometry: 'rect' }, { kind: 'picture', ...at, media: 'image1.png', crop: null }] } as unknown as SlideLayout;
    const draw: PageDrawer = async function* (_s, pages) {
      for (const page of pages) yield { page, size: { w: 960, h: 540 }, slide, media: new Map([['image1.png', 'data:image/png;base64,MEDIA']]) } satisfies DrawnPage;
    };
    const out = await html(sample(), draw);
    expect(count(out, 'base64,MEDIA')).toBe(1);
    expect(out).not.toContain('/Users/');
    expect(count(out, '</script>')).toBe(1);
    expect(dom(out).querySelector('.mx-original .mx-pic')!.textContent).toContain('</script><b>见');
  });
});

describe('a file of questions', () => {
  it('has its pages, figures and formulas as a lecture does', async () => {
    const snap = sample();
    snap.workspace.exam = { year: '2023', name: '期末' };
    const card = snap.boxes.find((b) => b.id === SAMPLE_IDS.foldA) as FoldBox;
    card.payload.question = { year: '2023', exam: '期末', number: '3' };
    const page = dom(await html(snap, drawer().draw));
    expect(page.querySelectorAll(`#card-${SAMPLE_IDS.foldA} .mx-original .mx-pic`)).toHaveLength(2);
    expect(page.querySelector(`#card-${SAMPLE_IDS.foldA} .mx-figs .mx-pic`)).not.toBeNull();
  });
});

describe('the pages in print', () => {
  it('only those the view shows are drawn', async () => {
    const asked = async (over: Partial<ExportOptions>) => {
      const d = drawer();
      await buildPrintHtml(sample(), options({ format: 'pdf', ...over }), async () => null, { drawPages: d.draw });
      return d.asked.sort();
    };
    expect(await asked({ view: 'tree' })).toEqual([]);
    expect(await asked({ view: 'nested', level: 'topic' })).toEqual([]);
    expect(await asked({ view: 'nested', level: 'takeaway' })).toEqual([3, 4]);
  });

  it('no words to open, and no script', async () => {
    const out = await buildPrintHtml(sample(), options({ format: 'pdf' }), async () => null, { drawPages: drawer().draw });
    expect(out).not.toMatch(/<script\b|<details/);
    expect(dom(out).querySelectorAll(`#card-${SAMPLE_IDS.foldA} .mx-original .mx-pic`)).toHaveLength(2);
  });
});

describe('the original of a file without pages', () => {
  it('has its formulas typeset, and not again the heading above it', async () => {
    const snap = makeLecture({ kind: 'markdown', pageCount: null, tree: [{ title: '动量法', text: ['动量法', '速度 $v_t$ 累积'] }] });
    const original = dom(await buildOfflineHtml(snap, options(), async () => null)).querySelector('.mx-original')!;
    expect(original.querySelectorAll('p')).toHaveLength(1);
    expect(original.querySelector('.katex')).not.toBeNull();
    expect(original.textContent).not.toContain('$');
  });
});

describe.runIf(process.platform === 'darwin')('a PDF on a Mac', () => {
  it('is drawn page by page', async () => {
    const file = join(__dirname, '../fixtures/parser/exam-paper.pdf');
    const drawn: DrawnPage[] = [];
    for await (const p of drawPdfPages(file, [2, 1, 99])) drawn.push(p);
    expect(drawn.map((p) => p.page).sort()).toEqual([1, 2]);
    for (const p of drawn) expect('image' in p && p.image).toMatch(/^data:image\/jpeg;base64,\/9j\//);
  }, 30_000);
});
