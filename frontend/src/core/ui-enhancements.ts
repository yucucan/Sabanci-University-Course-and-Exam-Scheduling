/* Defterdar UI Enhancements: the theme menu, EN/TR localization, and live sidebar badges. */
import { afterRender, beforeRender, data, render } from './app.ts';
import { scheduleIssues } from './staff.ts';
import { examIsAssigned } from './exams.ts';
import { DEFAULT_THEME, THEME_KEY, THEMES, isThemeChoice, type ThemeChoice, type ThemeId } from './themes.ts';
import { getLang, isMessageKey, setLang, t } from '../i18n.ts';

(function () {
  const themeChoices = document.getElementById('theme-choices');
  // jsdom and very old browsers have no matchMedia; Match device is then the light theme.
  const deviceDark = window.matchMedia?.('(prefers-color-scheme: dark)');

  let themeChoice: ThemeChoice = DEFAULT_THEME;

  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (isThemeChoice(saved)) themeChoice = saved;
  } catch (_) {}

  function applyTheme() {
    document.documentElement.dataset.theme = themeChoice === 'auto' ? (deviceDark?.matches ? 'dark' : 'light') : themeChoice;
  }

  function chooseTheme(choice: ThemeChoice) {
    themeChoice = choice;
    applyTheme();
    try { localStorage.setItem(THEME_KEY, choice); } catch (_) {}
  }

  deviceDark?.addEventListener('change', applyTheme);

  // A preview is a tiny timetable; its data-theme gives it that theme's colours from palette.css.
  function themePreview(id: ThemeId) {
    const preview = document.createElement('span');
    preview.className = 'theme-preview';
    preview.dataset.theme = id;
    for (const block of ['', 'lecture', '', 'free', 'lab', '', '', '']) {
      const cell = document.createElement('i');
      cell.className = block;
      preview.append(cell);
    }
    return preview;
  }

  function drawThemeChoices() {
    if (!themeChoices) return;
    themeChoices.setAttribute('aria-label', t('header.themeLabel'));
    if (!themeChoices.childElementCount) {
      for (const choice of ['auto', ...THEMES] as const) {
        const label = document.createElement('label');
        label.className = 'theme-choice';
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'theme';
        radio.value = choice;
        radio.checked = choice === themeChoice;
        const previews = document.createElement('span');
        previews.className = 'theme-previews';
        previews.setAttribute('aria-hidden', 'true');
        previews.append(...(choice === 'auto' ? [themePreview('light'), themePreview('dark')] : [themePreview(choice)]));
        const name = document.createElement('span');
        name.dataset.i18n = 'theme.' + choice;
        label.append(radio, previews, name);
        themeChoices.append(label);
      }
    }
  }

  themeChoices?.addEventListener('change', (ev) => {
    const value = (ev.target as HTMLInputElement).value;
    if (isThemeChoice(value)) chooseTheme(value);
  });

  // Print in the default theme: a dark one would print light text on white paper.
  window.addEventListener('beforeprint', () => { document.documentElement.dataset.theme = DEFAULT_THEME; });
  window.addEventListener('afterprint', applyTheme);

  // The sidebar and header (index.html) name their labels' keys in data-i18n (and tooltips' in
  // data-i18n-title); React draws the rest.
  function translatePageChrome() {
    document.documentElement.lang = getLang();
    drawThemeChoices();
    document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
      const key = el.dataset.i18n || '';
      if (isMessageKey(key)) el.textContent = t(key);
    });
    document.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
      const key = el.dataset.i18nTitle || '';
      if (isMessageKey(key)) el.title = t(key);
    });
    document.querySelectorAll<HTMLElement>('#lang-toggle button').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.lang === getLang());
    });
  }

  let issuesTimer: ReturnType<typeof setTimeout> | undefined;
  function updateSidebarBadges() {
    if (typeof data === 'undefined') return;
    const setBadge = (id: string, text: string, warn: boolean) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = text;
      el.hidden = text === '' || text === '0';
      el.classList.toggle('is-warn', Boolean(warn));
    };
    setBadge('badge-courses', String(data.courses?.length || 0), false);
    setBadge('badge-classrooms', String(data.classrooms?.length || 0), false);
    setBadge('badge-staff', String(data.instructors?.length || 0), false);
    if (Array.isArray(data.exams) && data.exams.length && typeof examIsAssigned === 'function') {
      const assigned = data.exams.filter(examIsAssigned).length;
      setBadge('badge-exams', `${assigned}/${data.exams.length}`, false);
    } else {
      setBadge('badge-exams', '', false);
    }
    if (window.__lastIssuesSummary) {
      setBadge('badge-issues', window.__lastIssuesSummary.len ? String(window.__lastIssuesSummary.len) : '', window.__lastIssuesSummary.hard > 0);
    } else if (typeof scheduleIssues === 'function') {
      // Count issues after the page has painted, and only once for a burst of renders:
      // a full check of a large semester takes long enough to make typing lag.
      clearTimeout(issuesTimer);
      issuesTimer = setTimeout(() => {
        if (window.__lastIssuesSummary) return;
        const issues = scheduleIssues();
        const hard = issues.filter((i) => i.severity === 'error').length;
        window.__lastIssuesSummary = { len: issues.length, hard };
        setBadge('badge-issues', issues.length ? String(issues.length) : '', hard > 0);
      }, 400);
    }
  }

  const langToggle = document.getElementById('lang-toggle');
  if (langToggle) {
    langToggle.addEventListener('click', (ev) => {
      const btn = (ev.target as Element | null)?.closest<HTMLElement>('button[data-lang]');
      const lang = btn?.dataset.lang;
      if ((lang !== 'en' && lang !== 'tr') || lang === getLang()) return;
      setLang(lang);
      render();
    });
  }

  // A click outside an open header menu closes it, as does choosing an item of the Data menu. The
  // theme menu stays open while themes are tried.
  const dataMenu = document.getElementById('header-data-menu') as HTMLDetailsElement | null;
  const themeMenu = document.getElementById('theme-menu') as HTMLDetailsElement | null;
  document.addEventListener('click', (ev) => {
    const target = ev.target as Element | null;
    for (const menu of [dataMenu, themeMenu]) {
      if (menu?.open && !menu.contains(target)) menu.open = false;
    }
    if (dataMenu && target?.closest?.('#header-data-menu button')) dataMenu.open = false;
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    for (const menu of [dataMenu, themeMenu]) {
      if (!menu?.open) continue;
      menu.open = false;
      menu.querySelector('summary')?.focus();
    }
  });

  // The issue counts are worked out again by the page (or the badges) on each render.
  beforeRender(() => {
    window.__lastIssuesSummary = null;
  });
  afterRender(() => {
    updateSidebarBadges();
    translatePageChrome();
  });

  applyTheme();
  updateSidebarBadges();
  translatePageChrome();
})();

