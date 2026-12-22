import { afterEach, describe, expect, test } from 'vitest';
import { english, getLang, isMessageKey, setLang, t, tDay, tRole, type MessageKey } from './i18n.ts';
import { en } from './i18n/en.ts';
import { tr } from './i18n/tr.ts';
import { site } from './i18n/site.tr.ts';
import { N, nameText, percent, T, withEnding } from './site/text.ts';

afterEach(() => setLang('en'));

describe('t', () => {
  test('gives the English, or the Turkish where the catalogue has it', () => {
    expect(t('app.courses')).toBe('Courses');
    setLang('tr');
    expect(t('app.courses')).toBe('Dersler');
    expect(getLang()).toBe('tr');
  });

  test('fills {placeholders} and leaves unknown ones', () => {
    expect(t('timetable.roomSet', { session: 'CS 201', room: 'R1' })).toBe('CS 201 is now in R1.');
    expect(t('timetable.roomSet', { room: 'R1' })).toBe('{session} is now in R1.');
  });

  test('shows a missing key as itself rather than blank', () => {
    expect(t('no.suchKey' as MessageKey)).toBe('no.suchKey');
    expect(isMessageKey('no.suchKey')).toBe(false);
    expect(isMessageKey('app.courses')).toBe(true);
  });

  test('english() ignores the language', () => {
    setLang('tr');
    expect(english('app.courses')).toBe('Courses');
  });
});

describe('stored values', () => {
  test('days keep their form: full, upper case or short', () => {
    expect(tDay('MONDAY')).toBe('MONDAY');
    setLang('tr');
    expect(tDay('Monday')).toBe('Pazartesi');
    expect(tDay('MONDAY')).toBe('PAZARTESİ');
    expect(tDay('Mon')).toBe('Pzt');
    expect(tDay('Someday')).toBe('Someday');
  });

  test('roles, and values outside the lists as they are', () => {
    setLang('tr');
    expect(tRole('Lead instructor')).toBe(t('role.leadInstructor'));
    expect(tRole('Dean')).toBe('Dean');
  });
});

describe('the pages in Turkish', () => {
  test('counts, percentages and names', () => {
    setLang('tr');
    expect(N(1, '{n} course', '{n} courses')).toBe('1 ders');
    expect(N(1006, '{n} course', '{n} courses')).toBe('1.006 ders');
    expect(percent(67)).toBe('%67');
    expect(nameText('Management')).toBe('Yönetim Bilimleri');
    expect(nameText('Tuğba Şenol')).toBe('Tuğba Şenol');
    setLang('en');
    expect([N(1, '{n} course', '{n} courses'), percent(67), nameText('Management')]).toEqual(['1 course', '67%', 'Management']);
  });
  test('case endings follow how the value is read', () => {
    const at = { 'Cuma 14:40': '’ta', 'Salı 09:30': '’da', 'Salı 14:00': '’te', 'Cuma 08:05': '’te', 'FASS 1089K': '’de' };
    for (const [value, ending] of Object.entries(at)) expect(withEnding(value, 'de')).toBe(value + ending);
    const to = { 'FASS 1011': '’e', 'FMAN G052': '’ye', 'UC G030': '’a', 'FENS 1096': '’ya', 'FENS 2019': '’a', 'X 100': '’e', 'Pazartesi 10:40': '’a',
      'FASS G062B': '’ye', 'FASS 1089 (A)': '’ya', SGM: '’ye', UC: '’ye', FASS: '’a', 'Art and Research Center': '’e', Sinema: '’ya' };
    for (const [value, ending] of Object.entries(to)) expect(withEnding(value, 'e')).toBe(value + ending);
    setLang('tr');
    expect(T('Move to {place}', { place: 'Pazartesi 10:40, FASS 1011' })).toBe('Pazartesi 10:40, FASS 1011’e taşı');
  });
});

describe('catalogues', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)(?:'\w+)?\}/g)].map((m) => m[1]).sort();

  test('every key is namespace.name and has English', () => {
    for (const [key, text] of Object.entries(en)) {
      expect(key).toMatch(/^[a-z][A-Za-z0-9]*(\.[a-z0-9][A-Za-z0-9]*)+$/);
      expect(text, key).not.toBe('');
    }
  });

  test('the Turkish of the pages keeps the English placeholders', () => {
    for (const [english, turkish] of Object.entries(site)) expect(placeholders(turkish), english).toEqual(placeholders(english));
  });

  test('Turkish keeps the English placeholders', () => {
    for (const [key, text] of Object.entries(tr)) {
      expect(text, key).not.toBe('');
      expect(placeholders(text!), key).toEqual(placeholders(en[key as MessageKey]));
    }
  });
});
