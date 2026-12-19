// Small helpers for page tests that drive fields by their id, as the pages name them.
import { fireEvent } from '@testing-library/react';

/** The element for a selector; fails the test when there is none. */
export function one<T extends Element = HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error('No element matches ' + selector);
  return el;
}
/** Every element for a selector, as an array. */
export const all = <T extends Element = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)];
/** Sets a field and fires its native change event, which is when a page commits it. */
export function change(selector: string, value: string) {
  fireEvent.change(one(selector), { target: { value } });
}
/** Types into a search box: search applies on input. */
export function type(selector: string, value: string) {
  fireEvent.input(one(selector), { target: { value } });
}
/** Clicks the element for a selector. */
export function click(selector: string) {
  fireEvent.click(one(selector));
}
/** Names sorted the way the pages sort them. */
export const sortedNames = (names: string[], descending = false) =>
  [...names].sort((a, b) => (descending ? -1 : 1) * a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }));
