import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { openTerm, pythonOf, withSite } from './helpers/site';

// The Excel files of the invented universities, with their finals and midterms, say the same as the semester and
// break no rule. The judge is independent/checker.py, which shares no code with the site.
test('what every university downloads is what it planned', async () => {
  const universities = JSON.parse(readFileSync('frontend/src/test/universities.json', 'utf8'));
  // One day with two periods for midterms, a free hour between them.
  const day = universities.lakeside.examWindows.find((w: { type: string }) => w.type === 'Midterm');
  universities.lakeside.examWindows.push({ ...day, start: '22:30', end: '23:30' });
  const wrong: string[] = [];
  await Promise.all(Object.entries(universities).map(([name, state]) => withSite(async (site) => {
    const { page } = site;
    await openTerm(site, name, state);
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const files = await site.download(() => page.getByRole('button', { name: /Whole semester, Excel/ }).click(), 2);
    const semester = path.join(site.files, `${name}.json`);
    writeFileSync(semester, JSON.stringify(state));
    const exams = files.find((f) => /exams/i.test(path.basename(f)))!, courses = files.find((f) => f !== exams)!;
    const judged = spawnSync(pythonOf(), ['-m', 'independent.checker', semester, semester, '--engine', 'team', '--courses-xlsx', courses, '--exams-xlsx', exams],
      { encoding: 'utf8', maxBuffer: 50_000_000, env: { ...process.env, PYTHONUTF8: '1' } });
    if (judged.status !== 0) wrong.push(`${name}: ${(judged.stdout + judged.stderr).slice(0, 1500)}`);
    assert.deepEqual(site.errors, []);
  }, { worker: false })));
  assert.deepEqual(wrong, []);
});
