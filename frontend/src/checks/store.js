import { useBridgeView } from '../bridge.js';

// frontend/checks-bridge.js: Schedule checks (workspace.js) seen from React.
export const checks = () => window.DefterdarChecks;

export const useChecks = (read) => useBridgeView(checks, read);
