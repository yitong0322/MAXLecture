// MaxLec shared protocol. Imported by both the server (src/server) and the web app (src/web).
import type { AskAnswer, AskRecord } from './ask';
import type { FilterKind } from './outline';

/** Three views of one lecture: the whole file from top to bottom, boxes in boxes, a tree. */
export type LectureView = 'read' | 'nested' | 'tree';
/** As the bar has them, left to right: the whole first, then the boxes, then the reading. */
export const LECTURE_VIEWS: readonly LectureView[] = ['tree', 'nested', 'read'] as const;

/** How much text a view shows; `full` goes together with the original pages. */
export type TextLevel = 'full' | 'takeaway' | 'topic';
export const TEXT_LEVELS: readonly TextLevel[] = ['full', 'takeaway', 'topic'] as const;

/** fold: a card of the lecture. The others are what the user adds to it: blocks, and highlights in its words. */
export const BOX_TYPES = ['fold', 'source', 'qa', 'note', 'interactive', 'link', 'highlight'] as const;
export type BoxType = (typeof BOX_TYPES)[number];

/** SmartKit color families (SmartDict.Family). */
export type ColorFamily = 'gray' | 'blue' | 'teal' | 'green' | 'yellow' | 'orange' | 'red' | 'pink' | 'purple';
export const COLOR_FAMILIES: readonly ColorFamily[] = [
  'gray', 'blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple',
] as const;

/** How two cards belong together, as the model or the user says; `custom` is a line the user named, `tested` (考过) leads
 * from a question of a past paper to what it tests (shared/exams.ts). */
export const RELATION_TYPES = ['derive', 'next', 'motivate', 'contrast', 'example', 'custom', 'tested'] as const;
export type RelationType = (typeof RELATION_TYPES)[number];

export interface XY { x: number; y: number }
export interface Size { w: number; h: number }
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
  /** The canvas area it was kept in (saved viewports; missing in those kept before 2026-12-21). */
  w?: number;
  h?: number;
}

// ---------------------------------------------------------------------------
// Workspace, tree, sources
// ---------------------------------------------------------------------------

/** What each view remembers for itself. */
export interface ViewState {
  level: TextLevel;
  /** Where the window stood; null until the view was first open. */
  viewport: Viewport | null;
  /** 嵌套框 only: how its boxes stood. */
  arranged?: Arrangement | null;
}

/** How the boxes of 嵌套框 stood when they were last drawn. They keep to it after a change and the next time the document
 * is opened, until 整理 arranges them anew: for each section, card or note (by its key in nestedLayout) the one it stood in,
 * where, and how wide it was if it was a box. */
export interface Arrangement {
  /** Which sections and cards there were, in which order, in short. */
  order: string;
  at: Record<string, [parent: string | null, x: number, y: number, w: number | null]>;
}

/** Which paper a file of questions is: 2023, 期末; 作业 2 without a year. `name` is '' when nobody could tell. */
export interface ExamInfo { year: string | null; name: string }

/** Where a question is from, as it is named: 2023 期末 Q3(a). */
export interface ExamQuestion { year: string | null; exam: string; number: string }

