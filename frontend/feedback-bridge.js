'use strict';
// Improvements and bugs (#feedback) is drawn by React (frontend/src/feedback). The reports live on
// this installation's shared board or, offline, in this browser (feedback.js); this bridge hands
// React those helpers as window.DefterdarFeedback. Each visit to the page counts as one, so the
// page reloads the board and the saved draft when it is opened again.
(() => {
  const channel = reactChannel();
  let cached = null,
    visit = 0,
    lastRoute = '';

  window.DefterdarFeedback = {
    subscribe: channel.subscribe,
    view() {
      cached ||= { visit, local: feedbackIsLocal() };
      return cached;
    },
    newKey: () => feedbackKey(),
    readDraft: () => readFeedbackDraft(),
    saveDraft: (draft) => saveFeedbackDraft(draft),
    clearDraft: () => clearFeedbackDraft(),
    // The board: the recent reports, from the server or this browser.
    async board(local) {
      if (local) return readLocalFeedback();
      const response = await fetch('/api/feedback');
      if (!response.ok) throw new Error();
      return (await response.json()).entries;
    },
    saveLocal: (entry) => saveLocalFeedback(entry),
    publish: (entry, key) => publishReport(entry, key),
    // Every report: kept in this browser (at once) or the server's whole archive.
    all: (local) => (local ? readLocalFeedback() : feedbackArchive()),
    download: (entries) => downloadJson('defterdar-feedback.json', entries),
    stage: (entries) => stageFeedbackArchive(entries),
    readLocal: () => readLocalFeedback(),
    readFile: (file) => readFeedbackFile(file),
  };

  feedbackPage = function () {
    showReactPage('feedback', 'feedback-root', heading('Improvements and bugs', 'Suggest a change, report a bug, or read recent feedback from other testers.'));
  };

  const renderBeforeBridge = render;
  render = function () {
    const route = currentRoute();
    if (route === 'feedback' && lastRoute !== 'feedback') visit++;
    lastRoute = route;
    cached = null;
    renderBeforeBridge();
    channel.notify();
  };
})();
