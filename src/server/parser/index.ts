// Parser factory used by src/server/main.ts (route A: local parsing, no external services).
import type { DocumentParserAdapter } from '../../shared/adapters';
import { LocalDocumentParser } from './localDocumentParser';
import { createPageReader } from './visionReader';

export { LocalDocumentParser, DocumentParseError, detectSourceKind } from './localDocumentParser';

export function createParser(_dataDir: string): DocumentParserAdapter | undefined {
  // pages that are pictures of words are read with what this computer has for it (macOS: Vision)
  return new LocalDocumentParser({ reader: createPageReader() });
}
