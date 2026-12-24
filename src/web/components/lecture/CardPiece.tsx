// A card: what one section of the original says. Beside the pages it speaks about it has its title, a sentence and the
// key points; among the boxes it has as much as the view shows, and small pictures of its pages instead of the pages.
import { Sparkles } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { written } from '../../../shared/cardText';
import { t } from '../../../shared/i18n';
import type { OutlineCard } from '../../../shared/outline';
import type { FoldBox, LectureView } from '../../../shared/types';
import { api, ApiClientError } from '../../api/client';
import { goAway } from '../../store/away';
import { useIngestRunning } from '../../store/ingestActivity';
import { ratioOf, usePageShapes } from '../../store/pageShapes';
import { useIsPicked } from '../../store/sidebarUi';
import { pickBoxes } from '../../store/picked';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { stopEditing, useCardEditing } from '../../store/writing';
import type { Tag } from '../../views/links';
import { LINK_STYLES } from '../../views/links';
import { GrowingText } from '../boxes/GrowingText';
import { generateInteractiveBox } from '../boxes/InteractiveBlock';
import { giveUp, spawnInteractive } from '../shared/boxActions';
import { familyVar } from '../shared/colors';
import { writeCard } from '../shared/frameworkActions';
import { MarkdownView } from '../shared/MarkdownView';
import { SourcePage } from '../shared/SourcePage';
import { PlainButton, PrimaryButton } from '../panels/controls';
import { CardGrip } from './CardGrip';
import { AskedBy, AskedMark } from './Exams';
import { Figures } from './Figures';
import { pressLink } from './LineLayer';
import { MarkLines, MarkSigns } from './Marks';
import { useNear } from './near';
import { pickMark } from './PageMarks';
import { WrittenMarks, writtenMarksAt } from './WrittenMarks';
import type { PieceProps } from './piece';
import { useMeasured } from './sizes';
import { pagesText } from './words';

const store = () => useWorkspaceStore.getState();

/** A press on marked words of what a card says picks the mark with the fewest of them, as in the original. */
function pressWritten(e: MouseEvent, cardId: string): void {
  if (!window.getSelection()?.isCollapsed && window.getSelection()?.rangeCount) return;
  const at = caretAt(e.clientX, e.clientY);
  const [mark] = at ? writtenMarksAt(cardId, ...at) : [];
  if (!mark) return;
  e.stopPropagation();
  pickMark(mark);
}

/** The letter a place in the window is at. */
function caretAt(x: number, y: number): [Node, number] | null {
  const d = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  const position = d.caretPositionFromPoint?.(x, y);
  if (position) return [position.offsetNode, position.offset];
  const range = document.caretRangeFromPoint?.(x, y);
  return range ? [range.startContainer, range.startOffset] : null;
}
const PADDING = { read: 16, nested: 14, tree: 14 } as const;
/** Figures fill the card across; only a tall one stops at this height. */
const FIGURE_HEIGHT = 240;
const THUMB_GAP = 8;
/** A card about more pages than this leads to the first of them. */
const MANY_PAGES = 8;

