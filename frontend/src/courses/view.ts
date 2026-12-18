import { viewState } from '../viewState.ts';

// The Courses list's filters (courseListModel in proposal.ts) and order. Clearing keeps the order.
export const FILTERS = { query: '', department: '', status: '', scheduleStatus: '', min: '', max: '' };
export type Filter = keyof typeof FILTERS;
export type CourseView = typeof FILTERS & { sort: string };
export const courseView = viewState<CourseView>(['courses'], () => ({ ...FILTERS, sort: 'code' }), (state) => ({ ...FILTERS, sort: state.sort }));

export const SORTS = [
  ['code', 'Course code: A–Z'],
  ['name', 'Course title: A–Z'],
  ['name-desc', 'Course title: Z–A'],
  ['capacity-desc', 'Capacity: highest first'],
  ['capacity', 'Capacity: lowest first'],
] as const;
