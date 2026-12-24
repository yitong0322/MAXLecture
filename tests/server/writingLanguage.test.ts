// What the AI writes is in the language chosen in the settings (English, or Chinese that keeps the terms in English,
// by its own rules); the lecture itself is never translated. The fake model shows which rules go into each prompt.
import { afterEach, describe, expect, it } from 'vitest';
import { createIngestPipeline, FOLD_SYSTEM_PROMPT, SKELETON_SYSTEM_PROMPT } from '../../src/server/pipeline/ingestPipeline';
import { generateInteractiveBundle, INTERACTIVE_SYSTEM_PROMPT } from '../../src/server/pipeline/interactiveService';
import { isWrittenInChinese, lostTerms, writingRules } from '../../src/server/pipeline/language';
import { buildQaBranchContext, QA_SYSTEM_PROMPT } from '../../src/server/pipeline/qaService';
import { createBox, createWorkspace, emptySnapshot } from '../../src/shared/factories';
import { LANGUAGES, setLanguage, type Language } from '../../src/shared/i18n';
import type { GenerateTextRequest, ParsedDocument, SourceDocument } from '../../src/shared/types';
import { FakeModelGateway, InMemoryStorageAdapter } from '../helpers';

const ENGLISH_LECTURE = [
  { text: 'The Harris corner detector looks at how a small window changes when it is shifted.', page: 1 },
  { text: 'Harris uses the structure tensor M of the image gradients inside the window.', page: 1 },
  { text: 'SIFT finds keypoints as extrema of the DoG across scale space.', page: 2 },
  { text: 'The DoG approximates the LoG, so SIFT is cheap to compute.', page: 2 },
];

const parsed: ParsedDocument = {
  title: 'features.pdf',
  kind: 'pdf',
  pageCount: 2,
  paragraphs: ENGLISH_LECTURE.map((p, index) => ({ index, text: p.text, pageNumber: p.page })),
  images: [],
};

const skeleton = {
  title: 'Features',
  nodes: [
    { title: 'Harris', paragraphRange: [0, 1] },
    { title: 'SIFT', paragraphRange: [2, 3] },
  ],
};

const card = (takeaway: string, key: string[] = []) => JSON.stringify({ takeaway, key, interactiveSuggestion: null });
const isSkeleton = (req: GenerateTextRequest) => !!req.system?.startsWith(SKELETON_SYSTEM_PROMPT);
const asked = (req: GenerateTextRequest) => req.messages.map((m) => m.content).join('\n');
const aboutSift = (req: GenerateTextRequest) => asked(req).includes('SIFT finds keypoints');
/** A good card in each language, for the card that is asked for. */
const zhCard = (req: GenerateTextRequest) => card(aboutSift(req) ? 'SIFT 用 DoG 的极值找 keypoint。' : 'Harris 用 structure tensor 判断角点。');
const enCard = (req: GenerateTextRequest) => card(aboutSift(req) ? 'SIFT finds keypoints with the DoG.' : 'Harris looks at a shifted window.');

async function lecture() {
  const storage = new InMemoryStorageAdapter();
  const ws = await storage.createWorkspace({ title: 'Features' });
  const source: SourceDocument = {
    id: 'src_1', workspaceId: ws.id, kind: 'pdf', title: 'features.pdf', fileName: 'features.pdf', mimeType: 'application/pdf',
    url: null, storagePath: null, pageCount: 2, createdAt: new Date().toISOString(),
  };
  await storage.saveSourceDocument(source);
  await storage.saveParsedDocument(source.id, parsed);
  return { storage, workspaceId: ws.id, sourceId: source.id };
}

/** Imports the lecture; the cards are answered by `write`, in the order they are asked for. */
async function imported(language: Language | undefined, write: (req: GenerateTextRequest, n: number) => string) {
  const { storage, workspaceId, sourceId } = await lecture();
  let n = 0;
  const gateway = new FakeModelGateway().respondWith((req) => (isSkeleton(req) ? JSON.stringify(skeleton) : req.system?.startsWith(FOLD_SYSTEM_PROMPT) ? write(req, n++) : '{"links": []}'));
  const pipeline = createIngestPipeline({ storage, gateway, concurrency: 1 });
  await pipeline.runDocumentIngest({ workspaceId, sourceId, onEvent: () => {}, ...(language ? { language } : {}) });
  const snap = (await storage.getWorkspaceSnapshot(workspaceId))!;
  const cards = snap.boxes.flatMap((b) => (b.type === 'fold' ? [b.payload] : []));
  return { gateway, pipeline, storage, workspaceId, cards, folds: gateway.calls.filter((c) => c.system?.startsWith(FOLD_SYSTEM_PROMPT)) };
}

