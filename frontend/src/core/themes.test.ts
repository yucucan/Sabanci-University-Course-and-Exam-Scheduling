/// <reference types="node" />
// The themes of site.css: complete, readable, and applied and remembered.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { followTheme, setTheme, theme, THEMES } from './themes.ts';

const css = readFileSync(join(__dirname, '../site/site.css'), 'utf8');
const block = (name: string) => css.match(new RegExp(`^${name === 'light' ? ':root, ' : ''}\\[data-theme="${name}"\\] \\{([^}]*)\\}`, 'm'))?.[1] ?? '';
const tokens = (name: string) => Object.fromEntries([...block(name).matchAll(/(--[\w-]+): ([^;]+);/g)].map((m) => [m[1], m[2]]));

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
  ['--ink', ['--free']],
  ['--red', ['--mist']],
];
// Marks without text: the edge of a field, a switch, the chosen thing, the small weeks, what a bar shows.
const MARKS: [string, string[]][] = [
  ['--off', ['--paper']], ['--knob', ['--off', '--green']], ['--green', ['--paper']], ['--link', ['--line']], ['--red', ['--line']], ['--saf', ['--paper']],
  ...['--f2', '--a2', '--b2', '--l2', '--n2'].map((mark): [string, string[]] => [mark, ['--mist']]),
];
const LEAST = { '--saf': 1.7, '--f2': 2.5, '--a2': 2.4, '--b2': 2.5, '--l2': 2.5, '--n2': 2.4 } as Record<string, number>;
const mixed = (a: string, b: string, share: number) => {
  const part = (hex: string, i: number) => parseInt((hex.length === 4 ? '#' + [...hex.slice(1)].map((c) => c + c).join('') : hex).slice(i, i + 2), 16);
  return '#' + [1, 3, 5].map((i) => Math.round(part(a, i) * share + part(b, i) * (1 - share)).toString(16).padStart(2, '0')).join('');
};

describe.each(THEMES)('theme %s', (name) => {
  test('sets every token', () => {
    expect(Object.keys(tokens(name)).length).toBeGreaterThan(25);
    expect(Object.keys(tokens(name))).toEqual(Object.keys(tokens('light')));
  });
  test('has readable text (WCAG AA, 4.5:1)', () => {
    const colours = tokens(name);
    const low = TEXT.flatMap(([ink, fills]) => fills.map((fill) => [`${ink} on ${fill}`, contrast(colours[ink], colours[fill])] as const).filter(([, ratio]) => ratio < 4.5));
    expect(low).toEqual([]);
  });
  test('has marks that can be told apart', () => {
    const colours = tokens(name);
    expect(MARKS.flatMap(([mark, fills]) => fills.map((fill) => [`${mark} on ${fill}`, contrast(colours[mark], colours[fill])] as const).filter(([, ratio]) => ratio < (LEAST[mark] ?? 3)))).toEqual([]);
  });
  test('has readable numbers on every shade of a filled week (week.tsx, heat)', () => {
    const c = tokens(name);
    for (const share of [0, 0.25, 0.5]) expect(contrast(c['--ink'], mixed(c['--heat1'], c['--heat0'], share))).toBeGreaterThan(4.5);
    for (const share of [0.73, 1]) expect(contrast(c['--on-green'], mixed(c['--heat1'], c['--heat0'], share))).toBeGreaterThan(4.5);
  });
});

test('colours are written in the themes only, so that every part of the site follows them', () => {
  const rest = css.slice(css.indexOf('* { box-sizing')).replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((line) => !line.startsWith('.plate'));
  expect(rest.filter((line) => /#[0-9a-f]{3,8}\b(?=[;, )])|rgba?\(/i.test(line))).toEqual([]);
  const src = join(__dirname, '..');
  const files = readdirSync(src, { recursive: true }).map(String).filter((f) => /\.tsx$/.test(f) && !/\.test\./.test(f));
  expect(files.filter((f) => /(?:color|background|fill|stroke)\w*: ?'(?:#|rgb)/.test(readFileSync(join(src, f), 'utf8')))).toEqual([]);
});

test('a choice is applied and remembered', () => {
  setTheme('dark');
  expect(theme()).toBe('dark');
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(localStorage.getItem('defterdar-theme')).toBe('dark');
  followTheme();
  // Chosen in another window of the site: this one follows.
  localStorage.setItem('defterdar-theme', 'iznik');
  window.dispatchEvent(new StorageEvent('storage', { key: 'defterdar-theme', newValue: 'iznik' }));
  expect(document.documentElement.dataset.theme).toBe('iznik');
  // On paper every theme is the light one.
  window.dispatchEvent(new Event('beforeprint'));
  expect(document.documentElement.dataset.theme).toBe('light');
  window.dispatchEvent(new Event('afterprint'));
  expect(document.documentElement.dataset.theme).toBe('iznik');
  setTheme('light');
  expect(document.documentElement.dataset.theme).toBe('light');
});

test('the page has the saved theme before it is drawn, and light for a name it does not know', () => {
  const script = readFileSync(join(__dirname, '../../index.html'), 'utf8').match(/<script>([^<]*defterdar-theme[^<]*)<\/script>/)![1];
  for (const name of [...THEMES, 'a theme that was taken out']) {
    localStorage.setItem('defterdar-theme', name);
    (0, eval)(script);
    expect(document.documentElement.dataset.theme).toBe((THEMES as readonly string[]).includes(name) ? name : 'light');
    expect(theme()).toBe((THEMES as readonly string[]).includes(name) ? name : 'light');
  }
});

test('no text is widened, and pages ask through the site’s own dialog', () => {
  expect(css).not.toMatch(/font-stretch|font-variation-settings/);
  const src = join(__dirname, '..');
  const code = readdirSync(src, { recursive: true }).map(String).filter((file) => /\.tsx?$/.test(file) && !/\.test\.|(^|[\\/])test[\\/]/.test(file));
  expect(code.filter((file) => /(^|[^.\w])(window\.)?(confirm|alert|prompt)\(/m.test(readFileSync(join(src, file), 'utf8')))).toEqual([]);
});
