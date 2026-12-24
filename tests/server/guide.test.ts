// The first launch of the desktop app: a canvas that shows what MAXLecture does, in the language of the Mac, once.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { guideSnapshot } from '../../src/server/guide/guide';
import { startServer } from '../../src/server/start';
import { writtenOf } from '../../src/shared/cardText';
import { GUIDE_ID, isGuide } from '../../src/shared/guide';
import { LANGUAGES, setLanguage, type Language } from '../../src/shared/i18n';
import { isUnnamed } from '../../src/shared/library';
import { WorkspaceSnapshotSchema } from '../../src/shared/schemas';
import type { LibraryNode, WorkspaceSnapshot } from '../../src/shared/types';

const dirs: string[] = [];
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'maxlec-guide-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  setLanguage('zh');
});

/** Starts the server on a folder, looks, and stops it. */
async function launch<T>(dataDir: string, firstLaunch: { language: Language } | undefined, look: (get: (path: string, init?: RequestInit) => Promise<any>) => Promise<T>): Promise<T> {
  const server = await startServer({ dataDir, port: 0, firstLaunch });
  try {
    return await look(async (path, init) => {
      const res = await fetch(`${server.url}${path}`, init);
      return res.status === 204 ? null : res.json();
    });
  } finally {
    await server.close();
  }
}
const titles = async (get: (path: string) => Promise<any>) => ((await get('/api/library')).library as LibraryNode[]).map((n) => (n.kind === 'folder' ? n.name : n.title));
const post = (title: string): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title }) });

describe('the first launch', () => {
  it.each([['zh', '认识 MAXLecture'], ['en', 'Meet MAXLecture']] as const)('puts the guide there in the language of the Mac (%s), and the app speaks it', async (language, title) => {
    await launch(scratch(), { language }, async (get) => {
      expect(await titles(get)).toEqual([title]);
      expect((await get('/api/settings')).settings).toEqual({ language });
      const { snapshot } = (await get(`/api/workspaces/${GUIDE_ID}`)) as { snapshot: WorkspaceSnapshot };
      expect(snapshot.boxes.length).toBe(guideSnapshot(language).boxes.length);
      expect(snapshot.workspace.view).toBe('nested');
    });
  });

  it('is once: the guide is not made again, and stays in its language when another is chosen', async () => {
    const dir = scratch();
    await launch(dir, { language: 'en' }, (get) => get('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"language":"zh"}' }));
    await launch(dir, { language: 'en' }, async (get) => {
      expect(await titles(get)).toEqual(['Meet MAXLecture']);
      expect((await get('/api/settings')).settings).toEqual({ language: 'zh' });
    });
  });

  it('gives nothing to whoever has used the app before, and leaves their language alone', async () => {
    const dir = scratch();
    await launch(dir, undefined, (get) => get('/api/workspaces', post('线性代数')));
    await launch(dir, { language: 'en' }, async (get) => {
      expect(await titles(get)).toEqual(['线性代数']);
      expect((await get('/api/settings')).settings).toEqual({ language: 'zh' });
    });
  });

  it('the guide can be deleted, and does not come back when no document is left', async () => {
    const dir = scratch();
    await launch(dir, { language: 'zh' }, async (get) => {
      await get(`/api/workspaces/${GUIDE_ID}`, { method: 'DELETE' });
      expect(await titles(get)).toEqual([]);
    });
    await launch(dir, { language: 'zh' }, async (get) => expect(await titles(get)).toEqual([]));
  });

  it('keeps a language that was chosen before there was a document', async () => {
    const dir = scratch();
    writeFileSync(join(dir, 'settings.json'), '{"language":"zh"}');
    await launch(dir, { language: 'en' }, async (get) => expect(await titles(get)).toEqual(['认识 MAXLecture']));
  });

  it('is only for the app: a server started without it has no guide', async () => {
    await launch(scratch(), undefined, async (get) => expect(await titles(get)).toEqual([]));
  });
});

describe.each(LANGUAGES)('the guide (%s)', (language) => {
  const guide = guideSnapshot(language);
  const cards = guide.boxes.filter((b) => b.type === 'fold');

  it('is a canvas like any other, that no import takes for one without a name', () => {
    expect(() => WorkspaceSnapshotSchema.parse(guide)).not.toThrow();
    expect(isGuide(guide.workspace.id)).toBe(true);
    expect(isUnnamed(guide.workspace.title)).toBe(false);
  });

  it('has a highlight, an underline, a note, a demo, a question and a link to show', () => {
    const styles = guide.boxes.flatMap((b) => (b.type === 'highlight' ? [b.payload.style] : []));
    expect(styles.sort()).toEqual(['highlight', 'underline']);
    for (const type of ['note', 'interactive', 'qa']) expect(guide.boxes.some((b) => b.type === type)).toBe(true);
    expect(guide.edges.length).toBeGreaterThan(0);
  });

  it('marks words that are there, and joins only what is there', () => {
    const ids = new Set(guide.boxes.map((b) => b.id));
    const nodes = new Set(guide.treeNodes.map((n) => n.id));
    for (const b of guide.boxes) {
      if (b.type === 'fold') expect(nodes.has(b.treeNodeId!)).toBe(true);
      else if (b.type === 'highlight') {
        const quote = b.payload.quote as { text: string; boxId: string; ranges: { paragraphIndex: number; start: number; end: number }[] };
        const card = cards.find((c) => c.id === quote.boxId)!;
        const [r] = quote.ranges;
        expect(writtenOf(card.payload.levels)[r.paragraphIndex].slice(r.start, r.end)).toBe(quote.text);
      } else expect(ids.has(b.homeId!)).toBe(true);
    }
    for (const e of guide.edges) expect(ids.has(e.sourceBoxId) && ids.has(e.targetBoxId)).toBe(true);
  });

  it('needs no network', () => expect(JSON.stringify(guide)).not.toMatch(/https?:|\/\/[a-z]+\.[a-z]/i));
});

it('says the same in both languages, piece by piece', () => {
  const shape = (l: Language) => {
    const g = guideSnapshot(l);
    return [g.treeNodes.map((n) => [n.id, n.parentId]), g.edges, g.boxes.map((b) => [b.id, b.type, b.type === 'fold' ? b.payload.levels.key.length : 0])];
  };
  expect(shape('en')).toEqual(shape('zh'));
  expect(JSON.stringify(guideSnapshot('en'))).not.toMatch(/\p{Script=Han}/u);
});
