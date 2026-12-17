'use strict';
// The Overview (#dashboard) is drawn by React (frontend/src/overview). Its model is overviewModel
// (proposal.js); this bridge hands React a view of it and the page's actions, as
// window.DefterdarOverview. "Find ways to fit all sessions" uses the classic [data-open-fit-all]
// handler (proposal.js), which opens Schedule review.
(() => {
  const channel = reactChannel();
  let cached = null;

  function emit() {
    cached = null;
    channel.notify();
  }

  window.DefterdarOverview = {
    subscribe: channel.subscribe,
    view() {
      cached ||= overviewModel();
      return cached;
    },
    restoreLegacy: () => restoreLegacyWorkspace(),
    downloadBackup: (suffix) => downloadWorkspaceBackup(suffix),
  };

  dashboard = function () {
    showReactPage('dashboard', 'overview-root', heading('Scheduling and capacity overview', 'Live academic timetable, classroom inventory, and exam readiness for Sabancı University.'));
  };

  const renderBeforeBridge = render;
  render = function () {
    renderBeforeBridge();
    emit();
  };
})();
