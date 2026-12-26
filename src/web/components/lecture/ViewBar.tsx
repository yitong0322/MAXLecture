// The one bar of the canvas: which of the three views is open and, small at its end, how much text it shows. Each view
// remembers its own amount. Last, 整理, for the boxes and the tree; in 通读 it stays, faint, so that the bar does not move.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { AlignLeft, BookOpenText, Check, ChevronUp, LayoutGrid, Network, SquareSquare, type LucideIcon } from 'lucide-react';
import { t } from '../../../shared/i18n';
import { LECTURE_VIEWS, TEXT_LEVELS, type LectureView } from '../../../shared/types';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { tidy } from '../shared/frameworkActions';
import { GlassSurface } from '../ui/GlassSurface';
import { SegmentedPills, type PillOption } from '../ui/SegmentedPills';
import { LEVEL_LABELS, VIEW_LABELS } from './words';
import './viewBar.css';
import { withKeys } from '../../utils/platform';

const store = () => useWorkspaceStore.getState();

/** Each view is its icon; its name is in the hint and for a screen reader. */
const ICONS: Record<LectureView, LucideIcon> = { tree: Network, nested: SquareSquare, read: BookOpenText };

const viewOptions = (): PillOption<LectureView>[] =>
  LECTURE_VIEWS.map((value, i) => {
    const Icon = ICONS[value];
    return { value, label: <Icon size={18} aria-hidden />, ariaLabel: VIEW_LABELS[value], title: t('{label}（{key}）', { label: VIEW_LABELS[value], key: i + 1 }) };
  });

export function ViewBar() {
  const view = useWorkspaceStore((s) => s.snapshot?.workspace.view ?? null);
  const arranged = view === 'nested' || view === 'tree';
  const trailing = (
    <>
      <LevelButton />
      <button
        type="button"
        className="mx-tidy-button sk-pressable"
        disabled={!arranged}
        title={arranged ? withKeys(t('自动整理：有连线的卡片放近，重新排齐（⌘Z 撤销）')) : t('通读按原文的先后排，不用整理')}
        onClick={tidy}
      >
        <LayoutGrid size={15} aria-hidden />
        {t('整理')}
      </button>
    </>
  );
  return <SegmentedPills<LectureView> ariaLabel={t('视图')} value={view} options={viewOptions()} onChange={(v) => store().setView(v)} trailing={trailing} solid />;
}

function LevelButton() {
  const level = useWorkspaceStore((s) => s.snapshot?.workspace.views[s.snapshot.workspace.view].level ?? 'full');
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const items = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape' || e.key === 'Tab') close();
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div ref={root} className="mx-level">
      <button
        ref={button}
        type="button"
        className="mx-level-button sk-pressable"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('文字多少：{level}', { level: LEVEL_LABELS[level] })}
        title={t('文字多少（[ 少一些，] 多一些）')}
        onClick={() => setOpen(!open)}
      >
        <AlignLeft size={16} aria-hidden />
        {LEVEL_LABELS[level]}
        <ChevronUp size={13} aria-hidden />
      </button>
      {open ? (
        <GlassSurface solid role="menu" aria-label={t('文字多少')} radius="info" className="mx-level-menu mx-pop-in" onKeyDown={onKeyDown}>
          {TEXT_LEVELS.map((l) => (
            <button
              key={l}
              type="button"
              role="menuitemradio"
              aria-checked={l === level}
              tabIndex={-1}
              onClick={() => {
                store().setLevel(l);
                close();
              }}
            >
              {LEVEL_LABELS[l]}
              {l === level ? <Check size={15} aria-hidden /> : null}
            </button>
          ))}
        </GlassSurface>
      ) : null}
    </div>
  );
}