export function CardPiece({ data, width = 0, height = 0, positionAbsoluteX, positionAbsoluteY, selected }: PieceProps<'card'>) {
  const { card, node, view, opened, tags } = data;
  const { box } = card;
  const { title, sourceId, levels, status, figures, interactiveSuggestion } = box.payload;
  const level = view === 'read' || opened ? 'full' : data.level;
  const ref = useMeasured<HTMLDivElement>(data.sizeKey);
  const near = useNear(positionAbsoluteX, positionAbsoluteY, width, height);
  const editing = useCardEditing((s) => s.id === box.id);
  // A section that has a box of its own here is picked by that.
  const boxed = view === 'nested' && node !== null && node.kids.length > 0;
  const picked = useIsPicked(boxed ? null : node);
  const inside = width - 2 * PADDING[view];
  const named = boxed && node.title === title;
  const pages = <PagesLink card={card} view={view} />;

  return (
    <div className="mx-piece">
      <article ref={ref} className="mx-card" data-view={view} data-large={data.large} data-box-type="fold" data-box-id={box.id} data-selected={selected} data-picked={picked} aria-label={title}>
        {editing ? null : (
          <header className="mx-card-head" data-named={named}>
            {view === 'nested' && node?.depth === 0 && !node.kids.length ? <span className="mx-dot" style={{ background: familyVar(node.color, 'solid') }} /> : null}
            {named ? null : <h3><MarkdownView inline source={title || t('未命名卡片')} /></h3>}
            {level === 'topic' ? <MarkSigns cards={[card]} /> : null}
            {view === 'read' ? null : <AskedMark asked={data.asked} />}
            {pages}
          </header>
        )}
        <Writing box={box} />
        {editing ? (
          <CardEditor box={box} pages={pages} />
        ) : level === 'topic' ? null : (
          <div
            className={selected ? 'mx-card-text nodrag nopan' : 'mx-card-text'}
            data-readable={selected}
            data-written=""
            onClick={(e) => pressWritten(e, box.id)}
            onDoubleClick={(e) => status === 'ready' && useCardEditing.setState({ id: box.id, at: (e.target as Element).closest('ul') ? 'key' : 'takeaway' })}
          >
            {levels.takeaway ? <MarkdownView source={levels.takeaway} data-part={0} /> : null}
            {level === 'full' && levels.key.length ? <ul>{levels.key.map((k, i) => <li key={i} data-part={i + 1}><MarkdownView inline source={k} /></li>)}</ul> : null}
            <WrittenMarks cardId={box.id} />
          </div>
        )}
        {view !== 'nested' || level === 'topic' || !sourceId ? null : level === 'full' && card.pages ? (
          <PageThumbs card={card} width={inside} near={near} />
        ) : (
          <Figures figures={(figures ?? []).map((f) => ({ ...f, sourceId }))} width={inside} row={FIGURE_HEIGHT} near={near} />
        )}
        {level !== 'topic' && interactiveSuggestion && status === 'ready' ? (
          <button
            type="button"
            className="mx-hard nodrag sk-pressable"
            title={t('难点：{reason}', { reason: interactiveSuggestion.reason })}
            onClick={(e) => {
              e.stopPropagation();
              const made = spawnInteractive(box, { title: title ? t('{title} · 互动图解', { title }) : t('互动图解'), prompt: interactiveSuggestion.prompt });
              generateInteractiveBox(made.id).catch(() => {}); // the block itself shows what went wrong
            }}
          >
            <Sparkles size={12} aria-hidden />
            {t('难点 · 生成互动图解')}
          </button>
        ) : null}
        {view === 'read' || level === 'topic' ? null : <MarkLines cards={[card]} />}
        {view === 'read' ? <AskedBy asked={data.asked} /> : null}
        <LinkTags tags={tags} on={box.id} />
      </article>
      {view === 'nested' && !data.large ? <CardGrip id={box.id} width={width} /> : null}
    </div>
  );
}