export interface Workspace {
  id: string;
  title: string;
  /** A file of questions (an exam, homework); a lecture without it. Only an import and 改成题目 / 改成课件 change it:
   * saving the document keeps what is stored (StorageAdapter.setExam). */
  exam?: ExamInfo;
  view: LectureView;
  views: Record<LectureView, ViewState>;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

// The document sidebar ("library"): folders and documents in the order the user arranged them.
// A document is a workspace; folders exist only here.

/** What is stored: the arrangement alone. Titles stay on the workspaces. */
export interface LibraryDocumentRef { kind: 'document'; id: string } // id = workspace id
export interface LibraryFolderLayout { kind: 'folder'; id: string; name: string; children: LibraryLayoutNode[] }
export type LibraryLayoutNode = LibraryFolderLayout | LibraryDocumentRef;

/** What the web gets: the same tree with each document's title and last change. */
export interface LibraryDocument { kind: 'document'; id: string; title: string; updatedAt: string; exam?: ExamInfo }
export interface LibraryFolder { kind: 'folder'; id: string; name: string; children: LibraryNode[] }
export type LibraryNode = LibraryFolder | LibraryDocument;

export interface KnowledgeTreeNode {
  id: string;
  workspaceId: string;
  parentId: string | null;
  title: string;
  order: number;
  /** One sentence for a section that has others in it (a card says it for its own). */
  takeaway?: string;
}

export type SourceKind = 'pdf' | 'docx' | 'pptx' | 'markdown' | 'html' | 'url';

export interface SourceDocument {
  id: string;
  workspaceId: string;
  kind: SourceKind;
  title: string;
  fileName: string | null; // original upload name; null for URL sources
  mimeType: string;
  url: string | null; // for URL sources
  storagePath: string | null; // server-side path of the stored original (never sent to the web as a path to read)
  pageCount: number | null;
  createdAt: string;
}

/** One paragraph extracted from a source, with its page anchor (null for formats without pages). */
export interface ParsedParagraph {
  index: number; // 0-based order within the document
  text: string;
  pageNumber: number | null;
  headingLevel?: number; // 1..6 when the paragraph is a heading
  /** Read off a page that is a picture (a scan), not taken from the file's own text. */
  recognized?: true;
}

/** Three corners of a word or a line read off a page, as fractions of the page as shown, from its top left: the top
 * left, the top right and the bottom left corner, each x then y. The line runs from the first to the second, so a
 * slanting or turned line keeps its shape; the fourth corner follows from the others. */
export type Corners = [number, number, number, number, number, number];

/** A word read off a page that is a picture. */
export interface ReadWord { text: string; corners: Corners }

/** A line read off a page that is a picture, with its words in order. `confidence`: 0..1, as sure as the reading was. */
export interface ReadLine { text: string; confidence: number; corners: Corners; words: ReadWord[] }

/** Some words of a page and where they stand, as fractions of the page as shown. */
export interface PlacedWords extends CropRect { text: string }

/** A page of a PDF that is a picture of words (a scan), and what was read on it during the import. */
export interface ScannedPage {
  page: number;
  /** Where the page has words of its own, as fractions of it: what is read there is not taken a second time. */
  own: CropRect[];
  /** Once it was read: the page as shown, in points, and its lines in the order they are read. */
  read?: { size: Size; lines: ReadLine[] };
  /** Why it could not be read. */
  failed?: string;
}

/** A figure in the original: which page (or slide) it is on, and which part of that page it takes. */
export interface ParsedImage {
  pageNumber: number;
  crop: CropRect;
  /** In points (72 to an inch), so its shape is known before the page is drawn. */
  size: Size;
}

export interface ParsedDocument {
  title: string;
  kind: SourceKind;
  pageCount: number | null;
  paragraphs: ParsedParagraph[];
  images: ParsedImage[];
  /** Set once figures were looked for (documents read before that have `images: []` and no flag). */
  figuresFound?: boolean;
  /** How they were looked for: a deck read when only its pictures were looked for has none (see pipeline/figures.ts). */
  figuresVersion?: number;
  /** The file is a paper and its figures went to its questions by where they stand (see pipeline/questionFigures.ts). */
  figuresPlaced?: true;
  /** The pages that are pictures of words, read in the import's first step; their words are then in `paragraphs` too. */
  scanned?: ScannedPage[];
}

// ---------------------------------------------------------------------------
// Box payloads
// ---------------------------------------------------------------------------

export type BoxStatus = 'pending' | 'ready' | 'error';

/** One original paragraph inside a FoldBox (the `full` layer). Text is copied verbatim from ParsedParagraph. */
export interface FoldParagraph {
  sourceParagraphIndex: number | null; // null for user-written paragraphs
  text: string;
  pageNumber: number | null;
}

export interface FoldLevelsText {
  takeaway: string; // one sentence
  key: string[]; // key points
}

export interface TextRange {
  paragraphIndex: number; // index into FoldBoxPayload.paragraphs
  start: number; // char offset (inclusive)
  end: number; // char offset (exclusive)
}

export interface InteractiveSuggestion {
  reason: string; // why this is a good candidate for an interactive diagram
  prompt: string; // default prompt to generate the InteractiveBox
}

export interface FoldBoxPayload {
  title: string;
  sourceId: string | null;
  levels: FoldLevelsText;
  paragraphs: FoldParagraph[];
  userEdited: boolean;
  status: BoxStatus;
  errorMessage?: string;
  interactiveSuggestion: InteractiveSuggestion | null;
  /** Figures of the original that go with this card, in page order. */
  figures?: ParsedImage[];
  /** The card is a question of a past paper (Workspace.exam). */
  question?: ExamQuestion;
  /** The pages a card of the user's own was made for; an imported card has those of its paragraphs. */
  pages?: PageRange;
  /** How wide the user made it in 嵌套框, by dragging its corner; none: as wide as cards are. */
  width?: number;
}

/** What the model writes into a card, or that it could not. All else in a card comes from the file or is the user's. */
export type CardWriting = Partial<Pick<FoldBoxPayload, 'levels' | 'status' | 'errorMessage' | 'interactiveSuggestion' | 'userEdited'>>;

export type PageRange = [first: number, last: number];

export interface CropRect { x: number; y: number; w: number; h: number } // fractions of the page, 0..1

/** Words on a page, with a rectangle for each line of them; none while nobody knows where they are: they are found there.
 * `onDark`: light words on a dark ground, where a mark has to be lighter than that. */
export interface PageQuote { text: string; sourceId: string; page: number; rects: CropRect[]; onDark?: boolean }
/** Words in what a block says: a range in each paragraph of the original words of a card, none where they are elsewhere in it.
 * `written`: in what the card says instead, its sentence (paragraph 0) and its points (1, 2, …), counted in the letters as
 * they are shown; when the card is written anew they are looked for by `text` (cardText.ts findWritten). */
export interface TextQuote { text: string; boxId: string; ranges: TextRange[]; written?: true }
/** Words of the lecture that something of the user's is about. */
export type Quote = PageQuote | TextQuote;

/** How words are marked: with a highlighter, or with a line under them. */
export type MarkStyle = 'highlight' | 'underline';

export interface HighlightBoxPayload {
  quote: Quote;
  color: ColorFamily;
  /** None: highlighted (all marks made before there were underlines). */
  style?: MarkStyle;
}

export interface SourceBoxPayload {
  sourceFileId: string;
  pageNumber: number;
  cropRect: CropRect | null;
  imageUrl: string | null;
  caption: string;
}

export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface QAMessage extends ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  createdAt: string;
  /** An answer of 问 AI pinned to the canvas: its sentences with their pages (`content` is the same as text). */
  asked?: AskAnswer;
}

