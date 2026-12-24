// The open document on the canvas, in the view that is open: its pieces are nodes of React Flow, which moves the window
// (two fingers pan, a pinch or ⌘ and the wheel zooms) and picks them. Which pieces there are, where they stand and where
// the window goes when that changes is worked out in src/web/views. A piece that is dragged is carried to another place in
// the lecture (useCarrying).
import { Background, BackgroundVariant, ReactFlow, ReactFlowProvider, useReactFlow, type NodeChangeset, type NodeTypes } from '@xyflow/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type DragEvent, type FocusEvent, type MouseEvent } from 'react';
import { cardsOf } from '../../../shared/outline';
import { stopLinking, useLinking } from '../../store/linking';
import { pickBoxes, pickSection } from '../../store/picked';
import { setSight } from '../../store/sight';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { useStage } from '../../utils/useCanvasChrome';
import { amongBoxes } from '../../views/arrange';
import { idOf, type Item } from '../../views/layout';
import { cardTextAt, landingAt, pageSpotAt, type Landing } from '../../views/spots';
import { ZOOM } from '../../views/stage';
import { SOURCE_DRAG_MIME } from '../panels/PdfPreviewDrawer';
import { addForPage, addNote, addPageOfOriginal, withItsQuestions } from '../shared/boxActions';
import { addCardAt, putDown } from '../shared/frameworkActions';
import { CardPiece } from './CardPiece';
import { CarriedName, CarryMarks } from './CarryLayer';
import { ExtraPiece } from './ExtraPiece';
import { GistPiece } from './GistPiece';
import { LineLayer } from './LineLayer';
import { LinkingLayer } from './LinkingLayer';
import { OpenBlock } from './OpenBlock';
import { PickedActions } from './PickedActions';
import { nodesOf, type PieceNode } from './piece';
import { nearOnly } from './nearOnly';
import { FramePiece, HeadingPiece, LabelPiece, PagePiece, RootPiece, TextPiece } from './pieces';
import { SizeBookContext, useSizeBook } from './sizes';
import { useCanvasKeys } from './useCanvasKeys';
import { carryNothing, useCarried, useCarrying } from './useCarrying';
import { DrawnContext, drawnNow, useDrawn, type Drawn } from './useDrawn';
import { useLines } from './useLines';
import { useLinkingPresses } from './useLinkingPresses';
import { useSelecting } from './useSelecting';
import { useWindow, type Put } from './useWindow';
import './lecture.css';

const NODE_TYPES = {
  page: PagePiece, text: TextPiece, heading: HeadingPiece, frame: FramePiece, card: nearOnly(CardPiece), extra: ExtraPiece, gist: nearOnly(GistPiece), label: LabelPiece, root: RootPiece,
} as unknown as NodeTypes;
const store = () => useWorkspaceStore.getState();
/** Not what is behind something that is open large: React Flow hears its keys wherever they are pressed. */
const mayDelete = async (): Promise<boolean> => !document.querySelector('[aria-modal="true"]');

export function LectureCanvas() {
  return (
    <ReactFlowProvider>
      <Lecture />
    </ReactFlowProvider>
  );
}

function usePieceNodes(drawn: Drawn | null, selected: ReadonlySet<string>, carriedId: string | null): PieceNode[] {
  const last = useRef<ReadonlyMap<string, PieceNode>>(new Map());
  return useMemo(() => {
    const carried = carriedId ? withItsQuestions(store().snapshot?.boxes ?? [], carriedId) : undefined;
    const nodes = drawn ? nodesOf(drawn, selected, last.current, carried) : [];
    last.current = new Map(nodes.map((n) => [n.id, n]));
    return nodes;
  }, [drawn, selected, carriedId]);
}

