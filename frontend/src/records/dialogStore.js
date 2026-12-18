import { useBridgeView } from '../bridge.js';

// frontend/dialog-bridge.js: the record dialog (records.js) seen from React.
export const recordDialog = () => window.DefterdarDialog;

export const useRecordDialog = (read) => useBridgeView(recordDialog, read);
