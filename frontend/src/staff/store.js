import { useBridgeView } from '../bridge.js';

// frontend/staff-bridge.js: the teaching-staff pages (staff.js) seen from React.
export const staff = () => window.DefterdarStaff;

export const useStaff = (read) => useBridgeView(staff, read);
