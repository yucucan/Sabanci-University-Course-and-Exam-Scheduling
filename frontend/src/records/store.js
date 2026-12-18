import { useBridgeView } from '../bridge.js';

// frontend/records-bridge.js: the record pages (records.js) seen from React.
export const records = () => window.DefterdarRecords;

export const useRecords = (read) => useBridgeView(records, read);
