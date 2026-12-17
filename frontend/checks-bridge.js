'use strict';
// Schedule checks (#issues) is drawn by React (frontend/src/checks). Its model is
// scheduleChecksModel (workspace.js, over scheduleIssues); the "ways to fit everything" panel comes
// from the planning bridge. This bridge hands React a view of the findings and the severity filter,
// as window.DefterdarChecks.
(() => {
  const channel = reactChannel();
  let cached = null,
    severity = 'all';

  function emit() {
    cached = null;
    channel.notify();
  }

  function view() {
    if (cached) return cached;
    const model = scheduleChecksModel();
    cached = { ...model, severity, shown: severity === 'all' ? model.issues : model.issues.filter((i) => i.severity === severity) };
    return cached;
  }

  window.DefterdarChecks = {
    subscribe: channel.subscribe,
    view,
    // all, error (hard conflicts) or warning (advisories).
    setSeverity(value) {
      severity = value;
      if (cached) cached = { ...cached, severity, shown: severity === 'all' ? cached.issues : cached.issues.filter((i) => i.severity === severity) };
      channel.notify();
    },
  };

  issuesPage = function () {
    showReactPage('issues', 'checks-root', heading('Schedule checks & feasibility verification', 'Loading the schedule checks…'));
  };

  const renderBeforeBridge = render;
  render = function () {
    // Leaving the page shows every finding again next time.
    if (currentRoute() !== 'issues') severity = 'all';
    renderBeforeBridge();
    emit();
  };
})();
