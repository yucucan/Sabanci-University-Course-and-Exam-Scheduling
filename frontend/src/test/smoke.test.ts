import { expect, test } from 'vitest';
import { boot } from './boot.ts';

test('the app starts on the Overview', async () => {
  const app = await boot();
  app.route('dashboard');
  expect(document.querySelector('#main h1')?.textContent).toBe('Scheduling and capacity overview');
});