export interface QABoxPayload {
  /** The words it was asked about; none when it is about all of the card or the page. */
  quote?: Quote;
  parentQABoxId: string | null;
  messages: QAMessage[];
  /** The next question, written but not answered yet. */
  draft?: string;
  foldSummary: string | null;
  status: BoxStatus;
  errorMessage?: string;
}

export interface NoteBoxPayload {
  markdownContent: string;
  /** Also of the words it is about. */
  colorTheme: ColorFamily;
  tags: string[];
  quote?: Quote;
}

export type InteractiveStatus = 'idle' | 'generating' | 'ready' | 'error';

export interface InteractiveRevision {
  id: string;
  instruction: string; // what the user / auto-fix asked for
  htmlBundle: string;
  createdAt: string;
}

export interface InteractiveBoxPayload {
  title: string;
  prompt: string;
  htmlBundle: string; // raw self-contained HTML from the model (error bridge is injected at render time)
  revisionHistory: InteractiveRevision[];
  status: InteractiveStatus;
  lastRuntimeError: string | null;
  contextBoxId: string | null; // the FoldBox it was generated from
}

export type LinkKind = 'video' | 'article' | 'generic';

export interface VideoTimestamp {
  id: string;
  seconds: number;
  note: string;
}

export interface LinkBoxPayload {
  url: string;
  kind: LinkKind;
  title: string;
  thumbnailUrl: string | null;
  embedUrl: string | null; // player URL for videos
  description: string | null;
  timestamps: VideoTimestamp[];
}

