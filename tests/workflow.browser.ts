import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fallTerm, openTerm, pythonOf, withSite } from './helpers/site';

// A planner's whole term at the size of Fall 2026: the Excel files come in, the timetable is made, what has no
// place is looked at, a class is moved and locked by hand, the timetable is made again around it, and the
// files go out.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const sessions = (state: Any): Any[] => state.courses.flatMap((c: Any) => [...c.sections, ...c.labs]);
const meetings = (s: Any): Any[] => [s, ...(s.additionalMeetings || [])];

test('a term of the size of Fall 2026, from its Excel files to the finished ones', async () => {
  const state = fallTerm();
  // Ten classes wait for a place, and one is larger than every room: no timetable can hold it.
  const waiting = sessions(state).filter((s) => s.sourceType === 'recitation').slice(0, 10);
  for (const s of waiting) Object.assign(s, { day: '', start: '', end: '', classroom: '', additionalMeetings: [] });
  const huge = sessions(state).find((s) => s.sourceType === 'lecture' && !s.additionalMeetings.length && !waiting.includes(s));
  Object.assign(huge, { demand: 900, day: '', start: '', end: '', classroom: '' });

  await withSite(async (site) => {
    const { page, url, db } = site;
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
    const heading = (name: string | RegExp, timeout = 20_000) => page.getByRole('heading', { level: 1, name }).waitFor({ timeout });
    const saved = async (): Promise<Any> => {
      // The newest revision once the page has nothing left to save.
      await page.waitForFunction(() => !Object.keys(sessionStorage).some((k) => k.startsWith('semester-draft:')));
      return ((await db.query('SELECT r.state FROM defterdar.revisions r JOIN defterdar.terms t ON t.id=r.term WHERE t.name=$1 ORDER BY r.revision DESC LIMIT 1', ['Fall 2026'])).rows[0] as Any).state;
    };
    const step = (what: string) => console.log(`${((Date.now() - from) / 1000).toFixed(0)} s: ${what}`);
    const from = Date.now();

    // The Excel files of the term, as the site writes them.
    await openTerm(site, 'Source', state);
    const exporting = async () => {
      await button('Export').click();
      return site.download(() => button(/Whole semester, Excel/).click(), 2);
    };
    const books = await exporting();
    step('files written');

    // Import.
    await page.goto(url + '/#new');
    await page.locator('input[type=file]').setInputFiles(books);
    await heading('The file is ready', 90_000);
    await page.getByLabel('Semester name').fill('Fall 2026');
    await button('Create semester').click();
    await page.locator('.r1 button.sem', { hasText: 'Fall 2026' }).waitFor();
    await heading(/11 classes still need a time\./);
    let now = await saved();
    assert.equal(sessions(now).length, sessions(state).length);
    assert.equal(sessions(now).flatMap(meetings).length, sessions(state).flatMap(meetings).length);
    // The exam file has no place for midterms; the site says so as it writes it.
    assert.equal(now.exams.length, state.exams.filter((e: Any) => e.type === 'Final').length);
    step('imported');

    // The solver, and what it could not place.
    const make = async () => {
      await page.goto(url + '/#timetable');
      await button('Create timetable').click();
      const dialog = page.locator('dialog[open]');
      await dialog.getByText('Fill in what is missing').click();
      await dialog.getByLabel('Longest time').selectOption('2');
      await dialog.getByRole('button', { name: 'Create', exact: true }).click();
      await page.getByRole('heading', { level: 1, name: /We recommend|could not be created/ }).waitFor({ timeout: 280_000 });
    };
    await make();
    step('timetable made');
    await heading('We recommend the new timetable');
    await page.getByRole('heading', { name: 'Why was there no room?' }).waitFor();
    await button('Use the new timetable').click();
    await heading('Timetable');
    now = await saved();
    const open = sessions(now).filter((s) => meetings(s).some((m) => !m.day));
    assert.deepEqual(open.map((s) => s.name), [huge.name]);

    // The class without a time: the page says why no hour can be chosen.
    await button('1 class without a time').click();
    const side = page.locator('.side');
    await side.locator('.li button').first().click();
    await side.getByText('No other hour is free for this class.').waitFor();
    await side.getByText('900 students').waitFor();
    await page.keyboard.press('Escape');
    await side.waitFor({ state: 'detached' });
    step('class without a time looked at');

    // A class is moved by hand to a free hour and locked there.
    await button('Classroom').click();
    await page.locator('.week .cls').first().click();
    const name = await side.locator('h1').innerText();
    const target = page.locator('.week .slot.free').first();
    const label = (await target.getAttribute('aria-label'))!;
    await target.click();
    const [, day, start] = /: (\w+) (\d\d:\d\d)$/.exec(label)!;
    await page.locator('.week .cls[aria-pressed=true]').waitFor();
    await side.getByRole('switch', { name: 'Lock this time' }).click();
    await side.getByRole('button', { name: 'Save', exact: true }).click();
    await page.locator('.week .cls.lock').first().waitFor();
    now = await saved();
    const locked = now.courses.find((c: Any) => c.code === name);
    const isThere = (c: Any) => [...c.sections, ...c.labs].flatMap(meetings).some((m) => m.day === day.toUpperCase() && m.start === start && m.fixedTime);
    assert.ok(isThere(locked), `${name} is locked on ${label}`);
    const beforeRun = now; // what the second run starts from
    step('class moved and locked');

    // Made again: the locked class stays.
    await make();
    await button(/^Use the new timetable$/).or(button('Keep the current timetable')).first().waitFor();
    if (await button('Use the new timetable').isEnabled()) await button('Use the new timetable').click();
    else await button('Keep the current timetable').click();
    await heading('Timetable');
    now = await saved();
    assert.ok(isThere(now.courses.find((c: Any) => c.code === name)), 'the locked class kept its time');
    step('made again');

    // Out again, with the lock.
    const out = await exporting();

    // The files are judged by the checker that shares no code with the site: every hard rule, and that they
    // say the same as the semester.
    // It is told the settings of the run, which say for example whether assistants teach the practice classes.
    const run = (await db.query("SELECT settings FROM defterdar.jobs WHERE kind='courses' ORDER BY created_at DESC LIMIT 1")).rows[0] as Any;
    const [before, after, settings] = [['before.json', beforeRun], ['after.json', now], ['settings.json', run.settings]].map(([name, state]) => {
      const file = path.join(site.files, name as string);
      writeFileSync(file, JSON.stringify(state));
      return file;
    });
    const book = (exams: boolean) => out.find((f) => /exam/i.test(path.basename(f)) === exams)!;
    const judged = spawnSync(pythonOf(), ['-m', 'independent.checker', before, after, '--settings', settings, '--engine', 'team', '--only', 'courses', '--courses-xlsx', book(false), '--exams-xlsx', book(true), '--json'],
      { encoding: 'utf8', maxBuffer: 50_000_000, env: { ...process.env, PYTHONUTF8: '1' } });
    assert.equal(judged.status, 0, (judged.stdout + judged.stderr).slice(0, 2000));
    step('files judged by the independent checker');
    await page.goto(url + '/#new');
    await page.locator('input[type=file]').setInputFiles(out);
    await heading('The file is ready', 90_000);
    await page.getByLabel('Semester name').fill('Back again');
    await button('Create semester').click();
    await page.locator('.r1 button.sem', { hasText: 'Back again' }).waitFor();
    const back = ((await db.query("SELECT r.state FROM defterdar.revisions r JOIN defterdar.terms t ON t.id=r.term WHERE t.name='Back again' ORDER BY r.revision DESC LIMIT 1")).rows[0] as Any).state;
    const places = (s: Any) => Object.fromEntries(sessions(s).map((x) => [x.name, meetings(x).map((m) => [m.day, m.start, m.end, m.classroom, Boolean(m.fixedTime)].join(' ')).sort()]));
    assert.deepEqual(places(back), places(now));
    step('exported and read back');
    assert.deepEqual(site.errors, []);
  });
});
