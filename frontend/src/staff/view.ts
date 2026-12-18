import { useViewState, viewState } from '../viewState.ts';
import { validSlot } from './model.ts';
import { notify } from '../core/app.ts';
import { staffViewDefaults } from '../core/staff.ts';

// The teaching-staff pages' filters (staffInScope and staffFinderModel in staff.ts), their order,
// the inspected block and weekends. The finder and the weekly availability share them; clearing
// keeps the order and weekends.
/** staffViewDefaults (staff.ts). */
export type StaffView = ReturnType<typeof staffViewDefaults>;
type Scope = 'roles' | 'faculty' | 'department';

const fresh = () => staffViewDefaults();
export const staffView = viewState(['instructors'], fresh, (state) => ({ ...fresh(), weekends: state.weekends, sort: state.sort }));

export const useStaffView = () => useViewState(staffView);

const set = (patch: Partial<StaffView>) => staffView.set(patch);

export const people = {
  // Faculty, department and roles narrow the people in scope.
  setScope(field: Scope, value: string | string[]) {
    if (field === 'faculty') set({ faculty: value as string, department: '' });
    else set({ [field]: value } as Partial<StaffView>);
  },
  clearScope: () => set({ roles: [], faculty: '', department: '', status: '', query: '' }),
  clearFinder: () => staffView.clear(),
  setSort: (sort: string) => set({ sort }),
  // The finder's day, start, end and status; an invalid window shows a notice instead of people.
  setWindow: (field: 'day' | 'start' | 'end' | 'status', value: string) => set({ [field]: value }),
  // Search runs as you type.
  setQuery: (query: string) => set({ query }),
  showInWeek() {
    const view = staffView.get();
    if (!validSlot(view)) return void notify('Select a single day to highlight a slot in the weekly view.');
    set({ slot: { day: view.day, start: view.start, end: view.end } });
    location.hash = 'instructors/occupancy';
  },
  inspect(day: string, start: string, end: string) {
    set({ slot: { day, start, end } });
    document.querySelector<HTMLElement>('#staff-slot-heading')?.focus();
  },
  // "Find staff for this time": the finder, set to the inspected block.
  findStaff() {
    const slot = staffView.get().slot;
    if (!slot) return;
    set({ day: slot.day, start: slot.start, end: slot.end });
    location.hash = 'instructors';
  },
  setWeekends: (weekends: boolean) => set({ weekends }),
};
