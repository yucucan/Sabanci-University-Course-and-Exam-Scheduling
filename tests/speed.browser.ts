import { test } from 'node:test';
import assert from 'node:assert/strict';
import { click, go, hold, typed } from './helpers/profile';
import { fallTerm, openTerm, withSite } from './helpers/site';

// With a term as large as Fall 2026 (over 1,000 weekly meetings, 320 exams) on a processor slowed down four
// times (twice on GitHub, whose computers are slower), as on an old laptop, nothing holds the page up for long. The limits are about twice what the site
// needs, so that a busy computer passes and a page that has become slow does not.
test('a large semester does not hold the page up', async () => {
  const state = fallTerm();
  const meetings = state.courses.flatMap((c: { sections: object[]; labs: object[] }) => [...c.sections, ...c.labs])
    .reduce((n: number, s: { additionalMeetings?: object[] }) => n + 1 + (s.additionalMeetings?.length || 0), 0);
  assert.ok(meetings >= 1000 && state.exams.length >= 300, `${meetings} meetings, ${state.exams.length} exams`);
  await withSite(async (site) => {
    const { page, context } = site;
    await openTerm(site, 'Fall 2026', state);
    await page.waitForTimeout(1000);
    await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: process.env.CI ? 2 : 4 });
    const slow: string[] = [];
    const within = async (what: string, limit: number, action: string, settle?: number) => {
      const { longest } = await hold(page, action, settle);
      console.log(`${what}: ${longest} ms`);
      if (longest > limit) slow.push(`${what} holds the page up for ${longest} ms; at most ${limit}`);
    };

    // Opening: the longest single piece of work until the page and its cover are drawn.
    await context.addInitScript(() => {
      const w = window as unknown as { held: number };
      w.held = 0;
      new PerformanceObserver((list) => { for (const e of list.getEntries()) w.held = Math.max(w.held, e.duration); }).observe({ type: 'longtask', buffered: true });
    });
    await page.reload();
    await page.waitForFunction(() => {
      const c = document.querySelector<HTMLCanvasElement>('#spine canvas');
      return c && c.getContext('2d')!.getImageData(c.width / 2, c.height / 2, 1, 1).data[3] === 255;
    }, null, { timeout: 60_000 });
    await page.waitForTimeout(800);
    const opening = Math.round(await page.evaluate(() => (window as unknown as { held: number }).held));
    console.log(`opening the site: ${opening} ms`);
    if (opening > 1500) slow.push(`opening the site holds the page up for ${opening} ms; at most 1500`);

    for (const route of ['timetable', 'problems', 'exams', 'exams/list', 'courses', 'courses/0', 'classrooms', 'classrooms/use', 'staff', 'staff/0', 'rules', 'settings', 'overview']) await within('#' + route, 700, go(route));
    await within('#print/room', 900, go('print/room'));
    await within('#print/person', 900, go('print/person'));
    await within('typing in the list of courses', 700, go('courses') + ';' + typed('.r1 .search input', 'cs'));

    // An edit: choosing a class, locking it, saving, and the answer of the server.
    await page.evaluate(go('timetable'));
    await page.locator('.week .cls').first().waitFor();
    await within('choosing a class', 700, click('.week .cls'));
    await within('its lock', 250, click('.side .switch input'));
    await within('saving it', 900, click('.side .acts .primary'), 3000);
    assert.deepEqual(slow, []);
    assert.deepEqual(site.errors, []);
  }, { worker: false });
});
