// Linking two cards (连线, or L): the card that is pressed first is where the link starts, the next one where it goes.
// One may go to another view in between.
import { create } from 'zustand';
import { pickSection } from './picked';
import type { WorkspaceState } from './workspaceStore';

interface Linking {
  on: boolean;
  from: string | null;
}
const OFF: Linking = { on: false, from: null };
export const useLinking = create<Linking>()(() => OFF);

export const stopLinking = () => useLinking.setState(OFF);
export function startLinking(from: string | null = null): void {
  pickSection(null);
  useLinking.setState({ on: true, from });
}

/** There are two cards at least. */
export const canLink = ({ snapshot }: Pick<WorkspaceState, 'snapshot'>): boolean => (snapshot?.boxes.filter((b) => b.type === 'fold').length ?? 0) > 1;
