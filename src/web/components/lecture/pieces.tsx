// The pieces that only show where something is in the lecture: its pages, the names of its sections, the boxes around them.
import { ChevronDown, MessageCircleQuestion, Minus, PanelTop, PencilLine, Sparkles } from 'lucide-react';
import { useViewportStore } from '@xyflow/react';
import { useCallback, useContext, useMemo, type CSSProperties, type HTMLAttributes } from 'react';
import { isPapers } from '../../../shared/course';
import { isOnPage, markedIn, paragraphsOf, type TextPart } from '../../../shared/cardText';
import { t } from '../../../shared/i18n';
import type { OutlineNode } from '../../../shared/outline';
import type { Quote } from '../../../shared/types';
import { toggleBranch } from '../../store/branches';
import type { Asked } from '../../store/exams';
import { pickSection } from '../../store/picked';
import { asPointed, useIsLit, useSelected } from '../../store/selected';
import { useIsPicked } from '../../store/sidebarUi';
import { paintedBoxesIn } from '../../store/lecture';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { useNaming } from '../../store/writing';
import { cardsUnderName } from '../../views/folds';
import { ROOT_ID } from '../../views/layout';
import { underAll } from '../../views/spots';
import { addForPage, addNote, spawnInteractive, spawnQaBranch } from '../shared/boxActions';
import { familyVar, highlighted, underlined } from '../shared/colors';
import { addCardAt, addCardForPage, rename } from '../shared/frameworkActions';
import { MarkdownView } from '../shared/MarkdownView';
import { useSharpness } from '../shared/useSharpness';
import { NameField } from '../ui/NameField';
import { AskedMark, PaperName, usePaper } from './Exams';
import { OriginalPieces } from './Formula';
import { sentencesOf } from './GistPiece';
import { MarkSigns } from './Marks';
import { useNear } from './near';
import { asButton, pickMark, useLedTo } from './PageMarks';
import { PageWords, usePageMarks } from './PageWords';
import { cardsUnder, type PieceProps } from './piece';
import { Plus } from './Plus';
import { makingsIn } from './sectionActions';
import { useMeasured } from './sizes';
import { DrawnContext } from './useDrawn';
import { pagesText } from './words';

const store = () => useWorkspaceStore.getState();

/** The colours of a section's chapter, for the styles in lecture.css. */
/** The pages a name says: the papers of a course are each a file of their own, which are no range together. */
const pagesIn = (node: OutlineNode) => (isPapers(node.id) ? null : node.pages);
const toneOf = ({ color }: OutlineNode) =>
  ({ '--mx-tone': familyVar(color, 'solid'), '--mx-tone-text': familyVar(color, 'text'), '--mx-tone-surface': familyVar(color, 'surface') }) as CSSProperties;

/** The name of a section, or of the lecture itself; a field while one gives it another. */
function Name({ id, title, style, ...rest }: { id: string; title: string } & HTMLAttributes<HTMLSpanElement>) {
  const naming = useNaming((s) => s.id === id);
  if (!naming) return <span style={style} {...rest}>{title}</span>;
  const end = () => useNaming.setState({ id: null });
  return (
    <NameField
      initial={title}
      preventScroll
      onCancel={end}
      onCommit={(value) => {
        end();
        rename(id, value);
      }}
      // as wide as what is in it, and its words where the name stood
      style={{ flex: '0 1 auto', fieldSizing: 'content', minWidth: 56, height: 'auto', margin: '0 -7px', font: 'inherit', ...style }}
    />
  );
}
/** A click on a name picks what it is the name of, a double click is for another name; 往年考题 has its own from the app. */
const asName = (id: string) => ({ onClick: () => pickSection(id), onDoubleClick: () => isPapers(id) || useNaming.setState({ id }) });

const PAGE_STYLE = { borderRadius: 'inherit', boxShadow: 'none' };

