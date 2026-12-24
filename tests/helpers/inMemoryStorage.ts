// In-memory StorageAdapter for tests. Same contract as the SQLite adapter, no persistence.
import type { StorageAdapter } from '../../src/shared/adapters';
import { isCourseWorkspaceId, type FarLink } from '../../src/shared/course';
import { createWorkspace, emptySnapshot, nowIso } from '../../src/shared/factories';
import { addLinks } from '../../src/shared/framework';
import type { CanvasBox, CanvasEdge, ExamInfo, LibraryLayoutNode, ParsedDocument, SourceDocument, Workspace, WorkspaceSnapshot } from '../../src/shared/types';
import type { StoredTrashItem } from '../../src/shared/safety';

const clone = <T>(v: T): T => structuredClone(v);

export class InMemoryStorageAdapter implements StorageAdapter {
  private snapshots = new Map<string, WorkspaceSnapshot>();
  private parsed = new Map<string, ParsedDocument>();
  private layout: LibraryLayoutNode[] | null = null;
  private trash: StoredTrashItem[] = [];
  /** Workspaces held by an item of the trash. */
  private trashed = new Set<string>();
  private far: FarLink[] = [];

  constructor(initial: WorkspaceSnapshot[] = []) {
    for (const s of initial) this.snapshots.set(s.workspace.id, clone(s));
  }

  async createWorkspace(input: { title: string }): Promise<Workspace> {
    const ws = createWorkspace(input.title);
    this.snapshots.set(ws.id, emptySnapshot(ws));
    return clone(ws);
  }

  async listWorkspaces(): Promise<Workspace[]> {
    return [...this.snapshots.values()].filter((s) => !this.trashed.has(s.workspace.id) && !isCourseWorkspaceId(s.workspace.id)).map((s) => clone(s.workspace));
  }

