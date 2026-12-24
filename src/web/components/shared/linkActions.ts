// Links from card to card: making one, saying what it means, changing that.
import { createEdge } from '../../../shared/factories';
import type { CanvasEdge, RelationType } from '../../../shared/types';
import { stopLinking, useLinking } from '../../store/linking';
import { pickLink, pickSection } from '../../store/picked';
import { findBox, useWorkspaceStore } from '../../store/workspaceStore';
import { giveUp } from './boxActions';

const store = () => useWorkspaceStore.getState();

/** What one can choose; anything else one names oneself. */
export const LINK_KINDS = ['derive', 'next', 'motivate', 'contrast', 'example'] as const satisfies readonly RelationType[];

const isQuestion = (id: string): boolean => Boolean(findBox(store(), id, 'fold')?.payload.question);

/** Two cards have one link: where there is one already, that is what one gets to change. From a question of a past paper
 * to a card of a lecture there is one kind only, 考过, whichever of the two was pressed first. */
function connect(from: string, to: string): void {
  const { snapshot, addEdge } = store();
  const there = snapshot!.edges.find((e) => [e.sourceBoxId, e.targetBoxId].includes(from) && [e.sourceBoxId, e.targetBoxId].includes(to));
  if (there) return pickLink(there.id, to);
  const tested = isQuestion(from) !== isQuestion(to);
  const [a, b] = tested && isQuestion(to) ? [to, from] : [from, to];
  const edge = createEdge({ workspaceId: snapshot!.workspace.id, sourceBoxId: a, targetBoxId: b, relationType: tested ? 'tested' : 'custom' });
  addEdge(edge);
  pickLink(edge.id, to, !tested);
}

/** While one links, a card is pressed: the first of the two, the first once more, which lets go of it, or the second. */
export function pressCard(id: string): void {
  const { from } = useLinking.getState();
  if (!from || !findBox(store(), from)) return useLinking.setState({ from: id });
  if (from === id) return useLinking.setState({ from: null });
  stopLinking();
  connect(from, id);
}

type Said = Partial<Pick<CanvasEdge, 'relationType' | 'label' | 'sourceBoxId' | 'targetBoxId'>>;
/** The first thing one says about a new link is part of making it; saying again what it says already is nothing. */
function change(id: string, said: Said, settles: boolean): void {
  const { snapshot, ui: { link }, updateEdge, setLink } = store();
  const edge = snapshot?.edges.find((e) => e.id === id);
  if (edge && (Object.keys(said) as (keyof Said)[]).every((k) => (edge[k] ?? null) === (said[k] ?? null))) return;
  const isNew = link?.id === id && link.isNew;
  updateEdge(id, said, { history: !isNew });
  if (isNew && settles) setLink({ ...link, isNew: false });
}
export const sayKind = (id: string, relationType: RelationType) => change(id, { relationType, label: null }, true);
export const nameLink = (id: string, label: string) => change(id, { relationType: 'custom', label }, true);
export const turnRound = ({ id, sourceBoxId, targetBoxId }: CanvasEdge) => change(id, { sourceBoxId: targetBoxId, targetBoxId: sourceBoxId }, false);

/** Lets go of whatever is picked; a new link about which nothing was said goes away again. */
export function letGo(): void {
  const { link } = store().ui;
  pickSection(null);
  if (link?.isNew) giveUp(link.id);
}
