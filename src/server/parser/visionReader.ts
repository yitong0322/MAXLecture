// Reads the words off pages of a PDF that are pictures (scans) with the text recognition macOS has built in (Vision),
// on this computer, without a network or a model: a small JavaScript for Automation script, run by /usr/bin/osascript,
// draws each page with PDFKit and asks Vision for its lines, with the place of every word, so that they can be found
// and selected on the page like the words of any PDF.
//
// Each page is read twice, once for Chinese and English together and once for English alone: read together, English
// comes out with mistakes ("eage" for "edge"); read alone, Chinese is lost. A line with Chinese in it is taken from
// the first reading, a line without from the second (./scans.ts merges what is read into the document).
//
// The script cannot free what it uses until it ends (about 55 MB a page), so it reads a few pages at a time. Now and
// then Vision does not come back from a page (seen on a Mac under heavy load: it waits for the Neural Engine for
// ever); such a run is stopped and the page tried once more in a new one.
import { spawn } from 'node:child_process';
import type { PageReaderAdapter, PageReading } from '../../shared/adapters';
import type { Corners, ReadLine, ReadWord } from '../../shared/types';
import { boxOfCorners } from './scans';

/** Pages read by one run of the script. */
const BATCH = 4;
/** A run that says nothing for this long after a page is stopped (a page takes well under a second). */
const STALL_MS = 30_000;
/** The same for the first page of a run: the first time of all, Vision may take a minute to load its languages. */
const FIRST_STALL_MS = 150_000;
/** Times a page is tried when its run stops on it. */
const TRIES = 2;
/** Of two readings of the same line, this much of their boxes is the same. */
const SAME_LINE = 0.6;
const CJK = /[\u2E80-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/;

/** A word as the script prints it: where it starts in its line, and its corners when Vision told them. */
export interface RawWord { text: string; at: number; corners: Corners | null }
export interface RawLine { text: string; confidence: number; corners: Corners; words: RawWord[] }

/** Runs the script with these arguments, giving each line it prints; the signal stops it. */
export type RunScript = (args: string[], onLine: (line: string) => void, signal: AbortSignal) => Promise<{ code: number | null; stderr: string }>;

// Reads the pages given as `<file> <1,2,...>` and prints one line of JSON for each: { page, size: [w, h] (points, as
// shown), passes: [lines read for Chinese and English, lines read for English] } or { page, error }. A line:
// { text, confidence, corners, words: [{ text, at, corners }] }, corners as fractions of the page from its top left.
// Given `languages` it prints { languages } that Vision can read.
export const READ_SCRIPT = String.raw`
ObjC.import('Foundation'); ObjC.import('AppKit'); ObjC.import('Quartz'); ObjC.import('Vision');
const out = $.NSFileHandle.fileHandleWithStandardOutput;
const say = (o) => out.writeData($(JSON.stringify(o) + '\n').dataUsingEncoding($.NSUTF8StringEncoding));
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const corner = (p) => [r4(p.x), r4(1 - p.y)];
const cornersOf = (o) => [...corner(o.topLeft), ...corner(o.topRight), ...corner(o.bottomLeft)];
const WORD = new RegExp('[\\u2E80-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFFEF\\u3000-\\u303F]+|[^\\s\\u2E80-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFFEF\\u3000-\\u303F]+', 'g'); // escaped twice: the script is kept as written
const SCALE = 2.5, MOST = 4000;
function picture(page) {
  const b = page.boundsForBox(1);
  const turned = Number(page.rotation) % 180 !== 0;
  const W = turned ? b.size.height : b.size.width, H = turned ? b.size.width : b.size.height;
  const s = Math.min(SCALE, MOST / Math.max(W, H));
  const w = Math.max(1, Math.round(W * s)), h = Math.max(1, Math.round(H * s));
  const shown = page.thumbnailOfSizeForBox($.NSMakeSize(w, h), 1);
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, w, h, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
  $.NSColor.whiteColor.set;
  $.NSBezierPath.fillRect($.NSMakeRect(0, 0, w, h));
  shown.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, w, h), $.NSZeroRect, 2, 1);
  $.NSGraphicsContext.restoreGraphicsState;
  return { image: rep.CGImage, size: [r4(W), r4(H)] };
}
function read(image, languages) {
  const request = $.VNRecognizeTextRequest.alloc.init;
  request.recognitionLevel = 0;
  request.usesLanguageCorrection = true;
  request.recognitionLanguages = $(languages);
  const handler = $.VNImageRequestHandler.alloc.initWithCGImageOptions(image, $({}));
  const error = $();
  if (!handler.performRequestsError($([request]), error)) throw new Error('Vision could not read the page');
  const found = request.results;
  const lines = [];
  for (let i = 0; i < found.count; i++) {
    const seen = found.objectAtIndex(i);
    const best = seen.topCandidates(1).objectAtIndex(0);
    const text = best.string.js;
    const words = [];
    let m;
    WORD.lastIndex = 0;
    while ((m = WORD.exec(text))) {
      const box = best.boundingBoxForRangeError($.NSMakeRange(m.index, m[0].length), null);
      words.push({ text: m[0], at: m.index, corners: box && !box.isNil() ? cornersOf(box) : null });
    }
    lines.push({ text, confidence: r4(best.confidence), corners: cornersOf(seen), words });
  }
  return lines;
}
function run(argv) {
  if (argv[0] === 'languages') {
    say({ languages: ObjC.deepUnwrap($.VNRecognizeTextRequest.alloc.init.supportedRecognitionLanguagesAndReturnError(null)) });
    return;
  }
  const pages = String(argv[1]).split(',').map(Number);
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
  for (const n of pages) {
    try {
      if (!doc || doc.isNil()) throw new Error('The file cannot be opened');
      const page = n >= 1 && n <= doc.pageCount ? doc.pageAtIndex(n - 1) : null;
      if (!page || page.isNil()) throw new Error('The file has no page ' + n);
      const { image, size } = picture(page);
      say({ page: n, size, passes: [read(image, ['zh-Hans', 'en-US']), read(image, ['en-US'])] });
    } catch (e) {
      say({ page: n, error: String((e && e.message) || e) });
    }
  }
}
`;

const round = (v: number) => Math.round(v * 1e4) / 1e4;

/** Where the letters from `from` to `to` (shares of the line) stand on a line with these corners. */
function partOf(c: Corners, from: number, to: number): Corners {
  const [dx, dy] = [c[2] - c[0], c[3] - c[1]];
  return [c[0] + from * dx, c[1] + from * dy, c[0] + to * dx, c[1] + to * dy, c[4] + from * dx, c[5] + from * dy].map(round) as Corners;
}

function lineOf(raw: RawLine): ReadLine {
  const n = raw.text.length || 1;
  const words: ReadWord[] = raw.words.map((w) => ({ text: w.text, corners: w.corners ?? partOf(raw.corners, w.at / n, (w.at + w.text.length) / n) }));
  return { text: raw.text, confidence: raw.confidence, corners: raw.corners, words };
}

/** How much of two boxes is the same: what they share of what they cover together. */
function sameShare(a: Corners, b: Corners): number {
  const [p, q] = [boxOfCorners(a), boxOfCorners(b)];
  const w = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x);
  const h = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (p.w * p.h + q.w * q.h - w * h);
}

