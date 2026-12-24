// Default constructors shared by the server pipeline, the web store and tests.
import { nanoid } from 'nanoid';
import type {
  BoxOfType,
  BoxPayloadMap,
  BoxType,
  CanvasEdge,
  LectureView,
  PageSpot,
  RelationType,
  ViewState,
  Workspace,
  WorkspaceSnapshot,
} from './types';

export const newId = (prefix = ''): string => (prefix ? `${prefix}_${nanoid(12)}` : nanoid(16));
export const nowIso = (): string => new Date().toISOString();

export function defaultPayload<T extends BoxType>(type: T): BoxPayloadMap[T] {
  const payloads: { [K in BoxType]: () => BoxPayloadMap[K] } = {
    fold: () => ({
      title: '',
      sourceId: null,
      levels: { takeaway: '', key: [] },
      paragraphs: [],
      userEdited: false,
      status: 'pending',
      interactiveSuggestion: null,
    }),
    source: () => ({ sourceFileId: '', pageNumber: 1, cropRect: null, imageUrl: null, caption: '' }),
    qa: () => ({ parentQABoxId: null, messages: [], foldSummary: null, status: 'ready' }),
    note: () => ({ markdownContent: '', colorTheme: 'yellow', tags: [] }),
    interactive: () => ({
      title: '',
      prompt: '',
      htmlBundle: '',
      revisionHistory: [],
      status: 'idle',
      lastRuntimeError: null,
      contextBoxId: null,
    }),
    link: () => ({
      url: '',
      kind: 'generic',
      title: '',
      thumbnailUrl: null,
      embedUrl: null,
      description: null,
      timestamps: [],
    }),
    highlight: () => ({ quote: { text: '', boxId: '', ranges: [] }, color: 'yellow' }),
  };
  return payloads[type]() as BoxPayloadMap[T];
}

export interface CreateBoxInput<T extends BoxType> {
  type: T;
  workspaceId: string;
  id?: string;
  /** The section a card belongs to. */
  treeNodeId?: T extends 'fold' ? string | null : never;
  /** The card that a block stands with. */
  homeId?: T extends 'fold' | 'highlight' ? never : string | null;
  /** The page it was made for. */
  page?: T extends 'fold' | 'highlight' ? never : PageSpot | null;
  payload?: Partial<BoxPayloadMap[T]>;
}

export function createBox<T extends BoxType>(input: CreateBoxInput<T>): BoxOfType<T> {
  const place = input.type === 'fold' ? { treeNodeId: input.treeNodeId ?? null } : input.type === 'highlight' ? {} : { homeId: input.homeId ?? null, page: input.page ?? null };
  return {
    id: input.id ?? newId(input.type),
    workspaceId: input.workspaceId,
    type: input.type,
    ...place,
    payload: { ...defaultPayload(input.type), ...(input.payload ?? {}) },
  } as unknown as BoxOfType<T>;
}

export function createEdge(input: {
  workspaceId: string;
  sourceBoxId: string;
  targetBoxId: string;
  relationType: RelationType;
  label?: string | null;
  id?: string;
}): CanvasEdge {
  return {
    id: input.id ?? newId('edge'),
    workspaceId: input.workspaceId,
    sourceBoxId: input.sourceBoxId,
    targetBoxId: input.targetBoxId,
    relationType: input.relationType,
    label: input.label ?? null,
  };
}

/** How a document opens the first time: the file itself, with each view showing as much text as suits it. */
export const freshViews = (): Record<LectureView, ViewState> => ({
  read: { level: 'full', viewport: null },
  nested: { level: 'takeaway', viewport: null },
  tree: { level: 'topic', viewport: null },
});

export function createWorkspace(title: string, id = newId('ws')): Workspace {
  const now = nowIso();
  return {
    id,
    title,
    view: 'read',
    views: freshViews(),
    createdAt: now,
    updatedAt: now,
  };
}

export function emptySnapshot(workspace: Workspace): WorkspaceSnapshot {
  return { workspace, treeNodes: [], boxes: [], edges: [], sources: [] };
}

/** "sk-abc...wxyz" → "****wxyz". Keys of 4 chars or fewer become "****". */
export function redactKey(key: string | undefined | null): string | undefined {
  if (!key) return undefined;
  return key.length <= 4 ? '****' : `****${key.slice(-4)}`;
}
