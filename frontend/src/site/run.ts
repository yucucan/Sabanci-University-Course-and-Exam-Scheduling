import { useSyncExternalStore } from 'react';
import { data, persist, render } from '../core/app.ts';
import { checkpoint } from '../core/workspace.ts';
import { semesters } from '../core/shared.ts';
import { assistantsTeach } from '../core/staff.ts';
import type { RunMode, RunSettings } from '../core/semester-types.ts';
import { siteRules, type Level, type SiteRules } from './model.ts';

// Settings of a scheduling run: what the planner chose in "Create timetable" plus the Rules page.

export interface Solver { ready: boolean; reason: string; checked: Date }
let solver: Solver | null = null;
let checking: Promise<void> | null = null;
const listeners = new Set<() => void>();
/** Asks the server whether the solver can run there; `fresh` checks again instead of using a recent answer. */
export function checkSolver(fresh = false): Promise<void> {
  if (!semesters.snapshot().online) return Promise.resolve();
  if (!checking) {
    checking = ask(fresh);
    listeners.forEach((l) => l());
  }
  return checking;
}
async function ask(fresh: boolean) {
  const status = await fetch('/api/solver' + (fresh ? '?fresh=1' : '')).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  solver = { ready: Boolean(status?.ready), reason: status?.reason || (status ? '' : 'missing'), checked: new Date() };
  checking = null;
  listeners.forEach((l) => l());
}
export function useSolver(): { solver: Solver | null; checking: boolean } {
  const value = useSyncExternalStore((l) => { listeners.add(l); return () => void listeners.delete(l); }, () => solver);
  const busy = useSyncExternalStore((l) => { listeners.add(l); return () => void listeners.delete(l); }, () => Boolean(checking));
  return { solver: value, checking: busy };
}

/** What each preference of the Rules page weighs when the workbook does not say. */
export const PREFERENCES = { moved: 10, room_change: 5, instructor_pref: 0.1, faculty_hour: 3, morning_rec: 2 } as const;
export type Preference = keyof typeof PREFERENCES;
const FACTOR: Record<Level, number> = { low: 0.2, medium: 1, high: 5 };
export const levelOf = (key: Preference): Level => siteRules().levels?.[key] || 'medium';
function weightOf(key: Preference): number {
  const row = data.modelInputs?.course?.tables?.weights?.find((w) => w.name === key);
  return (typeof row?.weight === 'number' ? row.weight : PREFERENCES[key]) * FACTOR[levelOf(key)];
}

export function courseRun(mode: RunMode, options: { minutes: number; margin: number }): RunSettings & { capacityMargin: number } {
  const team = Boolean(solver?.ready), rules = siteRules();
  const weights: Record<string, number> = { morning_rec: weightOf('morning_rec'), instructor_pref: weightOf('instructor_pref') };
  if (team) weights.faculty_hour = weightOf('faculty_hour');
  // A fresh start keeps to the published times and rooms only as far as the Rules page asks.
  weights.moved = weightOf('moved');
  weights.room_change = weightOf('room_change');
  // As on the Problems page: sections of a course that one person teaches at the same time are one class.
  const relaxations: Record<string, unknown> = { nonLectureStaff: assistantsTeach(), teamLectures: true };
  if (rules.unavailability === false) relaxations.ignoreUnavailability = true;
  if (rules.capacity === false) relaxations.allowOverflow = true;
  if (rules.together === false) relaxations.academicBlocks = 'soft';
  return {
    seconds: Math.min(team ? 900 : 120, Math.round(options.minutes * 60)),
    ...(team ? { engine: 'team' as const, leaveOut: true } : {}),
    ...(mode === 'restart' ? {} : { keep: mode }),
    capacityMargin: options.margin,
    weights,
    relaxations,
  };
}

export { assistantsTeach };
export function setAssistantsTeach(on: boolean) {
  if (on === assistantsTeach()) return;
  checkpoint();
  for (const course of data.courses) for (const lab of course.labs) lab.staffPolicy = on ? 'Coordinator Only' : 'Check Conflicts';
  persist();
  render();
}
/** Changes the rules of the Rules page (modelInputs.rules). */
export function setRules(change: SiteRules) {
  checkpoint();
  data.modelInputs ??= {};
  data.modelInputs.rules = { ...siteRules(), ...change };
  persist();
  render();
}
