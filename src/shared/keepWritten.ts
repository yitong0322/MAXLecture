// The window saves the whole document. A card an import wrote a moment before the window heard of it would go back to
// "being written" with that save, and stay so: what the import wrote is kept instead, with the rest of what the window
// sent (a new name, a new place). The server does it when a document is saved (routes/workspaces.ts); the window when
// it puts what was changed in a course on the course read again (web/store/courseImports.ts).
import { written } from './cardText';
import type { CanvasBox, WorkspaceSnapshot } from './types';

/** `mine`, a card still being written there, with what `there` (the same card) has written meanwhile. */
export function keepWrittenBox(mine: CanvasBox, there: CanvasBox): CanvasBox {
  if (mine.type !== 'fold' || there.type !== 'fold' || mine.payload.status !== 'pending' || there.payload.status === 'pending') return mine;
  const { levels, status, errorMessage, interactiveSuggestion } = there.payload;
  return { ...mine, payload: written(mine.payload, { levels, status, errorMessage, interactiveSuggestion }) };
}

export function keepWritten(incoming: WorkspaceSnapshot, stored: WorkspaceSnapshot): WorkspaceSnapshot {
  const there = new Map(stored.boxes.map((b) => [b.id, b]));
  let kept = false;
  const boxes = incoming.boxes.map((b) => {
    const s = there.get(b.id);
    const box = s ? keepWrittenBox(b, s) : b;
    kept ||= box !== b;
    return box;
  });
  return kept ? { ...incoming, boxes } : incoming;
}
