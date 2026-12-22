/* The colour themes, in the order the theme menu shows them. Each id is a [data-theme="…"] block of
   palette.css and a theme.<id> label in src/i18n. */
export const THEMES = ['light', 'iznik', 'erguvan', 'contrast', 'dark', 'bosphorus', 'coffee'] as const;
export type ThemeId = (typeof THEMES)[number];

/** What the menu saves: a theme, or 'auto' to follow the device between light and dark. */
export type ThemeChoice = ThemeId | 'auto';

/** index.html reads the same key and default before the first paint. */
export const THEME_KEY = 'defterdar-theme';
export const DEFAULT_THEME: ThemeId = 'light';

export const isThemeChoice = (value: string | null): value is ThemeChoice =>
  value === 'auto' || (THEMES as readonly (string | null)[]).includes(value);
