// Programmable PageReaderAdapter for tests: what each page reads as, without Vision.
//
//   const reader = new FakePageReader({ 1: ['First line', 'Second line'], 2: new Error('Vision failed') });
//   reader.calls       // the pages asked for, call by call
import type { PageReaderAdapter, PageReading } from '../../src/shared/adapters';
import type { Corners, ReadLine } from '../../src/shared/types';

/** Lines one under the other from the top of the page, each word as wide as its letters. */
export function linesOf(texts: string[], top = 0.1, height = 0.02): ReadLine[] {
  return texts.map((text, i) => {
    const y = top + i * height * 1.4;
    const box = (from: number, to: number): Corners => [0.1 + from * 0.8, y, 0.1 + to * 0.8, y, 0.1 + from * 0.8, y + height];
    let at = 0;
    const words = text.split(' ').map((word) => {
      const from = at / text.length;
      at += word.length + 1;
      return { text: word, corners: box(from, (at - 1) / text.length) };
    });
    return { text, confidence: 1, corners: box(0, 1), words };
  });
}

export class FakePageReader implements PageReaderAdapter {
  readonly calls: number[][] = [];
  canRead = true;

  constructor(private pages: Record<number, string[] | ReadLine[] | Error> = {}) {}

  async available(): Promise<boolean> {
    return this.canRead;
  }

  async readPages(_filePath: string, pages: number[], onPage: (reading: PageReading) => void, signal?: AbortSignal): Promise<void> {
    this.calls.push(pages);
    for (const page of pages) {
      if (signal?.aborted) return;
      await Promise.resolve();
      const read = this.pages[page] ?? [];
      if (read instanceof Error) onPage({ page, error: read.message });
      else onPage({ page, size: { w: 600, h: 800 }, lines: typeof read[0] === 'string' ? linesOf(read as string[]) : (read as ReadLine[]) });
    }
  }
}
