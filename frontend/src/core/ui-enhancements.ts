/* Defterdar UI Enhancements: Light/Dark theme toggle, EN/TR localization, and live sidebar badges. */
import { afterRender, beforeRender, data, render } from './app.ts';
import { scheduleIssues } from './staff.ts';
import { examIsAssigned } from './exams.ts';
import { getLang, isMessageKey, setLang, t } from '../i18n.ts';

(function () {
  const THEME_KEY = 'defterdar-theme';

  let currentTheme = 'light';

  try {
    const savedTheme = localStorage.getItem(THEME_KEY);
    if (savedTheme === 'dark' || savedTheme === 'light') currentTheme = savedTheme;
  } catch (_) {}

  function applyTheme(theme: string) {
    currentTheme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = currentTheme;
    try { localStorage.setItem(THEME_KEY, currentTheme); } catch (_) {}
    const btn = document.getElementById('theme-toggle');
    if (btn) {
      btn.textContent = t(currentTheme === 'dark' ? 'header.themeLight' : 'header.themeDark');
      btn.setAttribute('aria-pressed', String(currentTheme === 'dark'));
    }
  }

  // Print on light colours: dark-theme variables would print light text on white paper.
  window.addEventListener('beforeprint', () => { if (currentTheme === 'dark') document.documentElement.dataset.theme = 'light'; });
  window.addEventListener('afterprint', () => { document.documentElement.dataset.theme = currentTheme; });

  // The sidebar and header (index.html) name their labels' keys in data-i18n (and tooltips' in
  // data-i18n-title); React draws the rest.
  function translatePageChrome() {
    document.documentElement.lang = getLang();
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
    applyTheme(currentTheme);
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

  const themeBtn = document.getElementById('theme-toggle');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      applyTheme(currentTheme === 'dark' ? 'light' : 'dark');
    });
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

  document.addEventListener('click', (ev) => {
    const menu = document.getElementById('header-data-menu') as HTMLDetailsElement | null;
    const target = ev.target as Element | null;
    if (menu && menu.open && !menu.contains(target)) {
      menu.open = false;
    }
    if (menu && target?.closest?.('#header-data-menu button')) {
      menu.open = false;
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

  applyTheme(currentTheme);
  updateSidebarBadges();
  translatePageChrome();
})();