export interface BoxPayloadMap {
  fold: FoldBoxPayload;
  source: SourceBoxPayload;
  qa: QABoxPayload;
  note: NoteBoxPayload;
  interactive: InteractiveBoxPayload;
  link: LinkBoxPayload;
  highlight: HighlightBoxPayload;
}

// Where a box stands is never stored: the views work it out from the framework (src/web/views).
interface BoxBase<T extends BoxType> {
  id: string;
  workspaceId: string;
  type: T;
  payload: BoxPayloadMap[T];
}

export interface FoldBox extends BoxBase<'fold'> {
  /** The section it is the card of. */
  treeNodeId: string | null;
}

/** A page of a file, and how far down it, as a fraction of its height. */
export interface PageSpot { sourceId: string; page: number; y: number }

interface AddedBox<T extends BoxType> extends BoxBase<T> {
  /** The card it was put to; null when that is left to its page, or it belongs to none. */
  homeId: string | null;
  /** Beside this page it stands in 通读; null when it stands with its card there too. */
  page: PageSpot | null;
}
export type SourceBox = AddedBox<'source'>;
export type QABox = AddedBox<'qa'>;
export type NoteBox = AddedBox<'note'>;
export type InteractiveBox = AddedBox<'interactive'>;
export type LinkBox = AddedBox<'link'>;
/** What stands as a block of its own. */
export type ExtraBox = SourceBox | QABox | NoteBox | InteractiveBox | LinkBox;
/** It is where its words are. */
export type HighlightBox = BoxBase<'highlight'>;

/** Discriminated union over `type` & `payload`. */
export type CanvasBox = FoldBox | ExtraBox | HighlightBox;
export type BoxOfType<T extends BoxType> = Extract<CanvasBox, { type: T }>;

/** A line between two cards. */
export interface CanvasEdge {
  id: string;
  workspaceId: string;
  sourceBoxId: string;
  targetBoxId: string;
  relationType: RelationType;
  label: string | null;
}

/** Everything needed to render and persist one canvas. */
export interface WorkspaceSnapshot {
  workspace: Workspace;
  treeNodes: KnowledgeTreeNode[];
  boxes: CanvasBox[];
  edges: CanvasEdge[];
  sources: SourceDocument[];
  /** Questions asked about the lecture with 问 AI (问答记录), oldest first; none where there are none. Nothing to undo. */
  asked?: AskRecord[];
}

// ---------------------------------------------------------------------------
// Ingest pipeline events (SSE)
// ---------------------------------------------------------------------------

export type IngestSseEvent =
  /** Pages that are pictures being read, before anything else: `done` of `total`, and those that could not be read. */
  | { type: 'scan_progress'; sourceId: string; done: number; total: number; failed: number[] }
  | { type: 'parse_done'; sourceId: string; paragraphCount: number; pageCount: number | null }
  /** What the file is, when that was decided: a paper, or a lecture (null). */
  | { type: 'kind_known'; workspaceId: string; exam: ExamInfo | null }
  | { type: 'skeleton_ready'; treeNodes: KnowledgeTreeNode[]; boxes: CanvasBox[]; edges: CanvasEdge[] }
  | { type: 'card_written'; boxId: string; writing: CardWriting }
  /** The sentences of sections that hold sections, written from their cards; `was`: what the section said before, the
   * sentence takes its place only where that is still so. */
  | { type: 'sections_written'; sections: Array<{ nodeId: string; takeaway: string; was: string | null }> }
  | { type: 'suggestions_ready'; boxIds: string[] }
  /** The links that were found between the new cards; errorMessage says why when that failed. */
  | { type: 'links_ready'; edges: CanvasEdge[]; errorMessage?: string }
  | { type: 'done'; workspaceId: string }
  | { type: 'error'; code: string; message: string };

