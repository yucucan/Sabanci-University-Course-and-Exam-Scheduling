import { useViewState, viewState } from '../viewState.js';
import { validSlot } from './model.js';
import { notify } from '../core/app.js';
import { staffViewDefaults } from '../core/staff.js';

// The teaching-staff pages' filters (staffInScope and staffFinderModel in staff.js), their order,
// the inspected block and weekends. The finder and the weekly availability share them; clearing
// keeps the order and weekends.
const fresh = () => staffViewDefaults();
export const staffView = viewState(['instructors'], fresh, (state) => ({ ...fresh(), weekends: state.weekends, sort: state.sort }));

export const useStaffView = () => useViewState(staffView);

const set = (patch) => staffView.set(patch);

export const people = {
  // Faculty, department and roles narrow the people in scope.
  setScope(field, value) {
    if (field === 'faculty') set({ faculty: value, department: '' });
    else set({ [field]: value });
  },
  clearScope: () => set({ roles: [], faculty: '', department: '', status: '', query: '' }),
  clearFinder: () => staffView.clear(),
  setSort: (sort) => set({ sort }),
  // The finder's day, start, end and status; an invalid window shows a notice instead of people.
  setWindow: (field, value) => set({ [field]: value }),
  // Search runs as you type.
  setQuery: (query) => set({ query }),
  showInWeek() {
    const view = staffView.get();
    if (!validSlot(view)) return void notify('Select a single day to highlight a slot in the weekly view.');
    set({ slot: { day: view.day, start: view.start, end: view.end } });
    location.hash = 'instructors/occupancy';
  },
  inspect(day, start, end) {
    set({ slot: { day, start, end } });
    document.querySelector('#staff-slot-heading')?.focus();
  },
  // "Find staff for this time": the finder, set to the inspected block.
  findStaff() {
    const slot = staffView.get().slot;
    if (!slot) return;
    set({ day: slot.day, start: slot.start, end: slot.end });
    location.hash = 'instructors';
  },
  setWeekends: (weekends) => set({ weekends }),
};
