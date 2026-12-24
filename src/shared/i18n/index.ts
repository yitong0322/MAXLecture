// The two languages of MaxLec, 中文 and English, chosen in the settings.
//
// Every text the interface shows is written in Chinese in the code and goes through t(), which gives it in the language
// that is chosen: t('删除') is 删除 in Chinese and "Delete" in English. The English is in the table in ./en, kept under the
// Chinese text itself; a text the table has no English for is shown in Chinese, never left blank (a test fails for it).
// Numbers and names go in as parameters, never pasted into the text: t('{n} 张卡片', { n }) is "3 cards" in English, where
// the table writes "{n} {n|card|cards}".
//
// The web app, the desktop shell and the server share this module and the table; each holds the language it was last
// told (the server keeps the setting, see src/server/settings).
import { EN } from './en';

export type Language = 'zh' | 'en';
export const LANGUAGES: readonly Language[] = ['zh', 'en'];
/** The app was only Chinese before there was a choice. */
export const DEFAULT_LANGUAGE: Language = 'zh';
export const isLanguage = (value: unknown): value is Language => value === 'zh' || value === 'en';
/** Each language in its own words, as it is offered whatever the interface is in. */
export const LANGUAGE_NAMES: Readonly<Record<Language, string>> = { zh: '中文', en: 'English' };

/** `ctx` is no placeholder: it tells two English words apart where Chinese has one (see t). */
export type TextParams = Record<string, string | number> & { ctx?: string };

let current: Language = DEFAULT_LANGUAGE;
const listeners = new Set<(language: Language) => void>();

export const getLanguage = (): Language => current;

export function setLanguage(language: Language): void {
  if (language === current) return;
  current = language;
  for (const listener of [...listeners]) listener(language);
}

/** Calls `listener` whenever the language changes; returns how to stop. */
export function onLanguageChange(listener: (language: Language) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** `{name}` is the value of `name`. `{n|one|other}`: the first word when n is 1, else the second (English plurals). A
 * placeholder it is not given stays as it is. */
function fill(text: string, params: TextParams): string {
  return text.replace(/\{(\w+)(?:\|([^{}|]*)\|([^{}|]*))?\}/g, (whole, name: string, one?: string, other?: string) => {
    if (name === 'ctx' || !(name in params)) return whole;
    const value = params[name]!;
    return one === undefined ? String(value) : Number(value) === 1 ? one : (other ?? '');
  });
}

const english = (zh: string, ctx?: string): string => (ctx && EN[`${zh}|${ctx}`]) || EN[zh] || zh;

/** A text in a given language, whatever the interface is in. */
export function textIn(language: Language, zh: string, params?: TextParams): string {
  const text = language === 'en' ? english(zh, params?.ctx) : zh;
  return params ? fill(text, params) : text;
}

/**
 * A text of the interface in the language that is chosen. `zh`: the text in Chinese, as a plain string literal (the tests
 * read the keys of the table off the calls). `params` fill its {placeholders}. Where English needs two words for one
 * Chinese one, `ctx` names which (追问 is "Question" on a block, "Ask" on its button): t('追问', { ctx: 'act' }) is looked
 * up under "追问|act" first.
 */
export const t = (zh: string, params?: TextParams): string => textIn(current, zh, params);

/** A name the app gives, in both languages: a document named in the other one is still recognised as unnamed. */
export const inEveryLanguage = (zh: string): string[] => [...new Set([zh, english(zh)])];