export function PagePiece({ id, data, width = 0, height = 0, positionAbsoluteX, positionAbsoluteY }: PieceProps<'page'>) {
  const { sourceId, page, lecture } = data;
  const near = useNear(positionAbsoluteX, positionAbsoluteY, width, height);
  const sharpness = useSharpness(near);
  const drawn = useContext(DrawnContext);
  const make = (type: 'note' | 'qa' | 'interactive') => () => {
    const beside = drawn.current && underAll(drawn.current.layout, sourceId, page);
    if (beside) addForPage(type, beside);
  };
  return (
    <div className="mx-piece mx-page" data-page={page} {...usePageMarks(sourceId, page)}>
      {near ? <PageWords piece={id} sourceId={sourceId} page={page} width={width} height={height} sharpness={sharpness} style={PAGE_STYLE} /> : null}
      <span className="mx-page-no">{pagesText([page, page], lecture)}</span>
      {near ? (
        <Plus
          label={t('给第 {page} 页新建', { page })}
          makings={[
            { name: t('笔记'), title: t('给这一页写一条笔记（N）'), icon: PencilLine, act: make('note') },
            { name: t('追问', { ctx: 'act' }), title: t('就这一页提问'), icon: MessageCircleQuestion, act: make('qa') },
            { name: t('互动图解', { ctx: 'act' }), title: t('让 AI 按这一页做一个可以操作的图解'), icon: Sparkles, act: make('interactive') },
            { name: t('卡片'), title: t('给这一页写一张自己的卡片，它也进知识框架'), icon: PanelTop, act: () => addCardForPage(sourceId, page) },
          ]}
        />
      ) : null}
    </div>
  );
}

/** Words one is led to, among those that are marked. */
const LED = 'led';

/** Some words of the original of a card: in the colour of what was marked there last, a press on them picks the shortest
 * of what is. */
function Words({ pieces, marks, boxId, paragraph }: TextPart & { boxId: string; paragraph: number }) {
  const color = marks.findLast((m) => m.color && m.style !== 'underline')?.color;
  const under = marks.findLast((m) => m.style === 'underline')?.color;
  const led = marks.some((m) => m.id === LED);
  const pressable = marks.filter((m) => m.id !== LED).sort((a, b) => a.quote.text.length - b.quote.text.length);
  const mark = pressable.at(0);
  const lit = useIsLit(...pressable.map((m) => m.id));
  const classes = [...(pressable.some((m) => !m.color) ? ['mx-asked'] : []), ...(led ? ['mx-flash'] : [])];
  return (
    <span
      className={classes.join(' ') || undefined}
      style={{ ...(color ? highlighted(color) : {}), ...(under ? underlined(under) : {}), ...(mark ? ({ '--mx-lit': familyVar(color ?? under ?? 'pink', 'solid') } as CSSProperties) : {}) }}
      {...(mark
        ? {
            ...asButton(mark),
            'data-marks': pressable.map((m) => m.id).join(' '),
            'data-lit': lit,
            onClick: () => !useSelected.getState().now && pickMark(mark.id),
            ...asPointed(mark.id),
          }
        : {})}
    >
      <OriginalPieces pieces={pieces} boxId={boxId} paragraph={paragraph} />
    </span>
  );
}

/** The original words of a card, where the original has no pages. */
export function TextPiece({ data }: PieceProps<'text'>) {
  const ref = useMeasured<HTMLDivElement>(data.sizeKey);
  const { box } = data.card;
  const boxes = useWorkspaceStore(paintedBoxesIn);
  const led = useLedTo(useCallback((quote: Quote) => !isOnPage(quote) && !quote.written && quote.boxId === box.id, [box.id]));
  const paragraphs = useMemo(() => paragraphsOf(box, [...markedIn(boxes ?? []), ...(led ? [{ id: LED, quote: led.quote, color: null }] : [])]), [box, boxes, led]);
  // a heading that stands above it already shows here only for what is marked in it
  const shown = paragraphs.filter((p) => !data.repeats?.includes(p.index) || p.parts.some((part) => part.marks.length));
  return (
    <div className="mx-piece">
      <Plus
        label={t('给「{title}」新建', { title: box.payload.title })}
        makings={[
          { name: t('笔记'), title: t('给这一段写一条笔记'), icon: PencilLine, act: () => void addNote(box.id) },
          { name: t('追问', { ctx: 'act' }), title: t('就这一段提问'), icon: MessageCircleQuestion, act: () => void spawnQaBranch(box, '') },
          { name: t('互动图解', { ctx: 'act' }), title: t('让 AI 按这一段做一个可以操作的图解'), icon: Sparkles, act: () => void spawnInteractive(box, { title: '', prompt: '' }) },
          { name: t('卡片'), title: t('在这张卡后面写一张自己的卡片，它也进知识框架'), icon: PanelTop, act: () => addCardAt({ side: 'after', id: box.id }) },
        ]}
      />
      <div ref={ref} className="mx-original" data-words="">
        {shown.map((p) => (
          <p key={p.index} className="nopan" data-paragraph-index={p.index}>
            {p.parts.map((part) => <Words key={part.start} {...part} boxId={box.id} paragraph={p.index} />)}
          </p>
        ))}
      </div>
    </div>
  );
}

