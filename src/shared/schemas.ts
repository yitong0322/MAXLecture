// Zod schemas for model output, canvas data and REST request bodies, plus the dirty-JSON cleaner.
import { z, type ZodType } from 'zod';
import { AskAnswerSchema, AskRecordSchema } from './askSchemas';
import { LECTURE_VIEWS, RELATION_TYPES, TEXT_LEVELS } from './types';
import type {
  BoxType,
  CanvasBox,
  CanvasEdge,
  KnowledgeTreeNode,
  LibraryLayoutNode,
  Workspace,
  WorkspaceSnapshot,
} from './types';

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export const LectureViewSchema = z.enum(LECTURE_VIEWS);
export const TextLevelSchema = z.enum(TEXT_LEVELS);
export const ColorFamilySchema = z.enum(['gray', 'blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple']);
export const RelationTypeSchema = z.enum(RELATION_TYPES);
export const ModelTierSchema = z.enum(['fast', 'strong']);
export const ApiKeyProviderIdSchema = z.enum(['anthropic', 'openai', 'gemini', 'deepseek']);
export const ProviderIdSchema = z.enum(['claude-cli', 'codex-cli', 'antigravity-cli', ...ApiKeyProviderIdSchema.options]);
export const BoxStatusSchema = z.enum(['pending', 'ready', 'error']);

const ViewStateSchema = z.object({
  level: TextLevelSchema,
  viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number().positive(), w: z.number().positive().optional(), h: z.number().positive().optional() }).nullable(),
  arranged: z.object({ order: z.string(), at: z.record(z.string(), z.tuple([z.string().nullable(), z.number(), z.number(), z.number().nullable()])) }).nullable().optional(),
});

// ---------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------

const TextRangeSchema = z.object({
  paragraphIndex: z.number().int().nonnegative(),
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
});

const CropRectSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });

const QuoteSchema = z.union([
  z.object({ text: z.string(), sourceId: z.string(), page: z.number().int().positive(), rects: z.array(CropRectSchema), onDark: z.boolean().optional() }),
  z.object({ text: z.string(), boxId: z.string(), ranges: z.array(TextRangeSchema), written: z.literal(true).optional() }),
]);

const YearSchema = z.string().nullable();
const ExamInfoSchema = z.object({ year: YearSchema, name: z.string() });

export const FoldBoxPayloadSchema = z.object({
  title: z.string(),
  sourceId: z.string().nullable(),
  levels: z.object({ takeaway: z.string(), key: z.array(z.string()) }),
  paragraphs: z.array(
    z.object({
      sourceParagraphIndex: z.number().int().nullable(),
      text: z.string(),
      pageNumber: z.number().int().positive().nullable(),
    }),
  ),
  userEdited: z.boolean(),
  status: BoxStatusSchema,
  errorMessage: z.string().optional(),
  interactiveSuggestion: z.object({ reason: z.string(), prompt: z.string() }).nullable(),
  figures: z.array(z.object({ pageNumber: z.number().int().positive(), crop: CropRectSchema, size: z.object({ w: z.number().positive(), h: z.number().positive() }) })).optional(),
  question: z.object({ year: YearSchema, exam: z.string(), number: z.string() }).optional(),
  pages: z.tuple([z.number().int().positive(), z.number().int().positive()]).optional(),
  width: z.number().int().positive().optional(),
});

export const SourceBoxPayloadSchema = z.object({
  sourceFileId: z.string(),
  pageNumber: z.number().int().positive(),
  cropRect: CropRectSchema.nullable(),
  imageUrl: z.string().nullable(),
  caption: z.string(),
});

