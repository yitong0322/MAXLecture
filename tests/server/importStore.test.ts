import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { freshJob, type StoredBatch } from '../../src/server/imports/importQueue';
import { fileImportStore } from '../../src/server/imports/importStore';

const batch = (id: string): StoredBatch => ({
  id,
  kind: 'folder',
  name: 'CS101',
  createdAt: '2026-12-20T00:00:00.000Z',
  jobs: [freshJob({ workspaceId: 'ws_1', name: 'L1.pdf', sourceId: 'src_1', file: { storagePath: '/data/sources/ws_1/src_1.pdf', fileName: 'L1.pdf', kind: 'pdf' } })],
  skipped: ['marks.xlsx'],
});

describe('the imports kept between two runs of the app', () => {
  it('are read back as they were written, by a store opened later', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'maxlec-imports-')), 'imports.json');
    const store = fileImportStore(path);
    expect(store.load()).toEqual([]);
    const [a, b] = [batch('imp_a'), batch('imp_b')];
    store.save([a]);
    store.save([a, b]);
    await store.flush();
    expect(fileImportStore(path).load()).toEqual([a, b]);
    expect(JSON.parse(readFileSync(path, 'utf8')).version).toBe(1);
  });

  it('a file that cannot be read is no list; an entry that is not an import is left out', () => {
    const dir = mkdtempSync(join(tmpdir(), 'maxlec-imports-'));
    writeFileSync(join(dir, 'broken.json'), '{"batches": [');
    expect(fileImportStore(join(dir, 'broken.json')).load()).toEqual([]);
    writeFileSync(join(dir, 'odd.json'), JSON.stringify({ batches: [batch('imp_ok'), { id: 'imp_odd' }, 7] }));
    expect(fileImportStore(join(dir, 'odd.json')).load().map((b) => b.id)).toEqual(['imp_ok']);
  });
});
