'use strict';
// The record dialog (#editor, opened by every Add and Edit button) is drawn by React
// (frontend/src/records/RecordDialog.jsx). Its model is recordDialogModel (records.js); this bridge
// opens it and hands React the record being edited and any error, as window.DefterdarDialog. The
// form is saved by the workspace's submit handler (app.js), which reads its fields by name.
(() => {
  const channel = reactChannel();
  let cached = null,
    model = null,
    // A new number for each opening draws fresh fields.
    opening = 0,
    error = '',
    errorTimer = 0,
    mounted = false;

  function emit() {
    cached = null;
    channel.notify();
  }

  window.DefterdarDialog = {
    subscribe: channel.subscribe,
    view() {
      cached ||= { model, opening, error };
      return cached;
    },
    close: () => dialog.close(),
    // Shown inside the dialog, which sits above the toast; it fades after six seconds.
    showError(message) {
      error = message;
      clearTimeout(errorTimer);
      errorTimer = setTimeout(() => {
        error = '';
        emit();
      }, 6000);
      emit();
    },
  };

  edit = function (key, index, parent) {
    activeEdit = { key, index, parent };
    model = recordDialogModel(key, index, parent);
    opening++;
    error = '';
    clearTimeout(errorTimer);
    if (!mounted && window.DefterdarReact) {
      // Like the pages' hosts: classic decorations (ui-enhancements.js) leave it alone.
      dialog.dataset.reactRoot = '';
      window.DefterdarReact.mount('record-dialog', dialog);
      mounted = true;
    }
    emit();
    dialog.showModal();
  };
})();