const QAMessageSchema = z.object({
  id: z.string(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  createdAt: z.string(),
  asked: AskAnswerSchema.optional(),
});

export const QABoxPayloadSchema = z.object({
  quote: QuoteSchema.optional(),
  parentQABoxId: z.string().nullable(),
  messages: z.array(QAMessageSchema),
  draft: z.string().optional(),
  foldSummary: z.string().nullable(),
  status: BoxStatusSchema,
  errorMessage: z.string().optional(),
});

export const NoteBoxPayloadSchema = z.object({
  markdownContent: z.string(),
  colorTheme: ColorFamilySchema,
  tags: z.array(z.string()),
  quote: QuoteSchema.optional(),
});

export const HighlightBoxPayloadSchema = z.object({ quote: QuoteSchema, color: ColorFamilySchema, style: z.enum(['highlight', 'underline']).optional() });

export const InteractiveBoxPayloadSchema = z.object({
  title: z.string(),
  prompt: z.string(),
  htmlBundle: z.string(),
  revisionHistory: z.array(
    z.object({ id: z.string(), instruction: z.string(), htmlBundle: z.string(), createdAt: z.string() }),
  ),
  status: z.enum(['idle', 'generating', 'ready', 'error']),
  lastRuntimeError: z.string().nullable(),
  contextBoxId: z.string().nullable(),
});

export const LinkBoxPayloadSchema = z.object({
  url: z.string(),
  kind: z.enum(['video', 'article', 'generic']),
  title: z.string(),
  thumbnailUrl: z.string().nullable(),
  embedUrl: z.string().nullable(),
  description: z.string().nullable(),
  timestamps: z.array(z.object({ id: z.string(), seconds: z.number().nonnegative(), note: z.string() })),
});

// ---------------------------------------------------------------------------
// Canvas
// ---------------------------------------------------------------------------

const boxBase = { id: z.string().min(1), workspaceId: z.string().min(1) };
const PageSpotSchema = z.object({ sourceId: z.string(), page: z.number().int().positive(), y: z.number() });
const addedBase = { ...boxBase, homeId: z.string().nullable(), page: PageSpotSchema.nullable().default(null) };

export const CanvasBoxSchema: ZodType<CanvasBox> = z.discriminatedUnion('type', [
  z.object({ ...boxBase, type: z.literal('fold'), treeNodeId: z.string().nullable(), payload: FoldBoxPayloadSchema }),
  z.object({ ...addedBase, type: z.literal('source'), payload: SourceBoxPayloadSchema }),
  z.object({ ...addedBase, type: z.literal('qa'), payload: QABoxPayloadSchema }),
  z.object({ ...addedBase, type: z.literal('note'), payload: NoteBoxPayloadSchema }),
  z.object({ ...addedBase, type: z.literal('interactive'), payload: InteractiveBoxPayloadSchema }),
  z.object({ ...addedBase, type: z.literal('link'), payload: LinkBoxPayloadSchema }),
  z.object({ ...boxBase, type: z.literal('highlight'), payload: HighlightBoxPayloadSchema }),
]);

export const CanvasEdgeSchema: ZodType<CanvasEdge> = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  sourceBoxId: z.string().min(1),
  targetBoxId: z.string().min(1),
  relationType: RelationTypeSchema,
  label: z.string().nullable(),
});

export const KnowledgeTreeNodeSchema: ZodType<KnowledgeTreeNode> = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  parentId: z.string().nullable(),
  title: z.string(),
  order: z.number().int(),
  takeaway: z.string().optional(),
});

export const WorkspaceSchema: ZodType<Workspace> = z.object({
  id: z.string().min(1),
  title: z.string(),
  exam: ExamInfoSchema.optional(),
  view: LectureViewSchema,
  views: z.object({ read: ViewStateSchema, nested: ViewStateSchema, tree: ViewStateSchema }),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const SourceDocumentSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  kind: z.enum(['pdf', 'docx', 'pptx', 'markdown', 'html', 'url']),
  title: z.string(),
  fileName: z.string().nullable(),
  mimeType: z.string(),
  url: z.string().nullable(),
  storagePath: z.string().nullable(),
  pageCount: z.number().int().nullable(),
  createdAt: z.string(),
});

export const WorkspaceSnapshotSchema: ZodType<WorkspaceSnapshot> = z.object({
  workspace: WorkspaceSchema,
  treeNodes: z.array(KnowledgeTreeNodeSchema),
  boxes: z.array(CanvasBoxSchema),
  edges: z.array(CanvasEdgeSchema),
  sources: z.array(SourceDocumentSchema),
  asked: z.array(AskRecordSchema).optional(),
});

// ---------------------------------------------------------------------------
// AI output (stage 1 skeleton, stage 2A text of a card)
// ---------------------------------------------------------------------------

/** One node of the model-produced knowledge tree. Paragraph range is inclusive, 0-based. */
export interface SkeletonNode {
  title: string;
  paragraphRange: [number, number];
  /** One sentence for a node with children. */
  takeaway?: string | null;
  children?: SkeletonNode[];
}

export const SkeletonNodeSchema: ZodType<SkeletonNode> = z.lazy(() =>
  z.object({
    title: z.string().min(1),
    paragraphRange: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]),
    takeaway: z.string().nullable().optional(),
    children: z.array(SkeletonNodeSchema).optional(),
  }),
);

export const SkeletonOutputSchema = z.object({
  title: z.string().min(1),
  nodes: z.array(SkeletonNodeSchema).min(1),
});
export type SkeletonOutput = z.infer<typeof SkeletonOutputSchema>;

export const FoldLevelsOutputSchema = z.object({
  takeaway: z.string().min(1),
  key: z.array(z.string().min(1)).default([]), // none when there is nothing to add
  interactiveSuggestion: z.object({ reason: z.string().min(1), prompt: z.string().min(1) }).nullable().optional(),
});
export type FoldLevelsOutput = z.infer<typeof FoldLevelsOutputSchema>;

// ---------------------------------------------------------------------------
// Dirty JSON cleaning
// ---------------------------------------------------------------------------

export class JsonExtractionError extends Error {
  readonly code = 'INVALID_MODEL_JSON' as const;
  constructor(message: string, readonly rawText: string, readonly issues?: unknown) {
    super(message);
    this.name = 'JsonExtractionError';
  }
}