  async listTrash(): Promise<StoredTrashItem[]> {
    return clone([...this.trash].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt)));
  }

  async addToTrash(item: StoredTrashItem): Promise<void> {
    this.trash.unshift(clone(item));
    for (const id of item.workspaceIds) if (this.snapshots.has(id)) this.trashed.add(id);
  }

  async removeFromTrash(id: string): Promise<StoredTrashItem | null> {
    const item = this.trash.find((t) => t.id === id);
    if (!item) return null;
    this.trash = this.trash.filter((t) => t !== item);
    for (const w of item.workspaceIds) this.trashed.delete(w);
    return clone(item);
  }

  async getWorkspaceSnapshot(workspaceId: string): Promise<WorkspaceSnapshot | null> {
    const s = this.snapshots.get(workspaceId);
    return s ? clone(s) : null;
  }

  async saveWorkspaceSnapshot(snapshot: WorkspaceSnapshot): Promise<WorkspaceSnapshot> {
    const existing = this.snapshots.get(snapshot.workspace.id);
    const next = clone(snapshot);
    next.workspace.updatedAt = nowIso();
    if (existing) {
      delete next.workspace.exam; // only setExam says it
      if (existing.workspace.exam) next.workspace.exam = clone(existing.workspace.exam);
    }
    // sources are owned by saveSourceDocument; keep the stored ones
    next.sources = existing ? existing.sources : next.sources;
    this.snapshots.set(next.workspace.id, next);
    return clone(next);
  }

  async updateBox(workspaceId: string, boxId: string, change: (box: CanvasBox) => CanvasBox): Promise<CanvasBox | null> {
    const s = this.snapshots.get(workspaceId);
    const i = s ? s.boxes.findIndex((b) => b.id === boxId) : -1;
    if (!s || i < 0) return null;
    s.boxes[i] = clone(change(clone(s.boxes[i])));
    s.workspace.updatedAt = nowIso();
    return clone(s.boxes[i]);
  }

  async addLinks(workspaceId: string, links: CanvasEdge[]): Promise<CanvasEdge[]> {
    const s = this.snapshots.get(workspaceId);
    if (!s) return [];
    const added = addLinks(s, links).edges.slice(s.edges.length);
    s.edges.push(...clone(added));
    s.workspace.updatedAt = nowIso();
    return clone(added);
  }

  async deleteWorkspace(workspaceId: string): Promise<void> {
    const s = this.snapshots.get(workspaceId);
    if (s) for (const src of s.sources) this.parsed.delete(src.id);
    this.snapshots.delete(workspaceId);
    this.trashed.delete(workspaceId);
  }

  async renameWorkspace(workspaceId: string, title: string): Promise<Workspace | null> {
    const s = this.snapshots.get(workspaceId);
    if (!s) return null;
    const now = nowIso();
    const updatedAt = now > s.workspace.updatedAt ? now : new Date(Date.parse(s.workspace.updatedAt) + 1).toISOString();
    s.workspace = { ...s.workspace, title, updatedAt };
    return clone(s.workspace);
  }

  async setExam(workspaceId: string, exam: ExamInfo | null): Promise<Workspace | null> {
    const s = this.snapshots.get(workspaceId);
    if (!s) return null;
    const { exam: _was, ...workspace } = s.workspace;
    s.workspace = { ...workspace, ...(exam ? { exam: clone(exam) } : {}), updatedAt: nowIso() };
    return clone(s.workspace);
  }

  async getLibraryLayout(): Promise<LibraryLayoutNode[] | null> {
    return this.layout ? clone(this.layout) : null;
  }

  async saveLibraryLayout(layout: LibraryLayoutNode[]): Promise<void> {
    this.layout = clone(layout);
  }

  async saveSourceDocument(doc: SourceDocument): Promise<SourceDocument> {
    const s = this.snapshots.get(doc.workspaceId);
    if (!s) throw new Error(`workspace ${doc.workspaceId} not found`);
    s.sources = s.sources.filter((d) => d.id !== doc.id).concat(clone(doc));
    return clone(doc);
  }

  async getSourceDocument(sourceId: string): Promise<SourceDocument | null> {
    for (const s of this.snapshots.values()) {
      const d = s.sources.find((x) => x.id === sourceId);
      if (d) return clone(d);
    }
    return null;
  }

  async saveParsedDocument(sourceId: string, parsed: ParsedDocument): Promise<void> {
    this.parsed.set(sourceId, clone(parsed));
  }

  async getParsedDocument(sourceId: string): Promise<ParsedDocument | null> {
    const p = this.parsed.get(sourceId);
    return p ? clone(p) : null;
  }

  async getFarLinks(workspaceIds: readonly string[], which: 'among' | 'touching'): Promise<FarLink[]> {
    const ids = new Set(workspaceIds);
    return clone(this.far.filter((l) => (which === 'among' ? ids.has(l.from) && ids.has(l.to) : ids.has(l.from) || ids.has(l.to))));
  }

  async saveCourse({ documents, links, among }: { documents: WorkspaceSnapshot[]; links?: CanvasEdge[]; among: readonly string[] }): Promise<Workspace[]> {
    const saved: Workspace[] = [];
    for (const d of documents) saved.push((await this.saveWorkspaceSnapshot(d)).workspace);
    if (links) {
      const ids = new Set(among);
      this.far = this.far.filter((l) => !(l.state === 'link' && ids.has(l.from) && ids.has(l.to)));
      const docOf = (boxId: string) => [...this.snapshots.values()].find((s) => s.boxes.some((b) => b.id === boxId))?.workspace.id;
      for (const edge of links) {
        const [from, to] = [docOf(edge.sourceBoxId), docOf(edge.targetBoxId)];
        if (from && to && from !== to) this.far = [...this.far.filter((l) => l.edge.id !== edge.id), { edge: clone(edge), from, to, state: 'link' }];
      }
    }
    return saved;
  }

  async suggestFarLinks(suggestions: FarLink[]): Promise<FarLink[]> {
    const kept = suggestions.filter(({ edge: { sourceBoxId: a, targetBoxId: b } }) => {
      const known = this.far.some(({ edge: e }) => (e.sourceBoxId === a && e.targetBoxId === b) || (e.sourceBoxId === b && e.targetBoxId === a));
      if (!known) this.far.push(clone({ ...suggestions.find((s) => s.edge.sourceBoxId === a && s.edge.targetBoxId === b)!, state: 'open' as const }));
      return !known;
    });
    return clone(kept.map((s) => ({ ...s, state: 'open' as const })));
  }

  async addFarLinks(links: FarLink[]): Promise<FarLink[]> {
    const added = links.flatMap((link) => {
      const { sourceBoxId: a, targetBoxId: b } = link.edge;
      if (this.far.some(({ edge: e, state }) => state !== 'open' && [e.sourceBoxId, e.targetBoxId].includes(a) && [e.sourceBoxId, e.targetBoxId].includes(b))) return [];
      const now: FarLink = { ...clone(link), state: 'link' };
      this.far.push(now);
      return [now];
    });
    return clone(added);
  }

  async answerFarLink(id: string, state: 'taken' | 'dismissed'): Promise<FarLink | null> {
    const link = this.far.find((l) => l.edge.id === id);
    if (!link) return null;
    link.state = state;
    return clone(link);
  }
}
