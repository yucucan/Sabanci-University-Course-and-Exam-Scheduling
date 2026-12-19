// Validation, import and room-check messages follow the language, with the English unchanged.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { setLang } from '../i18n.ts';

let core: { validate: typeof import('./app.ts').validate; validateImport: typeof import('./workspace.ts').validateImport };
beforeAll(async () => {
  await boot('small');
  const app = await import('./app.ts');
  const workspace = await import('./workspace.ts');
  core = { validate: app.validate, validateImport: workspace.validateImport };
});
afterEach(() => setLang('en'));

const backwards = { day: 'Monday', start: '11:40', end: '10:30' };
const importError = (input: unknown) => {
  try {
    core.validateImport(input);
  } catch (error) {
    return (error as Error).message;
  }
  return '';
};

describe('messages', () => {
  test('English is word for word what it was', () => {
    expect(core.validate(backwards, 'timeStructure')).toBe('End time must be later than start time.');
    expect(core.validate({ day: '', start: '10:40', end: '11:30' }, 'timeStructure')).toBe('Day is required.');
    expect(importError([])).toBe('Expected a JSON workspace object.');
  });

  test('Turkish comes from the same keys, with field names translated inside the sentence', () => {
    setLang('tr');
    expect(core.validate(backwards, 'timeStructure')).toBe('Bitiş saati başlangıç saatinden sonra olmalı.');
    expect(core.validate({ day: '', start: '10:40', end: '11:30' }, 'timeStructure')).toBe('Gün gerekli.');
    expect(importError([])).toBe('Bir JSON çalışma alanı nesnesi bekleniyordu.');
  });
});
