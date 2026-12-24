// What the user added, under its card or on its own.
import { isOnPage } from '../../../shared/cardText';
import { t } from '../../../shared/i18n';
import type { ExtraBox, LectureView, PageSpot, Quote } from '../../../shared/types';
import { asPointed } from '../../store/selected';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { InteractiveTile } from '../boxes/InteractiveBlock';
import { LinkTile } from '../boxes/LinkBlock';
import { NoteBlock } from '../boxes/NoteBlock';
import { QaBlock } from '../boxes/QaBlock';
import { SourceBlock } from '../boxes/SourceBlock';
import type { PieceProps } from './piece';
import { useMeasured } from './sizes';

const quoteOf = (box: ExtraBox): Quote | undefined => (box.type === 'note' || box.type === 'qa' ? box.payload.quote : undefined);

/** The words a block is about, unless they are right beside it. */
function wordsFor(box: ExtraBox, view: LectureView): Quote | undefined {
  const quote = quoteOf(box);
  if (!quote || view !== 'read') return quote;
  const beside = isOnPage(quote) ? box.page?.sourceId === quote.sourceId && box.page.page === quote.page : quote.ranges.length > 0 && box.homeId === quote.boxId;
  return beside ? undefined : quote;
}

function Block({ box, selected, width, view }: { box: ExtraBox; selected: boolean; width: number; view: LectureView }) {
  switch (box.type) {
    case 'note':
      return <NoteBlock box={box} selected={selected} says={wordsFor(box, view)} />;
    case 'qa':
      return <QaBlock box={box} selected={selected} says={wordsFor(box, view)} />;
    case 'interactive':
      return <InteractiveTile box={box} selected={selected} />;
    case 'link':
      return <LinkTile box={box} selected={selected} />;
    case 'source':
      return <SourceBlock box={box} selected={selected} width={width} />;
  }
}

/** The page it was made for, where that page is not beside it: it leads there. */
function MadeFor({ sourceId, page }: PageSpot) {
  return (
    <button
      type="button"
      className="mx-range mx-range-link mx-made-for nodrag"
      aria-label={t('回到第 {page} 页', { page })}
      title={t('到通读的第 {page} 页', { page })}
      onClick={(e) => {
        e.stopPropagation();
        const store = useWorkspaceStore.getState();
        store.setView('read');
        store.goTo({ kind: 'page', sourceId, page });
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      P.{page}
    </button>
  );
}

export function ExtraPiece({ data, width = 0, selected }: PieceProps<'extra'>) {
  const ref = useMeasured<HTMLDivElement>(data.sizeKey);
  const page = data.view === 'read' ? null : data.box.page;
  return (
    <div className="mx-piece">
      <div ref={ref} data-made-for={page?.page} {...(quoteOf(data.box) ? asPointed(data.box.id) : {})}>
        <Block box={data.box} selected={selected} width={width} view={data.view} />
        {page ? <MadeFor {...page} /> : null}
      </div>
    </div>
  );
}