afterEach(() => setLanguage('zh'));

describe('the rules for each language', () => {
  it('中文: sentences in Chinese, every term in its English original, nothing invented', () => {
    const rules = writingRules('zh');
    expect(rules).toContain('专业术语保持英文原词，不得编造引用与数字。');
    expect(rules).toMatch(/Simplified Chinese/);
    expect(rules).toMatch(/original English form/);
    expect(rules).toMatch(/Never coin a Chinese translation/);
    expect(rules).toMatch(/LaTeX/);
  });

  it('English: everything in English, whatever the lecture is in', () => {
    const rules = writingRules('en');
    expect(rules).toMatch(/Write everything in English/);
    expect(rules).not.toMatch(/\p{Script=Han}/u);
  });
});

describe('every prompt whose answer the student reads ends with the rules of the language', () => {
  for (const language of LANGUAGES) {
    it(`${language}: the framework and the cards of an import`, async () => {
      const { gateway } = await imported(language, language === 'zh' ? zhCard : enCard);
      const skeletonCall = gateway.calls.find(isSkeleton)!;
      expect(skeletonCall.system).toBe(`${SKELETON_SYSTEM_PROMPT}\n\n${writingRules(language)}`);
      const folds = gateway.calls.filter((c) => c.system?.startsWith(FOLD_SYSTEM_PROMPT));
      expect(folds).toHaveLength(2);
      for (const f of folds) expect(f.system).toBe(`${FOLD_SYSTEM_PROMPT}\n\n${writingRules(language)}`);
    });

    it(`${language}: a card written again`, async () => {
      const { gateway, pipeline, workspaceId, storage } = await imported('zh', zhCard);
      const box = (await storage.getWorkspaceSnapshot(workspaceId))!.boxes.find((b) => b.type === 'fold')!;
      gateway.respondWith(language === 'zh' ? zhCard : enCard);
      await pipeline.regenerateFoldBox({ workspaceId, boxId: box.id, language });
      expect(gateway.calls.at(-1)!.system).toBe(`${FOLD_SYSTEM_PROMPT}\n\n${writingRules(language)}`);
    });

    it(`${language}: an answer to a question`, async () => {
      const ws = createWorkspace('QA', 'ws_qa');
      const snap = emptySnapshot(ws);
      snap.boxes.push(createBox({ type: 'qa', workspaceId: ws.id, id: 'QA', payload: { quote: { text: 'the structure tensor', boxId: 'X', ranges: [] }, messages: [] } }));
      const [system] = await buildQaBranchContext(new InMemoryStorageAdapter(), snap, 'QA', language);
      expect(system.content.startsWith(`${QA_SYSTEM_PROMPT}\n\n${writingRules(language)}`)).toBe(true);
    });

    it(`${language}: an interactive demo`, async () => {
      const gateway = new FakeModelGateway().enqueue('<!DOCTYPE html><html><body>demo</body></html>');
      await generateInteractiveBundle(gateway, { topic: 'Harris', contextText: '', prompt: 'a slider for k', language });
      expect(gateway.calls[0].system).toBe(`${INTERACTIVE_SYSTEM_PROMPT}\n\n${writingRules(language)}`);
    });
  }

  it('the language of the lecture no longer decides it', () => {
    for (const prompt of [SKELETON_SYSTEM_PROMPT, FOLD_SYSTEM_PROMPT, QA_SYSTEM_PROMPT, INTERACTIVE_SYSTEM_PROMPT]) {
      expect(prompt).not.toMatch(/same language|document language|language of the (question|topic)/i);
    }
  });

  it('without a language given, it is the one of the settings at the start of the import', async () => {
    setLanguage('en');
    const { gateway } = await imported(undefined, (req, n) => {
      if (n === 0) setLanguage('zh'); // changed while the cards are written: the import keeps the language it began in
      return enCard(req);
    });
    for (const c of gateway.calls.filter((r) => isSkeleton(r) || r.system?.startsWith(FOLD_SYSTEM_PROMPT))) expect(c.system!.endsWith(writingRules('en'))).toBe(true);
  });
});

