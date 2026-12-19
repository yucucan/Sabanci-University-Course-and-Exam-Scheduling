import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { dialog, editHooks } from '../core/app.ts';
import { recordDialogModel } from '../core/records.ts';

type DialogModel = ReturnType<typeof recordDialogModel>;
interface DialogState {
  model: DialogModel | null;
  opening: number;
  error: string;
}

// The record dialog (#editor, opened by every Add and Edit button): the record being edited, a new
// number for each opening (which draws fresh fields) and any error. The form is saved by the
// workspace's submit handler (src/core/app.ts), which reads its fields by name.
let state: DialogState = { model: null, opening: 0, error: '' };
let errorTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
// Drawn at once: code that opens the dialog reads or focuses its fields right away.
function set(patch: Partial<DialogState>) {
  state = { ...state, ...patch };
  flushSync(() => listeners.forEach((listener) => listener()));
}

export const useRecordDialog = () => useSyncExternalStore(subscribe, () => state);
export const closeDialog = () => dialog.close();

// Shown inside the dialog, which sits above the toast; it fades after six seconds.
function showError(message: string) {
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => set({ error: '' }), 6000);
  set({ error: message });
}

// Opens for edit(key, index, parent) (src/core/app.ts), which sets activeEdit first.
// `mount(dialog)` draws the dialog's React root the first time it opens. notify() (app.ts) sends an
// open dialog's errors as a "defterdar-error" event.
export function installRecordDialog(mount: (dialog: HTMLDialogElement) => void): void {
  let mounted = false;
  dialog.addEventListener('defterdar-error', (event) => showError((event as CustomEvent<string>).detail));
  editHooks.open = function (key, index, parent) {
    const model = recordDialogModel(key, index, parent);
    clearTimeout(errorTimer);
    if (!mounted) {
      mount(dialog);
      mounted = true;
    }
    set({ model, opening: state.opening + 1, error: '' });
    dialog.showModal();
  };
}
