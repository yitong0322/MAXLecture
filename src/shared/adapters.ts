// The three adapter interfaces that isolate the backend implementation (route A: local; route B: cloud).
// The web app never talks to these directly; it uses the REST/SSE API in ./api.ts.
import type {
  ApiKeyProviderId,
  CanvasBox,
  CanvasEdge,
  ExamInfo,
  GenerateTextRequest,
  GenerateTextResult,
  LibraryLayoutNode,
  ModelProviderStatus,
  ModelSettings,
  ParsedDocument,
  ParsedImage,
  PlacedWords,
  ProviderId,
  ReadLine,
  Size,
  SourceDocument,
  TierRoute,
  Workspace,
  WorkspaceSnapshot,
} from './types';
import type { FarLink } from './course';
import type { StoredTrashItem } from './safety';

export interface StorageAdapter {
  createWorkspace(input: { title: string }): Promise<Workspace>;
  /** Leaves out the documents in the trash (see addToTrash). */
  listWorkspaces(): Promise<Workspace[]>;
  /** Returns null when the workspace does not exist. */
  getWorkspaceSnapshot(workspaceId: string): Promise<WorkspaceSnapshot | null>;
  /** Atomically replaces tree nodes, boxes and edges and updates the workspace row (refreshes updatedAt). */
  saveWorkspaceSnapshot(snapshot: WorkspaceSnapshot): Promise<WorkspaceSnapshot>;
  /** Changes one box as it is stored by now (what the model writes takes a while). Returns null when it is gone. */
  updateBox(workspaceId: string, boxId: string, change: (box: CanvasBox) => CanvasBox): Promise<CanvasBox | null>;
  /** Links cards as they are stored by now (framework.addLinks). Returns those that were added. */
  addLinks(workspaceId: string, links: CanvasEdge[]): Promise<CanvasEdge[]>;
  /** Deletes the workspace for good and cascades to tree nodes, boxes, edges, source rows and its place in the trash. */
  deleteWorkspace(workspaceId: string): Promise<void>;
  /** The trash (src/server/library/trash.ts), most recently deleted first. */
  listTrash(): Promise<StoredTrashItem[]>;
  /** Puts an item in the trash: its documents are left out of listWorkspaces, and nothing of them is removed. */
  addToTrash(item: StoredTrashItem): Promise<void>;
  /** Takes an item out of the trash, and its documents back into listWorkspaces. Null when there is no such item. */
  removeFromTrash(id: string): Promise<StoredTrashItem | null>;
  /** Changes the title alone and refreshes updatedAt. Returns null when the workspace does not exist. */
  renameWorkspace(workspaceId: string, title: string): Promise<Workspace | null>;
  /** Says that the document is a paper of questions, or a lecture (null); saving a snapshot or a course keeps what was
   * said here. Returns null when the workspace does not exist. */
  setExam(workspaceId: string, exam: ExamInfo | null): Promise<Workspace | null>;
  /**
   * The sidebar's arrangement of folders and documents, as last saved. Null when none was saved or it cannot be
   * read. It is stored as given: src/shared/library.ts (normalizeLibrary) reconciles it with the workspaces.
   */
  getLibraryLayout(): Promise<LibraryLayoutNode[] | null>;
  saveLibraryLayout(layout: LibraryLayoutNode[]): Promise<void>;
  saveSourceDocument(doc: SourceDocument): Promise<SourceDocument>;
  getSourceDocument(sourceId: string): Promise<SourceDocument | null>;
  /** Cached parse result of a source, so ingest does not re-parse. */
  saveParsedDocument(sourceId: string, parsed: ParsedDocument): Promise<void>;
  getParsedDocument(sourceId: string): Promise<ParsedDocument | null>;
  /** Links between cards of two different documents (src/shared/course.ts), of every state: those with both cards in
   * the documents (`among`), or with one (`touching`). In the order they were made. */
  getFarLinks(workspaceIds: readonly string[], which: 'among' | 'touching'): Promise<FarLink[]>;
  /**
   * Saves several documents at once, all or nothing, as saveWorkspaceSnapshot does one; a card may go from one of them
   * to another. With `links`, these are then every link (state 'link') between cards of two documents of `among`,
   * instead of those there were; which documents its cards are in is read from what is stored.
   */
  saveCourse(input: { documents: WorkspaceSnapshot[]; links?: CanvasEdge[]; among: readonly string[] }): Promise<Workspace[]>;
  /** Keeps suggestions of the model, but none for a pair of cards that has a link or a suggestion already. Returns those kept. */
  suggestFarLinks(suggestions: FarLink[]): Promise<FarLink[]>;
  /** Adds links (state 'link') between cards of two documents, but none for a pair that is linked or was turned down.
   * Returns those added. */
  addFarLinks(links: FarLink[]): Promise<FarLink[]>;
  /** A suggestion taken or turned down. Null when there is none of that id. */
  answerFarLink(id: string, state: 'taken' | 'dismissed'): Promise<FarLink | null>;
}