export function HeadingPiece({ data }: PieceProps<'heading'>) {
  const { node, level, opened, part, lecture } = data;
  // the name of a lecture opens nothing: its chapters under it do
  const isWhole = usePaper(node.id) !== undefined || lecture !== undefined;
  const folds = level === 'topic' && !(part && isWhole) && (node.cards.length > 0 || node.kids.length > 0);
  const Tag = folds ? 'button' : 'div';
  return (
    <div className="mx-piece" style={toneOf(node)}>
      <Tag
        className="mx-heading"
        data-level={level}
        data-part={part}
        {...(folds ? { type: 'button' as const, 'aria-expanded': opened, onClick: () => store().toggleOpened(node.id) } : {})}
      >
        <span className="mx-dot" />
        {part && lecture !== undefined ? <span className="mx-range">{t('第 {n} 讲', { n: lecture })}</span> : null}
        <span className="mx-heading-name">{node.title}</span>
        {part ? <PaperName id={node.id} title={node.title} /> : null}
        {pagesIn(node) ? <span className="mx-range">{pagesText(pagesIn(node)!, part ? undefined : lecture)}</span> : null}
        {folds ? <ChevronDown size={14} aria-hidden className="mx-chevron" /> : null}
      </Tag>
    </div>
  );
}

/** What the plus at the corner of a box takes of the row with its name. */
const PLUS_ROOM = 26;
/** How wide a text is, in its own font size: Chinese characters are square, others about half of that. */
const widthOf = (text: string) => [...text].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e7f ? 1 : 0.6), 0);

export function FramePiece({ data, width = 0 }: PieceProps<'frame'>) {
  const { node, folds } = data;
  const zoom = useViewportStore((s) => Math.round(s.transform[2] * 50) / 50);
  // Read from afar a name grows, as long as its row and its box have room for it; one that is too long is cut.
  const [own, onScreen] = node.depth === 0 ? [15, 13] : [13, 11.5];
  const room = width - 32 - PLUS_ROOM * (folds ? 2 : 1);
  const size = Math.max(own, Math.min(24, onScreen / zoom, room / widthOf(node.title)));
  const range = pagesIn(node);
  const pages = range && pagesText(range);
  const small = Math.max(12, size * 0.75);
  const picked = useIsPicked(node);
  const fits = pages && widthOf(node.title) * size + 8 + widthOf(pages) * small <= room;
  return (
    <div className="mx-piece mx-frame" data-depth={node.depth} data-picked={picked} style={toneOf(node)}>
      <div className="mx-frame-name" title={pages ? t('{title}　{pages}', { title: node.title, pages }) : node.title} {...asName(node.id)}>
        <Name id={node.id} title={node.title} style={{ fontSize: size }} />
        {fits ? <PaperName id={node.id} title={node.title} /> : null}
        {fits ? <span className="mx-range" style={{ fontSize: small }}>{pages}</span> : null}
        {folds ? <BranchKnob node={node} /> : null}
      </div>
      {isPapers(node.id) ? null : <Plus label={t('给「{title}」新建', { title: node.title })} makings={makingsIn(node.id, node.title)} />}
    </div>
  );
}

/** A section folded to its name, on the one page of a course: large enough to be read while all of it is in the window. */
function FoldedFrame({ node, sizeKey, asked }: { node: OutlineNode; sizeKey: string; asked: Asked[] }) {
  const ref = useMeasured<HTMLDivElement>(sizeKey);
  const picked = useIsPicked(node);
  return (
    <div className="mx-piece" style={toneOf(node)}>
      <div ref={ref} className="mx-frame mx-folded" data-depth={node.depth} data-picked={picked} title={node.title} {...asName(node.id)}>
        <Name id={node.id} title={node.title} className="mx-folded-name" />
        <AskedMark asked={asked} />
        <BranchKnob node={node} />
      </div>
    </div>
  );
}

/** A section without anything in it, among the boxes: a small one, to be filled. */
function EmptyFrame({ node, sizeKey }: { node: OutlineNode; sizeKey: string }) {
  const ref = useMeasured<HTMLDivElement>(sizeKey);
  const picked = useIsPicked(node);
  return (
    <div className="mx-piece" style={toneOf(node)}>
      <div ref={ref} className="mx-frame mx-empty" data-depth={node.depth} data-picked={picked} {...asName(node.id)}>
        <div className="mx-frame-name" title={node.title}><Name id={node.id} title={node.title} /></div>
        <Plus label={t('给「{title}」新建', { title: node.title })} makings={makingsIn(node.id, node.title)} />
      </div>
    </div>
  );
}

