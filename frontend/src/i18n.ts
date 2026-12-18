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
  // A key missing from the catalogue (a stale saved value, say) shows as itself rather than blank.
  const text: string = (lang === 'tr' && tr[key]) || en[key] || key;
  return params ? text.replace(/\{(\w+)\}/g, (all, name) => (name in params ? String(params[name]) : all)) : text;
}

export const isMessageKey = (value: string): value is MessageKey => Object.hasOwn(en, value);

/** A label's English, whatever the language: for file headers and the workspace's own messages. */
export const english = (key: MessageKey): string => en[key];

const DAY_KEYS: Record<string, MessageKey> = {
  Monday: 'day.monday', Tuesday: 'day.tuesday', Wednesday: 'day.wednesday', Thursday: 'day.thursday',
  Friday: 'day.friday', Saturday: 'day.saturday', Sunday: 'day.sunday',
  Mon: 'day.mon', Tue: 'day.tue', Wed: 'day.wed', Thu: 'day.thu', Fri: 'day.fri', Sat: 'day.sat', Sun: 'day.sun',
};

/** A day as the workspace stores it (Monday, or MONDAY in a session; Mon for short), in the current language. */
export function tDay(day: string): string {
  const name = day.length > 3 ? day[0] + day.slice(1).toLowerCase() : day;
  if (lang === 'en' || !DAY_KEYS[name]) return day;
  const text = t(DAY_KEYS[name]);
  return day === day.toUpperCase() && day !== name ? text.toLocaleUpperCase('tr') : text;
}

const ROLE_KEYS: Record<string, MessageKey> = {
  Instructor: 'role.instructor',
  'Teaching Assistant': 'role.teachingAssistant',
  'Learning Assistant': 'role.learningAssistant',
  'Lead instructor': 'role.leadInstructor',
};

/** A staff role or class assignment (a StaffRole, or Lead instructor) in the current language. */
export const tRole = (role: string): string => (ROLE_KEYS[role] ? t(ROLE_KEYS[role]) : role);

const AVAILABILITY_KEYS: Record<string, MessageKey> = {
  Available: 'availability.available',
  Preferred: 'availability.preferred',
  Unavailable: 'availability.unavailable',
};

/** A weekly availability value (Available, Preferred or Unavailable) in the current language. */
export const tAvailability = (state: string): string => (AVAILABILITY_KEYS[state] ? t(AVAILABILITY_KEYS[state]) : state);
