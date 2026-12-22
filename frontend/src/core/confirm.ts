import { t, type MessageKey } from '../i18n.ts';

// Questions before a change that replaces or deletes work. The browser's own confirm box ignores the
// site's theme and language, so they are asked in <dialog id="confirm-dialog"> (index.html). It waits
// without stopping the page, so what follows a yes goes in `yes`; Cancel, Escape and going to another
// page mean no.
interface Question {
  text: string;
  /** What the button that agrees does: "Delete", "Replace data". */
  action: MessageKey;
  /** Red button, for a deletion or a discard. */
  danger?: boolean;
}

let cancelOpen: (() => void) | null = null;

export function ask({ text, action, danger }: Question, yes: () => void, no: () => void = () => {}): void {
  cancelOpen?.();
  const dialog = document.querySelector<HTMLDialogElement>('#confirm-dialog')!;
  const agree = dialog.querySelector<HTMLButtonElement>('#confirm-yes')!;
  const refuse = dialog.querySelector<HTMLButtonElement>('#confirm-no')!;
  dialog.querySelector('#confirm-question')!.textContent = text;
  // An error shown in the dialog earlier (notify, app.ts) belongs to the question before this one.
  dialog.querySelector('.dialog-error')?.remove();
  agree.textContent = t(action);
  agree.className = danger ? 'danger' : 'primary';
  refuse.textContent = t('records.cancel');
  const finish = (next: () => void) => {
    cancelOpen = null;
    dialog.close();
    next();
  };
  cancelOpen = () => finish(no);
  agree.onclick = () => finish(yes);
  refuse.onclick = () => finish(no);
  // Escape closes the dialog itself. The event comes late, when the next question may already be open.
  dialog.onclose = () => {
    if (!dialog.open) cancelOpen?.();
  };
  dialog.showModal();
}

/** The same question for code that awaits its answer. */
export const asked = (question: Question): Promise<boolean> =>
  new Promise((resolve) => ask(question, () => resolve(true), () => resolve(false)));

window.addEventListener('hashchange', () => cancelOpen?.());
