// What one can do with the link that is picked, beside its name on the line or on the card: say what it means, turn it
// round, take it away. That a question of a past paper tests a card (考过) is only taken away: nothing else leads there.
import { ArrowRightLeft, Trash2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { t } from '../../../shared/i18n';
import type { CanvasEdge } from '../../../shared/types';
import { useWorkspaceStore, type PickedLink } from '../../store/workspaceStore';
import type { Rect } from '../../views/layout';
import { LABEL, LINK_STYLES, nameWidth, type Line } from '../../views/links';
import { LINK_KINDS, nameLink, sayKind, turnRound } from '../shared/linkActions';
import { ActionButton, useActionKeys, type Action } from './Action';
import { Beside } from './Beside';
import type { Drawn } from './useDrawn';

interface ForLinkProps { root: RefObject<HTMLElement | null>; drawn: Drawn; lines: readonly Line[]; link: PickedLink }

const nameOf = ({ label: { x, y }, link }: Line): Rect => ((w) => ({ x: x - w / 2, y: y - LABEL.h / 2, w, h: LABEL.h }))(nameWidth(link.label));

/** Where a link without a line is written on its card; the card may come to write it a moment later. */
function useWritten(root: RefObject<HTMLElement | null>, { layout }: Drawn, id: string, cardId: string | undefined): Rect | null {
  const [at, setAt] = useState<Rect | null>(null);
  useLayoutEffect(() => {
    const look = () => {
      const card = layout.items.find((i) => i.kind === 'card' && i.id === cardId);
      const tag = card && root.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(card.id)}"] [data-link="${CSS.escape(id)}"]`);
      const found = card ? (tag ? { x: card.x + tag.offsetLeft, y: card.y + tag.offsetTop, w: tag.offsetWidth, h: tag.offsetHeight } : { x: card.x, y: card.y, w: card.w, h: card.h }) : null;
      setAt((was) => (JSON.stringify(was) === JSON.stringify(found) ? was : found));
    };
    look();
    const frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  });
  return at;
}

export function ForLink({ root, drawn, lines, link: { id, on } }: ForLinkProps) {
  const edge = useWorkspaceStore((s) => s.snapshot?.edges.find((e) => e.id === id));
  const line = lines.find((l) => l.id === id);
  const written = useWritten(root, drawn, id, on ?? edge?.targetBoxId);
  const at = line ? nameOf(line) : written;
  const takeAway: Action = { name: t('删除'), title: t('删除（⌫）'), icon: Trash2, bare: true, keys: ['Backspace', 'Delete'], act: () => useWorkspaceStore.getState().removeEdges([id]) };
  useActionKeys(root, '', edge && at ? [takeAway] : []);
  return edge && at ? <Beside at={at} label={t('这条连线')}>{edge.relationType === 'tested' ? null : <Kinds root={root} edge={edge} />}<ActionButton action={takeAway} /></Beside> : null;
}

function Kinds({ root, edge }: { root: RefObject<HTMLElement | null>; edge: CanvasEdge }) {
  const { id, relationType } = edge;
  const ref = useRef<HTMLDivElement>(null);
  // got at with the keyboard, one goes on with it
  useEffect(() => {
    const kinds = [...ref.current!.querySelectorAll('button')];
    if (root.current?.contains(document.activeElement)) (kinds.find((k) => k.ariaChecked === 'true') ?? kinds[0]).focus();
  }, [root]);
  return (
    <>
      <div ref={ref} role="radiogroup" aria-label={t('连线的种类')} className="mx-kinds">
        {LINK_KINDS.map((kind) => (
          <button key={kind} type="button" role="radio" aria-checked={kind === relationType} title={LINK_STYLES[kind].means} style={{ color: LINK_STYLES[kind].color }} onClick={() => kind !== relationType && sayKind(id, kind)}>
            {LINK_STYLES[kind].label}
          </button>
        ))}
      </div>
      <OwnName edge={edge} />
      <hr />
      {relationType === 'contrast' ? null : <ActionButton action={{ name: t('调换方向'), title: t('调换方向'), icon: ArrowRightLeft, bare: true, act: () => turnRound(edge) }} />}
    </>
  );
}

function OwnName({ edge: { id, relationType, label } }: { edge: CanvasEdge }) {
  const given = relationType === 'custom' ? (label ?? '') : '';
  const [text, setText] = useState(given);
  // what was typed and is not settled yet: Enter keeps it and Escape lets go of it, so the blur after them says nothing
  const typed = useRef<string | null>(null);
  useEffect(() => setText(given), [given]);
  const settle = (keep: boolean) => {
    if (typed.current === null) return;
    const name = typed.current.trim();
    typed.current = null;
    if (keep && name && name !== given) nameLink(id, name);
    else setText(given);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
    e.stopPropagation();
    settle(e.key === 'Enter');
    e.currentTarget.blur();
  };
  const type = (value: string) => {
    typed.current = value;
    setText(value);
  };
  return <input className="mx-own-name" aria-label={t('自己起名')} placeholder={t('自己起名')} data-named={given !== ''} maxLength={40} value={text} onChange={(e) => type(e.target.value)} onBlur={() => settle(true)} onKeyDown={onKeyDown} />;
}
