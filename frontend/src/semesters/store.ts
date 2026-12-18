import { useEffect, useReducer } from 'react';
import { sharedSemester } from '../core/shared.js';

// frontend/src/core/shared.js owns the semester session (sign-in, saving, polling) and exposes it here.
export const shared = () => sharedSemester;

export function useShared() {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => shared().subscribe(refresh), []);
  return shared().snapshot();
}

export const handle = (action: string, form: FormData | null = null, id?: string) => shared().handle(action, form, id);
