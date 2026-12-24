// What can be done with the one card, block, section or link that is picked, or with words that are selected or marked, in
// a small row beside it; and the keys that do the same.
import { GraduationCap, Maximize2, MessageCircleQuestion, Pencil, PencilLine, Route, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { t } from '../../../shared/i18n';
import { COLOR_FAMILIES, type ExtraBox, type FoldBox, type HighlightBox, type Quote, type XY } from '../../../shared/types';
import { isOnPage, isWritten } from '../../../shared/cardText';
import { isPapers } from '../../../shared/course';
import { canExplain, explain } from '../../store/exams';
import { canLink, startLinking } from '../../store/linking';
import { pickSection } from '../../store/picked';
import { useSelected } from '../../store/selected';
import { useSidebarUi } from '../../store/sidebarUi';
import { findBox, useWorkspaceStore } from '../../store/workspaceStore';
import { useCardEditing, useNaming } from '../../store/writing';
import { idOf, pageId, ROOT_ID, type Item, type Rect, type ViewLayout } from '../../views/layout';
import { cardsUnder } from './piece';
import { cardOf, type Line } from '../../views/links';
import { sectionPiece, wordsOn } from '../../views/places';
import { ACTIONS } from '../../views/stage';
import { nameBeside } from '../../views/treeLayout';
import { addAbout, addHighlight, addNote, spawnInteractive, spawnQaBranch } from '../shared/boxActions';
import { isLecture, remove, whatIsIn } from '../shared/frameworkActions';
import { ContextMenu } from '../ui/ContextMenu';
import { ActionButton, useActionKeys, type Action } from './Action';
import { Beside } from './Beside';
import { ColorDots } from './ColorDots';
import { TestedList } from './Exams';
import { ForLink } from './ForLink';
import { MarkStyles, useMarkStyle } from './MarkStyles';
import { pieceOf } from './measure';
import { writtenRanges } from './WrittenMarks';
import { anotherName, hasPages, makingsIn, namesAt, toThePages } from './sectionActions';
import type { Drawn } from './useDrawn';

const store = () => useWorkspaceStore.getState();

interface PickedActionsProps { root: RefObject<HTMLElement | null>; drawn: Drawn }

/** Whether one works with the keys just now, and not with the pointer. */
function useAtTheKeys(): boolean {
  const [at, setAt] = useState(false);
  useEffect(() => {
    const [keys, pointer] = [() => setAt(true), () => setAt(false)];
    const on = [['keydown', keys], ['pointermove', pointer], ['pointerdown', pointer]] as const;
    for (const [type, set] of on) window.addEventListener(type, set, { capture: true });
    return () => {
      for (const [type, set] of on) window.removeEventListener(type, set, { capture: true });
    };
  }, []);
  return at;
}

export function PickedActions({ lines, ...props }: PickedActionsProps & { lines: readonly Line[] }) {
  const { root, drawn: { layout } } = props;
  const words = useSelected((s) => s.now);
  const link = useWorkspaceStore((s) => s.ui.link);
  const highlight = useWorkspaceStore((s) => {
    const box = s.ui.selectedBoxIds.length === 1 ? findBox(s, s.ui.selectedBoxIds[0]) : undefined;
    return box?.type === 'highlight' ? box : null;
  });
  if (words) {
    const on = words.done && layout.items.find((i) => i.id === words.piece);
    return on ? <Beside at={{ ...words.at, x: on.x + words.at.x, y: on.y + words.at.y }} label={t('选中的字')}><ForWords quote={words.quote} layout={layout} /></Beside> : null;
  }
  if (link) return <ForLink key={link.id} {...props} lines={lines} link={link} />;
  return highlight ? <ForHighlight root={root} layout={layout} box={highlight} /> : <ForPiece {...props} />;
}

const noteAbout = (quote: Quote, layout: ViewLayout, highlight?: HighlightBox): Action => ({ name: t('批注', { ctx: 'act' }), title: t('写一条笔记（N）'), icon: PencilLine, act: () => addAbout('note', quote, layout, highlight) });
const ask = (quote: Quote, layout: ViewLayout): Action => ({ name: t('追问', { ctx: 'act' }), title: t('就这几个字提问'), icon: MessageCircleQuestion, act: () => addAbout('qa', quote, layout) });

function ForWords({ quote, layout }: { quote: Quote; layout: ViewLayout }) {
  const style = useMarkStyle((s) => s.style);
  return (
    <>
      <MarkStyles style={style} onStyle={() => {}} color={null} onColor={(color) => addHighlight(quote, color, style)} />
      <hr />
      <ActionButton action={noteAbout(quote, layout)} />
      <ActionButton action={ask(quote, layout)} />
    </>
  );
}

/** Where marked words of a file without pages stand: they are part of a text. */
function inText(root: HTMLElement | null, item: Item | undefined, id: string): Rect | null {
  const words = item && root?.querySelector<HTMLElement>(`[data-id="${CSS.escape(item.id)}"] [data-marks~="${CSS.escape(id)}"]`);
  return words ? { x: item.x + words.offsetLeft, y: item.y + words.offsetTop, w: words.offsetWidth, h: words.offsetHeight } : null;
}

/** Where marked words of what a card says stand, or else the line under the card that lists them. */
function inCard(root: HTMLElement | null, item: Item | undefined, id: string): Rect | null {
  const el = item && root?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(item.id)}"] .mx-piece`);
  if (!el) return null;
  const ranges = writtenRanges(idOf(item)!, id);
  const line = el.querySelector(`[data-mark-line="${CSS.escape(id)}"]`);
  const rects = (ranges.length ? ranges.map((r) => r.getBoundingClientRect()) : line ? [line.getBoundingClientRect()] : []).filter((r) => r.width || r.height);
  if (!rects.length) return item; // where the browser has drawn nothing, beside the card
  const { left, top, zoom } = pieceOf(el);
  const [x, y] = [Math.min(...rects.map((r) => r.left)), Math.min(...rects.map((r) => r.top))];
  const [right, bottom] = [Math.max(...rects.map((r) => r.right)), Math.max(...rects.map((r) => r.bottom))];
  return { x: item.x + (x - left) / zoom, y: item.y + (y - top) / zoom, w: (right - x) / zoom, h: (bottom - y) / zoom };
}

