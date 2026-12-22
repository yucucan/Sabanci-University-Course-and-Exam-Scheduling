import { useMemo } from 'react';
import { useViewState, viewState } from '../viewState.ts';
import { validSlot } from './model.ts';
import { notify } from '../core/app.ts';
import { roomViewDefaults } from '../core/occupancy.ts';
import { t } from '../i18n.ts';

// The room pages' filters (roomsInScope and classroomFinderModel in occupancy.ts), the heatmap's
// and the finder's orders, the inspected block and weekends. Room occupancy and the classroom
// finder share them; clearing keeps the orders and weekends.
export interface Slot {
  day: string;
  start: string;
  end: string;
}
/** roomViewDefaults (occupancy.ts), with the heatmap's and the finder's orders apart. */
export interface RoomView extends Slot {
  types: string[];
  campus: string;
  building: string;
  minSeats: number;
  status: string;
  query: string;
  weekends: boolean;
  selectedSlot: Slot | null;
  heatmapSort: string;
  finderSort: string;
}
type Scope = 'types' | 'campus' | 'building' | 'minSeats';

function fresh(): RoomView {
  const { sort, ...filters } = roomViewDefaults();
  return { ...filters, heatmapSort: sort, finderSort: sort };
}
export const roomView = viewState<RoomView>(['occupancy', 'classrooms'], fresh, (state) => ({
  ...fresh(),
  weekends: state.weekends,
  heatmapSort: state.heatmapSort,
  finderSort: state.finderSort,
}));

// The view a page's model is worked out for: `which` is heatmap or finder, whose order is `sort`.
export function useRoomView(which: 'heatmap' | 'finder') {
  const view = useViewState(roomView);
  return useMemo(() => ({ ...view, sort: which === 'heatmap' ? view.heatmapSort : view.finderSort }), [view, which]);
}

const set = (patch: Partial<RoomView> | ((state: RoomView) => Partial<RoomView>)) => roomView.set(patch);
const weekend = (day: string | undefined) => ['SATURDAY', 'SUNDAY'].includes(day ?? '');

export const rooms = {
  // Campus, building, minimum seats and classroom types narrow the rooms in scope.
  setScope(field: Scope, value: string | string[]) {
    if (field === 'campus') set({ campus: value as string, building: '' });
    else if (field === 'minSeats') set({ minSeats: Math.max(0, Number(value) || 0) });
    else set({ [field]: value } as Partial<RoomView>);
  },
  clearScope: () => set({ types: [], campus: '', building: '', minSeats: 0, status: '', query: '' }),
  setSort: (heatmapSort: string) => set({ heatmapSort }),
  // The finder's day, start, end and status; an invalid window shows a notice instead of rooms.
  setWindow: (field: 'day' | 'start' | 'end' | 'status', value: string) => set({ [field]: value }),
  // Search runs as you type.
  setQuery: (query: string) => set({ query }),
  setFinderSort: (finderSort: string) => set({ finderSort }),
  clearFinder: () => roomView.clear(),
  showInHeatmap() {
    const view = roomView.get();
    if (!validSlot(view)) return void notify(t('notice.validDayTimeFirst'));
    set({ weekends: view.weekends || weekend(view.day), selectedSlot: { day: view.day, start: view.start, end: view.end } });
    location.hash = 'occupancy';
  },
  // A block of the Overview's room load: Room occupancy, with every room in scope and the block inspected.
  openBlock(day: string, start: string, end: string) {
    roomView.clear();
    set({ selectedSlot: { day, start, end } });
    location.hash = 'occupancy';
  },
  toggleWeekends() {
    const weekends = !roomView.get().weekends;
    set((state) => ({ weekends, selectedSlot: !weekends && weekend(state.selectedSlot?.day) ? null : state.selectedSlot }));
  },
  inspect(day: string, start: string, end: string) {
    set({ selectedSlot: { day, start, end } });
    document.querySelector<HTMLElement>('#slot-heading')?.focus();
  },
  // "Find rooms for this time": the classroom finder, set to the inspected block.
  findRooms() {
    const slot = roomView.get().selectedSlot;
    if (!slot) return;
    set({ day: slot.day, start: slot.start, end: slot.end });
    location.hash = 'classrooms';
  },
  setRoomWeekends: (weekends: boolean) => set({ weekends }),
};
