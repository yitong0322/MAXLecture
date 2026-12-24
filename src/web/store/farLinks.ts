// What the model suggests linking between two lectures of the open course (useCourse().suggestions), drawn faint and
// dashed until the student answers it: taken, it is a link like any other, as one step that can be undone (the course
// saves it, and the server keeps it as a link); turned down, it is gone for good, and the model is not asked about the
// same two cards again.
import type { FarLink } from '../../shared/course';
import { addLinks } from '../../shared/framework';
import { api } from '../api/client';
import { useCourse } from './courseState';
import { pickLink } from './picked';
import { useWorkspaceStore } from './workspaceStore';

/** Those not there yet join the suggestions. */
export function offer(suggestions: readonly FarLink[]): void {
  useCourse.setState((c) => ({ suggestions: [...c.suggestions, ...suggestions.filter((s) => !c.suggestions.some((x) => x.edge.id === s.edge.id))] }));
}

/** Links its two cards, as one step, and picks the link, to say what it means. Undone, it is a suggestion again. */
export function takeSuggestion(id: string): void {
  const suggestion = useCourse.getState().suggestions.find((s) => s.edge.id === id);
  const { snapshot, change } = useWorkspaceStore.getState();
  if (!suggestion || !snapshot || snapshot.edges.some((e) => e.id === id)) return;
  change((s) => addLinks(s, [suggestion.edge]));
  if (useWorkspaceStore.getState().snapshot!.edges.some((e) => e.id === id)) pickLink(id);
}

/** For good: no step to undo. */
export function dismissSuggestion(id: string): void {
  useCourse.setState((c) => ({ suggestions: c.suggestions.filter((s) => s.edge.id !== id) }));
  // gone from the server already, or it cannot be reached: then it is suggested again when the course is read again
  void api.answerFarLink(id, 'dismissed').catch(() => undefined);
}