function ForHighlight({ root, layout, box: { id, payload: { quote, color, style = 'highlight' } }, box }: { root: RefObject<HTMLElement | null>; layout: ViewLayout; box: HighlightBox }) {
  const piece = isOnPage(quote) ? pageId(quote.sourceId, quote.page) : isWritten(quote) ? (layout.items.find((i) => i.kind === 'card' && i.card.box.id === quote.boxId)?.id ?? quote.boxId) : `text:${quote.boxId}`;
  const item = layout.items.find((i) => i.id === piece);
  const at = wordsOn(layout, quote) ?? (isWritten(quote) ? inCard(root.current, item, id) : inText(root.current, item, id));
  const takeAway = { ...removal(() => store().removeBoxes([id])), keys: DELETE };
  const note = { ...noteAbout(quote, layout, box), keys: ['n', 'N'] };
  useActionKeys(root, piece, at ? [note, takeAway] : []);
  if (!at) return null;
  return (
    <Beside at={at} label={style === 'underline' ? t('这处下划线') : t('这处高亮')}>
      <MarkStyles
        style={style}
        onStyle={(s) => store().updateBoxPayload<'highlight'>(id, { style: s })}
        color={color}
        onColor={(c) => store().updateBoxPayload<'highlight'>(id, { color: c })}
      />
      <hr />
      <ActionButton action={note} />
      <ActionButton action={ask(quote, layout)} />
      <hr />
      <ActionButton action={takeAway} />
    </Beside>
  );
}

function ForPiece({ root, drawn: { view, layout }, drawn }: PickedActionsProps) {
  const atTheKeys = useAtTheKeys();
  const boxId = useWorkspaceStore((s) => (s.ui.selectedBoxIds.length === 1 ? s.ui.selectedBoxIds[0] : null));
  const sectionId = useSidebarUi((s) => s.selectedTreeNodeId);
  const box = boxId === null ? undefined : layout.items.find((i) => i.id === boxId);
  // in 通读 the framework is not what one works on
  const item = box ?? (sectionId !== null && view !== 'read' ? sectionPiece(layout, sectionId) : null);
  const id = item && idOf(item);
  const editing = useCardEditing((s) => s.id === id);
  const naming = useNaming((s) => s.id === id);
  if (!item || editing || naming || (id !== null && isPapers(id))) return null;
  const questions = item.kind === 'card' ? [item.card] : item.kind === 'label' ? cardsUnder(item.node) : [];
  const tested = questions.flatMap((c) => (c.box.payload.question ? [c.box.id] : []));
  return (
    // in the tree there is a key for everything, and the names stand close: there the row would hide the last one written
    <Beside at={item} label={item === box ? t('这张卡片') : t('这一节')} quiet={view === 'tree' && atTheKeys} more={tested.length ? <TestedList questionIds={tested} /> : undefined}>
      {item.kind === 'card' ? <ForCard root={root} box={item.card.box} /> : item.kind === 'extra' ? <ForBlock box={item.box} /> : <ForSection key={id} {...{ root, drawn, item }} />}
    </Beside>
  );
}

/** The words selected in a card, to ask about. */
function selectedIn(boxId: string): string {
  const selection = window.getSelection();
  const from = selection?.anchorNode instanceof Element ? selection.anchorNode : selection?.anchorNode?.parentElement;
  return from?.closest('[data-box-id]')?.getAttribute('data-box-id') === boxId ? selection!.toString().trim() : '';
}

const removal = (act: () => void): Action => ({ name: t('删除'), title: t('删除（⌫）'), icon: Trash2, bare: true, act });
/** Cards and blocks are nodes of the canvas, which has the keys for that itself. */
const Remove = ({ id }: { id: string }) => <ActionButton action={removal(() => store().removeBoxes([id]))} />;

/** A question of a past paper, explained by the lectures of its course. */
const explaining = (box: FoldBox | undefined): Action[] =>
  box?.payload.question && canExplain(box.workspaceId) ? [{ name: t('按课件讲解'), title: t('让 AI 只根据这门课的课件讲这道题，每句话带出处'), icon: GraduationCap, act: () => explain(box) }] : [];

