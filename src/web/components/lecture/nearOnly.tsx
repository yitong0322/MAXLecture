// A course has hundreds of cards and rows. One that is far from the window and has been measured keeps its place and its
// size, with nothing in it, until the window comes near; one that changed is drawn once, so that its size is known.
import { useContext, useEffect, useState, type ComponentType } from 'react';
import { useCardEditing } from '../../store/writing';
import { useNear } from './near';
import type { PieceProps } from './piece';
import { SizeBookContext } from './sizes';

type Props = PieceProps<'card'> | PieceProps<'gist'>;

export function nearOnly<P extends Props>(Piece: ComponentType<P>) {
  return function NearOnly(props: P) {
    const { data, width = 0, height = 0, positionAbsoluteX, positionAbsoluteY, selected } = props as Props;
    const near = useNear(positionAbsoluteX, positionAbsoluteY, width, height);
    const book = useContext(SizeBookContext);
    const editing = useCardEditing((s) => data.kind === 'card' && s.id === data.card.box.id);
    const [drawn, setDrawn] = useState<unknown>(null);
    useEffect(() => setDrawn(data), [data]);
    const away = !near && !selected && !editing && drawn === data && !!book?.get(data.sizeKey)?.h;
    return away ? <div className="mx-piece" /> : <Piece {...props} />;
  };
}
