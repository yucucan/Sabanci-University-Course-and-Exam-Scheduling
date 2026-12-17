import { useBridgeView } from '../bridge.js';

// frontend/planning-bridge.js: the scheduling engine (schedule-review.js) seen from React.
export const planning = () => window.DefterdarPlanning;

export const useBridge = (read) => useBridgeView(planning, read);
