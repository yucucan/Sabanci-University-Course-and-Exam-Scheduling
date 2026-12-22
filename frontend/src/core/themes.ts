// Light or dark colours (site.css), or whichever the computer uses. index.html reads the same key
// before the first paint.
export const THEMES = ['light', 'dark'] as const;
export type Theme = (typeof THEMES)[number] | 'auto';

const KEY = 'defterdar-theme';
const device = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: dark)') : undefined;

export function theme(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'dark' || saved === 'auto') return saved;
  } catch (_) {}
  return 'light';
}
function apply(value: Theme) {
  document.documentElement.dataset.theme = value === 'auto' ? (device?.matches ? 'dark' : 'light') : value;
}
export function setTheme(value: Theme) {
  apply(value);
  try { localStorage.setItem(KEY, value); } catch (_) {}
}
/** Follows the computer, and prints dark pages in light colours. */
export function followTheme() {
  device?.addEventListener('change', () => apply(theme()));
  window.addEventListener('beforeprint', () => apply('light'));
  window.addEventListener('afterprint', () => apply(theme()));
}
