import { useBridgeView } from '../bridge.js';

// frontend/overview-bridge.js: the Overview (proposal.js) seen from React.
export const overview = () => window.DefterdarOverview;

export const useOverview = (read) => useBridgeView(overview, read);