/** The lines of a page from its two readings: with Chinese in it from the first, without from the second where it saw the
 * same line. */
export function mergePasses(both: RawLine[], english: RawLine[]): ReadLine[] {
  const taken = new Set<number>();
  return both.map((line) => {
    if (!CJK.test(line.text)) {
      let best = -1;
      let most = 0;
      english.forEach((e, i) => {
        const share = taken.has(i) ? 0 : sameShare(line.corners, e.corners);
        if (share > most) [best, most] = [i, share];
      });
      if (most >= SAME_LINE) {
        taken.add(best);
        return lineOf(english[best]);
      }
    }
    return lineOf(line);
  });
}

function readingOf(printed: string): PageReading | null {
  try {
    const o = JSON.parse(printed) as { page?: unknown; error?: unknown; size?: [number, number]; passes?: [RawLine[], RawLine[]?] };
    if (typeof o.page !== 'number') return null;
    if (typeof o.error === 'string') return { page: o.page, error: o.error };
    if (!o.size || !o.passes) return null;
    return { page: o.page, size: { w: o.size[0], h: o.size[1] }, lines: mergePasses(o.passes[0] ?? [], o.passes[1] ?? []) };
  } catch {
    return null;
  }
}

export const runOsascript: RunScript = (args, onLine, signal) =>
  new Promise((resolve) => {
    let out = '';
    let err = '';
    let done = false;
    const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', READ_SCRIPT, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    const stop = () => child.kill('SIGKILL');
    const finish = (code: number | null) => {
      if (done) return;
      done = true;
      signal.removeEventListener('abort', stop);
      if (out.trim()) onLine(out);
      resolve({ code, stderr: err.trim() });
    };
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      out += chunk;
      for (let i = out.indexOf('\n'); i >= 0; i = out.indexOf('\n')) {
        const line = out.slice(0, i);
        out = out.slice(i + 1);
        if (line.trim()) onLine(line);
      }
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      err = (err + chunk).slice(-2000);
    });
    child.on('error', (e) => {
      err += e.message;
      finish(null);
    });
    child.on('close', (code) => finish(code));
  });

