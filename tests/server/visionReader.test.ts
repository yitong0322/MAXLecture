import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mergePasses, VisionPageReader, type RawLine, type RunScript } from '../../src/server/parser/visionReader';
import type { PageReading } from '../../src/shared/adapters';
import type { Corners } from '../../src/shared/types';

const fixtures = join(__dirname, '..', 'fixtures', 'parser');

const level = (x: number, y: number, w: number, h: number): Corners => [x, y, x + w, y, x, y + h];

function raw(text: string, corners: Corners, confidence = 1): RawLine {
  return { text, confidence, corners, words: [{ text, at: 0, corners }] };
}

describe('mergePasses', () => {
  it('keeps a line with Chinese in it as the reading for both languages saw it', () => {
    const both = [raw('第三讲 图像滤波 Image Filtering', level(0.1, 0.1, 0.6, 0.03), 0.5)];
    const english = [raw('Ei# EME Image Filtering', level(0.1, 0.1, 0.6, 0.03))];
    expect(mergePasses(both, english).map((l) => l.text)).toEqual(['第三讲 图像滤波 Image Filtering']);
  });

  it('takes the English reading of a line without Chinese, where it saw the same line', () => {
    const both = [raw('An eage is a place', level(0.1, 0.2, 0.6, 0.02), 0.5), raw('telis how strong', level(0.1, 0.23, 0.5, 0.02), 0.5)];
    const english = [raw('An edge is a place', level(0.1, 0.2, 0.61, 0.02)), raw('tells how', level(0.1, 0.23, 0.2, 0.02))];
    // the second English line is only part of the line: the reading for both languages stays
    expect(mergePasses(both, english).map((l) => l.text)).toEqual(['An edge is a place', 'telis how strong']);
  });

  it('gives a word whose place was not told the place it has in its line', () => {
    const line: RawLine = {
      text: 'ab cd',
      confidence: 1,
      corners: level(0.1, 0.5, 0.5, 0.02),
      words: [{ text: 'ab', at: 0, corners: level(0.1, 0.5, 0.2, 0.02) }, { text: 'cd', at: 3, corners: null }],
    };
    const [{ words }] = mergePasses([line], []);
    expect(words.map((w) => w.text)).toEqual(['ab', 'cd']);
    expect(words[1].corners).toEqual([0.4, 0.5, 0.6, 0.5, 0.4, 0.52]);
  });
});

/** A reading of a page as the script prints it. */
const printed = (page: number) =>
  JSON.stringify({ page, size: [600, 800], passes: [[raw(`page ${page}`, level(0.1, 0.1, 0.3, 0.02))], []] });

