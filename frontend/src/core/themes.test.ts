/// <reference types="node" />
// The two themes of site.css: complete, readable, and applied and remembered.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { followTheme, setTheme, theme } from './themes.ts';

const css = readFileSync(join(__dirname, '../site/site.css'), 'utf8');
const BLOCKS = { light: /^:root \{([^}]*)\}/m, dark: /^\[data-theme="dark"\] \{([^}]*)\}/m };
const tokens = (name: keyof typeof BLOCKS) =>
  Object.fromEntries([...(css.match(BLOCKS[name])?.[1] ?? '').matchAll(/(--[\w-]+): ([^;]+);/g)].map((m) => [m[1], m[2]]));

function luminance(short: string) {
  const hex = short.length === 4 ? '#' + [...short.slice(1)].map((c) => c + c).join('') : short;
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

// Text colour, then the fills it is written on.
const TEXT: [string, string[]][] = [
  ['--ink', ['--paper', '--mist', '--amber-bg', '--red-bg', '--f', '--a', '--b', '--l', '--n', '--heat0']],
  ['--grey', ['--paper', '--mist']],
  ['--link', ['--paper', '--mist', '--amber-bg']],
  ['--red', ['--paper', '--red-bg']],
  ['--on-red', ['--red']],
  ['--on-green', ['--heat1', '--green']],
];

describe.each(['light', 'dark'] as const)('theme %s', (name) => {
  test('sets every token', () => {
    expect(Object.keys(tokens(name)).length).toBeGreaterThan(25);
    expect(Object.keys(tokens(name))).toEqual(Object.keys(tokens('light')));
  });
  test('has readable text (WCAG AA, 4.5:1)', () => {
    const colours = tokens(name);
    const low = TEXT.flatMap(([ink, fills]) => fills.map((fill) => [`${ink} on ${fill}`, contrast(colours[ink], colours[fill])] as const).filter(([, ratio]) => ratio < 4.5));
    expect(low).toEqual([]);
  });
});

test('a choice is applied and remembered', () => {
  setTheme('dark');
  expect(theme()).toBe('dark');
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(localStorage.getItem('defterdar-theme')).toBe('dark');
  followTheme();
  setTheme('light');
  expect(document.documentElement.dataset.theme).toBe('light');
});

test('no text is widened, and pages ask through the site’s own dialog', () => {
  expect(css).not.toMatch(/font-stretch|font-variation-settings/);
  const src = join(__dirname, '..');
  const code = readdirSync(src, { recursive: true }).map(String).filter((file) => /\.tsx?$/.test(file) && !/\.test\.|(^|[\\/])test[\\/]/.test(file));
  expect(code.filter((file) => /(^|[^.\w])(window\.)?(confirm|alert|prompt)\(/m.test(readFileSync(join(src, file), 'utf8')))).toEqual([]);
});
