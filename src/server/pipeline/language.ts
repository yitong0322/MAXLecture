// The language of what the AI writes: the one chosen in the settings (src/shared/settings.ts), whatever language the lecture
// is in. English: all of it in English. 中文: the sentences in Chinese and every term in its English original. The
// lecture itself is never translated, and what was written before stays as it is.
//
// The rules go at the end of every prompt whose answer the student reads; the checks below catch a card that came back in
// the other language, or that put the terms of the lecture into Chinese, so that it can be asked for once more.
import { getLanguage, type Language } from '../../shared/i18n';

const RULES: Record<Language, string[]> = {
  zh: [
    'Language of everything you write, titles too:',
    '- 用简体中文写句子；专业术语保持英文原词，不得编造引用与数字。',
    '- Write every sentence in Simplified Chinese, whatever language the material is in. Keep every domain term, method,',
    '  algorithm, theorem, model name, dataset, metric and loss function in its original English form (e.g. Gradient',
    '  Descent, Harris Corner Detector, Fourier Transform, ResNet, ImageNet, BLEU). Never coin a Chinese translation for',
    '  them. Only ordinary sentence structure is written in Chinese.',
    '- A term that the material gives only in Chinese keeps the wording of the material.',
    '- Formulas and symbols stay as they are, in LaTeX $...$.',
  ],
  en: [
    'Language of everything you write, titles too:',
    '- Write everything in English, whatever language the material is in: translate what you take from it, terms included.',
    '- Names, terms and numbers that the material writes in English stay exactly as it writes them.',
    '- Formulas and symbols stay as they are, in LaTeX $...$.',
  ],
};

export const writingRules = (language: Language): string => RULES[language].join('\n');

/** A system prompt with the rules of the language at its end: the one of the settings unless another is given. */
export const inLanguage = (system: string, language: Language = getLanguage()): string => `${system}\n\n${writingRules(language)}`;

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

/** Formulas and code: their letters are no English. */
const withoutFormulas = (text: string) => text.replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|`[^`]*`/g, ' ');

/**
 * True when the text reads as Chinese: counted in Chinese characters and English words,
 * of which Chinese has to make up at least 30%; English terms inside Chinese sentences are expected. Formulas are left out
 * first, since a key point can be mostly formula.
 */
export function isWrittenInChinese(text: string): boolean {
  const plain = withoutFormulas(text);
  const han = plain.match(/\p{Script=Han}/gu)?.length ?? 0;
  const words = plain.match(/[A-Za-z][A-Za-z'’-]*/g)?.length ?? 0;
  return han > 0 && han / (han + words) >= 0.3;
}

const MAX_TERMS = 8;

/**
 * The terms of a lecture that a Chinese text has to keep in English, as far as they can be told from the text alone:
 * names written as acronyms (SIFT), in CamelCase (ResNet, DoG) or with digits (GPT-4), used more than once. Most used first.
 */
export function termsOf(material: string): string[] {
  const count = new Map<string, number>();
  for (const [word] of withoutFormulas(material).matchAll(/[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*/g)) {
    const named = /^[A-Z][A-Z0-9]+$/.test(word) || /[a-z][A-Z]/.test(word) || (/\d/.test(word) && word.length > 1);
    if (named) count.set(word, (count.get(word) ?? 0) + 1);
  }
  return [...count].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, MAX_TERMS).map(([word]) => word);
}

/** Those of them that the written text does not have. */
export function lostTerms(material: string, written: string): string[] {
  const text = written.toLowerCase();
  return termsOf(material).filter((term) => !text.includes(term.toLowerCase()));
}

/**
 * What to tell the model when its text is not in the language, or lost most of the terms of the lecture; null when it is
 * as it should be.
 */
export function complaintAbout(language: Language, written: string, material: string): string | null {
  if (language === 'en') return isWrittenInChinese(written) ? 'Your previous answer was not in English. Write all of it in English.' : null;
  const lost = lostTerms(material, written);
  const terms = lost.length * 2 > termsOf(material).length ? `These domain terms must stay in English, as the material writes them: ${lost.join(', ')}.` : '';
  if (!isWrittenInChinese(written)) return ['Your previous answer was not in Chinese. Write it in Chinese and keep only the domain terms in English.', terms].filter(Boolean).join(' ');
  return terms ? `Your previous answer put domain terms into Chinese. ${terms}` : null;
}