/** To press the other card next. */
const linkFrom = (cardId: string): Action[] => (canLink(store()) ? [{ name: t('连线'), title: t('连到另一张卡片（L）'), icon: Route, keys: ['l', 'L'], act: () => startLinking(cardId) }] : []);

function ForCard({ root, box }: { root: RefObject<HTMLElement | null>; box: FoldBox }) {
  const edit: Action = { name: t('编辑'), title: t('编辑（F2，或双击卡片）'), icon: Pencil, keys: ['F2'], bare: true, act: () => useCardEditing.setState({ id: box.id, at: 'title' }) };
  const link = linkFrom(box.id);
  useActionKeys(root, box.id, [edit, ...link]);
  return (
    <>
      {explaining(box).map((a) => <ActionButton key={a.name} action={a} />)}
      <button type="button" title={t('给这张卡写一条笔记')} onClick={() => addNote(box.id)}><PencilLine size={15} aria-hidden />{t('笔记')}</button>
      <button type="button" title={t('就选中的文字或这张卡提问')} onClick={() => spawnQaBranch(box, selectedIn(box.id))}><MessageCircleQuestion size={15} aria-hidden />{t('追问', { ctx: 'act' })}</button>
      <button type="button" title={t('让 AI 做一个可以操作的图解')} onClick={() => spawnInteractive(box, { title: '', prompt: '' })}><Sparkles size={15} aria-hidden />{t('互动图解', { ctx: 'act' })}</button>
      {link.map((a) => <ActionButton key={a.name} action={a} />)}
      <hr />
      <ActionButton action={edit} />
      <Remove id={box.id} />
    </>
  );
}

const DELETE = ['Backspace', 'Delete'];

/** A box among the boxes, a name in the tree. */
function ForSection({ root, drawn: { view, layout }, item }: PickedActionsProps & { item: Item }) {
  const id = idOf(item)!;
  const bin = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState<XY | null>(null);
  const { sections, cards, written } = whatIsIn(id);

  const card = cardOf(view, item);
  const makings = view === 'tree' ? [...explaining(item.kind === 'label' ? item.node.cards[0]?.box : undefined), ...namesAt(id), ...(card ? linkFrom(card) : []), ...(id === ROOT_ID || !hasPages(id) ? [] : [toThePages(id)])] : item.kind === 'root' ? [] : [...explaining(item.kind === 'frame' ? item.node.cards[0]?.box : undefined), ...makingsIn(id, item.kind === 'frame' || item.kind === 'label' ? item.node.title : '')];
  const rename = anotherName(id);
  const takeAway = {
    ...removal(() => {
      const at = bin.current!.getBoundingClientRect();
      if (sections) setAsking({ x: at.left, y: at.bottom + ACTIONS.gap });
      else remove(id);
    }),
    keys: DELETE,
  };
  const others = id === ROOT_ID || isLecture(id) ? [rename] : [rename, takeAway];
  useActionKeys(root, item.id, [...makings, ...others], (key) => {
    const next = view === 'tree' ? nameBeside(layout, item, key) : null;
    if (!next) return false;
    pickSection(idOf(next));
    root.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(next.id)}"]`)?.focus({ preventScroll: true });
    store().goTo({ kind: 'box', id: next.id });
    return true;
  });
  return (
    <>
      {makings.map((a) => <ActionButton key={a.name} action={a} />)}
      <hr />
      {others.map((a) => <ActionButton key={a.name} action={a} ref={a === takeAway ? bin : undefined} />)}
      {asking ? (
        <ContextMenu
          {...asking}
          onClose={() => setAsking(null)}
          items={[
            { label: t('只去掉这一层'), onSelect: () => remove(id, 'level') },
            {
              label: cards
                ? written
                  ? t('连里面的 {n} 张卡片一起删，我加的 {written} 条留下', { n: cards, written })
                  : t('连里面的 {n} 张卡片一起删', { n: cards })
                : written
                  ? t('连里面的 {n} 节一起删，我加的 {written} 条留下', { n: sections, written })
                  : t('连里面的 {n} 节一起删', { n: sections }),
              danger: true,
              onSelect: () => remove(id),
            },
          ]}
        />
      ) : null}
    </>
  );
}

function ForBlock({ box }: { box: ExtraBox }) {
  const opens = box.type === 'interactive' || box.type === 'link' || box.type === 'source';
  return (
    <>
      {box.type === 'note' ? (
        <>
          <ColorDots label={t('便签颜色')} colors={COLOR_FAMILIES} value={box.payload.colorTheme} onPick={(colorTheme) => store().updateBoxPayload<'note'>(box.id, { colorTheme })} />
          <hr />
        </>
      ) : null}
      {opens ? (
        <button type="button" data-icon="true" aria-label={t('打开')} title={t('打开')} onClick={() => store().openBox(box.id)}><Maximize2 size={15} aria-hidden /></button>
      ) : null}
      <Remove id={box.id} />
    </>
  );
}
