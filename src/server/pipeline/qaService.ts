// Branching Q&A context (QABox). A QABox sees only: the card or page its branch started from, with the words of
// it that it was asked about, and the conversation of each ancestor QABox from the root down to itself. Sibling branches
// are never included.
import type { ModelGatewayAdapter, StorageAdapter } from '../../shared/adapters';
import { isOnPage } from '../../shared/cardText';
import { getLanguage, type Language } from '../../shared/i18n';
import type { ChatMessage, QABox, Quote, WorkspaceSnapshot } from '../../shared/types';
import { ApiError } from '../http';
import { inLanguage } from './language';
import { materialFor } from './material';

export const QA_SYSTEM_PROMPT = [
  'You are a patient tutor inside a study canvas. The student selected a passage from their course material',
  'and is asking follow-up questions about it. Ground your answers in the quoted passage, say clearly when you',
  'go beyond it, keep answers focused, use markdown, and LaTeX ($...$) for formulas.',
].join(' ');

const MAX_QUOTE_CHARS = 6000;

/** What words were taken from: a page, or a card by its title. */
function originOf(snapshot: WorkspaceSnapshot, quote: Quote): string {
  if (isOnPage(quote)) return ` (from page ${quote.page})`;
  const box = snapshot.boxes.find((b) => b.id === quote.boxId);
  return box?.type === 'fold' && box.payload.title ? ` (from "${box.payload.title}")` : '';
}

/** The question it came out of: named, or the one whose answer its words are in. */
function parentOf(snapshot: WorkspaceSnapshot, { payload: { parentQABoxId, quote } }: QABox): QABox | null {
  const id = parentQABoxId ?? (quote && !isOnPage(quote) ? quote.boxId : null);
  return snapshot.boxes.find((b): b is QABox => b.id === id && b.type === 'qa') ?? null;
}

type Originals = Pick<StorageAdapter, 'getParsedDocument'>;

/** The answer is written in `language`, by default the one of the settings (language.ts). */
export async function buildQaBranchContext(storage: Originals, snapshot: WorkspaceSnapshot, qaBoxId: string, language: Language = getLanguage()): Promise<ChatMessage[]> {
  const target = snapshot.boxes.find((b) => b.id === qaBoxId);
  if (!target || target.type !== 'qa') throw new ApiError('NOT_FOUND', `QABox ${qaBoxId} not found`);

  // walk up to the root; stop on cycles
  const chain: QABox[] = [];
  const seen = new Set<string>();
  for (let cur: QABox | null = target; cur && !seen.has(cur.id); cur = parentOf(snapshot, cur)) {
    seen.add(cur.id);
    chain.unshift(cur);
  }

  const [root, ...later] = chain;
  const sys: string[] = [inLanguage(QA_SYSTEM_PROMPT, language)];
  const add = (what: string, words: string) => words && sys.push(`${what}:\n<<<\n${words.slice(0, MAX_QUOTE_CHARS)}\n>>>`);
  const { quote } = root.payload;
  add(quote ? 'The part of the course material it is in' : 'The student is asking about this part of the course material', await materialFor(storage, snapshot, root));
  if (quote) add(`Quoted passage${originOf(snapshot, quote)}`, quote.text);
  // later branches may start from a selection inside an earlier answer
  for (const { payload } of later) {
    if (payload.quote && payload.quote.text !== quote?.text) add('Later the student focused on this excerpt', payload.quote.text);
  }

  const messages: ChatMessage[] = [{ role: 'system', content: sys.join('\n\n') }];
  for (const box of chain) {
    for (const m of box.payload.messages) {
      if (m.content.trim()) messages.push({ role: m.role, content: m.content });
    }
  }
  return messages;
}

/** Context plus the new question as the final user turn (skipped if the box already ends with it). */
async function buildQaRequestMessages(storage: Originals, snapshot: WorkspaceSnapshot, qaBoxId: string, question: string, language?: Language): Promise<ChatMessage[]> {
  const messages = await buildQaBranchContext(storage, snapshot, qaBoxId, language);
  const last = messages.at(-1);
  if (!(last?.role === 'user' && last.content === question)) messages.push({ role: 'user', content: question });
  return messages;
}

/** Stream the strong-tier answer for a QABox question. An unknown box is refused before anything is streamed. */
export async function streamQaAnswer(
  { gateway, storage }: { gateway: ModelGatewayAdapter; storage: Originals },
  snapshot: WorkspaceSnapshot,
  params: { qaBoxId: string; question: string; signal?: AbortSignal; language?: Language },
): Promise<AsyncIterable<string>> {
  const messages = await buildQaRequestMessages(storage, snapshot, params.qaBoxId, params.question, params.language);
  return gateway.streamText({ tier: 'strong', messages, signal: params.signal });
}
