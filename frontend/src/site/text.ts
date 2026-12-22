// The pages' texts, written in English where they are used. src/i18n/site.tr.ts has the Turkish.
import { getLang, num } from '../i18n.ts';
import { site, type SiteText } from '../i18n/site.tr.ts';

type Values = Record<string, string | number>;

const DIGITS = ['sıfır', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz'];
const TENS = ['', 'on', 'yirmi', 'otuz', 'kırk', 'elli', 'altmış', 'yetmiş', 'seksen', 'doksan'];
/** The last word of a value as it is read aloud: "kırk" of 14:40, "bir" of FASS 1011, "be" of G062B, "me" of SGM. */
function lastWord(text: string): string {
  const value = text.replace(/[^\p{L}\d]+$/u, '');
  // Letters that are not a word are read one by one: a letter alone or after a number, two capitals, capitals without a vowel.
  const [, before, letters] = /(\d?)(\p{L}+)$/u.exec(value) || [];
  if (letters && (before || letters.length === 1 || /^\p{Lu}{2}$/u.test(letters) || /^[^\p{Ll}AEIİOÖUÜ]+$/u.test(letters))) {
    const last = letters.slice(-1).toLocaleLowerCase('tr');
    return /[aeıioöuü]/.test(last) ? last : last + 'e';
  }
  const number = /(\d+)$/.exec(value.replace(/:00$/, ''))?.[1];
  if (!number) return value.toLocaleLowerCase('tr');
  const n = Number(number);
  return n % 10 || !n ? DIGITS[n % 10] : n % 100 ? TENS[(n % 100) / 10] : n % 1000 ? 'yüz' : 'bin';
}
/** A value with its case ending, 'de (at, in) or 'e (to): 14:40'ta, FASS 1011'e. */
export function withEnding(value: string, ending: string): string {
  const word = lastWord(value), vowel = /[aeıioöuü](?=[^aeıioöuü]*$)/.exec(word)?.[0] || 'e';
  const a = 'aıou'.includes(vowel) ? 'a' : 'e';
  return value + '’' + (ending === 'de' ? (/[fstkçşhp]$/.test(word) ? 't' : 'd') + a : (/[aeıioöuü]$/.test(word) ? 'y' : '') + a);
}
const fill = (s: string, p?: Values) =>
  p ? s.replace(/\{(\w+)(?:'(\w+))?\}/g, (all, name, ending) => (!(name in p) ? all : ending ? withEnding(String(p[name]), ending) : String(p[name]))) : s;
const turkish = () => getLang() === 'tr';

export const T = (s: SiteText, p?: Values): string => fill(turkish() ? site[s] : s, p);
/** A name from the data: a faculty, a department or a program that has a Turkish name here, or the name itself. */
export const nameText = (s: string): string => (turkish() && Object.hasOwn(site, s) ? site[s as SiteText] : s);
/** A count. The Turkish has one form, under the plural: "1 ders", "3 ders". */
export const N = (n: number, one: string, many: SiteText, p?: Values): string => fill(n === 1 && !turkish() ? one : T(many), { n: num(n), ...p });
export const percent = (n: number | string): string => (turkish() ? '%' + n : n + '%');
export const capital = (s: string): string => s.charAt(0).toLocaleUpperCase(getLang()) + s.slice(1);
