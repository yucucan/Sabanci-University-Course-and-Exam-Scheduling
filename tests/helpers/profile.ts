import type { Page } from 'playwright-core';

// How long the page is held up by what a person does, as Chrome itself measures it.

export interface Hold {
  /** From the action until the next frame is on the screen. */
  shown: number;
  /** The longest piece of work without a break, during which nothing answers, up to a second later. */
  longest: number;
}
export async function hold(page: Page, action: string, settle = 700): Promise<Hold> {
  return page.evaluate(async ([action, settle]) => {
    let longest = 0;
    const watch = new PerformanceObserver((list) => { for (const e of list.getEntries()) longest = Math.max(longest, e.duration); });
    watch.observe({ type: 'longtask' });
    await new Promise((done) => setTimeout(done, 50));
    const from = performance.now();
    // In a task of its own, as an event of the browser is.
    await new Promise<void>((done) => setTimeout(() => { (0, eval)(action); requestAnimationFrame(() => setTimeout(done)); }));
    const shown = performance.now() - from;
    await new Promise((done) => setTimeout(done, settle as number));
    watch.disconnect();
    return { shown: Math.round(shown), longest: Math.round(longest) };
  }, [action, settle] as const);
}
/** Types into a field the way React hears it. */
export const typed = (selector: string, value: string) =>
  `(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', { bubbles: true })); })()`;
export const click = (selector: string) => `document.querySelector(${JSON.stringify(selector)}).click()`;
export const go = (route: string) => `location.hash = ${JSON.stringify(route)}`;
