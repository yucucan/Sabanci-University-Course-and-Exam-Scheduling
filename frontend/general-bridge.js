'use strict';
// General (#general) is drawn by React (frontend/src/general). Its model is generalModel
// (workspace.js); this bridge hands React a view of it, with each list's search and column order,
// as window.DefterdarGeneral. Add, Edit and Delete use the workspace's record dialogs (the
// [data-action] handler in app.js).
(() => {
  const channel = reactChannel();
  let cached = null;
  // Each list's search and column order; kept while the page is open.
  const tables = Object.fromEntries([...GENERAL_TABLES, ...TRAVEL_TABLES].map((key) => [key, { query: '', sort: '' }]));

  function emit() {
    cached = null;
    channel.notify();
  }

  const readOnly = () => {
    const s = window.DefterdarShared?.snapshot?.();
    return Boolean(s?.term && s.role === 'viewer');
  };

  window.DefterdarGeneral = {
    subscribe: channel.subscribe,
    view() {
      cached ||= { ...generalModel(tables), readOnly: readOnly() };
      return cached;
    },
    setQuery(key, value) {
      tables[key].query = value;
      emit();
    },
    // A column heading: ascending first, then descending.
    sortColumn(key, column) {
      tables[key].sort = tables[key].sort === column ? column + '-desc' : column;
      emit();
    },
  };

  const renderBeforeBridge = render;
  render = function () {
    renderBeforeBridge();
    if (currentRoute() === 'general') showReactPage('general', 'general-root', heading('General', 'Configure the university, teaching spaces, and academic timetable.'));
    else for (const table of Object.values(tables)) Object.assign(table, { query: '', sort: '' });
    emit();
  };
})();
