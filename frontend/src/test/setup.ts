// Runs before every test file (vite.config.mjs): what jsdom lacks and the app uses, as in the browser.
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

window.HTMLElement.prototype.scrollIntoView = function () {};
window.scrollTo = () => {};
// The tests read the English texts; a test of the Turkish asks for it with setLang('tr').
localStorage.setItem('defterdar-lang', 'en');
// The marbled covers are drawn only where there is a canvas.
window.HTMLCanvasElement.prototype.getContext = () => null;
// "Are you sure?" questions (src/core/confirm.ts) are answered yes at once; confirm.test.ts answers them itself.
window.HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.open = true;
  if (this.id === 'confirm-dialog') this.querySelector<HTMLButtonElement>('#confirm-yes')!.click();
};
window.HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) { this.open = false; };

// An error the page does not handle (in an event handler, say) fails the test it happened in, as the
// browser would show it in the console rather than throw it at the test.
const pageErrors: unknown[] = [];
window.addEventListener('error', (event) => pageErrors.push(event.error || event.message));

// Components drawn with render() are removed after each test; a booted app stays for its file.
afterEach(() => {
  cleanup();
  const errors = pageErrors.splice(0);
  if (errors.length) throw new Error('The page raised an error: ' + errors.map(String).join('; '));
});
