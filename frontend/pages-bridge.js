'use strict';
// The Guide (#help), the welcome page (#login) and "Page not found" are drawn by React
// (frontend/src/pages). They have no model: this bridge only shows them and draws them again after
// each render (a language change, for one), as window.DefterdarPages. It loads after the other
// bridges, so it sees which page the others drew.
(() => {
  const channel = reactChannel();
  let cached = null;
  const KNOWN = ['dashboard', 'general', 'semesters', 'timetable', 'occupancy', 'classrooms', 'planning', 'issues', 'help', 'instructors', 'courses', 'rules', 'exams', 'exam-allocation', 'feedback', 'login'];

  window.DefterdarPages = {
    subscribe: channel.subscribe,
    view() {
      cached ||= { route: currentRoute() };
      return cached;
    },
  };

  const renderBeforeBridge = render;
  render = function () {
    renderBeforeBridge();
    const page = currentRoute().split('/')[0] || 'dashboard';
    if (page === 'help') showReactPage('help', 'guide-root', heading('Defterdar guide', 'Manage scheduling data, review placements, and check capacity.'));
    else if (page === 'login') showReactPage('login', 'welcome-root', '<section class="login"><h1>Welcome to Defterdar</h1></section>');
    else if (!KNOWN.includes(page)) showReactPage('not-found', 'not-found-root', heading('Page not found', 'Use the navigation to return to your workspace.'));
    else {
      cached = null;
      return;
    }
    cached = null;
    channel.notify();
    document.title = 'Defterdar · ' + (main.querySelector('h1')?.textContent || 'Sabancı University');
  };
})();
