import { useCallback, useLayoutEffect, useRef } from 'react';

/** A form control a field hook can drive. */
export type FieldElement = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

// A native "change" listener: the value is committed when the field is left, Enter is pressed or a
// choice is made (as on the classic pages), not on every keystroke. The handler gets the element.
// Pass event "input" for a field that applies as you type, such as a search box.
export function useCommit<E extends FieldElement = FieldElement>(handler: (element: E) => void, event: 'change' | 'input' = 'change') {
  const latest = useRef(handler);
  latest.current = handler;
  const cleanup = useRef<(() => void) | null>(null);
  return useCallback((element: E | null) => {
    cleanup.current?.();
    cleanup.current = null;
    if (!element) return;
    const listener = () => latest.current(element);
    element.addEventListener(event, listener);
    cleanup.current = () => element.removeEventListener(event, listener);
  }, [event]);
}

// An uncontrolled field that shows the model's value whenever the page draws a new view (so a
// rejected entry is put back and focus stays where it is), and commits through a native "change"
// listener (see useCommit). Local re-renders, such as a slider's live readout, leave it alone.
export function useField<E extends FieldElement = FieldElement>(view: unknown, value: unknown, handler: (element: E) => void, event: 'change' | 'input' = 'change') {
  const element = useRef<E | null>(null);
  const commit = useCommit(handler, event);
  useLayoutEffect(() => {
    if (element.current && element.current.value !== String(value ?? '')) element.current.value = String(value ?? '');
  }, [view, value]);
  return useCallback(
    (el: E | null) => {
      element.current = el;
      commit(el);
    },
    [commit],
  );
}
