// Reading a stored file and keeping what was read: the source of a document and its text. The upload does it at once
// for the file it is given (routes/sources.ts); a folder import does it for each lecture in turn, as its import comes.
import type { DocumentParserAdapter, StorageAdapter } from '../../shared/adapters';
import { nowIso } from '../../shared/factories';
import type { ParsedDocument, SourceDocument, SourceKind } from '../../shared/types';
import { KIND_MIME } from '../parser/localDocumentParser';

export interface StoredFile {
  workspaceId: string;
  sourceId: string;
  /** Where the file is kept: <dataDir>/sources/<workspaceId>/<sourceId><ext>. */
  storagePath: string;
  /** The name it had. */
  fileName: string;
  kind: SourceKind;
}

/** Throws what the parser throws (DocumentParseError codes such as EMPTY_OR_SCANNED_DOCUMENT); the file stays. */
export async function readStoredFile(
  deps: { storage: StorageAdapter; parser: DocumentParserAdapter },
  file: StoredFile,
): Promise<SourceDocument> {
  const { source } = await readAndKeep(deps, file);
  return source;
}

export async function readAndKeep(
  { storage, parser }: { storage: StorageAdapter; parser: DocumentParserAdapter },
  { workspaceId, sourceId, storagePath, fileName, kind }: StoredFile,
): Promise<{ source: SourceDocument; parsed: ParsedDocument }> {
  const mimeType = KIND_MIME[kind === 'url' ? 'html' : kind];
  const parsed = await parser.parseFile(storagePath, mimeType);
  // read anew: the pages whose words were read off their picture before need not be read again
  const before = new Map((await storage.getParsedDocument(sourceId))?.scanned?.map((s) => [s.page, s.read]));
  if (parsed.scanned) parsed.scanned = parsed.scanned.map((s) => ({ ...s, ...(before.get(s.page) && { read: before.get(s.page) }) }));
  const source: SourceDocument = {
    id: sourceId,
    workspaceId,
    kind,
    // the parser only knows the stored name (<sourceId>.pdf); fall back to the uploaded file name
    title: parsed.title && parsed.title !== sourceId ? parsed.title : fileName.replace(/\.[^.]+$/, ''),
    fileName,
    mimeType: mimeType.split(';')[0],
    url: null,
    storagePath,
    pageCount: parsed.pageCount,
    createdAt: nowIso(),
  };
  await storage.saveSourceDocument(source);
  await storage.saveParsedDocument(sourceId, parsed);
  return { source, parsed };
}
