// The first step of importing a PDF with pages that are pictures of words (scans): the pages are read one after another
// (DocumentParserAdapter.readScannedPages), each reported as `scan_progress`, and kept as they come, so that an import
// stopped half way does not read them again.
import type { DocumentParserAdapter, StorageAdapter } from '../../shared/adapters';
import type { IngestSseEvent, ParsedDocument } from '../../shared/types';

/** What is read is kept at most this often while the pages are read, and once at the end. */
const KEEP_EVERY_MS = 2000;

export interface ReadScansParams {
  storage: StorageAdapter;
  parser: DocumentParserAdapter;
  sourceId: string;
  filePath: string;
  doc: ParsedDocument;
  onEvent: (ev: IngestSseEvent) => void;
  signal?: AbortSignal;
}

type ScanProgress = Extract<IngestSseEvent, { type: 'scan_progress' }>;

function progress(sourceId: string, doc: ParsedDocument): ScanProgress {
  const scanned = doc.scanned ?? [];
  return {
    type: 'scan_progress',
    sourceId,
    done: scanned.filter((s) => s.read || s.failed).length,
    total: scanned.length,
    failed: scanned.filter((s) => s.failed).map((s) => s.page),
  };
}

/** The document with its pages that are pictures read, and what was read among its paragraphs. That all are read is
 * said only once it is kept: pages of the file shown meanwhile then ask for their words (GET …/words/:n). */
export async function readScans({ storage, parser, sourceId, filePath, doc, onEvent, signal }: ReadScansParams): Promise<ParsedDocument> {
  if (!parser.readScannedPages || !doc.scanned?.length) return doc;
  const waiting = doc.scanned.some((s) => !s.read);
  if (waiting) onEvent({ ...progress(sourceId, doc), done: doc.scanned.filter((s) => s.read).length, failed: [] });
  let kept = Date.now();
  let keeping = Promise.resolve();
  const read = await parser.readScannedPages(filePath, doc, (now) => {
    const ev = progress(sourceId, now);
    if (ev.done < ev.total) onEvent(ev);
    if (Date.now() - kept < KEEP_EVERY_MS) return;
    kept = Date.now();
    keeping = keeping.then(() => storage.saveParsedDocument(sourceId, now)).catch(() => {});
  }, signal);
  await keeping;
  if (waiting || JSON.stringify(read.paragraphs) !== JSON.stringify(doc.paragraphs)) await storage.saveParsedDocument(sourceId, read);
  const last = progress(sourceId, read);
  if (waiting && last.done === last.total) onEvent(last);
  return read;
}
