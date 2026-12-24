// The pages of the original for the exports. A page of a PDF is drawn by macOS itself (PDFKit, run by /usr/bin/osascript
// as in parser/visionReader.ts) and kept as a JPEG; a slide is kept as its layout, which the export draws the way the app
// does. Each page is in the file once, whatever shows it: the original, a figure of a card, a cut-out. Without macOS, or
// when a file cannot be read, there are no pictures, and the export has the words of the original instead.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import type { SlideLayout } from '../../shared/slides';
import type { CropRect, Size, SourceDocument } from '../../shared/types';
import { BROWSER_IMAGE_TYPES, PptxDeck } from '../parser/pptx';

/** Drawn as a picture (a data: URI), or as a slide with its pictures by their names. */
export type DrawnPage = { page: number; size: Size } & ({ image: string } | { slide: SlideLayout; media: Map<string, string> });

/** Draws pages of a file, in about the order they are asked for; what cannot be drawn is left out. */
export type PageDrawer = (source: SourceDocument, pages: number[]) => AsyncIterable<DrawnPage>;

export const pageKey = (sourceId: string, page: number) => `${sourceId}:${page}`;
export const WHOLE: CropRect = { x: 0, y: 0, w: 1, h: 1 };

/** Pages to a run, and runs at once: a run keeps the memory of its pages until it ends. */
const BATCH = 12;
const RUNS = 3;
const RUN_MS = 60_000;
/** Sharp at twice the width a page is shown at. */
const PAGE_WIDTH = 1120;
const QUALITY = 0.72;

const DRAW_SCRIPT = String.raw`
ObjC.import('Foundation'); ObjC.import('AppKit'); ObjC.import('Quartz');
const out = $.NSFileHandle.fileHandleWithStandardOutput;
function run(argv) {
  const wide = Number(argv[2]), quality = Number(argv[3]);
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
  if (!doc || doc.isNil()) return;
  for (const n of String(argv[1]).split(',').map(Number)) {
    if (n < 1 || n > doc.pageCount) continue;
    const page = doc.pageAtIndex(n - 1), b = page.boundsForBox(1), turned = Number(page.rotation) % 180 !== 0;
    const W = turned ? b.size.height : b.size.width, H = turned ? b.size.width : b.size.height;
    const w = wide, h = Math.max(1, Math.round(wide * H / W));
    const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, w, h, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
    $.NSGraphicsContext.saveGraphicsState;
    $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
    $.NSColor.whiteColor.set;
    $.NSBezierPath.fillRect($.NSMakeRect(0, 0, w, h));
    page.thumbnailOfSizeForBox($.NSMakeSize(w, h), 1).drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, w, h), $.NSZeroRect, 2, 1);
    $.NSGraphicsContext.restoreGraphicsState;
    const jpeg = rep.representationUsingTypeProperties(3, $({ NSImageCompressionFactor: quality }));
    out.writeData($(n + ' ' + W + ' ' + H + ' ' + jpeg.base64EncodedStringWithOptions(0).js + '\n').dataUsingEncoding(4));
  }
}
`;

const drawBatch = (file: string, pages: number[]): Promise<DrawnPage[]> =>
  new Promise((resolve) => {
    const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', DRAW_SCRIPT, file, pages.join(','), String(PAGE_WIDTH), String(QUALITY)], { stdio: ['ignore', 'pipe', 'ignore'], timeout: RUN_MS });
    let out = '';
    child.stdout.setEncoding('latin1').on('data', (chunk: string) => (out += chunk));
    child.on('error', () => resolve([]));
    child.on('close', () =>
      resolve(
        out.split('\n').slice(0, -1).map((line) => {
          const [page, w, h, jpeg] = line.split(' ');
          return { page: Number(page), size: { w: Number(w), h: Number(h) }, image: `data:image/jpeg;base64,${jpeg}` };
        }),
      ),
    );
  });

