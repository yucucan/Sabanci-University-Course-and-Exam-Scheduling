// The whole app in its starting workspace: every route draws a page, and the EN/TR switch.
import { beforeAll, describe, expect, test } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { boot } from './test/boot.ts';
import { en } from './i18n/en.ts';

let app: Awaited<ReturnType<typeof boot>>;
beforeAll(async () => {
  app = await boot();
});

const ROUTES = [
  'dashboard', 'general', 'instructors', 'instructors/occupancy', 'classrooms', 'courses', 'rules', 'issues',
  'planning', 'planning/session', 'planning/counterfactual', 'help', 'timetable', 'occupancy', 'occupancy/room/DEMO-101',
  'instructors/schedule/demo.staff.1%40example.com', 'exams', 'exam-allocation', 'feedback',
  'courses/edit/0', 'classrooms/edit/0', 'instructors/edit/0', 'login',
];

// A label key (src/i18n/en.ts) that reached the page as text instead of through t().
const keys = new Set(Object.keys(en));
function leakedKeys() {
  const attributes = [...document.querySelectorAll('[aria-label],[title],[placeholder]')].flatMap((el) =>
    ['aria-label', 'title', 'placeholder'].map((name) => el.getAttribute(name) || ''),
  );
  const words = [document.body.textContent || '', ...attributes].flatMap((text) => text.match(/\b[a-z]+\.[a-z][A-Za-z0-9]*\b/g) || []);
  return [...new Set(words.filter((word) => keys.has(word)))];
}
const heading = () => screen.getByRole('heading', { level: 1 }).textContent;

describe('routes', () => {
  test.each(ROUTES)('#%s draws a titled page in the product’s words', (hash) => {
    app.route(hash);
    expect(within(app.main).getByRole('heading', { level: 1 })).toBeTruthy();
    expect(document.title.startsWith('Defterdar')).toBe(true);
    expect(app.main.textContent).not.toContain('Kitai');
    // No prototype wording; Allocate rooms and times describes its "proposed placements" on purpose.
    if (hash !== 'exam-allocation')
      expect(document.title + ' ' + document.body.textContent).not.toMatch(
        /\b(?:draft|proposal|proposed|prototype)\b|About these examples|Load presentation example/i,
      );
    expect(leakedKeys()).toEqual([]);
  });

  test('an unknown route says so', () => {
    app.route('nowhere');
    expect(heading()).toBe('Page not found');
    expect(document.title).toBe('Defterdar · Page not found');
  });
});

describe('language', () => {
  test('TR redraws the sidebar, header and every page by key, and is remembered; EN goes back', async () => {
    const user = userEvent.setup();
    const sidebarCourses = () => document.querySelector('[data-i18n="nav.courses"]')!.textContent;
    await user.click(within(document.getElementById('lang-toggle')!).getByRole('button', { name: 'TR' }));
    expect(localStorage.getItem('defterdar-lang')).toBe('tr');
    expect(document.documentElement.lang).toBe('tr');
    expect(sidebarCourses()).toBe('Dersler');
    expect(document.getElementById('theme-toggle')!.textContent).toBe('Tema ▾');

    app.route('courses');
    expect(heading()).toBe('Dersler');
    app.route('occupancy');
    expect(heading()).toBe('Derslik doluluğu');
    expect(app.main.textContent).toMatch(/Pazartesi|Pzt/);
    for (const hash of ROUTES) {
      app.route(hash);
      expect(leakedKeys(), 'tr ' + hash).toEqual([]);
    }

    app.route('occupancy');
    await user.click(within(document.getElementById('lang-toggle')!).getByRole('button', { name: 'EN' }));
    expect(sidebarCourses()).toBe('Courses');
    expect(heading()).toBe('Room occupancy');
    expect(app.main.textContent).not.toMatch(/Pazartesi|Pzt/);
  });
});
