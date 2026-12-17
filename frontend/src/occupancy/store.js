import { useBridgeView } from '../bridge.js';

// frontend/occupancy-bridge.js: room occupancy (occupancy.js) seen from React.
export const occupancy = () => window.DefterdarOccupancy;

export const useOccupancy = (read) => useBridgeView(occupancy, read);
