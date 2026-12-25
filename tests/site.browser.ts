import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { PGlite } from '@electric-sql/pglite';
import { site } from '../scripts/site';
import { migrate } from '../scripts/migrations';
import { workLoop } from '../scripts/worker';

// The whole way through the site, with a real server, worker and Chrome: an Excel file becomes a
// semester, its timetable is made and accepted, and the semester goes out as Excel and comes back in.
test('from the Excel file to the finished semester and back', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const files = await mkdtemp(path.join(tmpdir(), 'defterdar-'));
  const db = new PGlite();
  const server = site(db, 'test');
  const errors: string[] = [];
  const stop = new AbortController();
  let worker: Promise<void> | undefined;
  try {
    await migrate(db, (sql) => db.exec(sql));
    worker = workLoop(db, stop.signal);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    context.setDefaultTimeout(20_000);
    // The site opens in Turkish; this journey reads the English.
    await context.addInitScript(() => { if (!localStorage.getItem('defterdar-lang')) localStorage.setItem('defterdar-lang', 'en'); });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
    const main = page.locator('#main');
    const heading = (name: string | RegExp) => page.getByRole('heading', { level: 1, name }).waitFor();
    async function download(start: () => Promise<unknown>, count = 1): Promise<string[]> {
      const got: string[] = [];
      const done = new Promise<void>((resolve) => {
        const take = async (d: Awaited<ReturnType<Page['waitForEvent']>> & { suggestedFilename(): string; saveAs(p: string): Promise<void> }) => {
          const file = path.join(files, d.suggestedFilename());
          await d.saveAs(file);
          got.push(file);
          if (got.length === count) {
            page.off('download', take as never);
            resolve();
          }
        };
        page.on('download', take as never);
      });
      await start();
      await done;
      return got;
    }
    const semesterMenu = () => page.locator('.r1 button.sem').click();

    // A first visit asks for the Excel file.
    await page.goto(url);
    await heading('New semester');
    const [sample] = await download(() => button('Download the sample file').click());
    await page.locator('input[type=file]').setInputFiles(sample);
    await heading('The file is ready');
    await page.getByLabel('Semester name').fill('Fall 2027');
    await button('Create semester').click();
    await heading(/Every class has a place\./);

    // A class is taken off the timetable, and a run finds it a place again.
    await page.goto(url + '/#courses');
    await page.getByLabel('Search courses').fill('PSY 201');
    await main.locator('tbody tr').first().click();
    await main.getByRole('button', { name: /^Tuesday/ }).or(main.getByRole('link', { name: /^Tuesday/ })).first().click();
    await button('Remove from timetable').click();
    await page.goto(url + '/#overview');
    await heading(/1 class still needs a time\./);
    await button('Undo').click();
    await heading(/Every class has a place\./);
    await page.reload();
    await heading(/Every class has a place\./);
    await page.goto(url + '/#timetable');
    await page.locator('.week .cls').first().click();
    await button('Remove from timetable').click();
    await page.keyboard.press('Escape');
    await button('Create timetable').click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Create', exact: true }).click();
    await page.getByRole('heading', { name: 'We recommend the new timetable' }).waitFor({ timeout: 90_000 });
    await button('Use the new timetable').click();
    await heading('Timetable');
    await page.goto(url + '/#overview');
    await heading(/Every class has a place\. There are no conflicts\./);

    // An exam and its period are added by hand and placed.
    await page.goto(url + '/#exams');
    await button('Exam periods').click();
    await page.getByLabel('First day').fill('2028-01-10');
    await page.getByLabel('Last day').fill('2028-01-11');
    await button('Add period').click();
    await button('Done').click();
    await button('Add exam').first().click();
    const side = page.locator('.side');
    await side.getByRole('combobox', { name: 'Course' }).fill('MATH');
    await page.keyboard.press('Enter');
    await side.getByLabel('Students').fill('90');
    await side.getByRole('button', { name: 'Add exam' }).click();
    await side.waitFor({ state: 'detached' });
    await button('Place exams').click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Place', exact: false }).click();
    await page.getByRole('button', { name: /^Use / }).click({ timeout: 90_000 });
    await page.goto(url + '/#exams/list');
    await main.locator('tbody').getByText(/1[01] January/).first().waitFor();

    // A midterm has no week of its own: it can be on any teaching day of some weeks of the term.
    await page.goto(url + '/#exams/midterms');
    await button('Exam periods').click();
    await page.getByLabel('First day').fill('2027-10-18');
    await page.getByLabel('Last day').fill('2027-11-12');
    await button('Add days').click();
    await button('Done').click();
    await button('Add exam').first().click();
    await side.getByRole('combobox', { name: 'Course' }).fill('MATH');
    await page.keyboard.press('Enter');
    await side.getByLabel('Students').fill('90');
    await side.getByLabel('Type').selectOption('Midterm');
    await side.getByLabel('Which midterm').fill('1');
    await side.getByRole('button', { name: 'Add exam' }).click();
    await side.waitFor({ state: 'detached' });
    await button('Place exams').click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Place', exact: false }).click();
    await page.getByText('Midterms in the fullest week: 1').waitFor({ timeout: 90_000 });
    await page.getByRole('button', { name: /^Use / }).click();
    await main.getByRole('button', { name: /midterm 1$/ }).waitFor();

    // The exported files have the layout of the ones that came in: they load as another semester.
    await page.goto(url + '/#overview');
    await button('Export').click();
    const both = await download(() => button(/Whole semester, Excel/).click(), 2);
    await page.goto(url + '/#new');
    await page.locator('input[type=file]').setInputFiles(both);
    await heading('The file is ready');
    await page.getByLabel('Semester name').fill('Copy of Fall 2027');
    await button('Create semester').click();
    await heading(/Every class has a place\. There are no conflicts\./);
    await page.goto(url + '/#courses');
    await main.getByText('4 courses').waitFor();
    await page.goto(url + '/#exams/list');
    await main.getByText('MATH 101, midterm 1').or(main.getByRole('button', { name: /MATH.*midterm 1$/ })).first().waitFor();

    // Renamed, backed up and deleted; the other semester opens.
    await semesterMenu();
    await button('Rename').click();
    await page.getByLabel('Semester name').fill('Spring 2028');
    await button('Save').click();
    await page.locator('.r1 button.sem', { hasText: 'Spring 2028' }).waitFor();
    await page.goto(url + '/#settings/backup');
    const [backup] = await download(() => button('Download backup').click());
    assert.match(backup, /defterdar-backup-.*\.json$/);
    await semesterMenu();
    await button('Delete semester').click();
    await page.locator('#confirm-yes').click();
    await page.locator('.r1 button.sem', { hasText: 'Fall 2027' }).waitFor();
    await page.goto(url + '/#settings/backup');
    await page.locator('input[type=file]').setInputFiles(backup);
    await page.locator('#confirm-yes').click();
    await semesterMenu();
    await page.locator('.pop .item', { hasText: 'Spring 2028' }).waitFor();
    await page.keyboard.press('Escape');

    // Every page fits a phone, a small laptop and a desktop.
    const tooWide: string[] = [];
    for (const width of [390, 1024, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      for (const route of ['overview', 'timetable', 'problems', 'exams', 'exams/list', 'courses', 'courses/0', 'classrooms', 'classrooms/use', 'staff', 'staff/0', 'rules', 'rules/together', 'settings', 'settings/hours', 'help', 'history', 'new']) {
        await page.goto(url + '/#' + route);
        await page.locator('#main h1').first().waitFor();
        const wide = await page.evaluate(() => {
          const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
          if (over <= 1) return '';
          const cause = [...document.querySelectorAll('#main *, #top *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.scroll')).slice(0, 3);
          return `${over} px: ${cause.map((e) => `${e.tagName}.${e.className}`).join(', ')}`;
        });
        if (wide) tooWide.push(`#${route} at ${width} px is too wide by ${wide}`);
      }
    }
    assert.deepEqual(tooWide, []);
    assert.deepEqual(errors, []);
  } catch (error) {
    const shown = await browser.contexts()[0]?.pages()[0]?.locator('body').innerText().catch(() => '');
    console.error('The page showed:\n' + shown?.slice(0, 600));
    throw error;
  } finally {
    stop.abort();
    await browser.close();
    await worker;
    server.closeAllConnections();
    server.close();
    await db.close();
    await rm(files, { recursive: true, force: true });
  }
});
