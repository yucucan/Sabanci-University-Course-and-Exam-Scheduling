import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { site } from '../scripts/site';
import { migrate } from '../scripts/migrations';
import { workLoop } from '../scripts/worker';

test('two browsers edit a semester, review a worker result, apply and undo', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const db = new PGlite();
  const codes = new Map<string, string>();
  const server = site(db, 'test', (email, code) => codes.set(email, code));
  const errors: string[] = [];
  const stop = new AbortController();
  let worker: Promise<void> | undefined;
  try {
    await migrate(db, (sql) => db.exec(sql));
    worker = workLoop(db, stop.signal);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
    async function login(email: string, width: number) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('dialog', (d) => d.accept());
      await page.goto(url + '/#semesters');
      await page.waitForLoadState('networkidle');
      await page.getByRole('button', { name: 'Use a planner account' }).click();
      await page.getByLabel('Email', { exact: true }).fill(email);
      await page.getByRole('button', { name: 'Get sign-in code' }).click();
      await page.getByLabel('Sign-in code', { exact: true }).fill(codes.get(email)!);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.getByLabel('New semester').waitFor();
      return page;
    }
    const local = await browser.newPage();
    await local.goto(url + '/#semesters');
    await local.getByLabel('New semester').fill('Shared on this computer');
    assert.equal(await local.getByLabel('Email', { exact: true }).count(), 0);
    await local.getByRole('button', { name: 'Create semester', exact: true }).click();
    await local.getByRole('heading', { name: 'Shared on this computer' }).waitFor();
    await local.getByRole('button', { name: 'Use a planner account' }).click();
    await local.getByRole('button', { name: 'Continue with local planner' }).click();
    await local.getByRole('heading', { name: 'Shared on this computer' }).waitFor();
    await local.close();
    const reopened = await browser.newPage();
    await reopened.goto(url + '/#semesters');
    await reopened.getByRole('button', { name: 'Open semester' }).click();
    await reopened.getByRole('heading', { name: 'Shared on this computer' }).waitFor();
    await reopened.close();
    const owner = await login('owner@example.test', 1440);
    assert.equal(await owner.getByRole('button', { name: 'Open semester' }).count(), 0);
    await owner.getByLabel('New semester').fill('Fall test');
    await owner.getByLabel('Copy current workspace').check();
    await owner.getByRole('button', { name: 'Create semester', exact: true }).click();
    await owner.getByRole('button', { name: 'Create invitation code' }).click();
    const invite = (await owner.getByText(/Single-use invitation code/).innerText()).split(' · ')[1];
    const editor = await login('editor@example.test', 390);
    await editor.getByLabel('Invitation code', { exact: true }).fill(invite);
    await editor.getByRole('button', { name: 'Join semester' }).click();
    await editor.getByText('editor · revision 1', { exact: true }).waitFor();
    await editor.locator('nav a[href="#general"]').click();
    await editor.locator('[data-key="campuses"] [data-action="add"]').click();
    await editor.locator('#editor input[name="name"]').fill('Campus from phone');
    await editor.locator('#edit-form button[type="submit"]').click();
    await editor.getByText(/Saved revision 2/).waitFor();
    await editor.reload();
    await editor.getByText('Campus from phone', { exact: true }).first().waitFor();
    await owner.getByRole('button', { name: 'Refresh semester' }).click();
    await owner.getByText('owner · revision 2', { exact: true }).waitFor();
    await owner.locator('select[name="kind"]').selectOption('exams');
    await owner.getByRole('button', { name: 'Generate preview' }).click();
    await owner.getByText('Run queued for review.').waitFor();
    await owner
      .locator('#semester-jobs')
      .getByText(/exams · revision 2 · ready/)
      .waitFor();
    await editor.locator('nav a[href="#semesters"]').click();
    await editor.getByRole('button', { name: 'Refresh semester' }).click();
    await editor.getByRole('button', { name: 'Review', exact: true }).click();
    await editor.getByRole('button', { name: 'Apply reviewed result' }).click();
    await editor.getByText('editor · revision 3', { exact: true }).waitFor();
    await owner.getByRole('button', { name: 'Refresh semester' }).click();
    await owner.getByText('owner · revision 3', { exact: true }).waitFor();
    await owner.getByText('Revision history', { exact: true }).click();
    await owner.getByRole('button', { name: 'Undo change' }).first().click();
    await owner.getByText('owner · revision 4', { exact: true }).waitFor();
    await editor.locator('nav a[href="#general"]').click();
    await editor.route('**/api/planner', (route) =>
      route.request().postDataJSON()?.action === 'save' ? route.abort() : route.continue(),
    );
    await editor.locator('[data-key="campuses"] [data-action="add"]').click();
    await editor.locator('#editor input[name="name"]').fill('Recovered local draft');
    await editor.locator('#edit-form button[type="submit"]').click();
    await editor.getByText(/Unsaved draft · open/).waitFor();
    await editor.unroute('**/api/planner');
    await editor.reload();
    await editor.locator('nav a[href="#semesters"]').click();
    await editor.getByRole('button', { name: 'Retry save' }).click();
    await editor.getByText(/Saved revision 5/).waitFor();
    await owner.getByRole('button', { name: 'Refresh semester' }).click();
    await owner.locator('nav a[href="#general"]').click();
    await owner.getByText('Recovered local draft', { exact: true }).first().waitFor();
    await owner.locator('[data-key="campuses"] [data-action="add"]').click();
    await owner.locator('#editor input[name="name"]').fill('Owner campus after retry');
    await owner.locator('#edit-form button[type="submit"]').click();
    await owner.getByText(/Saved revision 6/).waitFor();
    await editor.locator('#undo').click();
    await editor.getByText(/Saved revision 7/).waitFor();
    await editor.locator('nav a[href="#general"]').click();
    await editor.getByText('Owner campus after retry', { exact: true }).first().waitFor();
    assert.equal(await editor.getByText('Recovered local draft', { exact: true }).count(), 0);
    if (process.env.WORKBOOK_DIR) {
      await owner.locator('nav a[href="#semesters"]').click();
      await owner.getByLabel('New semester').fill('Workbook acceptance');
      await owner.getByRole('button', { name: 'Create semester', exact: true }).click();
      await owner.getByText('owner · revision 1', { exact: true }).waitFor();
      let revision = 1;
      for (const file of ['Course_Data_Fall2026.xlsx', 'Exam_Data_Fall2026.xlsx']) {
        await owner.locator('input[name="book"]').setInputFiles(path.join(process.env.WORKBOOK_DIR, file));
        await owner.getByRole('button', { name: 'Preview workbook' }).click();
        const row = owner
          .locator('#semester-jobs p')
          .filter({ hasText: 'import · revision ' + revision + ' · ready' });
        await row.getByRole('button', { name: 'Review', exact: true }).click();
        await owner.getByRole('button', { name: 'Apply reviewed result' }).click();
        await owner.getByText('owner · revision ' + ++revision, { exact: true }).waitFor();
      }
      await owner.locator('select[name="kind"]').selectOption('courses');
      await owner.getByRole('button', { name: 'Generate preview' }).click();
      await owner.locator('#semester-jobs p').filter({ hasText: 'courses · revision ' + revision + ' · ready' })
        .getByRole('button', { name: 'Review', exact: true }).click({ timeout: 90000 });
      await owner.getByText('Course placement limit · at most 704 sections', { exact: true }).click();
      await owner.getByText('PLAN_ALL_S1', { exact: true }).waitFor();
      await owner.getByText('PLAN_EE_S3', { exact: true }).waitFor();
      await owner.locator('nav a[href="#exams"]').click();
      await owner.getByRole('heading', { name: 'Exam scheduling', exact: true }).waitFor();
      assert.deepEqual(errors, []);
      assert.equal(await owner.locator('[data-key="exams"] tbody tr').count(), 296);
      assert.equal(await owner.locator('[data-key="examWindows"] tbody tr').count(), 40);
    }
    if (process.env.WORKSPACE_JSON) {
      await owner.locator('nav a[href="#semesters"]').click();
      await owner.getByLabel('New semester').fill('Prepared Fall 2026');
      await owner.getByLabel('Or choose workspace JSON').setInputFiles(process.env.WORKSPACE_JSON);
      await owner.getByRole('button', { name: 'Create semester', exact: true }).click();
      await owner.getByRole('heading', { name: 'Prepared Fall 2026', exact: true }).waitFor();
      await owner.locator('nav a[href="#exams"]').click();
      await owner.getByRole('heading', { name: 'Exam scheduling', exact: true }).waitFor();
      assert.equal(await owner.locator('[data-key="exams"] tbody tr').count(), 296);
    }
    assert.deepEqual(errors, []);
    await owner.locator('nav a[href="#semesters"]').click();
    await owner.getByRole('button', { name: 'Sign out' }).click();
    await owner.getByRole('button', { name: 'Use a planner account' }).waitFor();
    assert.deepEqual(await owner.locator('select[name="id"] option').allTextContents(), [
      'Shared on this computer · owner',
    ]);
  } finally {
    stop.abort();
    await worker;
    await browser.close();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await db.close();
  }
});
