// The colours of the whole site (site.css), or light and dark as the computer has them. One choice holds for
// every page, dialog, semester and window, and for the sign-in page. index.html has the same names and reads
// the same key before the first paint.
export const THEMES = ['light', 'dark', 'iznik', 'erguvan', 'lacivert', 'contrast'] as const;
export type Theme = (typeof THEMES)[number] | 'auto';

const KEY = 'defterdar-theme';
const device = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: dark)') : undefined;

const known = (value: string | null): Theme => (value === 'auto' || (THEMES as readonly (string | null)[]).includes(value) ? (value as Theme) : 'light');
export function theme(): Theme {
  try { return known(localStorage.getItem(KEY)); } catch (_) { return 'light'; }
}
const listeners = new Set<() => void>();
export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
function apply(value: Theme) {
  document.documentElement.dataset.theme = value === 'auto' ? (device?.matches ? 'dark' : 'light') : value;
  listeners.forEach((listener) => listener());
}
export function setTheme(value: Theme) {
  try { localStorage.setItem(KEY, value); } catch (_) {}
  apply(value);
}
/** Follows the computer and the other windows of the site, and prints every theme in light colours. */
export function followTheme() {
  device?.addEventListener('change', () => apply(theme()));
  window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) apply(theme()); });
  window.addEventListener('beforeprint', () => { document.documentElement.dataset.theme = 'light'; });
  window.addEventListener('afterprint', () => apply(theme()));
}
