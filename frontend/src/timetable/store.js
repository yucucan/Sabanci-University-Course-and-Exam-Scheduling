import { useModel } from '../classic.js';
import { studio as actions, timetablePageModel } from './model.js';

// The timetable studio (proposal.js) seen from the Weekly timetable (model.js).
export const studio = () => actions;

// The page's view, worked out again after each render().
export const useTimetable = () => useModel(timetablePageModel, []);
