import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright-core';
import { en } from '../../frontend/src/i18n/en';
import { site as pageTexts } from '../../frontend/src/i18n/site.tr';
import { tr } from '../../frontend/src/i18n/tr';
import { fallTerm, openTerm, type TestSite } from './site';

// Everything the site can show, for checks that go over all of it.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

/** The large term with something in every part: conflicts, classes without a place, a locked class, exams with a
 *  place and without one, and rules of each kind. */
export function busyTerm(): Any {
  const state = fallTerm();
  const all = state.courses.flatMap((c: Any) => [...c.sections, ...c.labs]);
  for (const s of all.slice(5, 11)) Object.assign(s, { day: '', start: '', end: '', classroom: '', additionalMeetings: [] });
  const first = all.find((s: Any) => s.classroom === state.classrooms[0].code && s.day) || all[0];
  first.fixedTime = true;
  // Six conflicts: a class goes to the hour and room of another.
  const others = all.filter((s: Any) => s.day && s !== first);
  for (let i = 0; i < 6; i++) Object.assign(others[40 + i], { day: others[20 + i].day, start: others[20 + i].start, end: others[20 + i].end, classroom: others[20 + i].classroom, additionalMeetings: [] });
  const windows = state.examWindows, rooms = [...state.classrooms].sort((a: Any, b: Any) => b.capacity - a.capacity);
  const next = new Map<Any, number>();
  state.exams.forEach((e: Any, i: number) => {
    const own = windows.filter((w: Any) => w.type === e.type), w = own[i % own.length], at = next.get(w) || 0;
    if (i % 40 === 7 || !rooms[at]) return;
    next.set(w, at + 1);
    e.minGradingDays = 2;
    e.taCount = i % 5;
    Object.assign(e, { date: w.date, start: w.start, end: w.end.slice(0, 5), classroom: rooms[at].code });
    const [h, m] = w.start.split(':').map(Number), end = h * 60 + m + e.duration;
    e.end = String(Math.floor(end / 60)).padStart(2, '0') + ':' + String(end % 60).padStart(2, '0');
  });
  state.modelInputs.exam.gradingDeadline = '2027-01-20';
  state.modelInputs.exam.maxGradingLoad = 40;
  return state;
}

/** A finished run, as the worker leaves it. */
export async function addRun({ db }: TestSite, term: string, kind: 'courses' | 'exams', status: 'ready' | 'failed' | 'running' | 'queued', result: object | null, error: string | null = null): Promise<string> {
  const id = randomUUID();
  const { rows } = await db.query<{ revision: number }>('SELECT max(revision) AS revision FROM defterdar.revisions WHERE term=$1', [term]);
  await db.query('INSERT INTO defterdar.jobs(id,term,revision,actor,kind,settings,status,result,error) SELECT $1,$2,$3,id,$4,$5,$6,$7,$8 FROM defterdar.planners LIMIT 1', [id, term, rows[0].revision, kind, '{}', status, result && JSON.stringify(result), error]);
  return id;
}

const turkish = new Map<string, string>([...Object.entries(en).map(([key, text]) => [text, tr[key as keyof typeof tr]] as [string, string]), ...Object.entries(pageTexts)]);
let language = 'en';
/** The language in which the scenes look for buttons. The names in this file are the English ones. */
export async function useLanguage(page: Page, lang: 'en' | 'tr'): Promise<void> {
  language = lang;
  await page.evaluate((l) => localStorage.setItem('defterdar-lang', l), lang);
}
const say = (name: string): string => (language === 'tr' && turkish.get(name)) || name;

export interface Scene { name: string; route: string; open?: (page: Page) => Promise<unknown> }
const press = (name: string | RegExp) => (page: Page) => page.getByRole('button', typeof name === 'string' ? { name: say(name), exact: true } : { name }).first().click();
const seen = async (page: Page, selector: string) => { await page.locator(selector).first().waitFor(); };
const opens = (name: string | RegExp, selector = 'dialog[open]') => async (page: Page) => { await press(name)(page); await seen(page, selector); };

