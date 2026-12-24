import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { openBusyTerm } from './helpers/scenes';
import { pythonOf, withSite, type TestSite } from './helpers/site';

// What goes wrong, what the site says about it, and the way on from there.

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
/** No names of programs, classes or files of the site: a planner reads these. */
const plain = (text: string) => assert.doesNotMatch(text, /\w+Error\b|BadZip|Traceback|ENOENT|spawn|worker|undefined|null|aborted|\bkey\b/i);
const revisions = async ({ db }: TestSite, term: string) => Number((await db.query<{ n: number }>('SELECT max(revision) AS n FROM defterdar.revisions WHERE term=$1', [term])).rows[0].n);

test('a file that cannot be used is explained, and another can be chosen', async () => {
  await withSite(async (site) => {
    const { page, url, files } = site;
    await page.goto(url);
    const [sample] = await site.download(() => button(page, 'Download the sample file').click());
    const made = spawnSync(pythonOf(), ['tests/helpers/bad-books.py', files, sample], { encoding: 'utf8' });
    assert.equal(made.status, 0, made.stderr);
    const says: [string, RegExp][] = [
      ['notes.xlsx', /not an Excel workbook|damaged/], ['cut-off.xlsx', /not an Excel workbook|damaged/], ['old.xls', /ends in \.xlsx/], ['nothing.xlsx', /empty/],
      ['other.xlsx', /Expected a course or exam workbook/], ['no-sections.xlsx', /Expected a course or exam workbook/], ['no-column.xlsx', /missing columns section/],
      ['words.xlsx', /row 3: expected_enrollment must be a whole number/], ['unknown-section.xlsx', /unknown section or part: NOPE\.A/],
    ];
    const wrong: string[] = [];
    for (const [file, expected] of says) {
      await page.locator('input[type=file]').setInputFiles(path.join(files, file));
      // The last refusal is gone while the next file is read.
      await page.getByRole('status').waitFor({ timeout: 1500 }).catch(() => {});
      const alert = page.getByRole('alert');
      await alert.waitFor();
      const text = await alert.innerText();
      if (!expected.test(text)) wrong.push(`${file}: ${text}`);
      try { plain(text); } catch { wrong.push(`${file} in the words of a program: ${text}`); }
    }
    assert.deepEqual(wrong, []);

    // A class that no room can hold does not stop the import; the timetable says which one it is.
    await page.locator('input[type=file]').setInputFiles(path.join(files, 'too-large.xlsx'));
    await page.getByRole('heading', { name: 'The file is ready' }).waitFor();
    await page.getByLabel('Semester name').fill('Too large');
    await button(page, 'Create semester').click();
    await page.locator('.r1 button.sem', { hasText: 'Too large' }).waitFor();
    await page.goto(url + '/#timetable');
    await button(page, 'Create timetable').click();
    await page.getByRole('radio', { name: /Start over/ }).check();
    await page.getByLabel('Longest time').selectOption('2');
    await page.locator('dialog[open]').getByRole('button', { name: 'Create', exact: true }).click();
    await page.getByRole('heading', { name: /We recommend/ }).waitFor({ timeout: 150_000 });
    await page.getByRole('heading', { name: 'Why was there no room?' }).waitFor();
    await page.getByText('5,000 students').first().waitFor();
    assert.deepEqual(site.errors, []);
  });
});

