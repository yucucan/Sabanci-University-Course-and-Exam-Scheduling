import { beforeAll, beforeEach, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { click, one } from '../test/dom.ts';

// "Are you sure?" questions are asked in the page's own dialog. test/setup.ts answers yes for the other
// test files; here the dialog waits, as in a browser.
let app: Awaited<ReturnType<typeof boot>>;
let confirm: typeof import('./confirm.ts');
const dialog = () => one<HTMLDialogElement>('#confirm-dialog');

beforeAll(async () => {
  window.HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.open = true; };
  app = await boot('small');
  confirm = await import('./confirm.ts');
});
beforeEach(() => app.route('general'));

test('Delete asks first: Cancel keeps the record, Delete removes it', async () => {
  const { data } = await import('./app.ts');
  const before = data.softConstraints.length;
  app.route('rules');
  const remove = () => click('[data-action="delete"][data-key="softConstraints"]');
  remove();
  expect(dialog().open).toBe(true);
  expect(one('#confirm-question').textContent).toContain('Delete this record?');
  expect(one('#confirm-yes').textContent).toBe('Delete');
  click('#confirm-no');
  expect(dialog().open).toBe(false);
  expect(data.softConstraints).toHaveLength(before);
  remove();
  click('#confirm-yes');
  expect(dialog().open).toBe(false);
  expect(data.softConstraints).toHaveLength(before - 1);
});

test('Escape and leaving the page mean no', async () => {
  const escaped = confirm.asked({ text: 'Sure?', action: 'common.delete' });
  dialog().close();
  dialog().dispatchEvent(new Event('close'));
  expect(await escaped).toBe(false);
  const left = confirm.asked({ text: 'Sure?', action: 'common.delete' });
  window.dispatchEvent(new Event('hashchange'));
  expect(await left).toBe(false);
  expect(dialog().open).toBe(false);
});

test('a second question right after a yes stays open', async () => {
  let second = '';
  confirm.ask({ text: 'One?', action: 'common.delete' }, () =>
    confirm.ask({ text: 'Two?', action: 'common.delete' }, () => (second = 'yes'), () => (second = 'no')));
  click('#confirm-yes');
  dialog().dispatchEvent(new Event('close'));
  expect(dialog().open).toBe(true);
  expect(one('#confirm-question').textContent).toBe('Two?');
  click('#confirm-yes');
  expect(second).toBe('yes');
});
