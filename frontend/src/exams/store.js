import { useBridgeView } from '../bridge.js';

// frontend/exams-bridge.js: the exam pages (exams.js) seen from React.
export const exams = () => window.DefterdarExams;

export const useExams = (read) => useBridgeView(exams, read);
