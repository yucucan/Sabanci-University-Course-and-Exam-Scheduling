import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { THEMES } from '../frontend/src/core/themes';
import { faults } from './helpers/audit';
import { addRun, FAILED, openBusyTerm, RESULTS, results, SCENES, show } from './helpers/scenes';
import { withSite } from './helpers/site';

// Every page, panel, menu, dialog and message in every theme: all text can be read, every control has a name,
// and nothing is cut off. With THEME_PICTURES=<folder> a picture of each is kept to look at.
test('every part of the site in every theme', async () => {
  await withSite(async (site) => {
    const { page, url } = site, wrong = new Map<string, string[]>(), keep = process.env.THEME_PICTURES;
    if (keep) await mkdir(keep, { recursive: true });
    const { term, state } = await openBusyTerm(site);
    const look = async (scenes: typeof SCENES) => {
      for (const scene of scenes) {
        try { await show(page, url, scene); } catch (e) { throw Error(`${scene.name}: ${(e as Error).message}`); }
        for (const theme of THEMES) {
          await page.evaluate((name) => { document.documentElement.dataset.theme = name; }, theme);
          for (const fault of await faults(page)) wrong.set(`${scene.name}: ${fault}`, [...(wrong.get(`${scene.name}: ${fault}`) || []), theme]);
          if (keep) await page.screenshot({ path: path.join(keep, `${scene.name.replace(/[^\w]+/g, '-')}.${theme}.png`) });
        }
      }
    };
    await look(SCENES);
    const run = results(state);
    await addRun(site, term, 'courses', 'ready', run.courses);
    await addRun(site, term, 'exams', 'ready', run.exams);
    await look(RESULTS);
    await site.db.query("UPDATE defterdar.jobs SET status='failed',error='Worker retry limit reached'");
    await look(FAILED);
    assert.deepEqual([...wrong].map(([what, themes]) => `${what} [${themes.length === THEMES.length ? 'all' : themes}]`), []);
    assert.deepEqual(site.errors, []);
  }, { worker: false });
});

/** The scenes at the width of a phone, and the pages in Turkish, whose words are longer. */
test('every part of the site on a phone, and in Turkish', async () => {
  await withSite(async (site) => {
    const { page, url } = site, wrong: string[] = [], keep = process.env.THEME_PICTURES;
    await openBusyTerm(site);
    const look = async (scene: (typeof SCENES)[number], where: string) => {
      try { await show(page, url, scene); } catch (e) { throw Error(`${where}, ${scene.name}: ${(e as Error).message}`); }
      for (const fault of await faults(page)) wrong.push(`${where}, ${scene.name}: ${fault}`);
      if (keep) await page.screenshot({ path: path.join(keep, `${where}-${scene.name.replace(/[^\w]+/g, '-')}.png`) });
    };
    await page.setViewportSize({ width: 375, height: 760 });
    for (const scene of SCENES) await look(scene, 'phone');
    await page.evaluate(() => localStorage.setItem('defterdar-lang', 'tr'));
    for (const scene of SCENES.filter((s) => !s.open)) await look(scene, 'Turkish phone');
    await page.setViewportSize({ width: 1100, height: 800 });
    for (const scene of SCENES.filter((s) => !s.open)) await look(scene, 'Turkish');
    assert.deepEqual(wrong, []);
    assert.deepEqual(site.errors, []);
  }, { worker: false });
});

test('the sign-in page in every theme', async () => {
  await withSite(async ({ page, url, errors }) => {
    const wrong: string[] = [], keep = process.env.THEME_PICTURES;
    await page.goto(url);
    await page.locator('input[name=password]').fill('not the password');
    await page.keyboard.press('Enter');
    await page.getByRole('alert').waitFor();
    for (const theme of THEMES) for (const width of [1440, 375]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate((name) => localStorage.setItem('defterdar-theme', name), theme);
      await page.goto(url + '/login');
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
      wrong.push(...(await faults(page)).map((fault) => `${theme}, ${width}: ${fault}`));
      // The message of a wrong password is looked at too.
      await page.locator('input[name=password]').fill('not the password');
      await page.keyboard.press('Enter');
      await page.getByRole('alert').waitFor();
      wrong.push(...(await faults(page)).map((fault) => `${theme}, ${width}, wrong password: ${fault}`));
      if (keep) await page.screenshot({ path: path.join(keep, `sign-in-${width}.${theme}.png`) });
    }
    assert.deepEqual(wrong, []);
    assert.deepEqual(errors, []);
  }, { worker: false, password: randomUUID() });
});