export const SCENES: Scene[] = [
  ...['overview', 'timetable', 'problems', 'exams', 'exams/midterms', 'exams/list', 'exams/grading', 'courses', 'courses/0', 'classrooms', 'classrooms/use', 'classrooms/0', 'staff', 'staff/0', 'rules', 'rules/together',
    'rules/weights',
    ...['look', 'hours', 'buildings', 'departments', 'rooms', 'travel', 'solver', 'backup'].map((v) => 'settings/' + v), 'help', 'history', 'print/room', 'print/person', 'new'].map((route) => ({ name: '#' + route, route })),
  { name: 'semester menu', route: 'overview', open: async (p) => { await p.locator('.r1 button.sem').click(); await seen(p, '.pop'); } },
  { name: 'export menu', route: 'overview', open: opens('Export', '.pop') },
  { name: 'site search', route: 'overview', open: async (p) => { await p.locator('.r1 .search input').fill('cs'); await seen(p, '.options .at'); } },
  { name: 'rename dialog', route: 'overview', open: async (p) => { await p.locator('.r1 button.sem').click(); await opens('Rename')(p); } },
  { name: 'update dialog', route: 'overview', open: async (p) => { await p.locator('.r1 button.sem').click(); await opens('Update from Excel')(p); } },
  { name: 'delete question', route: 'overview', open: async (p) => { await p.locator('.r1 button.sem').click(); await opens('Delete semester')(p); } },
  { name: 'class panel', route: 'timetable', open: async (p) => { await p.locator('.week .cls').first().click(); await seen(p, '.side'); } },
  { name: 'class panel, choosing a room', route: 'timetable', open: async (p) => { await p.locator('.week .cls').first().click(); await p.locator('.side').getByRole('combobox', { name: say('Classroom') }).click(); await seen(p, '.options'); } },
  { name: 'classes without a time', route: 'timetable', open: opens(/without a time|Saati olmayan/, '.side') },
  { name: 'a person’s week', route: 'timetable', open: async (p) => { await press('Person')(p); await seen(p, '.week'); } },
  { name: 'create dialog', route: 'timetable', open: async (p) => { await opens('Create timetable')(p); await press('Other options')(p); } },
  { name: 'exam panel', route: 'exams/list', open: async (p) => { await p.locator('tbody tr').first().click(); await seen(p, '.side'); } },
  { name: 'new exam', route: 'exams', open: opens('Add exam', '.side') },
  { name: 'exam periods dialog', route: 'exams', open: opens('Exam periods') },
  { name: 'place exams dialog', route: 'exams', open: opens('Place exams') },
  { name: 'midterm days dialog', route: 'exams/midterms', open: opens('Exam periods') },
  { name: 'place midterms dialog', route: 'exams/midterms', open: opens('Place exams') },
  { name: 'midterm panel', route: 'exams/midterms', open: async (p) => { await p.locator('#main tbody tr').first().click(); await seen(p, '.side'); } },
  { name: 'add group dialog', route: 'rules/together', open: opens('Add group') },
  { name: 'add pair dialog', route: 'rules/weights', open: opens('Add pair') },
  { name: 'add course dialog', route: 'courses', open: opens('Add course') },
  { name: 'edit section dialog', route: 'courses/0', open: async (p) => { await p.locator('[data-action=edit][data-key=sections]').first().click(); await seen(p, 'dialog[open]'); } },
  { name: 'a refused record', route: 'courses', open: async (p) => { await opens('Add course')(p); const d = p.locator('dialog[open]'); await d.locator('[name=code]').fill(await p.evaluate(() => 'MAT 100')); await d.locator('select').first().selectOption({ index: 1 }).catch(() => {}); await d.getByRole('button', { name: say('Save'), exact: true }).click(); } },
  { name: 'add person dialog', route: 'staff', open: opens('Add person') },
  { name: 'add classroom dialog', route: 'classrooms', open: opens('Add classroom') },
  { name: 'delete record question', route: 'settings/buildings', open: async (p) => { await p.locator('[data-action=add][data-key=campuses]').click(); await p.locator('dialog[open] [name=name]').fill('Campus ' + Math.random()); await p.locator('dialog[open]').getByRole('button', { name: say('Save'), exact: true }).click(); await p.locator('[data-action=delete][data-key=campuses]').last().click(); await seen(p, '#confirm-dialog[open]'); } },
  { name: 'message', route: 'settings/buildings', open: async (p) => { await p.locator('[data-action=delete][data-key=campuses]').first().click(); await seen(p, '#toast'); } },
];
export const RESULTS: Scene[] = [
  { name: 'timetable result', route: 'timetable', open: async (p) => { await press('See the changes')(p); } },
  { name: 'exam result', route: 'exams' },
];
export const FAILED: Scene[] = [{ name: 'failed timetable', route: 'timetable' }, { name: 'failed exam plan', route: 'exams' }];

export async function openBusyTerm(site: TestSite): Promise<{ term: string; state: Any }> {
  const state = busyTerm();
  return { term: await openTerm(site, 'Fall 2026', state), state };
}
export async function show(page: Page, url: string, scene: Scene): Promise<void> {
  await page.goto(url + '/#settings/look');
  await page.keyboard.press('Escape');
  await page.reload();
  await page.goto(url + '/#' + scene.route);
  await page.locator('#main h1').first().waitFor();
  await scene.open?.(page);
}

export function results(state: Any): { courses: object; exams: object } {
  const all = state.courses.flatMap((c: Any) => [...c.sections, ...c.labs]);
  return {
    courses: { candidate: state, metrics: { placed: all.length - 4, unplaced: 4 }, violations: [], disruption: { dayChanges: 7 },
      changes: all.slice(5, 9).map((s: Any, i: number) => ({ name: s.name, before: i ? '' : 'MONDAY 09:40 11:30 R01', after: 'TUESDAY 10:40 12:30 R02' })), teamModel: { leftOut: all.slice(9, 13).map((s: Any) => ({ section: s.name, reason: '' })) } },
    exams: { candidate: state, metrics: { exams: state.exams.length, placed: state.exams.length - 1, unplaced: 1, multiRoom: 12 }, violations: [], allocations: [] },
  };
}
