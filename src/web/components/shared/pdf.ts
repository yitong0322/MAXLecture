// pdfjs-dist loading for the PDF drawer and SourceBox thumbnails.
// pdfjs is imported lazily (it is large and only needed once a PDF is shown); documents are cached per URL
// so many SourceBoxes of the same file share one download and one parsed document.
import type { PDFDocumentProxy } from 'pdfjs-dist';

type PdfjsModule = typeof import('pdfjs-dist');

let pdfjsPromise: Promise<PdfjsModule> | null = null;
const documents = new Map<string, Promise<PDFDocumentProxy>>();

/** What pdfjs decodes scans with: fax (CCITT) and JBIG2, and JPEG 2000. Without them it leaves such a page white and
 * says nothing. The build gives these files names of its own, so pdfjs gets them by name here, not from a folder. */
const DECODERS: Record<string, () => Promise<{ default: string }>> = {
  'jbig2.wasm': () => import('pdfjs-dist/wasm/jbig2.wasm?url'),
  'openjpeg.wasm': () => import('pdfjs-dist/wasm/openjpeg.wasm?url'),
};

/** The files pdfjs asks for while it reads a document (its `BinaryDataFactory`). */
export class PdfFiles {
  async fetch({ filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const decoder = DECODERS[filename];
    if (!decoder) throw new Error(`MAXLecture has no ${filename}`);
    const res = await fetch((await decoder()).default);
    if (!res.ok) throw new Error(`${filename}: ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }
}

export function loadPdfjs(): Promise<PdfjsModule> {
  pdfjsPromise ??= (async () => {
    const pdfjs = await import('pdfjs-dist');
    if (pdfjs.GlobalWorkerOptions && !pdfjs.GlobalWorkerOptions.workerSrc) {
      try {
        const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      } catch {
        /* no bundler asset support (tests): pdfjs falls back to its fake worker */
      }
    }
    return pdfjs;
  })();
  pdfjsPromise.catch(() => {
    pdfjsPromise = null;
  });
  return pdfjsPromise;
}

/** Load (once) and cache a PDF document by URL. A failed load is not cached. */
export function loadPdfDocument(url: string): Promise<PDFDocumentProxy> {
  let doc = documents.get(url);
  if (!doc) {
    doc = loadPdfjs().then((pdfjs) => pdfjs.getDocument({ url, BinaryDataFactory: PdfFiles, useWorkerFetch: false }).promise);
    documents.set(url, doc);
    doc.catch(() => {
      if (documents.get(url) === doc) documents.delete(url);
    });
  }
  return doc;
}

/** Drop cached documents (tests; or after a source is deleted). */
export function clearPdfCache(): void {
  documents.clear();
}
