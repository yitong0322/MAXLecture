// Scans in the formats that pdfjs decodes with files of its own: without them their pages stay white.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const getDocument = vi.hoisted(() => vi.fn((_given: Record<string, unknown>) => ({ promise: Promise.resolve({ numPages: 1 }) })));
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument }));

import { clearPdfCache, loadPdfDocument, PdfFiles } from '../../src/web/components/shared/pdf';

afterEach(() => {
  clearPdfCache();
  vi.unstubAllGlobals();
});

describe('the files pdfjs decodes scans with', () => {
  it('are given to every document', async () => {
    await loadPdfDocument('/a.pdf');
    expect(getDocument).toHaveBeenCalledWith({ url: '/a.pdf', BinaryDataFactory: PdfFiles, useWorkerFetch: false });
  });

  it.each(['jbig2.wasm', 'openjpeg.wasm'])('has %s', async (filename) => {
    const asked = vi.fn(async (_url: string) => new Response(new Uint8Array([1, 2, 3])));
    vi.stubGlobal('fetch', asked);
    expect([...(await new PdfFiles().fetch({ kind: 'wasmUrl', filename }))]).toEqual([1, 2, 3]);
    expect(asked.mock.calls[0][0]).toContain(filename);
    // the name is that of a file in this version of pdfjs
    const pdfjs = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
    expect(existsSync(join(pdfjs, 'wasm', filename))).toBe(true);
  });

  it('says so when a file is not there', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    await expect(new PdfFiles().fetch({ kind: 'wasmUrl', filename: 'jbig2.wasm' })).rejects.toThrow('404');
    await expect(new PdfFiles().fetch({ kind: 'cMapUrl', filename: 'x.bcmap' })).rejects.toThrow('x.bcmap');
  });
});