describe('a card that came back in the other language, or put its terms into Chinese, is asked for once more', () => {
  it('中文: a card in English is written again in Chinese', async () => {
    const { folds, cards } = await imported('zh', (req, n) => (n === 0 ? card('Harris looks at how a shifted window changes.') : zhCard(req)));
    expect(folds).toHaveLength(3);
    expect(asked(folds[1])).toMatch(/not in Chinese/);
    expect(cards.map((c) => c.levels.takeaway)).toEqual(['Harris 用 structure tensor 判断角点。', 'SIFT 用 DoG 的极值找 keypoint。']);
  });

  it('中文: a card that wrote the terms of the lecture in Chinese is asked to keep them in English', async () => {
    const { folds } = await imported('zh', (req) =>
      aboutSift(req) && !asked(req).includes('must stay in English') ? card('尺度不变特征变换在尺度空间里用高斯差分找关键点。', ['高斯差分近似高斯拉普拉斯。']) : zhCard(req),
    );
    expect(folds).toHaveLength(3);
    const again = folds.find((f) => asked(f).includes('must stay in English'))!;
    expect(again).toBeDefined();
    expect(asked(again)).toMatch(/SIFT/);
    expect(asked(again)).toMatch(/DoG/);
  });

  it('English: a card in Chinese is written again in English', async () => {
    const { folds, cards } = await imported('en', (req, n) => (n === 0 ? card('Harris 看窗口平移后的变化。') : enCard(req)));
    expect(folds).toHaveLength(3);
    expect(asked(folds[1])).toMatch(/not in English/);
    expect(cards.map((c) => c.levels.takeaway)).toEqual(['Harris looks at a shifted window.', 'SIFT finds keypoints with the DoG.']);
  });

  it('a card in the right language, terms kept, is asked for once; formulas do not count as English', async () => {
    const tensor = '$M = \\sum_{x,y} w(x,y) \\begin{bmatrix} I_x^2 & I_x I_y \\\\ I_x I_y & I_y^2 \\end{bmatrix}$';
    const response = '$R = \\det M - k\\,(\\operatorname{trace} M)^2$';
    const { folds } = await imported('zh', (req) => (aboutSift(req) ? card('SIFT 用 DoG 近似 LoG。') : card('Harris 看窗口平移。', [tensor, response])));
    expect(folds).toHaveLength(2);
  });

  it('what comes back the second time is kept, whatever it is: the card is not lost', async () => {
    const { folds, cards } = await imported('zh', () => card('Harris looks at a shifted window.'));
    expect(folds).toHaveLength(4);
    expect(cards.every((c) => c.status === 'ready')).toBe(true);
  });
});

describe('the checks of what was written', () => {
  it('Chinese with English terms is Chinese; English with a Chinese word in it is not', () => {
    expect(isWrittenInChinese('Harris Corner Detector 用 structure tensor 的特征值判断角点。')).toBe(true);
    expect(isWrittenInChinese('The Harris detector, 角点 in Chinese, looks at a shifted window.')).toBe(false);
    expect(isWrittenInChinese('SIFT 用 DoG 近似 LoG。\n$R = \\det M - k\\,(\\operatorname{trace} M)^2$')).toBe(true);
    expect(isWrittenInChinese('')).toBe(false);
  });

  it('the terms of the lecture that a text left out: names it writes as acronyms, in CamelCase or with digits, used more than once', () => {
    const lecture = ENGLISH_LECTURE.map((p) => p.text).join('\n') + '\nResNet-50 and ImageNet; ImageNet again, ResNet-50 again.';
    expect(lostTerms(lecture, '尺度不变特征变换用高斯差分。')).toEqual(expect.arrayContaining(['SIFT', 'DoG', 'ImageNet', 'ResNet-50']));
    expect(lostTerms(lecture, 'SIFT 用 DoG，ImageNet 上的 ResNet-50。')).toEqual([]);
    // a word that only starts a sentence is no term, nor one that is there once (LoG)
    expect(lostTerms(lecture, '无')).not.toEqual(expect.arrayContaining(['The', 'Harris', 'LoG']));
  });
});
