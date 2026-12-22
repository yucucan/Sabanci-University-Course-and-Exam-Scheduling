/// <reference types="node" />
// The themes of palette.css: each block is complete, its text is readable, and the menu applies and
// remembers it.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import userEvent from '@testing-library/user-event';
import { within } from '@testing-library/dom';
import { beforeAll, describe, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { THEMES } from './themes.ts';

const css = readFileSync(join(__dirname, '../../palette.css'), 'utf8');

function tokens(theme: string) {
  const block = css.match(new RegExp(`\\[data-theme="${theme}"\\] \\{([^}]*)\\}`))?.[1] ?? '';
  return Object.fromEntries([...block.matchAll(/([\w-]+): ([^;]+);/g)].map((m) => [m[1], m[2]]));
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Text token, then the fills it is written on.
const TEXT: [string, string[]][] = [
  ['--ink', ['--surface', '--card', '--card-subtle', '--turquoise-tint', '--violet-tint', '--amber-tint']],
  ['--navy', ['--card', '--card-subtle']],
  ['--muted', ['--surface', '--card', '--card-subtle', '--turquoise-tint', '--violet-tint']],
  ['--blue', ['--card', '--card-subtle', '--turquoise-tint']],
  ['--on-accent', ['--blue', '--blue-hover']],
  ['--pink', ['--card', '--pink-tint']],
  ['--emerald', ['--card', '--emerald-tint']],
  ['--sidebar-ink', ['--sidebar-bg', '--sidebar-bg-end']],
  ['--sidebar-muted', ['--sidebar-bg', '--sidebar-bg-end']],
  ['--ice', ['--sidebar-bg-end']],
  ['--heat-low-ink', ['--heat-1', '--heat-2']],
  ['--heat-high-ink', ['--heat-3', '--heat-4']],
];

describe.each(THEMES)('theme %s', (theme) => {
  test('sets every token', () => {
    expect(Object.keys(tokens(theme)).length).toBeGreaterThan(30);
    expect(Object.keys(tokens(theme))).toEqual(Object.keys(tokens('light')));
  });

  test('has readable text (WCAG AA, 4.5:1)', () => {
    const colours = tokens(theme);
    const low = TEXT.flatMap(([ink, fills]) =>
      fills.map((fill) => [`${ink} on ${fill}`, contrast(colours[ink], colours[fill])] as const).filter(([, ratio]) => ratio < 4.5),
    );
    // White is written on the banner and the toast.
    for (const fill of ['--hero-1', '--hero-2', '--hero-3', '--toast']) {
      const ratio = contrast('#ffffff', colours[fill]);
      if (ratio < 4.5) low.push([`white on ${fill}`, ratio]);
    }
    expect(low).toEqual([]);
  });
});

// A fixed colour looks right in one theme and wrong in the others. White is allowed as text, on the
// sidebar, the banner and the toast, which are dark in every theme; so are see-through black and white.
test('no stylesheet has a fixed colour outside the themes', () => {
  const root = join(__dirname, '../..');
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('.css') && !f.startsWith('build'));
  expect(files.length).toBeGreaterThan(8);
  const fixed = files.flatMap((file) => {
    const rules = readFileSync(join(root, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\[data-theme="[\w-]+"\] \{[^}]*\}/g, '')
      .replace(/rgba\((?:15, 23, 42|255, 255, 255), [\d.]+\)/g, '')
      .replace(/([\s;{]color:\s*)#ffffff/g, '$1');
    return (rules.match(/:[^;{}]*(?:#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(|\b(?:white|black)\b(?!-))[^;{}]*/gi) ?? []).filter((v) => !v.includes('white-space')).map((v) => file + v);
  });
  expect(fixed).toEqual([]);
});

test('pages ask through the themed dialog, and their stylesheets name parts that exist', () => {
  const src = join(__dirname, '..');
  const files = readdirSync(src, { recursive: true }).map(String);
  const read = (file: string) => readFileSync(join(src, file), 'utf8');
  const code = files.filter((file) => /\.tsx?$/.test(file) && !/\.test\.|(^|[\\/])test[\\/]/.test(file));
  // The browser's own boxes ignore the theme: ask with confirm.ts instead.
  expect(code.filter((file) => /(^|[^.\w])(window\.)?(confirm|alert|prompt)\(/m.test(read(file)))).toEqual([]);
  const markup = code.map(read).join('\n');
  const missing = files.filter((file) => file.endsWith('.css')).flatMap((file) =>
    [...read(file).replace(/\{[^}]*\}/g, '{}').matchAll(/#([\w-]+)/g)].filter(([, id]) => !markup.includes(`id="${id}"`)).map(([id]) => file + ' ' + id));
  expect(missing).toEqual([]);
});

describe('theme menu', () => {
  beforeAll(async () => {
    await boot('small', { 'defterdar-theme': 'coffee' });
  });
  const choice = (name: string) => within(document.getElementById('theme-choices')!).getByRole<HTMLInputElement>('radio', { name, hidden: true });
  const theme = () => document.documentElement.dataset.theme;

  test('starts with the saved theme and offers every theme', () => {
    expect(theme()).toBe('coffee');
    expect(choice('Turkish coffee').checked).toBe(true);
    expect(document.querySelectorAll('#theme-choices input')).toHaveLength(THEMES.length + 1);
  });

  test('applies and remembers a choice', async () => {
    await userEvent.click(choice('İznik'));
    expect(theme()).toBe('iznik');
    expect(localStorage.getItem('defterdar-theme')).toBe('iznik');
    await userEvent.click(choice('Match device'));
    expect(theme()).toBe('light');
    expect(localStorage.getItem('defterdar-theme')).toBe('auto');
  });

  test('prints in the default theme, then goes back', async () => {
    await userEvent.click(choice('Night'));
    window.dispatchEvent(new Event('beforeprint'));
    expect(theme()).toBe('light');
    window.dispatchEvent(new Event('afterprint'));
    expect(theme()).toBe('dark');
  });
});
