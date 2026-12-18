import { useModel } from '../classic.js';
import { planning as actions } from './model.js';

// The scheduling engine (schedule-review.js) seen from the planning pages (model.js).
export const planning = () => actions;

// A view of the engine, worked out again after each render().
export const usePlanning = (read) => useModel(() => read(actions), []);
