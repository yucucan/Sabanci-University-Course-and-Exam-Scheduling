import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, test } from 'vitest';
import { setLang } from './i18n.ts';
import { en } from './i18n/en.ts';
import catalogue from './i18n/server.tr.json';
import { tLabel, tServer } from './serverText.ts';

afterEach(() => setLang('en'));

const placeholders = (text: string) => [...new Set([...text.matchAll(/\{(\w+)(?::\w+)?\}/g)].map((m) => m[1]))].sort();

describe('tServer', () => {
  test('leaves the English as it is', () => {
    expect(tServer('Refresh the semester before starting a run.')).toBe('Refresh the semester before starting a run.');
    expect(tLabel('weightedCost')).toBe('weightedCost');
  });

  // One message for each way a sentence is put together: whole, with values, with parts that are
  // sentences themselves, with lists and with days.
  test.each([
    ['Refresh the semester before starting a run.', 'Çalıştırma başlatmadan önce dönemi yenileyin.'],
    ['Use 1–900 seconds and a seat margin of 0–100 percent.', '1–900 saniye ve %0–100 koltuk payı kullanın.'],
    ['Undid revision 12', '12. revizyon geri alındı'],
    ['CS 201-A — No eligible room', 'CS 201-A — Uygun derslik yok'],
    ['ValueError: sections row 7: instructor should be a name', 'sections 7. satır: instructor bir ad olmalı'],
    ['Sections: Expected students must be a nonnegative whole number.', 'Şubeler: Beklenen öğrenci negatif olmayan bir tam sayı olmalı.'],
    ['Conflicts with placed: CS 201-A (PLAN_CS), daily max (8h) for Ada Kaya.', 'Yerleşmiş şubelerle çakışıyor: CS 201-A (PLAN_CS), Ada Kaya için günlük üst sınır (8 saat).'],
    ['Ada Kaya is marked Unavailable during MONDAY 08:40–09:30.', 'Ada Kaya PAZARTESİ 08:40–09:30 aralığında Uygun değil olarak işaretli.'],
    ['MONDAY 08:40 09:30 FENS G077', 'PAZARTESİ 08:40 09:30 FENS G077'],
    [
      'CS 201-A (80 students in FENS G077 [60 seats]); CS 204-A (90 students in FENS G077 [60 seats]) (+3 more)',
      'CS 201-A (FENS G077 dersliğinde 80 öğrenci [60 koltuk]); CS 204-A (FENS G077 dersliğinde 90 öğrenci [60 koltuk]) (+3 tane daha)',
    ],
  ])('%s', (english, turkish) => {
    setLang('tr');
    expect(tServer(english)).toBe(turkish);
  });

  test('keeps text it does not know, such as a name or an unforeseen error', () => {
    setLang('tr');
    expect(tServer('KeyError: 37')).toBe('KeyError: 37');
    expect(tServer('Introduction — Part 2')).toBe('Introduction — Part 2');
    expect(tLabel('real_2025_notes')).toBe('real_2025_notes');
  });

  test('gives its own Turkish back unchanged', () => {
    setLang('tr');
    const once = tServer('Choose a semester.');
    expect(tServer(once)).toBe(once);
  });
});

describe('the server catalogue', () => {
  test('Turkish uses the English placeholders', () => {
    for (const part of Object.values(catalogue) as Record<string, string>[])
      for (const [english, turkish] of Object.entries(part)) {
        expect(turkish, english).not.toBe('');
        expect(placeholders(turkish).filter((name) => !placeholders(english).includes(name)), english).toEqual([]);
      }
  });

  // The Python messages have the same check in prototype/test_translations.py.
  const known = [...Object.values(en), ...Object.keys(catalogue.messages)].join('\n');
  const source = (file: string) => readFileSync(fileURLToPath(new URL('../../' + file, import.meta.url)), 'utf8');
  test.each([
    ['server/planner.ts', /new Problem\(([\s\S]*?)\);/g],
    ['server/planner-auth.ts', /new Problem\(([\s\S]*?)\);/g],
    ['server/workspace-state.ts', /(?:new Problem|throw Error)\(([\s\S]*?)\);/g],
    ['scripts/worker.ts', /(?:Error\(|error=|const error = )([\s\S]*?);/g],
    ['server/app-gate.ts', /JSON\.stringify\(\{ error: (.*?) \}\)/g],
    ['frontend/workspace-schema.js', /(?:return|throw new Error\()\s*(['`][A-Z$][\s\S]*?);/g],
  ])('has every message of %s', (file, pattern) => {
    const missing: string[] = [];
    let seen = 0;
    for (const [, args] of source(file).matchAll(pattern))
      for (const literal of args.matchAll(/'((?:[^'\\]|\\.)*)'|`([^`]*)`/g))
        for (const chunk of (literal[1] ?? literal[2]).split(/\$\{[^}]*\}/)) {
          const words = chunk.trim();
          if (!/[A-Za-z]{2,} [A-Za-z]{2,}/.test(words) || /^(UPDATE|SELECT)/.test(words)) continue;
          seen++;
          if (!known.includes(words)) missing.push(words);
        }
    expect(seen).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });

  test('has every field and table name of the workspace checks', () => {
    const schema = createRequire(import.meta.url)('../workspace-schema.js') as {
      SCHEMAS: Record<string, { label: string }[]>;
      TITLES: Record<string, string>;
    };
    setLang('tr');
    const missing = [
      ...Object.values(schema.SCHEMAS).flat().map((spec) => spec.label).filter((label) => tServer(`${label} is required.`).startsWith(label + ' ')),
      ...Object.values(schema.TITLES).filter((title) => tServer(`${title}: Enter a valid exam date.`).endsWith('Enter a valid exam date.')),
    ];
    expect(missing).toEqual([]);
  });
});
