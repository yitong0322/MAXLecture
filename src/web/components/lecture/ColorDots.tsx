// One of the colours, in the row of buttons beside what is picked.
import type { ColorFamily } from '../../../shared/types';
import { COLOR_LABELS, familyVar } from '../shared/colors';

export function ColorDots({ label, colors, value, onPick }: { label: string; colors: readonly ColorFamily[]; value: ColorFamily | null; onPick: (c: ColorFamily) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="mx-dots">
      {colors.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={c === value} aria-label={COLOR_LABELS[c]} title={COLOR_LABELS[c]} onClick={() => c !== value && onPick(c)} style={{ color: familyVar(c, 'solid') }}>
          <span />
        </button>
      ))}
    </div>
  );
}
