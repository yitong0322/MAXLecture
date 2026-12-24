// Which documents have an import under way: one the local service runs for them (store/imports keeps `queued` up to
// date), or one this window runs itself (`begin`).
// A card that is still waiting to be written while no import runs for its document was left behind by one that
// stopped early (it failed, or its document was deleted and brought back): the card says so and offers a retry,
// instead of saying "being written" for good.
import { create } from 'zustand';

interface IngestActivity {
  /** document id → imports in flight in this window */
  running: Record<string, number>;
  /** document id → lectures the local service has waiting or under way for it */
  queued: Record<string, number>;
  /** Call when an import starts; call the function it returns when the import is over, however it ended. */
  begin(workspaceId: string): () => void;
}

export const useIngestActivity = create<IngestActivity>()((set) => ({
  running: {},
  queued: {},
  begin(workspaceId) {
    set((s) => ({ running: { ...s.running, [workspaceId]: (s.running[workspaceId] ?? 0) + 1 } }));
    let over = false;
    return () => {
      if (over) return;
      over = true;
      set((s) => {
        const left = (s.running[workspaceId] ?? 0) - 1;
        const running = { ...s.running };
        if (left > 0) running[workspaceId] = left;
        else delete running[workspaceId];
        return { running };
      });
    };
  },
}));

const runs = (s: Pick<IngestActivity, 'running' | 'queued'>, workspaceId: string) => (s.running[workspaceId] ?? 0) + (s.queued[workspaceId] ?? 0) > 0;

export const isIngestRunning = (workspaceId: string): boolean => runs(useIngestActivity.getState(), workspaceId);

export const useIngestRunning = (workspaceId: string): boolean => useIngestActivity((s) => runs(s, workspaceId));
