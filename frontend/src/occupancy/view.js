import { useMemo } from 'react';
import { useViewState, viewState } from '../viewState.js';
import { validSlot } from './model.js';
import { notify } from '../core/app.js';
import { roomViewDefaults } from '../core/occupancy.js';

// The room pages' filters (roomsInScope and classroomFinderModel in occupancy.js), the heatmap's
// and the finder's orders, the inspected block and weekends. Room occupancy and the classroom
// finder share them; clearing keeps the orders and weekends.
function fresh() {
  const { sort, ...filters } = roomViewDefaults();
  return { ...filters, heatmapSort: sort, finderSort: sort };
}
export const roomView = viewState(['occupancy', 'classrooms'], fresh, (state) => ({
  ...fresh(),
  weekends: state.weekends,
  heatmapSort: state.heatmapSort,
  finderSort: state.finderSort,
}));

// The view a page's model is worked out for: `which` is heatmap or finder, whose order is `sort`.
export function useRoomView(which) {
  const view = useViewState(roomView);
  return useMemo(() => ({ ...view, sort: view[which + 'Sort'] }), [view, which]);
}

const set = (patch) => roomView.set(patch);
const weekend = (day) => ['SATURDAY', 'SUNDAY'].includes(day);

export const rooms = {
  // Campus, building, minimum seats and classroom types narrow the rooms in scope.
  setScope(field, value) {
    if (field === 'campus') set({ campus: value, building: '' });
    else if (field === 'minSeats') set({ minSeats: Math.max(0, Number(value) || 0) });
    else set({ [field]: value });
  },
  clearScope: () => set({ types: [], campus: '', building: '', minSeats: 0, status: '', query: '' }),
  setSort: (heatmapSort) => set({ heatmapSort }),
  // The finder's day, start, end and status; an invalid window shows a notice instead of rooms.
  setWindow: (field, value) => set({ [field]: value }),
  // Search runs as you type.
  setQuery: (query) => set({ query }),
  setFinderSort: (finderSort) => set({ finderSort }),
  clearFinder: () => roomView.clear(),
  showInHeatmap() {
    const view = roomView.get();
    if (!validSlot(view)) return void notify('Choose a valid day and time first.');
    set({ weekends: view.weekends || weekend(view.day), selectedSlot: { day: view.day, start: view.start, end: view.end } });
    location.hash = 'occupancy';
  },
  toggleWeekends() {
    const weekends = !roomView.get().weekends;
    set((state) => ({ weekends, selectedSlot: !weekends && weekend(state.selectedSlot?.day) ? null : state.selectedSlot }));
  },
  inspect(day, start, end) {
    set({ selectedSlot: { day, start, end } });
    document.querySelector('#slot-heading')?.focus();
  },
  // "Find rooms for this time": the classroom finder, set to the inspected block.
  findRooms() {
    const slot = roomView.get().selectedSlot;
    if (!slot) return;
    set({ day: slot.day, start: slot.start, end: slot.end });
    location.hash = 'classrooms';
  },
  setRoomWeekends: (weekends) => set({ weekends }),
};
