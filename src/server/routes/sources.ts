// Source upload / URL import / original file streaming (W1). Contract: src/shared/api.ts.
// Originals are stored at <dataDir>/sources/<workspaceId>/<sourceId><ext>; the parse result is cached in storage.
// A PowerPoint original is also served slide by slide, laid out for drawing, with its pictures (the browser cannot
// open a .pptx the way it opens a PDF).
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { routePatterns, type SourceCreatedResponse, type SourceWordsResponse } from '../../shared/api';
import { newId, nowIso } from '../../shared/factories';
import { t } from '../../shared/i18n';
import { SourceUrlBodySchema } from '../../shared/schemas';
import type { ParsedDocument, SourceDocument } from '../../shared/types';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody } from '../http';
import { readAndKeep } from '../imports/readSource';
import { detectSourceKind } from '../parser/localDocumentParser';
import { BROWSER_IMAGE_TYPES, PptxDeck } from '../parser/pptx';
import { safeSegment } from '../storage/sqliteStorage';

type IdParams = { Params: { id: string } };
type SourceParams = { Params: { sourceId: string } };

/** Decks read recently, so paging through slides does not unzip the file again each time. */
const DECK_CACHE_SIZE = 4;

export default async function sourcesRoutes(app: FastifyInstance, deps: ServerDeps) {
  const { storage } = deps;
  const dataDir = resolve(deps.dataDir ?? 'data');
  const sourcesRoot = join(dataDir, 'sources');

  const requireParser = () => {
    if (!deps.parser) throw new ApiError('INTERNAL', 'Document parser is not configured');
    return deps.parser;
  };
  const requireWorkspace = async (id: string) => {
    const snap = await storage.getWorkspaceSnapshot(id);
    if (!snap) throw new ApiError('NOT_FOUND', `Workspace ${id} not found`);
    return snap;
  };
  const created = (source: SourceDocument, parsed: ParsedDocument): SourceCreatedResponse => ({
    source,
    paragraphCount: parsed.paragraphs.length,
    pageCount: parsed.pageCount,
  });

  app.post<IdParams>(routePatterns.sourceUpload, async (req, reply) => {
    const parser = requireParser();
    await requireWorkspace(req.params.id);
    if (!req.isMultipart()) throw new ApiError('BAD_REQUEST', 'Expected multipart/form-data with a "file" field');
    const file = await req.file();
    if (!file) throw new ApiError('BAD_REQUEST', 'No file uploaded');

    const fileName = file.filename || 'upload';
    const kind = detectSourceKind(file.mimetype, fileName);
    if (!kind || kind === 'url') {
      file.file.resume();
      throw new ApiError('UNSUPPORTED_FORMAT', t('不支持的文件格式：{fileName}。请上传 PDF、Word（.docx）、PowerPoint（.pptx）、Markdown 或网页文件。', { fileName }));
    }

    const sourceId = newId('src');
    const dir = join(sourcesRoot, safeSegment(req.params.id));
    await mkdir(dir, { recursive: true });
    const ext = extname(fileName).toLowerCase() || { pdf: '.pdf', docx: '.docx', pptx: '.pptx', markdown: '.md', html: '.html' }[kind];
    const storagePath = join(dir, `${sourceId}${ext}`);
    await pipeline(file.file, createWriteStream(storagePath));
    if (file.file.truncated) {
      await rm(storagePath, { force: true });
      throw new ApiError('BAD_REQUEST', t('文件太大，超过上传上限。'));
    }

    let read: { source: SourceDocument; parsed: ParsedDocument };
    try {
      read = await readAndKeep({ storage, parser }, { workspaceId: req.params.id, sourceId, storagePath, fileName, kind });
    } catch (error) {
      await rm(storagePath, { force: true });
      throw error; // DocumentParseError codes map to 415/422/502 in the error handler
    }
    const { source, parsed } = read;
    return reply.status(201).send(created(source, parsed));
  });

  app.post<IdParams>(routePatterns.sourceUrl, async (req, reply) => {
    const parser = requireParser();
    const body = parseBody(SourceUrlBodySchema, req.body);
    await requireWorkspace(req.params.id);
    const parsed = await parser.parseUrl(body.url, body.html);
    const source: SourceDocument = {
      id: newId('src'),
      workspaceId: req.params.id,
      kind: 'url',
      title: parsed.title || body.url,
      fileName: null,
      mimeType: 'text/html',
      url: body.url,
      storagePath: null,
      pageCount: null,
      createdAt: nowIso(),
    };
    await storage.saveSourceDocument(source);
    await storage.saveParsedDocument(source.id, parsed);
    return reply.status(201).send(created(source, parsed));
  });

  /** The stored original of a source, checked to be inside the data directory. */
  const storedFile = async (sourceId: string) => {
    const source = await storage.getSourceDocument(sourceId);
    if (!source || !source.storagePath) throw new ApiError('NOT_FOUND', `Source ${sourceId} has no stored file`);
    const path = resolve(source.storagePath);
    if (!path.startsWith(sourcesRoot + sep)) throw new ApiError('NOT_FOUND', 'Source file is outside the data directory');
    return { source, path };
  };

  const decks = new Map<string, { mtime: number; deck: Promise<PptxDeck> }>();
  const deckOf = async (sourceId: string) => {
    const { source, path } = await storedFile(sourceId);
    if (source.kind !== 'pptx') throw new ApiError('NOT_FOUND', `Source ${sourceId} is not a PowerPoint deck`);
    let mtime: number;
    try {
      mtime = (await stat(path)).mtimeMs;
    } catch {
      throw new ApiError('NOT_FOUND', 'Source file is missing on disk');
    }
    let entry = decks.get(sourceId);
    if (!entry || entry.mtime !== mtime) {
      entry = { mtime, deck: readFile(path).then((data) => PptxDeck.load(data)) };
      entry.deck.catch(() => decks.delete(sourceId));
      decks.set(sourceId, entry);
      while (decks.size > DECK_CACHE_SIZE) decks.delete(decks.keys().next().value!);
    } else {
      // most recently used last
      decks.delete(sourceId);
      decks.set(sourceId, entry);
    }
    try {
      return await entry.deck;
    } catch {
      throw new ApiError('NOT_FOUND', 'The PowerPoint file can no longer be read');
    }
  };

  app.get<{ Params: { sourceId: string; n: string } }>(routePatterns.sourceSlide, async (req) => {
    const deck = await deckOf(req.params.sourceId);
    const n = Number(req.params.n);
    if (!Number.isInteger(n) || n < 1 || n > deck.count) throw new ApiError('NOT_FOUND', `No slide ${req.params.n}`);
    return deck.slide(n);
  });

  app.get<{ Params: { sourceId: string; name: string } }>(routePatterns.sourceMedia, async (req, reply) => {
    const deck = await deckOf(req.params.sourceId);
    const data = await deck.media(req.params.name);
    if (!data) throw new ApiError('NOT_FOUND', `No picture ${req.params.name}`);
    return reply
      .header('content-type', BROWSER_IMAGE_TYPES[extname(req.params.name).toLowerCase()])
      .header('cache-control', 'private, max-age=3600')
      .send(data);
  });

  // The words read on a page that is a picture of words, for the page's words layer.
  app.get<{ Params: { sourceId: string; n: string } }>(routePatterns.sourceWords, async (req): Promise<SourceWordsResponse> => {
    const source = await storage.getSourceDocument(req.params.sourceId);
    if (!source) throw new ApiError('NOT_FOUND', `Source ${req.params.sourceId} not found`);
    const n = Number(req.params.n);
    const page = (await storage.getParsedDocument(source.id))?.scanned?.find((s) => s.page === n);
    return { lines: page?.read?.lines ?? [] };
  });

  app.get<SourceParams>(routePatterns.sourceRaw, async (req, reply) => {
    const { source, path } = await storedFile(req.params.sourceId);
    let size: number;
    try {
      size = (await stat(path)).size;
    } catch {
      throw new ApiError('NOT_FOUND', 'Source file is missing on disk');
    }
    const name = encodeURIComponent(source.fileName ?? `${source.id}${extname(path)}`);
    return reply
      .header('content-type', source.mimeType)
      .header('content-length', size)
      .header('content-disposition', `inline; filename*=UTF-8''${name}`)
      .header('cache-control', 'private, max-age=3600')
      .send(createReadStream(path));
  });
}