export async function* drawPdfPages(file: string, pages: number[]): AsyncGenerator<DrawnPage> {
  if (process.platform !== 'darwin') return;
  const batches = Array.from({ length: Math.ceil(pages.length / BATCH) }, (_, i) => pages.slice(i * BATCH, (i + 1) * BATCH));
  const running: Array<Promise<DrawnPage[]>> = [];
  while (batches.length || running.length) {
    while (batches.length && running.length < RUNS) running.push(drawBatch(file, batches.shift()!));
    yield* await running.shift()!;
  }
}

async function* drawSlides(file: string, pages: number[]): AsyncGenerator<DrawnPage> {
  const deck = await PptxDeck.load(await readFile(file));
  const read = new Map<string, string>();
  for (const page of pages) {
    if (page < 1 || page > deck.count) continue;
    const slide = await deck.slide(page);
    const { background, shapes } = slide;
    const names = [...(background && 'media' in background ? [background.media] : []), ...shapes.flatMap((s) => (s.kind === 'picture' && s.media ? [s.media] : []))];
    for (const name of names) {
      const data = read.has(name) ? null : await deck.media(name);
      if (data) read.set(name, `data:${BROWSER_IMAGE_TYPES[extname(name).toLowerCase()]};base64,${Buffer.from(data).toString('base64')}`);
    }
    yield { page, size: { w: slide.width, h: slide.height }, slide, media: new Map(names.flatMap((n) => (read.has(n) ? [[n, read.get(n)!] as const] : []))) };
  }
}

/** `fileOf`: where the stored file is, null when it may not be read. */
export const drawStoredPages = (fileOf: (source: SourceDocument) => string | null): PageDrawer =>
  async function* (source, pages) {
    const file = fileOf(source);
    if (!file) return;
    if (source.kind === 'pdf') yield* drawPdfPages(file, pages);
    else if (source.kind === 'pptx') yield* drawSlides(file, pages);
  };

// ---------------------------------------------------------------------------

/** What the pictures may add to the file, in characters: it should open at once and still go into a mail. */
const ROOM = 20_000_000;

export interface PageWish { sourceId: string; page: number }

export interface PagePictures {
  pages: Map<string, DrawnPage>;
  /** The class that shows a picture, by its data: URI. */
  looks: Map<string, string>;
  css: string;
}

/** Draws what is asked for, the first things first, until the room is full. */
export async function drawnFor(wishes: readonly PageWish[], sources: readonly SourceDocument[], draw: PageDrawer | undefined, clean: (slide: SlideLayout) => SlideLayout): Promise<PagePictures> {
  const pages = new Map<string, DrawnPage>();
  const looks = new Map<string, string>();
  const css: string[] = [];
  let room = ROOM;
  const look = (uri: string) => {
    const name = `mx-i${looks.size}`;
    looks.set(uri, name);
    css.push(`.${name}{background-image:url(${uri})}`);
    room -= uri.length;
  };
  const wanted = new Map<string, number[]>();
  for (const { sourceId, page } of wishes) {
    const list = wanted.get(sourceId) ?? wanted.set(sourceId, []).get(sourceId)!;
    if (!list.includes(page)) list.push(page);
  }
  for (const source of draw ? sources : []) {
    const list = wanted.get(source.id);
    if (!list) continue;
    try {
      for await (const drawn of draw!(source, list)) {
        const uris = 'image' in drawn ? [drawn.image] : [...new Set(drawn.media.values())].filter((u) => !looks.has(u));
        if (uris.reduce((n, u) => n + u.length, 0) > room) break;
        for (const uri of uris) if (!looks.has(uri)) look(uri);
        pages.set(pageKey(source.id, drawn.page), 'slide' in drawn ? { ...drawn, slide: clean(drawn.slide) } : drawn);
      }
    } catch (e) {
      console.warn('[export] the pages of a file could not be drawn:', e instanceof Error ? e.message : e);
    }
  }
  return { pages, looks, css: css.join('') };
}