export class VisionPageReader implements PageReaderAdapter {
  private readonly run: RunScript;
  private readonly batch: number;
  private readonly stallMs: number;
  private readonly firstStallMs: number;
  private readonly platform: string;
  private ready?: Promise<boolean>;

  constructor(options: { run?: RunScript; batch?: number; stallMs?: number; firstStallMs?: number; platform?: string } = {}) {
    this.run = options.run ?? runOsascript;
    this.batch = options.batch ?? BATCH;
    this.stallMs = options.stallMs ?? STALL_MS;
    this.firstStallMs = options.firstStallMs ?? FIRST_STALL_MS;
    this.platform = options.platform ?? process.platform;
  }

  available(): Promise<boolean> {
    this.ready ??= this.ask();
    return this.ready;
  }

  private async ask(): Promise<boolean> {
    if (this.platform !== 'darwin') return false;
    let languages: unknown = [];
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 30_000);
    try {
      await this.run(['languages'], (line) => {
        try {
          languages = (JSON.parse(line) as { languages?: unknown }).languages;
        } catch {
          /* not the answer */
        }
      }, stop.signal);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
    return Array.isArray(languages) && languages.includes('zh-Hans') && languages.includes('en-US');
  }

  async readPages(filePath: string, pages: number[], onPage: (reading: PageReading) => void, signal?: AbortSignal): Promise<void> {
    const queue = [...pages];
    const tries = new Map<number, number>();
    while (queue.length && !signal?.aborted) {
      const batch = queue.splice(0, this.batch);
      const got = new Set<number>();
      const stop = new AbortController();
      const abort = () => stop.abort();
      signal?.addEventListener('abort', abort, { once: true });
      let stalled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const wait = (ms: number) => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          stalled = true;
          stop.abort();
        }, ms);
      };
      wait(this.firstStallMs);
      let stderr = '';
      try {
        ({ stderr } = await this.run([filePath, batch.join(',')], (line) => {
          wait(this.stallMs);
          const reading = readingOf(line);
          if (!reading || !batch.includes(reading.page) || got.has(reading.page) || signal?.aborted) return;
          got.add(reading.page);
          onPage(reading);
        }, stop.signal));
      } catch (e) {
        stderr = e instanceof Error ? e.message : String(e);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      }
      if (signal?.aborted) return;
      // the run ended on a page: it is tried again in a new run, and after that it has failed; the pages after it
      // get a new run
      const missing = batch.filter((p) => !got.has(p));
      if (!missing.length) continue;
      const [page] = missing;
      const tried = (tries.get(page) ?? 0) + 1;
      tries.set(page, tried);
      if (tried < TRIES) {
        queue.unshift(...missing);
        continue;
      }
      onPage({ page, error: stalled ? 'Reading the page took too long' : stderr || 'The reader stopped on this page' });
      queue.unshift(...missing.slice(1));
    }
  }
}

/** The reader of this computer, if it has one. */
export function createPageReader(): PageReaderAdapter | undefined {
  return process.platform === 'darwin' ? new VisionPageReader() : undefined;
}