/** Streaming text events used by QA and other streamed generations. */
export type TextStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; text: string }
  | { type: 'error'; code: string; message: string };

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

export type ModelTier = 'fast' | 'strong';

/** The services reached with an API key of the user's own, when no app on this computer can be used. */
export type ApiKeyProviderId = 'anthropic' | 'openai' | 'gemini' | 'deepseek';

export type ProviderId =
  | 'claude-cli'
  | 'codex-cli'
  | 'antigravity-cli'
  | ApiKeyProviderId;

/** How an account is reached: through its own app on this computer, or with an API key. */
export type ProviderChannel = 'local-subscription' | 'api-key';

/** One model a provider can run, as offered in the settings dialog. */
export interface ModelOption {
  id: string; // what is sent to the provider; '' means the provider's own default
  label: string;
}

export interface ModelProviderStatus {
  id: ProviderId;
  channel: ProviderChannel;
  label: string;
  available: boolean;
  configured: boolean;
  detail?: string; // e.g. CLI version or why it is unavailable
  /** Local sign-in CLIs that can tell: false when the CLI is installed but nobody is signed in (then not available). */
  signedIn?: boolean;
  /** Settings dialog only (GET /api/models/status), for usable providers: the models to choose from. */
  models?: ModelOption[];
  /** The model each tier runs when its route names none. */
  defaultModels?: Record<ModelTier, string>;
  /** Whether it is sent pictures (a message of the chat with images attached). */
  images?: boolean;
}

export interface TierRoute {
  provider: ProviderId;
  model: string; // provider-specific model id; '' means the provider default
}

export interface ModelSettings {
  tiers: Record<ModelTier, TierRoute | null>;
  /** What the chat (问 AI) answers and changes the canvas with; null (or missing, in files from before 2026-12-21): the
   * strong tier's (追问与图解). */
  chat?: TierRoute | null;
  /** The saved API keys: whole on the server, only "****" and the last 4 characters whenever sent to the web. */
  providers?: Partial<Record<ApiKeyProviderId, { apiKey?: string }>>;
}

/** A route of its own beside the tiers: a strong-tier call made for it goes where it says. */
export type ModelRoute = 'chat';

/** A picture sent with a message, as a file of the data folder. */
export interface ChatImage {
  path: string;
  mime: string;
}

export interface GenerateTextRequest {
  tier: ModelTier;
  /** A strong-tier call for the chat goes the chat's way (ModelSettings.chat). */
  route?: ModelRoute;
  /** Pictures for the last user message; an account that takes none refuses with IMAGES_UNSUPPORTED. */
  images?: ChatImage[];
  messages: ChatMessage[];
  system?: string;
  maxTokens?: number;
  temperature?: number;
  jsonMode?: boolean;
  signal?: AbortSignal;
}

export interface GenerateTextResult {
  text: string;
  provider: ProviderId;
  model: string;
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export type SearchField = 'title' | 'full' | 'key' | 'takeaway' | 'note' | 'qa' | 'link' | 'caption' | 'interactive' | 'highlight' | 'underline';

export interface SearchHit {
  boxId: string;
  boxType: BoxType;
  field: SearchField;
  /** Where words of the original are: in which paragraph of the card, and on which page when it has pages. */
  paragraphIndex: number | null;
  pageNumber: number | null;
  snippet: string;
  score: number;
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export type ExportFormat = 'html' | 'pdf';

export interface ExportOptions {
  format: ExportFormat;
  /** What the web page opens with, or what is printed. */
  view: LectureView;
  level: TextLevel;
  /** Only these cards, with what belongs to them (a filter or one branch is on); everything when left out. */
  cardIds?: string[];
  /** The kinds of marks a filter hides, left out of those cards as well. */
  hidden?: FilterKind[];
}
