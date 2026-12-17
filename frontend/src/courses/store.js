import { useBridgeView } from '../bridge.js';

// frontend/courses-bridge.js: the Courses list (proposal.js, planning.js) seen from React.
export const courses = () => window.DefterdarCourses;

export const useCourses = (read) => useBridgeView(courses, read);
