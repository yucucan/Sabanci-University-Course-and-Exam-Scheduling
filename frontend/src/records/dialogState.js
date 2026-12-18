import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { editHooks } from '../core/app.js';
import { dialog } from '../core/app.js';
import { recordDialogModel } from '../core/records.js';

// The record dialog (#editor, opened by every Add and Edit button): the record being edited, a new
// number for each opening (which draws fresh fields) and any error. The form is saved by the
// workspace's submit handler (app.js), which reads its fields by name.
let state = { model: null, opening: 0, error: '' };
let errorTimer = 0;
const listeners = new Set();
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
// Drawn at once: code that opens the dialog reads or focuses its fields right away.
function set(patch) {
  state = { ...state, ...patch };
  flushSync(() => listeners.forEach((listener) => listener()));
}

export const useRecordDialog = () => useSyncExternalStore(subscribe, () => state);
export const closeDialog = () => dialog.close();

// Shown inside the dialog, which sits above the toast; it fades after six seconds.
function showError(message) {
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => set({ error: '' }), 6000);
  set({ error: message });
}

// Opens for edit(key, index, parent) (src/core/app.js), which sets activeEdit first. `mount(dialog)` draws the dialog's
// React root the first time it opens. notify() (app.js) sends an open dialog's errors as a
// "defterdar-error" event.
export function installRecordDialog(mount) {
  const editor = dialog;
  let mounted = false;
  editor.addEventListener('defterdar-error', (event) => showError(event.detail));
  editHooks.open = function (key, index, parent) {
    const model = recordDialogModel(key, index, parent);
    clearTimeout(errorTimer);
    if (!mounted) {
      mount(editor);
      mounted = true;
    }
    set({ model, opening: state.opening + 1, error: '' });
    editor.showModal();
  };
}
