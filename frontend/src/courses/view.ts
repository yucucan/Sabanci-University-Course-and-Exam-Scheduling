import { viewState } from '../viewState.ts';
import type { MessageKey } from '../i18n.ts';

// The Courses list's filters (courseListModel in proposal.ts) and order. Clearing keeps the order.
export const FILTERS = { query: '', department: '', status: '', scheduleStatus: '', min: '', max: '' };
export type Filter = keyof typeof FILTERS;
export type CourseView = typeof FILTERS & { sort: string };
export const courseView = viewState<CourseView>(['courses'], () => ({ ...FILTERS, sort: 'code' }), (state) => ({ ...FILTERS, sort: state.sort }));

export const SORTS: [string, MessageKey][] = [
  ['code', 'courses.courseCodeAZ'],
  ['name', 'courses.courseTitleAZ'],
  ['name-desc', 'courses.courseTitleZA'],
  ['capacity-desc', 'planning.capacityHighestFirst'],
  ['capacity', 'planning.capacityLowestFirst'],
];
