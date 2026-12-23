import type { Page } from 'playwright-core';

// What a person would see wrong on the page as it is drawn: text without enough contrast, controls without a
// name, and pages that are wider than the window.
export async function faults(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    type Rgba = [number, number, number, number];
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const known = new Map<string, Rgba>();
    const rgba = (value: string): Rgba => {
      let c = known.get(value);
      if (!c) {
        canvas.canvas.width = 1;
        canvas.fillStyle = value;
        canvas.fillRect(0, 0, 1, 1);
        const d = canvas.getImageData(0, 0, 1, 1).data;
        c = [d[0], d[1], d[2], d[3] / 255];
        known.set(value, c);
      }
      return c;
    };
    const over = (top: Rgba, under: Rgba, alpha = top[3]): Rgba => [0, 1, 2].map((i) => top[i] * alpha + under[i] * (1 - alpha)).concat(1) as Rgba;
    const light = (c: Rgba) => [0.2126, 0.7152, 0.0722].reduce((n, w, i) => { const v = c[i] / 255; return n + w * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); }, 0);
    const ratio = (a: Rgba, b: Rgba) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    /** What is behind an element's text: its own fill and those of everything it lies in. */
    const behind = (el: Element): Rgba => {
      const fills: Rgba[] = [];
      for (let e: Element | null = el; e; e = e.parentElement) {
        const c = rgba(getComputedStyle(e).backgroundColor);
        if (c[3]) fills.push(c);
        if (c[3] === 1) break;
      }
      return fills.reverse().reduce((under, c) => over(c, under), [255, 255, 255, 1] as Rgba);
    };
    const found = new Set<string>();
    const name = (e: Element) => `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().replace(/ +/g, '.') : ''}`;
    const top = document.querySelector('dialog[open]') || document.body;
    const walk = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
    const checked = new Set<Element>();
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement!;
      if (!n.textContent!.trim() || checked.has(el) || ['SCRIPT', 'STYLE', 'OPTION'].includes(el.tagName)) continue;
      checked.add(el);
      if (el.closest('.sr, .skip-link, :disabled, [aria-hidden=true]') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const style = getComputedStyle(el), size = parseFloat(style.fontSize), back = behind(el), got = ratio(over(rgba(style.color), back), back);
      const least = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
      if (got < least) found.add(`contrast ${got.toFixed(1)} of “${n.textContent!.trim().slice(0, 30)}” (${name(el)})`);
    }
    for (const el of top.querySelectorAll<HTMLInputElement>('input:not([type=checkbox], [type=radio], [type=file], .sr), select, textarea')) {
      if (!el.checkVisibility() || el.disabled) continue;
      const style = getComputedStyle(el), back = behind(el), got = ratio(over(rgba(style.color), back), back);
      if (got < 4.5) found.add(`contrast ${got.toFixed(1)} in a field (${name(el)})`);
      if (el.placeholder) { const p = ratio(over(rgba(getComputedStyle(el, '::placeholder').color), back), back); if (p < 4.5) found.add(`contrast ${p.toFixed(1)} of the hint “${el.placeholder}”`); }
    }
    for (const el of top.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [role=combobox]')) {
      if (!el.checkVisibility()) continue;
      const labels = (el as HTMLInputElement).labels, by = el.getAttribute('aria-labelledby');
      if (!(el.getAttribute('aria-label') || el.textContent?.trim() || el.title || (by && document.getElementById(by)?.textContent) || (labels && [...labels].some((l) => l.textContent?.trim())))) found.add(`no name: ${name(el)}`);
    }
    for (const el of top.querySelectorAll<HTMLElement>('tr.go')) if (!el.querySelector('a[href], button')) found.add(`only the mouse can open the row “${el.textContent!.slice(0, 30)}”`);
    const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    if (wide > 1) found.add(`the page is ${wide} px too wide`);
    // A dialog or menu that goes beyond the window cannot be read or pressed.
    for (const el of document.querySelectorAll('dialog[open], .pop, .options, .side')) {
      const r = el.getBoundingClientRect();
      if (r.width && (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || (r.bottom > innerHeight + 1 && !el.closest('dialog')))) found.add(`${name(el)} goes beyond the window (${[r.left, r.top, r.right, r.bottom].map(Math.round)})`);
    }
    return [...found];
  });
}