function Lecture() {
  const root = useRef<HTMLDivElement>(null);
  const flow = useReactFlow();
  const [book, version] = useSizeBook();
  const stage = useStage();
  const drawn = useDrawn(book, version);
  const now = useRef(drawn);
  useLayoutEffect(() => {
    now.current = drawn;
    drawnNow.current = drawn;
  }, [drawn]);
  useEffect(() => () => void (drawnNow.current = null), []);
  const selectedIds = useWorkspaceStore((s) => s.ui.selectedBoxIds);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const carriedId = useCarried((s) => s.item?.id ?? null);
  const nodes = usePieceNodes(drawn, selected, carriedId);
  const lines = useLines(drawn, selected);
  const linking = useLinking((s) => s.on);
  const linkingPresses = useLinkingPresses(now);
  const put = useRef<Put | null>(null);
  const { placed, onMove, onMoveEnd, pan } = useWindow(root, drawn, stage, put);
  const onPut = useCallback((item: Item, { target, into }: Landing) => {
    put.current = { ids: withItsQuestions(store().snapshot?.boxes ?? [], item.id), on: into?.id ?? null };
    putDown(idOf(item)!, target);
  }, []);
  const onPointerDown = useCarrying(root, now, drawn?.view, pan, onPut);
  useCanvasKeys(root, stage, pan, now);
  useSelecting(root, now, drawn?.view, pan);
  useEffect(() => () => {
    setSight({ page: null, sectionId: null });
    stopLinking();
  }, []);

  const onNodesChange = useCallback((changes: NodeChangeset<PieceNode>) => {
    let picked: string[] | null = null;
    const removed: string[] = [];
    for (const c of changes) {
      if (c.type === 'select') {
        picked ??= [...store().ui.selectedBoxIds];
        picked = c.selected ? [...new Set([...picked, c.id])] : picked.filter((id) => id !== c.id);
      } else if (c.type === 'remove') removed.push(c.id);
    }
    if (picked) pickBoxes(picked);
    if (removed.length) store().removeBoxes(removed);
  }, []);

  const placeOf = (e: MouseEvent | DragEvent) => flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
  /** A double click among the boxes makes a card there, beside a page it writes a note. */
  const onDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!drawn || !(e.target as HTMLElement).classList.contains('react-flow__pane')) return;
    const { layout, outline, view } = drawn;
    const at = placeOf(e);
    if (view === 'nested') {
      const target = amongBoxes(layout, null, at)?.target;
      if (target?.to === 'framework') addCardAt(target.where);
    }
    if (view !== 'read') return;
    const beside = pageSpotAt(layout, at.y);
    if (beside) return void addForPage('note', beside);
    const card = cardTextAt(layout, at.y);
    // not where the cards are folded away: one would not see it
    if (card || !cardsOf(outline).length) addNote(card);
  };
  // a page dragged out of the source drawer
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!drawn || !e.dataTransfer.types.includes(SOURCE_DRAG_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    useCarried.setState({ landing: landingAt(drawn, null, placeOf(e)) });
  };
  const onDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) carryNothing();
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    const raw = e.dataTransfer.getData(SOURCE_DRAG_MIME);
    if (!raw || !drawn) return;
    e.preventDefault();
    carryNothing();
    try {
      const { sourceId, page } = JSON.parse(raw) as { sourceId?: string; page?: number };
      if (sourceId && page) addPageOfOriginal(sourceId, page, landingAt(drawn, null, placeOf(e))?.target);
    } catch {
      // not a page of ours
    }
  };
  // the keyboard goes from card to card, and the window with it
  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    const id = (e.target as HTMLElement).matches('.react-flow__node:focus-visible') && e.target.dataset.id;
    if (id) store().goTo({ kind: 'box', id });
  };

  return (
    <SizeBookContext.Provider value={book}>
      <DrawnContext.Provider value={now}>
        <div
          ref={root}
          className="mx-canvas"
          data-testid="maxlec-canvas"
          data-view={drawn?.view}
          data-placed={placed}
          data-carrying={carriedId !== null || undefined}
          data-linking={linking || undefined}
          {...linkingPresses}
          onPointerDown={onPointerDown}
          onDoubleClick={onDoubleClick}
          onDragStart={(e) => e.preventDefault()}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          onFocus={onFocus}
        >
          <ReactFlow<PieceNode>
            nodes={nodes}
            nodeTypes={NODE_TYPES}
            onNodesChange={onNodesChange}
            onMoveStart={onMove}
            onMove={onMove}
            onMoveEnd={onMoveEnd}
            onPaneClick={() => pickSection(null)}
            panOnScroll
            panOnScrollSpeed={1}
            zoomOnScroll={false}
            zoomOnDoubleClick={false}
            minZoom={ZOOM.min}
            maxZoom={ZOOM.max}
            nodesDraggable={false}
            nodesConnectable={false}
            elevateNodesOnSelect={false}
            disableKeyboardA11y
            selectionKeyCode={null}
            multiSelectionKeyCode={['Meta', 'Shift']}
            deleteKeyCode={['Backspace', 'Delete']}
            onBeforeDelete={mayDelete}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={24} size={1.2} color="var(--sk-canvas-dot)" />
            {drawn ? <LineLayer drawn={drawn} selected={selected} lines={lines} /> : null}
            <CarryMarks />
            {drawn ? <LinkingLayer root={root} drawn={drawn} now={now} /> : null}
          </ReactFlow>
          {drawn?.view === 'read' ? <div className="mx-strip" /> : null}
          {drawn && !carriedId && !linking ? <PickedActions root={root} drawn={drawn} lines={lines.lines} /> : null}
          <CarriedName />
          <OpenBlock />
        </div>
      </DrawnContext.Provider>
    </SizeBookContext.Provider>
  );
}
