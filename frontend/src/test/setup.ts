// Runs before every test file (vite.config.ts): what jsdom lacks and the app uses, as in the browser.
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

window.confirm = () => true;
window.HTMLElement.prototype.scrollIntoView = function () {};
window.HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.open = true; };
window.HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) { this.open = false; };

// Components drawn with render() are removed after each test; a booted app stays for its file.
afterEach(() => cleanup());