test('a run that fails, waits or is stopped', async () => {
  await withSite(async (site) => {
    const { page, url, db } = site;
    await openBusyTerm(site);
    const start = async () => {
      await page.locator('dialog[open]').getByRole('button', { name: 'Create', exact: true }).click();
      await button(page, 'Stop creating').waitFor();
    };
    await page.goto(url + '/#timetable');
    await button(page, 'Create timetable').click();
    await page.getByLabel('Longest time').selectOption('2');
    await start();
    // Nothing takes the run: the page says so after a while, and it can be stopped.
    await page.getByText(/has not started yet/).waitFor({ timeout: 30_000 });
    await button(page, 'Stop creating').click();
    await button(page, 'Create timetable').click();
    await start();

    // The solver's program is missing.
    const before = process.env.PYTHON_BIN;
    process.env.PYTHON_BIN = 'no-such-python';
    const failed = async () => {
      await page.getByRole('heading', { name: 'The timetable could not be created' }).waitFor({ timeout: 40_000 });
      const text = await page.locator('.result .lead').innerText();
      plain(text);
      assert.ok(text.length > 20, text);
      return text;
    };
    try {
      site.startWorker();
      await failed();
      await site.stopWorker();
    } finally {
      if (before === undefined) delete process.env.PYTHON_BIN;
      else process.env.PYTHON_BIN = before;
    }

    // A run that ended without an answer three times.
    await button(page, 'Try again').click();
    await start();
    await db.query("UPDATE defterdar.jobs SET status='running',attempts=3,deadline=now()-interval '1 minute' WHERE status='queued'");
    site.startWorker();
    assert.match(await failed(), /[Tt]ry again/);

    // The same button brings the timetable once everything works.
    await button(page, 'Try again').click();
    await page.getByRole('radio', { name: /Fill in what is missing/ }).check();
    await start();
    await page.getByRole('heading', { name: /We recommend/ }).waitFor({ timeout: 200_000 });
    await button(page, 'Keep the current timetable').click();

    // The page is loaded again, and closed, while the timetable is being made: the run goes on and its result waits.
    await button(page, 'Create timetable').click();
    await page.getByRole('radio', { name: /Fill in what is missing/ }).check();
    await start();
    const running = async () => (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM defterdar.jobs WHERE status='running'")).rows[0].n;
    for (let i = 0; i < 100 && !(await running()); i++) await page.waitForTimeout(50);
    assert.equal(await running(), 1);
    await page.reload();
    await button(page, 'Stop creating').or(page.getByRole('heading', { name: /We recommend/ })).first().waitFor();
    await page.goto('about:blank');
    for (let i = 0; i < 400 && (await running()); i++) await new Promise((done) => setTimeout(done, 500));
    await page.goto(url + '/#timetable');
    await page.getByRole('heading', { name: /We recommend/ }).waitFor();
    await button(page, 'Keep the current timetable').click();
    await button(page, 'Create timetable').waitFor();
    assert.deepEqual(site.errors, []);
  }, { worker: false });
});

test('the connection is lost while something is saved, opened or read', async () => {
  await withSite(async (site) => {
    const { page, url, context } = site;
    const { term } = await openBusyTerm(site);
    const lock = () => page.getByRole('switch', { name: /Lock this time/ });
    const change = async (on: boolean) => {
      await lock().setChecked(on);
      await page.locator('.side').getByRole('button', { name: 'Save', exact: true }).click();
    };
    const open = async () => {
      await page.goto(url + '/#timetable');
      await page.locator('.week .cls').nth(3).waitFor();
      if (!(await lock().isVisible())) await page.locator('.week .cls').nth(3).click();
      await lock().waitFor();
    };
    await open();
    const first = await revisions(site, term), was = await lock().isChecked();

    // Saving without a connection: said at once, kept over a reload, and saved when asked again.
    await context.setOffline(true);
    await change(!was);
    await page.getByText('Your last change is not saved.').waitFor();
    assert.equal(await revisions(site, term), first);
    // Closing the tab would lose it: the browser asks first.
    const question = page.waitForEvent('dialog');
    await page.close({ runBeforeUnload: true });
    const dialog = await question;
    assert.equal(dialog.type(), 'beforeunload');
    await dialog.dismiss();
    await button(page, 'Save again').click();
    await page.getByText('Your last change is not saved.').waitFor();
    await context.setOffline(false);
    await button(page, 'Save again').click();
    await page.getByText('Your last change is not saved.').waitFor({ state: 'hidden' });
    assert.equal(await revisions(site, term), first + 1);

    // The server saves but its answer is lost: saving again does not make a second change.
    await page.route('**/api/planner', async (route) => {
      if (route.request().postDataJSON().action !== 'save') return route.continue();
      await route.fetch();
      await route.abort();
    });
    await change(was);
    await page.getByText('Your last change is not saved.').waitFor();
    await page.unroute('**/api/planner');
    await button(page, 'Save again').click();
    await page.getByText('Your last change is not saved.').waitFor({ state: 'hidden' });
    assert.equal(await revisions(site, term), first + 2);

    // Giving up the change brings the saved semester back.
    await context.setOffline(true);
    await change(!was);
    await page.getByText('Your last change is not saved.').waitFor();
    await context.setOffline(false);
    await button(page, 'Give up the change').click();
    await page.locator('#confirm-dialog[open] #confirm-yes').click();
    await page.getByText('Your last change is not saved.').waitFor({ state: 'hidden' });
    await open();
    assert.equal(await lock().isChecked(), was);
    assert.equal(await revisions(site, term), first + 2);

    // Given up while it is being saved again: no error, and the page shows what the server has.
    await context.setOffline(true);
    await change(!was);
    await page.getByText('Your last change is not saved.').waitFor();
    await context.setOffline(false);
    await page.route('**/api/planner', async (route) => {
      if (route.request().postDataJSON().action === 'save') await new Promise((done) => setTimeout(done, 1500));
      await route.continue();
    });
    await button(page, 'Save again').click();
    await button(page, 'Give up the change').click();
    await page.locator('#confirm-dialog[open] #confirm-yes').click();
    await page.getByText('Your last change is not saved.').waitFor({ state: 'hidden' });
    await page.waitForTimeout(1800);
    assert.equal(await page.getByText(/Your last change is not saved|undefined|null/).count(), 0);
    await page.unroute('**/api/planner');
    await page.reload();
    await open();
    if ((await lock().isChecked()) !== was) await change(was);
    await page.waitForTimeout(500);
    const now = await revisions(site, term);

    // An unsaved change is still there after a reload.
    await page.route('**/api/planner', (route) => (route.request().postDataJSON().action === 'save' ? route.abort() : route.continue()));
    await change(!was);
    await page.getByText('Your last change is not saved.').waitFor();
    await page.unroute('**/api/planner');
    await page.reload();
    await open();
    assert.equal(await lock().isChecked(), !was);
    assert.equal(await revisions(site, term), now + 1);

    // The semesters cannot be read when the page opens.
    await page.route('**/api/planner', (route) => route.abort());
    await page.reload();
    await page.getByRole('heading', { name: 'Your semesters could not be opened' }).waitFor();
    plain(await page.locator('#main').innerText());
    await page.unroute('**/api/planner');
    await button(page, 'Try again').click();
    await page.locator('.week').waitFor();

    // A file is being read when the connection goes.
    await page.goto(url + '/#new');
    await page.route('**/api/planner', (route) => route.abort());
    await page.locator('input[type=file]').setInputFiles({ name: 'a.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
    await page.getByRole('alert').waitFor();
    plain(await page.getByRole('alert').innerText());
    await page.unroute('**/api/planner');
    assert.equal(await page.locator('input[type=file]').count(), 1);
    assert.deepEqual(site.errors, []);
  }, { worker: false });
});