/** The pages a card speaks about: beside the pages it leads to the first of them, elsewhere it opens the original. */
function PagesLink({ card, view }: { card: OutlineCard; view: LectureView }) {
  const { sourceId } = card.box.payload;
  if (!card.pages) return null;
  const [page] = card.pages;
  return (
    <button
      type="button"
      className="mx-range mx-range-link nodrag"
      disabled={!sourceId}
      aria-label={t('查看原文 {pages}', { pages: pagesText(card.pages) })}
      title={view === 'read' ? t('回到第 {page} 页', { page }) : t('在右侧查看原文第 {page} 页', { page })}
      onClick={(e) => {
        e.stopPropagation();
        if (!sourceId) return;
        if (view === 'read') store().goTo({ kind: 'page', sourceId, page });
        else store().openPdfPreview(sourceId, page);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {pagesText(card.pages)}
    </button>
  );
}

/** Small pictures of the pages of a card, two in a row; each leads to its page in 通读. */
function PageThumbs({ card, width, near }: { card: OutlineCard; width: number; near: boolean }) {
  const shapes = usePageShapes();
  const sourceId = card.box.payload.sourceId!;
  const [first, last] = card.pages!;
  const pages = Array.from({ length: Math.min(last - first + 1, MANY_PAGES) }, (_, i) => first + i);
  const w = (width - THUMB_GAP) / 2;
  return (
    <div className="mx-thumbs" style={{ gap: THUMB_GAP }}>
      {pages.map((page) => {
        const h = w * ratioOf(shapes, sourceId, page);
        return (
          <button
            key={page}
            type="button"
            className="mx-figure nodrag sk-pressable"
            aria-label={t('到通读的第 {page} 页', { page })}
            title={t('到通读的第 {page} 页', { page })}
            style={{ width: w, height: h }}
            onClick={(e) => {
              e.stopPropagation();
              store().setView('read');
              store().goTo({ kind: 'page', sourceId, page });
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            {near ? <SourcePage sourceId={sourceId} page={page} width={w} height={h} style={{ borderRadius: 'inherit', boxShadow: 'none' }} /> : null}
          </button>
        );
      })}
    </div>
  );
}

const WAY = { to: '→', from: '←', both: '↔' } as const;

/** Links to cards too far away for a line: what each means, to say something else, and the other card, to go there. */
function LinkTags({ tags, on }: { tags: Tag[]; on: string }) {
  const picked = useWorkspaceStore((s) => s.ui.link?.id);
  if (!tags.length) return null;
  return (
    <div className="mx-tags">
      {tags.map(({ id, kind, label, way, title, cardId, away }) => (
        <span key={id} className="mx-tag nodrag" data-link={id} data-on={id === picked} style={{ color: LINK_STYLES[kind].color }} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          {/* a link to another lecture is changed in the course, where both its cards are */}
          {away ? <span title={t('连到另一讲的线，在课程里改')}>{label}</span> : <button type="button" title={label} onClick={pressLink(id, on)}>{label}</button>}
          <button
            type="button"
            title={t('到「{title}」', { title })}
            onClick={() => {
              if (away) return void goAway(away, cardId);
              pickBoxes([cardId]);
              store().focusBox(cardId);
            }}
          >
            {' '}{WAY[way]} {title}
          </button>
        </span>
      ))}
    </div>
  );
}

type Retry = { phase: 'idle' | 'busy' | 'confirm' } | { phase: 'failed'; message: string };

/** What there is to say about a card that is not written: it is being written, the import stopped before it, it failed. */
function Writing({ box }: { box: FoldBox }) {
  const { status, errorMessage } = box.payload;
  const running = useIngestRunning(box.workspaceId);
  const [retry, setRetry] = useState<Retry>({ phase: 'idle' });
  const unwritten = status === 'pending' && !running;

  const write = async (over: boolean) => {
    setRetry({ phase: 'busy' });
    try {
      await store().flushSave();
      const { writing } = await api.regenerateBox(box.workspaceId, box.id, over ? { forceOverwrite: true } : {});
      store().updateBoxPayload<'fold'>(box.id, (p) => written(p, writing), { history: false });
      setRetry({ phase: 'idle' });
    } catch (e) {
      if (e instanceof ApiClientError && e.code === 'USER_EDITED_PROTECTED') setRetry({ phase: 'confirm' });
      else setRetry({ phase: 'failed', message: e instanceof Error ? e.message : String(e) });
    }
  };

  if (status === 'pending' && running) return <div className="mx-writing" role="status" aria-label={t('生成中')}><span /><span /><span /></div>;
  if (retry.phase === 'confirm') {
    return (
      <div className="mx-problem nodrag" role="alert" data-tone="red">
        <span>{t('这张卡你手动改过，重新生成会覆盖你的修改。')}</span>
        <PrimaryButton onClick={() => void write(true)}>{t('覆盖重新生成')}</PrimaryButton>
        <PlainButton onClick={() => setRetry({ phase: 'idle' })}>{t('取消')}</PlainButton>
      </div>
    );
  }
  if (status !== 'error' && !unwritten && retry.phase !== 'failed') return null;
  const failed = status === 'error' || retry.phase === 'failed';
  return (
    <div className="mx-problem nodrag" role={failed ? 'alert' : 'status'} data-tone={failed ? 'red' : 'orange'}>
      <span>
        {retry.phase === 'failed' ? t('生成失败：{message}', { message: retry.message }) : unwritten ? t('导入中断，这张卡还没生成') : errorMessage ? t('生成失败：{message}', { message: errorMessage }) : t('生成失败')}
      </span>
      <PrimaryButton disabled={retry.phase === 'busy'} onClick={() => void write(false)}>
        {retry.phase === 'busy' ? t('重试中…') : t('一键重试')}
      </PrimaryButton>
    </div>
  );
}

/** The title, the sentence and the points of a card, changed by hand. */
function CardEditor({ box, pages }: { box: FoldBox; pages: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState(box.payload.title);
  const [takeaway, setTakeaway] = useState(box.payload.levels.takeaway);
  const [key, setKey] = useState(box.payload.levels.key.join('\n'));
  const field = (n: 0 | 1 | 2) => root.current!.querySelectorAll('textarea')[n];
  useLayoutEffect(() => {
    const { at } = useCardEditing.getState();
    const first = field(at === 'title' ? 0 : at === 'takeaway' ? 1 : 2);
    first.focus({ preventScroll: true });
    if (at === 'title') first.select();
  }, []);
  const save = () => {
    stopEditing();
    writeCard(box.id, { title, takeaway, key: key.split('\n').map((k) => k.trim()).filter(Boolean) });
  };
  const cancel = () => {
    const { isNew } = useCardEditing.getState();
    stopEditing();
    if (isNew) giveUp(box.id);
  };
  const onTitleKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.metaKey || e.ctrlKey) return;
    e.preventDefault(); // a title is one line: on to the sentence
    field(1).focus();
  };
  return (
    <div
      ref={root}
      className="mx-editor nodrag nopan"
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) save();
      }}
    >
      <div className="mx-editor-head">
        <GrowingText aria-label={t('这张卡的标题')} value={title} placeholder={box.payload.title} onChange={setTitle} onKeyDown={onTitleKey} onCancel={cancel} onDone={save} />
        {pages}
      </div>
      <GrowingText aria-label={t('这张卡的一句话')} value={takeaway} placeholder={t('一句话说清它')} onChange={setTakeaway} onCancel={cancel} onDone={save} />
      <GrowingText aria-label={t('这张卡的要点')} value={key} placeholder={t('要点，一行一个')} onChange={setKey} onCancel={cancel} onDone={save} />
      <div className="mx-editor-buttons">
        <PlainButton onClick={cancel}>{t('取消')}</PlainButton>
        <PrimaryButton onClick={save}>{t('保存')}</PrimaryButton>
      </div>
    </div>
  );
}
