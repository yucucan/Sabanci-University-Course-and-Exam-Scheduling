import { useBridgeView } from '../bridge.js';

// frontend/rules-bridge.js: the Rules page (planning.js) seen from React.
export const rules = () => window.DefterdarRules;

export const useRules = (read) => useBridgeView(rules, read);
