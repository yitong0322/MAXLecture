// 让 AI 找联系: the model reads the cards of a document and links those that belong together. How it is getting on is not
// kept in the panel it is asked from, which closes at once: components/panels/LinksFound shows it.
import { create } from 'zustand';
import { addLinks } from '../../shared/framework';
import { t } from '../../shared/i18n';
import type { RelationType } from '../../shared/types';
import { api } from '../api/client';
import { errorOf, errorText } from '../utils/errorText';
import { courseOf } from './courseState';
import { offer } from './farLinks';
import { stopLinking } from './linking';
import { whenOpen } from './whenOpen';
import { useWorkspaceStore } from './workspaceStore';

export interface FindingLinks {
  isRunning: boolean;
  /** The kind of every link that was added. */
  found: RelationType[];
  error: string | null;
  /** In a course: what was found are suggestions between its lectures, which the student takes or turns down one by one. */
  suggested?: boolean;
}

/** By document. */
export const useFindingLinks = create<Record<string, FindingLinks>>()(() => ({}));
const set = (workspaceId: string, now: Partial<FindingLinks>) => useFindingLinks.setState({ [workspaceId]: { isRunning: false, found: [], error: null, ...now } });

export const forgetFoundLinks = (workspaceId: string): void => useFindingLinks.setState(({ [workspaceId]: _gone, ...others }) => others, true);

/** For the open document. What is found comes into it as one step. In a course the model suggests links between its
 * lectures instead (store/farLinks.ts). */
export async function findLinks(): Promise<void> {
  const { snapshot, flushSave } = useWorkspaceStore.getState();
  const id = snapshot?.workspace.id;
  if (!id || useFindingLinks.getState()[id]?.isRunning) return;
  const course = courseOf(snapshot)?.course;
  const suggested = course !== undefined;
  stopLinking();
  if (course) useWorkspaceStore.getState().setView('tree'); // where what is suggested can be seen (views/scene.ts)
  set(id, { isRunning: true, suggested });
  try {
    await flushSave(); // the server reads the document as it is stored
    if (course) {
      const { suggestions } = await api.suggestLinks(course.folderId);
      whenOpen(id, () => {
        offer(suggestions);
        set(id, { suggested, found: suggestions.map((s) => s.edge.relationType) });
      });
      return;
    }
    const { edges } = await api.findLinks(id);
    whenOpen(id, () => {
      const { change } = useWorkspaceStore.getState();
      const links = () => useWorkspaceStore.getState().snapshot!.edges;
      const before = links().length;
      change((s) => addLinks(s, edges));
      set(id, { found: links().slice(before).map((e) => e.relationType) });
    });
  } catch (e) {
    const { code, message } = errorOf(e);
    set(id, { suggested, error: errorText(code, message, t('出错了')) });
  }
}
