import { useBridgeView } from '../bridge.js';

// frontend/general-bridge.js: General (workspace.js) seen from React.
export const general = () => window.DefterdarGeneral;

export const useGeneral = (read) => useBridgeView(general, read);
