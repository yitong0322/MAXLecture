// Whether a document is a paper is kept with it, and saving the document does not change that.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import type { StorageAdapter } from '../../src/shared/adapters';
import { InMemoryStorageAdapter } from '../helpers';

const ends: (() => void)[] = [];
afterEach(() => ends.splice(0).forEach((end) => end()));
const sqlite = () => {
  const dir = mkdtempSync(join(tmpdir(), 'maxlec-exam-'));
  const storage = new SqliteStorageAdapter({ filename: join(dir, 'maxlec.db') });
  ends.push(() => (storage.close(), rmSync(dir, { recursive: true, force: true })));
  return storage;
};

describe.each<[string, () => StorageAdapter]>([['sqlite', sqlite], ['in memory', () => new InMemoryStorageAdapter()]])('a paper in the %s storage', (_, make) => {
  it('is said by setExam only: a window that does not know of it saves it as it is', async () => {
    const storage = make();
    const { id } = await storage.createWorkspace({ title: 'final' });
    const before = (await storage.getWorkspaceSnapshot(id))!;
    const exam = { year: '2023', name: '期末' };
    expect((await storage.setExam(id, exam))?.exam).toEqual(exam);
    expect((await storage.saveWorkspaceSnapshot(before)).workspace.exam).toEqual(exam);
    await storage.saveCourse({ documents: [before], among: [id] });
    expect((await storage.listWorkspaces())[0].exam).toEqual(exam);

    const marked = (await storage.getWorkspaceSnapshot(id))!;
    await storage.setExam(id, null);
    expect('exam' in (await storage.saveWorkspaceSnapshot(marked)).workspace).toBe(false);
    expect(await storage.setExam('none', exam)).toBeNull();
  });
});
