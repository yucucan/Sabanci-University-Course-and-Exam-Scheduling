'use strict';
// Record pages (#courses/edit/N, #instructors/edit/N, #classrooms/edit/N) are drawn by React
// (frontend/src/records). Their model is recordPageModel (records.js); this bridge hands React a
// view of it and the page's actions, as window.DefterdarRecords. The details form is saved by the
// workspace's submit handler and the lists use the record dialogs (app.js).
(() => {
  const channel = reactChannel();
  let cached = null,
    shown = '';
  // The search and column order of a course's lists; kept while the record is open.
  const fresh = () => ({ sections: { query: '', sort: '' }, labs: { query: '', sort: '' }, distributions: { query: '', sort: '' } });
  let tables = fresh();

  function emit() {
    cached = null;
    channel.notify();
  }

  const readOnly = () => {
    const s = window.DefterdarShared?.snapshot?.();
    return Boolean(s?.term && s.role === 'viewer');
  };
  const route = () => {
    const [key, , index] = currentRoute().split('/');
    return { key, index: Number(index) };
  };

  window.DefterdarRecords = {
    subscribe: channel.subscribe,
    view() {
      if (cached) return cached;
      const { key, index } = route();
      cached = { ...recordPageModel(key, index, tables), readOnly: readOnly() };
      return cached;
    },
    setQuery(child, value) {
      tables[child].query = value;
      emit();
    },
    // A column heading: ascending first, then descending.
    sortColumn(child, column) {
      tables[child].sort = tables[child].sort === column ? column + '-desc' : column;
      emit();
    },
    cycleAvailability(key, index, slot) {
      cycleAvailability(key, index, slot);
      emit();
    },
  };

  detail = function (key, index) {
    showReactPage('record', 'record-root', heading('Record', 'Loading the record…'));
  };

  const renderBeforeBridge = render;
  render = function () {
    const [page, action, index] = currentRoute().split('/');
    const now = action === 'edit' ? page + '/' + index : '';
    if (now !== shown) tables = fresh();
    shown = now;
    cached = null;
    renderBeforeBridge();
    emit();
    // The page is drawn again only now, so the title set during render named the previous record.
    if (now) document.title = 'Defterdar · ' + (main.querySelector('h1')?.textContent || 'Sabancı University');
  };
})();
