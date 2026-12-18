// The site's Turkish labels (ui-enhancements.js). React pages keep their own text out of that
// script's reach, so they translate here; a language switch redraws the page.
export const t = (text: string): string => (typeof window.translateDefterdar === 'function' ? window.translateDefterdar(text) : text);
