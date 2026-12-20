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
  return fill((lang === 'tr' && tr[key]) || en[key] || key, params);
}

const fill = (text: string, params?: Record<string, string | number>): string =>
  params ? text.replace(/\{(\w+)\}/g, (all, name) => (name in params ? String(params[name]) : all)) : text;

/** A count written the way the current language writes numbers (1,006 or 1.006). */
export const num = (value: number): string => value.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en');

export const isMessageKey = (value: string): value is MessageKey => Object.hasOwn(en, value);

/** A label's English, whatever the language: for file headers and the workspace's own messages. */
export const english = (key: MessageKey, params?: Record<string, string | number>): string => fill(en[key], params);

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

const OPTION_KEYS: Record<string, MessageKey> = {
  'Not specified': 'field.optNotSpecified', Planned: 'field.optPlanned', Open: 'field.optOpen', Closed: 'field.optClosed',
  Required: 'field.optRequired', 'Not required': 'field.optNotRequired',
  'Pending review': 'field.optPendingReview', 'Revision requested': 'field.optRevisionRequested', Reviewed: 'field.optReviewed',
  'All-Pairs': 'field.optAllPairs', 'All-Pairs (default)': 'field.optAllPairsDefault',
  'Multi-Section Choice': 'field.optMultiSectionChoice', 'Lectures Only': 'field.optLecturesOnly', 'Soft (Weighted)': 'field.optSoftWeighted',
  'Same Time': 'field.optSameTime', 'Different Time': 'field.optDifferentTime', 'Same Day': 'field.optSameDay', 'Different Day': 'field.optDifferentDay',
  Lab: 'common.lab', Section: 'field.optSection', Recitation: 'field.optRecitation', Weekly: 'field.optWeekly', Biweekly: 'field.optBiweekly',
  Midterm: 'field.optMidterm', Final: 'field.optFinal', 'Check Conflicts': 'field.optCheckConflicts', 'Coordinator Only': 'field.optCoordinatorOnly', 'Team-Taught Pool': 'field.optTeamTaughtPool',
  Hard: 'common.hard', Soft: 'common.soft', On: 'common.on', Off: 'common.off',
};

/**
 * A fixed choice the workspace stores in English (an open status, a rule type, an exam type, a staff
 * role, a day…) in the current language. Anything else, such as a room code or a name, is returned as is.
 */
export const tOption = (value: string): string =>
  OPTION_KEYS[value] ? t(OPTION_KEYS[value]) : ROLE_KEYS[value] ? t(ROLE_KEYS[value]) : DAY_KEYS[value] || /^[A-Z]+DAY$/.test(value) ? tDay(value) : value;

/** A weekly availability value (Available, Preferred or Unavailable) in the current language. */
export const tAvailability = (state: string): string => (AVAILABILITY_KEYS[state] ? t(AVAILABILITY_KEYS[state]) : state);
