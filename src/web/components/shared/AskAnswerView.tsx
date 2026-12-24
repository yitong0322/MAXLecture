// An answer of 问 AI: a sentence for each thing the lecture says, each with the pages it comes from (a press shows the
// page with those words lit); apart, under 课件外补充, what the lecture does not say. In the chat (问 AI) and in a question
// card pinned from it.
import { sourcesOf, type AskAnswer, type AskSource } from '../../../shared/ask';
import { t } from '../../../shared/i18n';
import { findNode } from '../../../shared/library';
import type { LibraryNode } from '../../../shared/types';
import { showSource } from '../../store/askAi';
import { useLibraryStore } from '../../store/libraryStore';
import { MarkdownView } from './MarkdownView';
import './ask.css';

/** What pressing a source does; of a course, with the name of the lecture its number stands for. */
function titleOf({ excerpts: [{ lecture, documentId, page }] }: AskSource, nodes: LibraryNode[]): string {
  const node = lecture ? findNode(nodes, documentId)?.node : undefined;
  const name = node?.kind === 'document' ? `${node.title}\n` : '';
  return name + (page === null ? t('到原文里这句话的出处') : t('看原文第 {page} 页，亮出这句话的出处', { page }));
}

/** `onShown`: after a source was shown. */
export function AskAnswerView({ answer, onShown }: { answer: AskAnswer; onShown?: (source: AskSource) => void }) {
  const { said, outside } = answer;
  const nodes = useLibraryStore((s) => s.nodes);
  return (
    <div className="mx-ask-answer">
      {said.length ? (
        <ul className="mx-ask-said" aria-label={t('课件里的回答')}>
          {said.map(({ text, from }, i) => (
            <li key={i}>
              <MarkdownView inline source={text} />
              {sourcesOf(from, answer).map((source) => (
                <button
                  key={source.key}
                  type="button"
                  className="mx-ask-source nodrag"
                  title={titleOf(source, nodes)}
                  onClick={(e) => {
                    e.stopPropagation();
                    showSource(source, text);
                    onShown?.(source);
                  }}
                  onDoubleClick={(e) => e.stopPropagation()}
                >
                  {source.label}
                </button>
              ))}
            </li>
          ))}
        </ul>
      ) : null}
      {outside.length ? (
        <div className="mx-ask-outside">
          <div className="mx-ask-outside-head" title={t('课件里没有讲到，是 AI 自己补充的')}>{t('课件外补充')}</div>
          <ul aria-label={t('课件外补充')}>
            {outside.map((text, i) => (
              <li key={i}>
                <MarkdownView inline source={text} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
