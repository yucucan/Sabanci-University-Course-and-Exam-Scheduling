import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { openBusyTerm, SCENES, show } from './helpers/scenes';
import { withSite } from './helpers/site';

/** Goes through the page with Tab alone, and says which controls it never reached, which did not show that they
 *  had the focus, and which had it while something else covered them. */
async function tabbed(page: Page): Promise<string[]> {
  await page.evaluate(() => {
    const w = window as unknown as { walk: { seen: Set<Element>; wrong: Set<string>; step(): boolean; rest(): string[] } };
    const name = (e: Element) => `${e.tagName.toLowerCase()} “${(e.getAttribute('aria-label') || (e as HTMLInputElement).labels?.[0]?.textContent || e.textContent || (e as HTMLInputElement).name || '').trim().slice(0, 40)}”`;
    const scope = () => document.querySelector('dialog[open]') || document.body;
    const look = (e: Element) => { const s = getComputedStyle(e); return [s.outlineStyle === 'none' ? '' : s.outline, s.boxShadow, s.borderColor, s.backgroundColor].join('|'); };
    const around = (e: Element) => [e, e.parentElement!, e.nextElementSibling, e.closest('label'), e.closest('label')?.querySelector('span')].filter(Boolean).map((x) => look(x!)).join('#');
    const seen = new Set<Element>(), wrong = new Set<string>();
    w.walk = {
      seen, wrong,
      step() {
        const e = document.activeElement as HTMLElement | null;
        if (!e || e === document.body) return false;
        if (seen.has(e)) return true;
        seen.add(e);
        if (!scope().contains(e)) wrong.add(`the focus left the dialog, to ${name(e)}`);
        const focused = around(e), r = e.getBoundingClientRect();
        const x = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), y = r.top + Math.min(r.height / 2, 10);
        const top = document.elementFromPoint(x, y);
        if (r.width > 2 && !(top && (e.contains(top) || top.contains(e) || top.closest('label')?.contains(e)))) wrong.add(`${name(e)} has the focus behind something else, or out of sight`);
        const list = document.querySelector('.options');
        if (!list || !e.matches('[role=combobox]')) {
          e.blur();
          if (around(e) === focused) wrong.add(`${name(e)} does not show the focus`);
          e.focus({ preventScroll: true });
        }
        return true;
      },
      rest() {
        for (const e of scope().querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary, [tabindex="0"]')) {
          if (seen.has(e) || (e as HTMLButtonElement).disabled || e.tabIndex < 0 || !e.checkVisibility({ visibilityProperty: true })) continue;
          // One radio button of a group takes the focus; the arrows go through the others.
          if (e.matches('[type=radio]') && [...seen].some((s) => s.matches('[type=radio]') && (s as HTMLInputElement).name === (e as HTMLInputElement).name)) continue;
          wrong.add(`Tab never reaches ${name(e)}`);
        }
        return [...wrong];
      },
    };
  });
  type Walk = { walk: { step(): boolean; rest(): string[]; seen: Set<Element> } };
  // Two rounds without a new control: everything has been visited.
  for (let i = 0, last = 0, same = 0; i < 700 && same < 6; i++) {
    await page.keyboard.press('Tab');
    const count = await page.evaluate(() => { const { walk } = window as unknown as Walk; walk.step(); return walk.seen.size; });
    same = count === last ? same + 1 : 0;
    last = count;
  }
  return page.evaluate(() => (window as unknown as Walk).walk.rest());
}

test('everything can be reached and seen with the keyboard alone', async () => {
  await withSite(async (site) => {
    await openBusyTerm(site);
    const wrong: string[] = [];
    for (const scene of SCENES) {
      if (/message|print\//.test(scene.name)) continue;
      await show(site.page, site.url, scene);
      if (scene.route === 'settings/solver') await site.page.getByRole('button', { name: 'Check again' }).waitFor({ timeout: 20_000 });
      wrong.push(...(await tabbed(site.page)).map((w) => `${scene.name}: ${w}`));
    }
    assert.deepEqual(wrong, []);
    assert.deepEqual(site.errors, []);
  }, { worker: false });
});

/** What was opened with Enter takes the focus; Escape closes it and gives the focus back. */
const OPENERS: { name: string; route: string; opener: (page: Page) => ReturnType<Page['locator']>; box: string; then?: (page: Page) => Promise<unknown> }[] = [
  { name: 'export menu', route: 'overview', opener: (p) => p.getByRole('button', { name: 'Export' }), box: '.pop' },
  { name: 'class panel', route: 'timetable', opener: (p) => p.locator('.week .cls').nth(2), box: '.side' },
  { name: 'classes without a time', route: 'timetable', opener: (p) => p.getByRole('button', { name: /without a time/ }), box: '.side' },
  { name: 'rename', route: 'overview', opener: (p) => p.locator('.r1 button.sem'), box: 'dialog[open]', then: async (p) => { await p.getByRole('button', { name: 'Rename' }).focus(); await p.keyboard.press('Enter'); } },
  { name: 'create dialog', route: 'timetable', opener: (p) => p.getByRole('button', { name: 'Create timetable' }), box: 'dialog[open]' },
  { name: 'exam panel', route: 'exams/list', opener: (p) => p.locator('tbody tr button').nth(3), box: '.side' },
  { name: 'exam periods', route: 'exams', opener: (p) => p.getByRole('button', { name: 'Exam periods' }), box: 'dialog[open]' },
  { name: 'add course', route: 'courses', opener: (p) => p.getByRole('button', { name: 'Add course' }), box: 'dialog[open]' },
  { name: 'add group', route: 'rules/together', opener: (p) => p.getByRole('button', { name: 'Add group' }).first(), box: 'dialog[open]' },
];
test('what the keyboard opens takes the focus, and gives it back when it closes', async () => {
  await withSite(async (site) => {
    const { page, url } = site, wrong: string[] = [];
    await openBusyTerm(site);
    for (const { name, route, opener, box, then } of OPENERS) {
      await show(page, url, { name, route });
      const from = opener(page);
      await from.focus();
      const label = await from.textContent();
      await page.keyboard.press('Enter');
      await then?.(page);
      await page.locator(box).waitFor();
      await page.waitForTimeout(60);
      const inside = await page.evaluate((b) => Boolean(document.querySelector(b)?.contains(document.activeElement)), box);
      // The menu follows its button, so the next Tab goes into it.
      if (!inside && name !== 'export menu') wrong.push(`${name}: opened, but the focus stayed on ${await page.evaluate(() => document.activeElement?.tagName)}`);
      await page.keyboard.press('Escape');
      await page.locator(box).waitFor({ state: 'detached' }).catch(() => page.locator(box).waitFor({ state: 'hidden' }));
      await page.waitForTimeout(60);
      const back = await page.evaluate(() => document.activeElement?.textContent);
      if (back !== label) wrong.push(`${name}: closed, but the focus went to ${await page.evaluate(() => document.activeElement?.tagName)}`);
    }
    assert.deepEqual(wrong, []);
    assert.deepEqual(site.errors, []);
  }, { worker: false });
});
