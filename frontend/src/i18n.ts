// The app's language and its labels. Every label has a key in the English catalogue
// (src/i18n/en.ts), and the Turkish catalogue (src/i18n/tr.ts) gives the text it has; anything it
// lacks is shown in English. Pages call t('key') while they draw, so a language change redraws
// them (render(), from the EN/TR switch in src/core/ui-enhancements.ts).
import { en, type MessageKey } from './i18n/en.ts';
import { tr } from './i18n/tr.ts';

export type { MessageKey };
export type Lang = 'en' | 'tr';

const LANG_KEY = 'defterdar-lang';
let lang: Lang = 'en';
try {
  const saved = localStorage.getItem(LANG_KEY);
  if (saved === 'en' || saved === 'tr') lang = saved;
} catch (_) {}

export const getLang = (): Lang => lang;

/** Shows the app in this language from the next render() on, and remembers it in this browser. */
export function setLang(next: Lang) {
  lang = next;
  try { localStorage.setItem(LANG_KEY, next); } catch (_) {}
}

/** The label for key in the current language; {name} in it is replaced by params.name. */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const text = (lang === 'tr' && tr[key]) || en[key];
  return params ? text.replace(/\{(\w+)\}/g, (all, name) => (name in params ? String(params[name]) : all)) : text;
}

export const isMessageKey = (value: string): value is MessageKey => Object.hasOwn(en, value);

// The English labels by their text, for tText.
let byText: Map<string, MessageKey> | undefined;

/**
 * Text a workspace model or a component's caller hands over in English (a day, a room state, a
 * column title), shown in the current language when the catalogue has it. The models still give
 * labels as English text; once they give keys, these calls become t().
 */
export function tText(text: string): string {
  if (lang === 'en' || !text) return text;
  byText ??= new Map(Object.entries(en).map(([key, value]) => [value as string, key as MessageKey]));
  const key = byText.get(text);
  return key ? t(key) : text;
}
