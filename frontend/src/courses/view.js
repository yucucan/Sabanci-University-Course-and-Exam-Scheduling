import { viewState } from '../viewState.js';

// The Courses list's filters (courseListModel in proposal.js) and order. Clearing keeps the order.
export const FILTERS = { query: '', department: '', status: '', scheduleStatus: '', min: '', max: '' };
export const courseView = viewState(['courses'], () => ({ ...FILTERS, sort: 'code' }), (state) => ({ ...FILTERS, sort: state.sort }));

export const SORTS = [
  ['code', 'Course code: A–Z'],
  ['name', 'Course title: A–Z'],
  ['name-desc', 'Course title: Z–A'],
  ['capacity-desc', 'Capacity: highest first'],
  ['capacity', 'Capacity: lowest first'],
];