export type DocumentParseErrorCode = 'EMPTY_OR_SCANNED_DOCUMENT' | 'UNSUPPORTED_FORMAT' | 'FETCH_FAILED';

export interface DocumentParserAdapter {
  /** Parse a stored file. Throws DocumentParseError (code: DocumentParseErrorCode). */
  parseFile(filePath: string, mimeType: string): Promise<ParsedDocument>;
  /** Fetch and parse a web page. `htmlOverride` skips the network fetch (tests, pasted HTML). */
  parseUrl(url: string, htmlOverride?: string): Promise<ParsedDocument>;
  /** Only the figures of a stored PDF or PowerPoint file (for documents read before parseFile looked for them). */
  findFigures?(filePath: string, mimeType: string): Promise<ParsedImage[]>;
  /** The words some pages of a stored PDF have of their own, by page, in the order they are read; none for another file. */
  wordsOn?(filePath: string, mimeType: string, pages: number[]): Promise<Map<number, PlacedWords[]>>;
  /**
   * Reads the words off the pages of a parsed PDF that are pictures (`doc.scanned`) and have not been read yet, one
   * after another; `onPage` gets the document as it is after each. Resolves with the document, what was read among its
   * paragraphs, or as far as it got when the signal stops it. A page that cannot be read is marked and the rest go on.
   */
  readScannedPages?(filePath: string, doc: ParsedDocument, onPage: (doc: ParsedDocument) => void, signal?: AbortSignal): Promise<ParsedDocument>;
}

export interface ModelGatewayAdapter {
  detectAvailableProviders(): Promise<ModelProviderStatus[]>;
  /**
   * Detection plus, for each usable provider, the models to choose from (may ask the providers, so slower).
   * Listed in the order automatic routing tries them. Optional: without it the dialog gets plain detection.
   */
  describeProviders?(opts?: { fresh?: boolean }): Promise<ModelProviderStatus[]>;
  /** The settings, with every API key as "****" and its last 4 characters. */
  getSettings(): Promise<ModelSettings>;
  /** Merge a patch into the stored settings. A provider set to null loses its key. Returns what getSettings does. */
  updateSettings(patch: ModelSettingsPatch): Promise<ModelSettings>;
  generateText(req: GenerateTextRequest): Promise<GenerateTextResult>;
  /** Yields text deltas in order. */
  streamText(req: GenerateTextRequest): AsyncIterable<string>;
  /** Where the chat's calls go now: the route chosen for it, else the strong tier's; `fellBack` when the chosen one's
   * account cannot be used. Optional: without it the chat is the strong tier. */
  chatRoute?(): Promise<ChatRouteNow>;
}

export interface ChatRouteNow {
  provider: ProviderId;
  model: string;
  /** What was chosen for the chat; null where it follows 追问与图解. */
  chosen: TierRoute | null;
  fellBack: boolean;
}

export interface ModelSettingsPatch {
  tiers?: Partial<ModelSettings['tiers']>;
  /** null: the chat follows the strong tier again. */
  chat?: ModelSettings['chat'];
  providers?: Partial<Record<ApiKeyProviderId, { apiKey?: string } | null>>;
}

/** What was read on one page that is a picture: the page as shown, in points, and its lines; or why it could not be read. */
export type PageReading = { page: number; size: Size; lines: ReadLine[] } | { page: number; error: string };

/** Reads the words off pages of a PDF that are pictures (scans). */
export interface PageReaderAdapter {
  /** Whether pages can be read on this computer. */
  available(): Promise<boolean>;
  /**
   * Reads the pages one after another and gives each result as soon as it is there. A page that cannot be read does
   * not stop the others. Resolves once every page has a result, or when the signal stops it.
   */
  readPages(filePath: string, pages: number[], onPage: (reading: PageReading) => void, signal?: AbortSignal): Promise<void>;
}
