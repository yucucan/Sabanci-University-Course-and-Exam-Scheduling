import { useEffect, useReducer } from 'react';

// frontend/shared.js owns the semester session (sign-in, saving, polling) and exposes it here.
export const shared = () => window.DefterdarShared;

export function useShared() {
  const [, refresh] = useReducer((n) => n + 1, 0);
  useEffect(() => shared().subscribe(refresh), []);
  return shared().snapshot();
}

export const handle = (action, form = null, id) => shared().handle(action, form, id);

export const lang = () => (typeof window.getDefterdarLang === 'function' ? window.getDefterdarLang() : 'en');