/** Find the first balanced JSON object/array in `text`, respecting strings and escapes. */
function findBalancedJson(text: string): string | null {
  const start = text.search(/[{[]/);
  if (start < 0) return null;
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') stack.push(ch === '{' ? '}' : ']');
    else if (ch === '}' || ch === ']') {
      if (stack.pop() !== ch) return null;
      if (stack.length === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * Parse model output that may be wrapped in ```json fences and surrounded by prose,
 * then validate it with `schema`. Throws JsonExtractionError on any failure.
 */
export function extractAndValidateJson<T>(rawText: string, schema: ZodType<T>): T {
  const candidates: string[] = [];
  const fenceRe = /```(?:json|JSON)?\s*\n?([\s\S]*?)```/g;
  for (const m of rawText.matchAll(fenceRe)) candidates.push(m[1].trim());
  candidates.push(rawText.trim());

  let lastIssues: unknown;
  for (const candidate of candidates) {
    const jsonText = findBalancedJson(candidate);
    if (!jsonText) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      // tolerate trailing commas, a frequent model mistake
      try {
        parsed = JSON.parse(jsonText.replace(/,\s*([}\]])/g, '$1'));
      } catch {
        continue;
      }
    }
    const result = schema.safeParse(parsed);
    if (result.success) return result.data;
    lastIssues = result.error.issues;
  }
  throw new JsonExtractionError(
    lastIssues ? 'Model JSON failed schema validation' : 'No JSON found in model output',
    rawText,
    lastIssues,
  );
}

// ---------------------------------------------------------------------------
// The sidebar's arrangement of folders and documents
// ---------------------------------------------------------------------------

export const LibraryLayoutNodeSchema: ZodType<LibraryLayoutNode> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('document'), id: z.string().min(1) }),
    z.object({
      kind: z.literal('folder'),
      id: z.string().min(1),
      name: z.string().trim().min(1).max(200),
      children: z.array(LibraryLayoutNodeSchema),
    }),
  ]),
);
export const LibraryLayoutSchema = z.array(LibraryLayoutNodeSchema);

// ---------------------------------------------------------------------------
// REST request bodies (validated by the server routes)
// ---------------------------------------------------------------------------

const TitleSchema = z.string().trim().min(1).max(200);
/** `parentFolderId`: the sidebar folder the new document goes into (at its end). Absent, null or unknown: the top level. */
export const CreateWorkspaceBodySchema = z.object({ title: TitleSchema, parentFolderId: z.string().min(1).nullable().optional() });
export const RenameWorkspaceBodySchema = z.object({ title: TitleSchema });
export const SaveLibraryBodySchema = z.object({ layout: LibraryLayoutSchema });
export const SaveSnapshotBodySchema = WorkspaceSnapshotSchema;
/** PUT /api/courses/:folderId: the documents of the course that changed, and when `links` is there, every link between two
 * of `among` instead of those there were. */
export const SaveCourseBodySchema = z.object({
  documents: z.array(WorkspaceSnapshotSchema),
  links: z.array(CanvasEdgeSchema).optional(),
  among: z.array(z.string().min(1)),
});
export const AnswerFarLinkBodySchema = z.object({ state: z.enum(['taken', 'dismissed']) });
export const SourceUrlBodySchema = z.object({ url: z.url(), html: z.string().optional() });

export const UpdateModelSettingsBodySchema = z.object({
  tiers: z
    .object({
      fast: z.object({ provider: ProviderIdSchema, model: z.string() }).nullable().optional(),
      strong: z.object({ provider: ProviderIdSchema, model: z.string() }).nullable().optional(),
    })
    .optional(),
  /** 问 AI 用的模型; null: follow 追问与图解. */
  chat: z.object({ provider: ProviderIdSchema, model: z.string() }).nullable().optional(),
  /** API keys; null takes one away. */
  providers: z.partialRecord(ApiKeyProviderIdSchema, z.object({ apiKey: z.string().optional() }).nullable()).optional(),
});
export const ModelTestBodySchema = z.object({ tier: ModelTierSchema.default('fast'), route: z.literal('chat').optional(), prompt: z.string().optional() });

export const RegenerateBodySchema = z.object({ forceOverwrite: z.boolean().optional() });
export const QaStreamBodySchema = z.object({ qaBoxId: z.string().min(1), question: z.string().min(1) });
export const InteractiveGenerateBodySchema = z.object({
  boxId: z.string().min(1), // the InteractiveBox to fill
  topic: z.string().min(1),
  prompt: z.string().min(1),
});
export const InteractiveReviseBodySchema = z.object({
  boxId: z.string().min(1),
  instruction: z.string().optional(),
  runtimeError: z.string().optional(),
});

/** Helper so callers can narrow a CanvasBox by type. */
export function isBoxType<T extends BoxType>(box: CanvasBox, type: T): box is Extract<CanvasBox, { type: T }> {
  return box.type === type;
}
