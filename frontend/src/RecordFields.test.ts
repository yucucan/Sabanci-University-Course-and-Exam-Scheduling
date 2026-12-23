import { expect, test } from 'vitest';
import { boot } from './test/boot.ts';
import { click, one } from './test/dom.ts';

test('the days to choose from are written as words, not in capitals', async () => {
  window.HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.open = true; };
  const app = await boot('small');
  app.route('courses/0');
  click('[data-action="edit"][data-key="sections"]');
  const day = one<HTMLSelectElement>('dialog[open] select[name="day"]');
  const monday = [...day.options].find((o) => o.value === 'MONDAY')!;
  expect(monday.textContent!.trim()).toMatch(/^(Monday|Pazartesi)$/);
});
