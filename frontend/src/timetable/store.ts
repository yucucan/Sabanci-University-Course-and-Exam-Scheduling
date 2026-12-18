import { useModel } from '../hooks.ts';
import { studio as actions, timetablePageModel } from './model.ts';

// The timetable studio (proposal.js) seen from the Weekly timetable (model.ts).
export const studio = () => actions;

// The page's view, worked out again after each render().
export const useTimetable = () => useModel(timetablePageModel, []);