/** A section by its name: a line of the contents, a name in the tree. */
export function LabelPiece({ data }: PieceProps<'label'>) {
  const { node, view, level, opened } = data;
  const ref = useMeasured<HTMLDivElement>(data.sizeKey);
  const picked = useIsPicked(node);
  const range = pagesIn(node);
  const pages = range ? <span className="mx-range">{pagesText(range, data.lecture)}</span> : null;

  if (view === 'read') {
    return (
      <div className="mx-piece">
        <button type="button" className="mx-line" data-inner={node.kids.length > 0} data-picked={picked} aria-expanded={opened} onClick={() => store().toggleOpened(node.id)}>
          <span className="mx-line-name">{node.title}</span>
          <MarkSigns cards={opened ? [] : cardsUnder(node)} />
          <AskedMark asked={data.asked} still />
          <span className="mx-line-rest" />
          {pages}
          <ChevronDown size={14} aria-hidden className="mx-chevron" />
        </button>
      </div>
    );
  }
  if (view === 'nested') return node.folded ? <FoldedFrame node={node} sizeKey={data.sizeKey} asked={data.asked} /> : <EmptyFrame node={node} sizeKey={data.sizeKey} />;
  const shows = opened ? 'full' : level;
  const sentences = shows === 'topic' ? [] : sentencesOf(node, node.cards);
  const points = shows === 'full' ? node.cards.flatMap((c) => c.box.payload.levels.key) : [];
  return (
    <div className="mx-piece" style={toneOf(node)}>
      <div
        ref={ref}
        className="mx-label"
        data-depth={node.depth}
        data-inner={node.kids.length > 0}
        data-picked={picked}
        data-long={sentences.length + points.length > 0}
        {...asName(node.id)}
      >
        <div className="mx-label-head">
          <Name id={node.id} title={node.title} className="mx-label-name" />
          <PaperName id={node.id} title={node.title} />
          {pages}
          <MarkSigns cards={cardsUnderName(node)} far={data.tags.length > 0} />
          <AskedMark asked={data.asked} />
          {level !== 'full' && node.cards.length ? (
            <button
              type="button"
              className="mx-fold nodrag"
              aria-label={opened ? t('收起') : t('展开')}
              aria-expanded={opened}
              onClick={(e) => {
                e.stopPropagation();
                store().toggleOpened(node.id);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <ChevronDown size={14} aria-hidden className="mx-chevron" />
            </button>
          ) : null}
        </div>
        {sentences.map((s, i) => <MarkdownView key={i} source={s} />)}
        {points.length ? <ul>{points.map((k, i) => <li key={i}><MarkdownView inline source={k} /></li>)}</ul> : null}
        <BranchKnob node={node} />
      </div>
    </div>
  );
}

/** Where a name's branch begins: it folds what is in it away, and folded it says how many sections that is. */
function BranchKnob({ node }: { node: OutlineNode }) {
  const shut = node.folded !== undefined;
  if (!shut && !node.kids.length) return null;
  const label = shut ? t('展开里面的 {n} 节', { n: node.folded!.sections }) : t('收起里面的各节');
  return (
    <button
      type="button"
      className="mx-branch nodrag"
      aria-expanded={!shut}
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        toggleBranch(node.id);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {shut ? node.folded!.sections : <Minus size={10} aria-hidden />}
    </button>
  );
}

const LECTURE = { id: ROOT_ID };

export function RootPiece({ data }: PieceProps<'root'>) {
  const ref = useMeasured<HTMLDivElement>(data.sizeKey);
  const picked = useIsPicked(LECTURE);
  const pages = useWorkspaceStore((s) => s.snapshot?.sources.reduce((n, x) => n + (x.pageCount ?? 0), 0) ?? 0);
  return (
    <div className="mx-piece">
      <div ref={ref} className="mx-label" data-root="true" data-picked={picked} {...asName(ROOT_ID)}>
        <div className="mx-label-head">
          <Name id={ROOT_ID} title={data.title} className="mx-label-name" />
          {pages ? <span className="mx-range">{t('{n} 页', { n: pages })}</span> : null}
        </div>
      </div>
    </div>
  );
}