describe('VisionPageReader', () => {
  function reader(script: (pages: number[], say: (line: string) => void, signal: AbortSignal) => Promise<{ code: number | null; stderr: string }>, options: { batch?: number; stallMs?: number; firstStallMs?: number } = {}) {
    const runs: string[][] = [];
    const run: RunScript = (args, onLine, signal) => {
      runs.push(args);
      return script(args[1].split(',').map(Number), onLine, signal);
    };
    return { runs, reader: new VisionPageReader({ run, platform: 'darwin', ...options }) };
  }
  const collect = async (r: VisionPageReader, pages: number[], signal?: AbortSignal) => {
    const got: PageReading[] = [];
    await r.readPages('/a.pdf', pages, (reading) => got.push(reading), signal);
    return got;
  };

  it('reads the pages a few at a time and gives each as it comes', async () => {
    const { reader: r, runs } = reader(async (pages, say) => {
      pages.forEach((p) => say(printed(p)));
      return { code: 0, stderr: '' };
    }, { batch: 2 });
    const got = await collect(r, [1, 2, 5]);
    expect(runs).toEqual([['/a.pdf', '1,2'], ['/a.pdf', '5']]);
    expect(got).toEqual([1, 2, 5].map((page) => ({ page, size: { w: 600, h: 800 }, lines: [expect.objectContaining({ text: `page ${page}` })] })));
  });

  it('goes on after a page that cannot be read', async () => {
    const { reader: r } = reader(async (pages, say) => {
      pages.forEach((p) => say(p === 2 ? JSON.stringify({ page: 2, error: 'Vision failed' }) : printed(p)));
      return { code: 0, stderr: '' };
    });
    expect(await collect(r, [1, 2, 3])).toEqual([
      expect.objectContaining({ page: 1 }),
      { page: 2, error: 'Vision failed' },
      expect.objectContaining({ page: 3, lines: expect.any(Array) }),
    ]);
  });

  it('when the reader stops on a page twice, that page has failed and the next ones are read again', async () => {
    const { reader: r, runs } = reader(async (pages, say) => {
      for (const p of pages) {
        if (p === 2) return { code: 1, stderr: 'execution error: the page broke it' };
        say(printed(p));
      }
      return { code: 0, stderr: '' };
    }, { batch: 4 });
    const got = await collect(r, [1, 2, 3, 4]);
    expect(got.map((g) => ('error' in g ? `${g.page}: ${g.error}` : g.page))).toEqual([1, '2: execution error: the page broke it', 3, 4]);
    expect(runs.map((a) => a[1])).toEqual(['1,2,3,4', '2,3,4', '3,4']);
  });

  /** A run that says nothing about `stuck` pages until it is stopped, the first `times` it gets them. */
  const stuckOn = (stuck: number[], times = Infinity) => {
    let seen = 0;
    return (pages: number[], say: (line: string) => void, signal: AbortSignal) =>
      new Promise<{ code: number | null; stderr: string }>((resolve) => {
        for (const p of pages) {
          if (stuck.includes(p) && seen++ < times) {
            signal.addEventListener('abort', () => resolve({ code: null, stderr: '' }));
            return;
          }
          say(printed(p));
        }
        resolve({ code: 0, stderr: '' });
      });
  };

  it('stops a page that takes too long, tries it once more and then goes on with the next', async () => {
    const { reader: r, runs } = reader(stuckOn([1]), { batch: 1, stallMs: 30, firstStallMs: 30 });
    const got = await collect(r, [1, 2]);
    expect(got[0]).toMatchObject({ page: 1, error: expect.stringMatching(/too long/) });
    expect(got[1]).toMatchObject({ page: 2, lines: expect.any(Array) });
    expect(runs.map((a) => a[1])).toEqual(['1', '1', '2']);
  });

  it('reads a page that got stuck once when it is tried again', async () => {
    const { reader: r } = reader(stuckOn([2], 1), { batch: 4, stallMs: 30, firstStallMs: 30 });
    expect((await collect(r, [1, 2, 3])).map((g) => ('error' in g ? g.error : g.page))).toEqual([1, 2, 3]);
  });

  it('gives the first page of a run longer, while Vision gets ready', async () => {
    const { reader: r } = reader(
      async (pages, say, signal) => {
        // stopped, it says nothing more
        await new Promise((ready) => setTimeout(ready, 80));
        if (signal.aborted) return { code: null, stderr: '' };
        pages.forEach((p) => say(printed(p)));
        return { code: 0, stderr: '' };
      },
      { batch: 2, stallMs: 30, firstStallMs: 1000 },
    );
    expect((await collect(r, [1, 2])).map((g) => ('error' in g ? g.error : g.page))).toEqual([1, 2]);
  });

  it('stops when asked, without marking the pages it did not get to', async () => {
    const stop = new AbortController();
    const { reader: r } = reader(async (pages, say) => {
      say(printed(pages[0]));
      stop.abort();
      return { code: null, stderr: '' };
    }, { batch: 1 });
    expect((await collect(r, [1, 2, 3], stop.signal)).map((g) => g.page)).toEqual([1]);
  });

  it('can read when Vision knows Chinese and English, and not elsewhere', async () => {
    const languages = (list: string[]): RunScript => async (_args, onLine) => {
      onLine(JSON.stringify({ languages: list }));
      return { code: 0, stderr: '' };
    };
    expect(await new VisionPageReader({ run: languages(['en-US', 'zh-Hans', 'zh-Hant']), platform: 'darwin' }).available()).toBe(true);
    expect(await new VisionPageReader({ run: languages(['en-US']), platform: 'darwin' }).available()).toBe(false);
    expect(await new VisionPageReader({ run: languages(['en-US', 'zh-Hans']), platform: 'linux' }).available()).toBe(false);
  });
});

// The real reader on this Mac, on a PDF made for this test (tests/fixtures/parser/makeScannedPdf.js): a page scanned a
// little askew with Chinese, English and a formula, a page scanned sideways and turned upright by the PDF, and a page
// with words of its own. Slow the first time Vision loads its languages, so only when asked: MAXLEC_VISION=1.
describe.skipIf(process.platform !== 'darwin' || !process.env.MAXLEC_VISION)('VisionPageReader on this Mac', () => {
  it('reads the words of scanned pages, upright or turned', { timeout: 180_000 }, async () => {
    const r = new VisionPageReader();
    expect(await r.available()).toBe(true);
    const got: PageReading[] = [];
    const started = Date.now();
    await r.readPages(join(fixtures, 'scanned-lecture.pdf'), [1, 2], (reading) => got.push(reading));
    console.log(`read ${got.length} pages in ${Date.now() - started} ms`);
    const text = (n: number) => {
      const reading = got.find((g) => g.page === n);
      return reading && 'lines' in reading ? reading.lines.map((l) => l.text).join('\n') : '';
    };
    expect(text(1)).toContain('图像滤波');
    expect(text(1)).toContain('Image Filtering');
    expect(text(2)).toContain('Lecture 3: Edge Detection');
    expect(text(2)).toContain('An edge is a place where the image intensity changes sharply.');
    // turned upright by the PDF: the page as shown is upright, and so are its lines
    const page2 = got.find((g) => g.page === 2);
    expect(page2 && 'lines' in page2 && page2.size.w < page2.size.h).toBe(true);
    const [tlx, tly, trx, tr_y] = page2 && 'lines' in page2 ? page2.lines[0].corners : [0, 0, 0, 1];
    expect(Math.abs(tr_y - tly)).toBeLessThan(0.02);
    expect(trx).toBeGreaterThan(tlx);
  });
});
