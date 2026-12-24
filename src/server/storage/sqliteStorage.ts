// Local StorageAdapter (route A): one SQLite file (WAL, foreign keys with ON DELETE CASCADE).
// Rows keep a few indexed columns; the full object is stored as JSON. When its form changes, FORM goes up and the
// documents of an older database are turned into the new form as it is opened (see upgrade).
// Source originals live on disk under <sourcesDir>/<workspaceId>/.
// app_state holds single values that belong to the whole library (key 'library': the sidebar's arrangement).
// trash holds what was deleted (src/server/library/trash.ts); trashed_workspaces keeps its documents out of the list.
// asked holds the questions asked about a lecture with 问 AI (snapshot.asked); a table added later, so an older database
// gets it when it is opened, and the form of the documents stays the same.
import Database from 'better-sqlite3';
import { mkdirSync, rmSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import type { StorageAdapter } from '../../shared/adapters';
import type { AskRecord } from '../../shared/ask';
import type { FarLink, FarLinkState } from '../../shared/course';
import { createWorkspace, nowIso } from '../../shared/factories';
import { addLinks } from '../../shared/framework';
import { LibraryLayoutSchema } from '../../shared/schemas';
import { upgradeSnapshot, type OldSnapshot } from '../../shared/upgrade';
import type { StoredTrashItem } from '../../shared/safety';
import type {
  CanvasBox,
  CanvasEdge,
  ExamInfo,
  KnowledgeTreeNode,
  LibraryLayoutNode,
  ParsedDocument,
  SourceDocument,
  Workspace,
  WorkspaceSnapshot,
} from '../../shared/types';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tree_nodes (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS boxes (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  ord INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS edges (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  data TEXT NOT NULL,
  parsed TEXT
);
CREATE TABLE IF NOT EXISTS asked (
  id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (workspace_id, id)
);
CREATE TABLE IF NOT EXISTS app_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trash (
  id TEXT PRIMARY KEY,
  deleted_at TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trashed_workspaces (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  trash_id TEXT NOT NULL REFERENCES trash(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_trashed_by_item ON trashed_workspaces(trash_id);
CREATE INDEX IF NOT EXISTS idx_tree_ws ON tree_nodes(workspace_id, ord);
CREATE INDEX IF NOT EXISTS idx_boxes_ws ON boxes(workspace_id, ord);
CREATE INDEX IF NOT EXISTS idx_edges_ws ON edges(workspace_id, ord);
CREATE INDEX IF NOT EXISTS idx_sources_ws ON sources(workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_asked_ws ON asked(workspace_id, ord);
`;

/** Links between cards of two different documents, and the model's suggestions of such links (src/shared/course.ts).
 * They stay when a document goes: whose card is gone is left out when they are read. */
const COURSE_SCHEMA = `
CREATE TABLE IF NOT EXISTS far_links (
  id TEXT PRIMARY KEY,
  source_box_id TEXT NOT NULL,
  target_box_id TEXT NOT NULL,
  source_ws TEXT NOT NULL,
  target_ws TEXT NOT NULL,
  state TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_far_source ON far_links(source_ws);
CREATE INDEX IF NOT EXISTS idx_far_target ON far_links(target_ws);
`;

/** In SQL: a row of `workspaces` that is a document, not what a course has itself (src/shared/course.ts). */
export const IS_DOCUMENT = "id NOT LIKE 'crs\\_%' ESCAPE '\\'";

/** The form the documents are stored in, kept in the database's user_version. 1: the three views (December 2026). */
export const FORM = 1;

export interface SqliteStorageOptions {
  /** SQLite file path, or ':memory:'. */
  filename: string;
  /** Directory holding uploaded originals per workspace; removed on deleteWorkspace. */
  sourcesDir?: string;
}

type Row = { data: string };

export class SqliteStorageAdapter implements StorageAdapter {
  private db!: Database.Database;
  private filename: string;
  private sourcesDir?: string;

  constructor(options: SqliteStorageOptions) {
    if (options.filename !== ':memory:') mkdirSync(dirname(options.filename), { recursive: true });
    this.filename = options.filename;
    this.sourcesDir = options.sourcesDir;
    this.open();
  }

  private open() {
    this.db = new Database(this.filename);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('synchronous = NORMAL');
    this.db.exec(SCHEMA);
    this.upgrade(this.filename);
    this.addCourseTables(this.filename);
  }

  /** Copies the database to `file` while it is in use (SQLite's online backup, a few pages at a time). */
  async backupTo(file: string): Promise<void> {
    await this.db.backup(file);
  }

  /**
   * Closes the database, lets `swap` put another file in its place (all at once: nothing runs in between), and opens
   * it again; opens the one that is there when `swap` fails. A backup being restored (src/server/backup/restore.ts).
   */
  replaceDatabase(swap: () => void): void {
    this.db.close();
    try {
      swap();
    } finally {
      this.open();
    }
  }

  /** A copy of the file as it is, beside it: `<name>-<why>-<time>.db`. */
  private copyBeside(filename: string, why: string) {
    if (filename === ':memory:') return;
    const time = nowIso().slice(0, 19).replace(/[-:]/g, '');
    this.db.prepare('VACUUM INTO ?').run(join(dirname(filename), `${basename(filename, extname(filename))}-${why}-${time}.db`));
  }

  /** The tables for courses, once; a database with documents in it is copied first. */
  private addCourseTables(filename: string) {
    if (this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'far_links'").get()) return;
    if (this.db.prepare('SELECT 1 FROM workspaces LIMIT 1').get()) this.copyBeside(filename, 'before-courses');
    this.db.exec(COURSE_SCHEMA);
  }

  /** Turns the documents of an older database into today's form, once. The file as it was stays beside it as a copy. */
  private upgrade(filename: string) {
    if ((this.db.pragma('user_version', { simple: true }) as number) >= FORM) return;
    const ids = (this.db.prepare('SELECT id FROM workspaces').all() as { id: string }[]).map((row) => row.id);
    if (ids.length) this.copyBeside(filename, 'before-views');
    this.db.transaction(() => {
      for (const id of ids) this.writeSnapshot(upgradeSnapshot(this.readSnapshot(id) as unknown as OldSnapshot));
      this.db.pragma(`user_version = ${FORM}`);
    })();
  }

  close() {
    this.db.close();
  }

  /** Row counts per table (diagnostics and tests). */
  countRows(): Record<'workspaces' | 'tree_nodes' | 'boxes' | 'edges' | 'sources', number> {
    const count = (t: string) => (this.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
    return {
      workspaces: count('workspaces'),
      tree_nodes: count('tree_nodes'),
      boxes: count('boxes'),
      edges: count('edges'),
      sources: count('sources'),
    };
  }

  async createWorkspace(input: { title: string }): Promise<Workspace> {
    const ws = createWorkspace(input.title);
    this.writeWorkspace(ws);
    return ws;
  }

  /** The documents; not what a course has itself (src/shared/course.ts). */
  async listWorkspaces(): Promise<Workspace[]> {
    const rows = this.db
      .prepare(
        `SELECT data FROM workspaces WHERE id NOT IN (SELECT workspace_id FROM trashed_workspaces) AND ${IS_DOCUMENT} ORDER BY updated_at DESC`,
      )
      .all() as Row[];
    return rows.map((r) => JSON.parse(r.data) as Workspace);
  }

  async listTrash(): Promise<StoredTrashItem[]> {
    const rows = this.db.prepare('SELECT data FROM trash ORDER BY deleted_at DESC, rowid DESC').all() as Row[];
    return rows.map((r) => JSON.parse(r.data) as StoredTrashItem);
  }

  async addToTrash(item: StoredTrashItem): Promise<void> {
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO trash (id, deleted_at, data) VALUES (?, ?, ?)').run(item.id, item.deletedAt, JSON.stringify(item));
      const hide = this.db.prepare(
        'INSERT OR REPLACE INTO trashed_workspaces (workspace_id, trash_id) SELECT id, ? FROM workspaces WHERE id = ?',
      );
      for (const id of item.workspaceIds) hide.run(item.id, id);
    })();
  }

  async removeFromTrash(id: string): Promise<StoredTrashItem | null> {
    return this.db.transaction(() => {
      const row = this.db.prepare('SELECT data FROM trash WHERE id = ?').get(id) as Row | undefined;
      if (!row) return null;
      this.db.prepare('DELETE FROM trash WHERE id = ?').run(id); // its documents come back with it (ON DELETE CASCADE)
      return JSON.parse(row.data) as StoredTrashItem;
    })();
  }

  async getWorkspaceSnapshot(workspaceId: string): Promise<WorkspaceSnapshot | null> {
    return this.readSnapshot(workspaceId);
  }

  private readSnapshot(workspaceId: string): WorkspaceSnapshot | null {
    const ws = this.db.prepare('SELECT data FROM workspaces WHERE id = ?').get(workspaceId) as Row | undefined;
    if (!ws) return null;
    const all = <T>(sql: string) => (this.db.prepare(sql).all(workspaceId) as Row[]).map((r) => JSON.parse(r.data) as T);
    const asked = all<AskRecord>('SELECT data FROM asked WHERE workspace_id = ? ORDER BY ord');
    return {
      workspace: JSON.parse(ws.data) as Workspace,
      treeNodes: all<KnowledgeTreeNode>('SELECT data FROM tree_nodes WHERE workspace_id = ? ORDER BY ord'),
      boxes: all<CanvasBox>('SELECT data FROM boxes WHERE workspace_id = ? ORDER BY ord'),
      edges: all<CanvasEdge>('SELECT data FROM edges WHERE workspace_id = ? ORDER BY ord'),
      sources: all<SourceDocument>('SELECT data FROM sources WHERE workspace_id = ? ORDER BY created_at, rowid'),
      ...(asked.length ? { asked } : {}),
    };
  }

  /** Atomically replaces tree nodes, boxes and edges; sources are managed by saveSourceDocument. */
  async saveWorkspaceSnapshot(snapshot: WorkspaceSnapshot): Promise<WorkspaceSnapshot> {
    const id = snapshot.workspace.id;
    const workspace = this.savedAs(snapshot.workspace);
    this.db.transaction(() => this.writeSnapshot({ ...snapshot, workspace }))();
    return this.readSnapshot(id)!;
  }

  /** Inside a transaction: the document's row, and its tree nodes, boxes and edges instead of those it had; its 问答记录
   * too, where the snapshot says what they are (one made on the server without them leaves them as they are). */
  private writeSnapshot(snapshot: WorkspaceSnapshot) {
    this.writeWorkspace(snapshot.workspace);
    this.clearRows(snapshot.workspace.id);
    this.insertRows(snapshot);
  }

  private clearRows(id: string) {
    for (const t of ['tree_nodes', 'boxes', 'edges']) this.db.prepare(`DELETE FROM ${t} WHERE workspace_id = ?`).run(id);
  }

  private insertRows({ workspace: { id }, treeNodes, boxes, edges, asked }: WorkspaceSnapshot) {
    const insNode = this.db.prepare('INSERT INTO tree_nodes (id, workspace_id, ord, data) VALUES (?, ?, ?, ?)');
    treeNodes.forEach((n, i) => insNode.run(n.id, id, i, JSON.stringify({ ...n, workspaceId: id })));
    const insBox = this.db.prepare('INSERT INTO boxes (id, workspace_id, type, ord, data) VALUES (?, ?, ?, ?, ?)');
    boxes.forEach((b, i) => insBox.run(b.id, id, b.type, i, JSON.stringify({ ...b, workspaceId: id })));
    const insEdge = this.db.prepare('INSERT INTO edges (id, workspace_id, ord, data) VALUES (?, ?, ?, ?)');
    edges.forEach((e, i) => insEdge.run(e.id, id, i, JSON.stringify({ ...e, workspaceId: id })));
    if (!asked) return;
    this.db.prepare('DELETE FROM asked WHERE workspace_id = ?').run(id);
    const insAsked = this.db.prepare('INSERT INTO asked (id, workspace_id, ord, data) VALUES (?, ?, ?, ?)');
    asked.forEach((a, i) => insAsked.run(a.id, id, i, JSON.stringify(a)));
  }

  async updateBox(workspaceId: string, boxId: string, change: (box: CanvasBox) => CanvasBox): Promise<CanvasBox | null> {
    return this.db.transaction(() => {
      const ws = this.db.prepare('SELECT data FROM workspaces WHERE id = ?').get(workspaceId) as Row | undefined;
      const row = this.db.prepare('SELECT data FROM boxes WHERE id = ? AND workspace_id = ?').get(boxId, workspaceId) as Row | undefined;
      if (!ws || !row) return null;
      const box = change(JSON.parse(row.data) as CanvasBox);
      this.db.prepare('UPDATE boxes SET data = ? WHERE id = ?').run(JSON.stringify(box), boxId);
      const workspace = JSON.parse(ws.data) as Workspace;
      this.writeWorkspace({ ...workspace, updatedAt: nextTimestamp(workspace.updatedAt) });
      return box;
    })();
  }

  async addLinks(workspaceId: string, links: CanvasEdge[]): Promise<CanvasEdge[]> {
    return this.db.transaction(() => {
      const snapshot = this.readSnapshot(workspaceId);
      if (!snapshot) return [];
      const added = addLinks(snapshot, links).edges.slice(snapshot.edges.length);
      const insert = this.db.prepare('INSERT INTO edges (id, workspace_id, ord, data) VALUES (?, ?, ?, ?)');
      added.forEach((e, i) => insert.run(e.id, workspaceId, snapshot.edges.length + i, JSON.stringify(e)));
      if (added.length) this.writeWorkspace({ ...snapshot.workspace, updatedAt: nextTimestamp(snapshot.workspace.updatedAt) });
      return added;
    })();
  }

  async deleteWorkspace(workspaceId: string): Promise<void> {
    this.db.prepare('DELETE FROM workspaces WHERE id = ?').run(workspaceId);
    if (this.sourcesDir) rmSync(join(this.sourcesDir, safeSegment(workspaceId)), { recursive: true, force: true });
  }

  async renameWorkspace(workspaceId: string, title: string): Promise<Workspace | null> {
    const row = this.db.prepare('SELECT data FROM workspaces WHERE id = ?').get(workspaceId) as Row | undefined;
    if (!row) return null;
    const current = JSON.parse(row.data) as Workspace;
    const renamed: Workspace = { ...current, title, updatedAt: nextTimestamp(current.updatedAt) };
    this.writeWorkspace(renamed);
    return renamed;
  }

  async setExam(workspaceId: string, exam: ExamInfo | null): Promise<Workspace | null> {
    const row = this.db.prepare('SELECT data FROM workspaces WHERE id = ?').get(workspaceId) as Row | undefined;
    if (!row) return null;
    const { exam: _was, ...current } = JSON.parse(row.data) as Workspace;
    const said: Workspace = { ...current, ...(exam ? { exam } : {}), updatedAt: nextTimestamp(current.updatedAt) };
    this.writeWorkspace(said);
    return said;
  }

  async getLibraryLayout(): Promise<LibraryLayoutNode[] | null> {
    const row = this.db.prepare("SELECT value FROM app_state WHERE key = 'library'").get() as { value: string } | undefined;
    if (!row) return null;
    try {
      const parsed = LibraryLayoutSchema.safeParse(JSON.parse(row.value));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async saveLibraryLayout(layout: LibraryLayoutNode[]): Promise<void> {
    this.db
      .prepare("INSERT INTO app_state (key, value) VALUES ('library', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify(layout));
  }

  async saveSourceDocument(doc: SourceDocument): Promise<SourceDocument> {
    this.db
      .prepare(
        `INSERT INTO sources (id, workspace_id, created_at, data) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
      )
      .run(doc.id, doc.workspaceId, doc.createdAt, JSON.stringify(doc));
    return doc;
  }

  async getSourceDocument(sourceId: string): Promise<SourceDocument | null> {
    const row = this.db.prepare('SELECT data FROM sources WHERE id = ?').get(sourceId) as Row | undefined;
    return row ? (JSON.parse(row.data) as SourceDocument) : null;
  }

  async saveParsedDocument(sourceId: string, parsed: ParsedDocument): Promise<void> {
    const r = this.db.prepare('UPDATE sources SET parsed = ? WHERE id = ?').run(JSON.stringify(parsed), sourceId);
    if (r.changes === 0) throw Object.assign(new Error(`Source ${sourceId} not found`), { code: 'NOT_FOUND' });
  }

  async getParsedDocument(sourceId: string): Promise<ParsedDocument | null> {
    const row = this.db.prepare('SELECT parsed FROM sources WHERE id = ?').get(sourceId) as { parsed: string | null } | undefined;
    return row?.parsed ? (JSON.parse(row.parsed) as ParsedDocument) : null;
  }

  async getFarLinks(workspaceIds: readonly string[], which: 'among' | 'touching'): Promise<FarLink[]> {
    if (!workspaceIds.length) return [];
    const marks = workspaceIds.map(() => '?').join(', ');
    const join = which === 'among' ? 'AND' : 'OR';
    const rows = this.db.prepare(`SELECT * FROM far_links WHERE source_ws IN (${marks}) ${join} target_ws IN (${marks}) ORDER BY rowid`).all(...workspaceIds, ...workspaceIds) as FarRow[];
    return rows.map(farLinkOf);
  }

  async saveCourse({ documents, links, among }: { documents: WorkspaceSnapshot[]; links?: CanvasEdge[]; among: readonly string[] }): Promise<Workspace[]> {
    return this.db.transaction(() => {
      // every row of these documents goes first: a card may be on its way from one of them to another
      const saved = documents.map((d) => {
        const workspace = this.savedAs(d.workspace);
        this.writeWorkspace(workspace);
        this.clearRows(workspace.id);
        return { ...d, workspace };
      });
      for (const d of saved) this.insertRows(d);
      if (links && among.length) {
        const marks = among.map(() => '?').join(', ');
        this.db.prepare(`DELETE FROM far_links WHERE state = 'link' AND source_ws IN (${marks}) AND target_ws IN (${marks})`).run(...among, ...among);
        const where = this.db.prepare('SELECT workspace_id FROM boxes WHERE id = ?');
        const docOf = (boxId: string) => (where.get(boxId) as { workspace_id: string } | undefined)?.workspace_id;
        for (const edge of links) {
          const [from, to] = [docOf(edge.sourceBoxId), docOf(edge.targetBoxId)];
          if (from && to && from !== to) this.putFarLink({ edge, from, to, state: 'link' });
        }
      }
      return saved.map((d) => d.workspace);
    })();
  }

  async suggestFarLinks(suggestions: FarLink[]): Promise<FarLink[]> {
    return this.db.transaction(() => {
      const known = this.db.prepare('SELECT 1 FROM far_links WHERE (source_box_id = ? AND target_box_id = ?) OR (source_box_id = ? AND target_box_id = ?)');
      return suggestions.filter((s) => {
        const { sourceBoxId: a, targetBoxId: b } = s.edge;
        if (known.get(a, b, b, a)) return false;
        this.putFarLink({ ...s, state: 'open' });
        return true;
      });
    })();
  }

  async addFarLinks(links: FarLink[]): Promise<FarLink[]> {
    return this.db.transaction(() => {
      const known = this.db.prepare("SELECT 1 FROM far_links WHERE state != 'open' AND ((source_box_id = ? AND target_box_id = ?) OR (source_box_id = ? AND target_box_id = ?))");
      return links.flatMap((link) => {
        const { sourceBoxId: a, targetBoxId: b } = link.edge;
        if (known.get(a, b, b, a)) return [];
        const added: FarLink = { ...link, state: 'link' };
        this.putFarLink(added);
        return [added];
      });
    })();
  }

  async answerFarLink(id: string, state: 'taken' | 'dismissed'): Promise<FarLink | null> {
    const row = this.db.prepare('SELECT * FROM far_links WHERE id = ?').get(id) as FarRow | undefined;
    if (!row) return null;
    this.db.prepare('UPDATE far_links SET state = ? WHERE id = ?').run(state, id);
    return { ...farLinkOf(row), state };
  }

  private putFarLink({ edge, from, to, state, reason }: FarLink) {
    this.db
      .prepare('INSERT OR REPLACE INTO far_links (id, source_box_id, target_box_id, source_ws, target_ws, state, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(edge.id, edge.sourceBoxId, edge.targetBoxId, from, to, state, JSON.stringify(reason === undefined ? { edge } : { edge, reason }));
  }

  /** The row of a document as it is saved: when it was made, and whether it is a paper, are not the window's to say. */
  private savedAs(ws: Workspace): Workspace {
    const row = this.db.prepare('SELECT data, created_at FROM workspaces WHERE id = ?').get(ws.id) as (Row & { created_at: string }) | undefined;
    const { exam: said, ...rest } = ws;
    const exam = row ? (JSON.parse(row.data) as Workspace).exam : said;
    return { ...rest, ...(exam ? { exam } : {}), createdAt: row?.created_at ?? ws.createdAt, updatedAt: nextTimestamp(ws.updatedAt) };
  }

  private writeWorkspace(ws: Workspace) {
    this.db
      .prepare(
        `INSERT INTO workspaces (id, data, created_at, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      )
      .run(ws.id, JSON.stringify(ws), ws.createdAt, ws.updatedAt);
  }
}

type FarRow = { source_ws: string; target_ws: string; state: FarLinkState; data: string };
const farLinkOf = ({ source_ws, target_ws, state, data }: FarRow): FarLink => ({ ...(JSON.parse(data) as Pick<FarLink, 'edge' | 'reason'>), from: source_ws, to: target_ws, state });

/** A fresh ISO timestamp that is strictly later than `previous` (same-millisecond saves still advance). */
function nextTimestamp(previous: string): string {
  const now = nowIso();
  if (now > previous) return now;
  return new Date(Date.parse(previous) + 1).toISOString();
}

/** Workspace ids are used as directory names; refuse anything that could escape the sources dir. */
export function safeSegment(id: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw Object.assign(new Error(`Invalid id: ${id}`), { code: 'BAD_REQUEST' });
  return id;
}
