// Files whose pages that are pictures of words were read by an import in this window. A page of such a file that was
// shown before its words were read asks for them again then (PdfWords).
import { create } from 'zustand';

export const useReadPages = create<{ times: Record<string, number> }>(() => ({ times: {} }));

/** The pages of this file that are pictures of words have been read (again). */
export const pagesRead = (sourceId: string): void =>
  useReadPages.setState((s) => ({ times: { ...s.times, [sourceId]: (s.times[sourceId] ?? 0) + 1 } }));
