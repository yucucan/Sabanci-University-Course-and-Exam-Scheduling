// The guide, the sign-in page and Page not found.
import { beforeAll, expect, test } from 'vitest';
import { screen } from '@testing-library/react';
import { boot } from '../test/boot.ts';

let app: Awaited<ReturnType<typeof boot>>;
beforeAll(async () => {
  app = await boot();
});

test('the guide explains each part of the app and links to it', () => {
  app.route('help');
  expect(app.main.querySelectorAll('.guide-function')).toHaveLength(10);
  expect(screen.getByRole('link', { name: 'Open courses (spreadsheet #2) →' }).getAttribute('href')).toBe('#courses');
  expect(app.main.querySelector('.guide-function:nth-child(4)')!.textContent).toMatch(/On\/Off switch/);
  expect(app.main.textContent).not.toContain('Customize the files');
  expect(app.main.textContent).toContain('Filters');
  expect(app.main.textContent).toContain('Undo');
  expect(document.title).toBe('Defterdar · Defterdar guide');
  expect([...document.querySelectorAll('nav a span')].slice(0, 2).map((el) => el.textContent)).toEqual(['Overview', 'General']);
});

test('sign-in hides the sidebar; other pages show it', () => {
  app.route('login');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Welcome to Defterdar');
  expect(document.querySelector<HTMLElement>('#sidebar')!.hidden).toBe(true);
  app.route('help');
  expect(document.querySelector<HTMLElement>('#sidebar')!.hidden).toBe(false);
});

test('an unknown route shows Page not found', () => {
  app.route('no-such-page');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Page not found');
  expect(document.title).toBe('Defterdar · Page not found');
});
