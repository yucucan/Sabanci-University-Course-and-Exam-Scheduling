// The texts that the server and the solvers write (errors, run reports), in the current language.
// They are written and stored in English, so a run made earlier, or by a planner who reads the other
// language, reads correctly too. src/i18n/server.tr.json has the Turkish: `messages` are whole texts, `items` are
// the entries of a list inside a text, and `labels` are the names of columns and measures.
//
// A {name} in the English stands for a value, which the Turkish repeats. A kind after it says what
// the value is, when it is not a name or a number to keep as it is:
//   {x:text}  another text of the catalogue      {x:must}   the same, and only if it has Turkish
//   {x:list}  items joined by ", "               {x:label}  a name in `labels`, and only if it is there
//   {x:days}  a time with an English day         {x:field}  a record field   {x:table}  a table's title
import { getLang, isMessageKey, tDay, tOption, type MessageKey } from './i18n.ts';
import { en } from './i18n/en.ts';
import { tr } from './i18n/tr.ts';
import catalogue from './i18n/server.tr.json';

type Texts = Record<string, string>;
const labels: Texts = catalogue.labels;

interface Pattern {
  regex: RegExp;
  turkish: string;
  kinds: Record<string, string>;
  /** The longest fixed piece of the English, for skipping most texts without the regex. */
  piece: string;
  fixed: number;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function pattern(english: string, turkish: string): Pattern {
  const kinds: Record<string, string> = {};
  const pieces = english.split(/\{(\w+(?::\w+)?)\}/);
  let source = '';
  pieces.forEach((piece, i) => {
    if (i % 2 === 0) source += escape(piece);
    else {
      const [name, kind = ''] = piece.split(':');
      // A field has no colon: "Sections: Expected students …" is a table's problem.
      source += name in kinds ? `\\k<${name}>` : `(?<${name}>${kind === 'field' ? '[^:]' : '.'}+?)`;
      kinds[name] ??= kind;
    }
  });
  const literals = pieces.filter((_, i) => i % 2 === 0);
  return {
    regex: new RegExp('^' + source + '$', 's'),
    turkish,
    kinds,
    piece: literals.reduce((a, b) => (b.length > a.length ? b : a)),
    fixed: literals.join('').length,
  };
}

/** Whole texts by their English, and the ones with values, the most specific first. */
function compile(texts: Texts) {
  const whole = new Map<string, string>();
  const patterns: Pattern[] = [];
  for (const [english, turkish] of Object.entries(texts))
    if (english.includes('{')) patterns.push(pattern(english, turkish));
    else whole.set(english, turkish);
  return { whole, patterns: patterns.sort((a, b) => b.fixed - a.fixed) };
}

// The server checks records with the browser's rules (frontend/workspace-schema.js), whose messages
// the page's own catalogue has.
const CHECKS: [MessageKey, string][] = [
  ['notice.chooseExistingNoDuplicates', 'Choose existing {field:field} without duplicates.'],
  ['notice.mustBeNonnegativeNumber', '{field:field} must be a nonnegative number.'],
  ['notice.mustBeNonnegativeWhole', '{field:field} must be a nonnegative whole number.'],
  ['notice.isRequired', '{field:field} is required.'],
  ['notice.chooseAnExisting', 'Choose an existing {field:field}.'],
  ['notice.mustBeValidTime', '{field:field} must be a valid time.'],
  ['notice.missingTable', 'Missing {table} table.'],
  ['notice.invalidRecord', 'Invalid {table} record.'],
  ['notice.invalidField', 'Invalid {table}: {field:field}.'],
  ['notice.duplicateRecord', 'Duplicate {table}: {id}'],
  ['notice.invalidCourseTable', 'Invalid course {table}.'],
  ['notice.tableProblem', '{table:table}: {problem:must}'],
];
const pageTexts: Texts = {};
const fieldNames = new Map<string, string>();
for (const [key, english] of Object.entries(en)) {
  const turkish = isMessageKey(key) && tr[key];
  if (!turkish || english.includes('{')) continue;
  if (key.startsWith('notice.')) pageTexts[english] ??= turkish;
  const name = english.toLowerCase();
  // A field's own label wins over the same words elsewhere on the page.
  if (key.startsWith('field.') || !fieldNames.has(name)) fieldNames.set(name, turkish);
}
for (const [key, english] of CHECKS) pageTexts[english] = tr[key] ?? en[key];

const messages = compile({ ...pageTexts, ...(catalogue.messages as Texts) });
const items = compile(catalogue.items);

const DAY = /\b(?:MON|TUES|WEDNES|THURS|FRI|SATUR|SUN)DAY\b/g;
const days = (text: string) => text.replace(DAY, tDay);
const MORE = / \(\+(\d+) more\)$/;

function value(text: string, kind: string): string | null {
  switch (kind) {
    case 'text':
      return translate(text) ?? text;
    case 'must':
      return translate(text);
    case 'list':
      return list(text, ', ');
    case 'days':
      return days(text);
    case 'label':
      return labels[text] ?? null;
    case 'field':
      return fieldName(text) ?? text;
    case 'table':
      return fieldName(text);
    default:
      return text;
  }
}

function fieldName(text: string): string | null {
  const turkish = fieldNames.get(text.toLowerCase());
  if (!turkish) return null;
  // "Choose an existing campus." names the field in lower case.
  return text === text.toLowerCase() ? turkish.toLocaleLowerCase('tr') : turkish;
}

/** A list's entries, each in Turkish, with its "(+3 more)". */
function list(text: string, separator: string): string {
  const more = MORE.exec(text);
  const entries = (more ? text.slice(0, more.index) : text).split(separator);
  return entries.map((entry) => find(entry, items) ?? days(entry)).join(separator) + (more ? ` (+${more[1]} tane daha)` : '');
}

function find(text: string, { whole, patterns }: ReturnType<typeof compile>): string | null {
  const exact = whole.get(text);
  if (exact) return exact;
  for (const { regex, turkish, kinds, piece } of patterns) {
    if (!text.includes(piece)) continue;
    const groups = regex.exec(text)?.groups;
    if (!groups) continue;
    const values = Object.entries(groups).map(([name, part]) => [name, value(part, kinds[name])] as const);
    if (values.some(([, part]) => part === null)) continue;
    const filled = Object.fromEntries(values);
    return turkish.replace(/\{(\w+)\}/g, (all, name) => filled[name] ?? all);
  }
  return null;
}

function translate(text: string): string | null {
  const found = find(text, messages);
  if (found) return found;
  const option = tOption(text);
  if (option !== text) return option;
  // A list of examples, or a placement such as "MONDAY 08:40 09:30 FENS G077".
  const listed = text.includes('; ') || MORE.test(text) ? list(text, '; ') : (find(text, items) ?? days(text));
  return listed === text ? null : listed;
}

const seen = new Map<string, string>();

/** A text of the server or a solver in the current language; one without Turkish stays as it is. */
export function tServer(text: string): string {
  if (getLang() === 'en' || !text) return text;
  let turkish = seen.get(text);
  if (turkish === undefined) {
    turkish = translate(text) ?? text;
    // A report has a few thousand texts at most; start again rather than grow with every run.
    if (seen.size > 20000) seen.clear();
    seen.set(text, turkish);
  }
  return turkish;
}

/** Why a run or an import failed: the solver names the kind of error in front, which says nothing to a planner. */
export const tFailure = (error: unknown): string => tServer(String(error || '').replace(/^\w*Error: /, ''));

/** A report's column, measure, status or role (weightedCost, ready) in the current language. */
export const tLabel = (name: string): string => (getLang() === 'en' ? name : (labels[name] ?? name));

/** A weight's name; the Turkish keeps the key too, which the weight overrides are written with. */
export const tWeight = (key: string): string => (getLang() === 'en' || !labels[key] ? key : `${labels[key]} (${key})`);
