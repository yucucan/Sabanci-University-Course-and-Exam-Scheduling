import { useBridgeView } from '../bridge.js';

// frontend/timetable-bridge.js: the timetable studio (proposal.js) seen from React.
export const studio = () => window.DefterdarTimetable;

export const useTimetable = () => useBridgeView(studio, (b) => b.view());
