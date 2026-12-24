// The imports kept between two runs of the app: one JSON file in the data folder (<dataDir>/imports.json), written
// whole a moment after each change, through a file beside it that is then renamed over it, so a crash leaves the old
// list or the new one, never half of one. Beside the database rather than in it: the database form stays as it is.
import { readFileSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type { ImportStore, StoredBatch } from './importQueue';

const Step = z.enum(['waiting', 'running', 'done', 'warning', 'error']);
const JobSchema = z.looseObject({
  id: z.string(),
  workspaceId: z.string(),
  name: z.string(),
  sourceId: z.string(),
  file: z.object({ storagePath: z.string(), fileName: z.string(), kind: z.enum(['pdf', 'docx', 'pptx', 'markdown', 'html', 'url']) }).optional(),
  again: z.boolean().optional(),
  language: z.enum(['zh', 'en']).optional().catch(undefined),
  state: z.enum(['waiting', 'running', 'done', 'partial', 'failed']),
  steps: z.object({ read: Step, scan: Step.catch('waiting'), tree: Step, fill: Step, hard: Step, links: Step }),
  filled: z.number(),
  total: z.number(),
  failed: z.number(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  scan: z.object({ done: z.number(), total: z.number(), failed: z.array(z.number()) }).optional().catch(undefined),
});
const BatchSchema = z.looseObject({
  id: z.string(),
  kind: z.enum(['file', 'folder']),
  name: z.string(),
  createdAt: z.string(),
  jobs: z.array(JobSchema),
  skipped: z.array(z.string()),
});

/** How long after a change the file is written: the cards of a lecture come in quick succession. */
const WRITE_DELAY_MS = 300;

export function fileImportStore(path: string): ImportStore {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let next: string | null = null;
  let writing: Promise<void> = Promise.resolve();

  const write = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const text = next;
    next = null;
    if (text === null) return;
    writing = writing
      .then(async () => {
        await writeFile(`${path}.tmp`, text);
        await rename(`${path}.tmp`, path);
      })
      .catch(() => undefined); // a list that could not be written is written with the next change
  };

  return {
    load() {
      let data: unknown;
      try {
        data = JSON.parse(readFileSync(path, 'utf8'));
      } catch {
        return []; // none yet, or unreadable: nothing to go on with
      }
      const list = (data as { batches?: unknown })?.batches;
      if (!Array.isArray(list)) return [];
      return list.flatMap((b) => {
        const parsed = BatchSchema.safeParse(b);
        return parsed.success ? [parsed.data as unknown as StoredBatch] : [];
      });
    },
    save(batches) {
      next = JSON.stringify({ version: 1, batches });
      timer ??= setTimeout(write, WRITE_DELAY_MS);
    },
    async flush() {
      write();
      await writing;
    },
  };
}
