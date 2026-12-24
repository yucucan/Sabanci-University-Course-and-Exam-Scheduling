import settings from '@university';
import type { WeekDay } from '../../../shared/workspace.ts';
import { data } from './app.ts';

// What differs from one university to the next. The site is built with config/university.json (or the file
// UNIVERSITY_CONFIG names); the rules that an import wrote into the semester win. prototype/university.py
// reads the same settings and checks them.

interface Rules { block_minutes?: number; max_break_minutes?: number }
export interface UniversitySettings {
  name?: string;
  campus?: string;
  days?: string[];
  slots?: { first: string; count: number; minutes: number };
  protected?: { day: string; start: string; end: string }[];
  rules?: Rules;
  faculties?: Record<string, string[]>;
}
export const university = settings as UniversitySettings;
const own = (): UniversitySettings => (data.modelInputs?.university || {}) as UniversitySettings;

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
/** Minutes from the start of one teaching block to the next, and the longest break a class goes on over. */
export const blockMinutes = (): number => own().rules?.block_minutes ?? university.rules?.block_minutes ?? 60;
export const breakMinutes = (): number => own().rules?.max_break_minutes ?? university.rules?.max_break_minutes ?? 10;
export const teachingDays = (): string[] => own().days || university.days || ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
/** Teaching blocks in so many minutes (university.length in Python). */
export const blocksIn = (minutes: number): number => Math.max(1, Math.round((minutes + breakMinutes()) / blockMinutes()));

/** The usual teaching hours of a day, as minutes: the ones a new semester starts from. */
export const usualSlots = (): { start: number; end: number }[] => {
  const { first, count, minutes } = university.slots || { first: '08:40', count: 11, minutes: 50 };
  return Array.from({ length: count }, (_, i) => toMinutes(first) + i * (university.rules?.block_minutes ?? 60)).map((start) => ({ start, end: start + minutes }));
};
/** Hours in which the university holds no classes, with the usual teaching hours each of them covers. */
export const protectedHours = () => (university.protected || []).map((p) => ({
  ...p, day: p.day as WeekDay, slots: usualSlots().filter((s) => s.start < toMinutes(p.end) && toMinutes(p.start) < s.end),
}));
