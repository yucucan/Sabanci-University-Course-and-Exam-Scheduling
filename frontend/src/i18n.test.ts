import { afterEach, describe, expect, test } from 'vitest';
import { english, getLang, isMessageKey, setLang, t, tAvailability, tDay, tRole, type MessageKey } from './i18n.ts';
import { en } from './i18n/en.ts';
import { tr } from './i18n/tr.ts';

afterEach(() => setLang('en'));

describe('t', () => {
  test('gives the English, or the Turkish where the catalogue has it', () => {
    expect(t('nav.courses')).toBe('Courses');
    setLang('tr');
    expect(t('nav.courses')).toBe('Dersler');
    expect(getLang()).toBe('tr');
    expect(localStorage.getItem('defterdar-lang')).toBe('tr');
  });

  test('falls back to English for a key without Turkish', () => {
    const untranslated = (Object.keys(en) as MessageKey[]).find((key) => !tr[key])!;
    setLang('tr');
    expect(t(untranslated)).toBe(en[untranslated]);
  });

  test('fills {placeholders} and leaves unknown ones', () => {
    expect(t('courses.columnOrder', { column: 'Capacity', order: 'descending' })).toBe('Capacity: descending');
    expect(t('courses.columnOrder', { column: 'Capacity' })).toBe('Capacity: {order}');
  });

  test('shows a missing key as itself rather than blank', () => {
    expect(t('no.suchKey' as MessageKey)).toBe('no.suchKey');
    expect(isMessageKey('no.suchKey')).toBe(false);
    expect(isMessageKey('nav.courses')).toBe(true);
  });

  test('english() ignores the language', () => {
    setLang('tr');
    expect(english('nav.courses')).toBe('Courses');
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

  test('roles and availability, and values outside the lists as they are', () => {
    setLang('tr');
    expect(tAvailability('Unavailable')).toBe('Uygun değil');
    expect(tAvailability('Maybe')).toBe('Maybe');
    expect(tRole('Lead instructor')).toBe(t('role.leadInstructor'));
    expect(tRole('Dean')).toBe('Dean');
  });
});

describe('catalogues', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  test('every key is namespace.name and has English', () => {
    for (const [key, text] of Object.entries(en)) {
      expect(key).toMatch(/^[a-z][A-Za-z0-9]*(\.[a-z0-9][A-Za-z0-9]*)+$/);
      expect(text, key).not.toBe('');
    }
  });

  test('Turkish keeps the English placeholders', () => {
    for (const [key, text] of Object.entries(tr)) {
      expect(text, key).not.toBe('');
      expect(placeholders(text!), key).toEqual(placeholders(en[key as MessageKey]));
    }
  });
});
