// A note of the user's own: Markdown, formulas, checkboxes, in one of the nine colours. Double-click to write.
import { PencilLine } from 'lucide-react';
import { useState, type CSSProperties, type MouseEvent } from 'react';
import { t } from '../../../shared/i18n';
import type { NoteBox, Quote } from '../../../shared/types';
import { useIsLit } from '../../store/selected';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { giveUp, takeFresh } from '../shared/boxActions';
import { familyVar } from '../shared/colors';
import { toggleTaskInMarkdown } from '../shared/markdown';
import { MarkdownView } from '../shared/MarkdownView';
import { GrowingText } from './GrowingText';
import { QuoteLine } from './QuoteLine';
import './blocks.css';

export function NoteBlock({ box, selected, says }: { box: NoteBox; selected: boolean; says?: Quote }) {
  const { id, payload } = box;
  const { markdownContent, colorTheme: color, tags, quote } = payload;
  const lit = useIsLit(id);
  const [draft, setDraft] = useState(() => (takeFresh(id) ? markdownContent : null));

  const update = (patch: Partial<NoteBox['payload']>) => useWorkspaceStore.getState().updateBoxPayload<'note'>(id, patch);
  const save = () => {
    setDraft(null);
    if (draft !== null && draft !== markdownContent) update({ markdownContent: draft });
  };
  const leave = () => {
    save();
    if (!(draft ?? markdownContent).trim()) giveUp(id);
  };
  const onContentClick = (e: MouseEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (!(t instanceof HTMLInputElement) || t.type !== 'checkbox' || t.dataset.taskIndex == null) return;
    e.preventDefault();
    e.stopPropagation();
    update({ markdownContent: toggleTaskInMarkdown(markdownContent, Number(t.dataset.taskIndex)) });
  };

  return (
    <div className="mx-block" data-box-type="note" data-box-id={id} data-selected={selected} data-lit={lit} style={{ background: familyVar(color, 'surface'), '--mx-lit': familyVar(color, 'solid') } as CSSProperties}>
      <div className="mx-block-head" style={{ color: familyVar(color, 'text') }}>
        <PencilLine size={13} aria-hidden />
        <span>{quote ? t('批注') : t('我的笔记')}</span>
        {tags.map((t) => <span key={t} className="mx-block-tag" style={{ background: familyVar(color, 'soft') }}>{t}</span>)}
      </div>
      {says ? <QuoteLine quote={says} color={color} /> : null}
      {draft !== null ? (
        <GrowingText
          aria-label={t('编辑笔记')}
          autoFocus
          value={draft}
          onChange={setDraft}
          onBlur={save}
          onCancel={leave}
          onDone={save}
          placeholder={t('写点什么…支持 Markdown、$公式$、- [ ] 待办')}
        />
      ) : (
        <div
          data-note-content=""
          className={selected ? 'mx-block-text nodrag nopan' : 'mx-block-text'}
          data-readable={selected}
          onDoubleClick={() => setDraft(markdownContent)}
          onClick={onContentClick}
        >
          {markdownContent.trim() ? <MarkdownView source={markdownContent} /> : <span style={{ color: familyVar(color, 'text') }}>{t('双击开始写')}</span>}
        </div>
      )}
    </div>
  );
}
