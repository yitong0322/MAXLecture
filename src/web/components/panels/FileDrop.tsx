// Files and folders dropped anywhere on the window are imported (store/imports importPicked): a folder becomes a
// folder in the sidebar named like it, a document per lecture file; one file goes into the open document. While
// something is dragged over the window it says where to let go, unless the import panel is open (its own drop area
// lights up then). Works with no document open as well.
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { t } from '../../../shared/i18n';
import { cannotImport, importPicked } from '../../store/imports';
import { takeDrop } from '../../utils/droppedFiles';

/** Whether files are being dragged over the window, and whether the import panel is open to take them. */
export const useFileDrag = create<{ over: boolean; panelOpen: boolean }>()(() => ({ over: false, panelOpen: false }));

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

/** While a file is over the window the browser says so every 350 ms at most (dragover); this long without it, the
 * drag was given up even if its leaving was not reported (as happens when it is cancelled). */
export const DRAG_QUIET_MS = 1000;

/** Drops a drop area of its own has taken (the import panel's, the chat's): for those the window only forgets the drag,
 * and says nothing of importing while a file is over them. */
const takenElsewhere = new WeakSet<Event>();
export const takeDropHere = (e: Event) => void takenElsewhere.add(e);

/** Imports what a drop holds (taken with takeDrop while the drop was handled). */
export function importTaken(taken: NonNullable<ReturnType<typeof takeDrop>>): Promise<string | null> {
  return taken.read().then(importPicked, (e: unknown) => {
    const message = t('读不到「{name}」里的文件（{why}）。', { name: taken.name, why: e instanceof Error ? e.message : String(e) });
    cannotImport(taken.name, message);
    return message;
  });
}

export function FileDrop({ disabled = false }: { disabled?: boolean }) {
  const over = useFileDrag((s) => s.over);
  const panelOpen = useFileDrag((s) => s.panelOpen);
  // The browser reports a file moving over the window as "entered this element" / "left that element": the file is
  // over the window while more were entered than left, and while the browser keeps saying it is over it.
  const depth = useRef(0);
  useEffect(() => {
    if (disabled) return;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const set = (on: boolean) => {
      clearTimeout(quiet);
      if (on) {
        quiet = setTimeout(() => {
          depth.current = 0;
          set(false);
        }, DRAG_QUIET_MS);
      }
      useFileDrag.setState({ over: on });
    };
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current += 1;
      set(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (!depth.current) set(false);
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      // over a drop area of its own (the chat's files): the window does not offer to import it there
      if (takenElsewhere.has(e)) return set(false);
      depth.current = Math.max(depth.current, 1); // it is over the window, whatever was reported before
      set(true);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      set(false);
      if (takenElsewhere.has(e)) return;
      const taken = e.dataTransfer && takeDrop(e.dataTransfer); // now: the browser forgets what was dropped after this
      if (taken) void importTaken(taken);
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
      depth.current = 0;
      set(false);
      clearTimeout(quiet);
    };
  }, [disabled]);

  if (!over || panelOpen || disabled) return null;
  return (
    <div
      aria-hidden
      style={{
        position: 'fixed',
        inset: 12,
        zIndex: 60,
        border: '2px dashed var(--sk-primary-solid)',
        borderRadius: 'var(--sk-radius-card)',
        background: 'rgb(var(--sk-card-rgb) / 0.6)',
        display: 'grid',
        placeItems: 'center',
        pointerEvents: 'none',
      }}
    >
      <span className="sk-text-number" style={{ color: 'var(--sk-primary)' }}>
        {t('松开即可导入文件或文件夹')}
      </span>
    </div>
  );
}
