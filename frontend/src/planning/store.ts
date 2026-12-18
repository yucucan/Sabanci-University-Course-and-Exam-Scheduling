import { useModel } from '../hooks.ts';
import { planning as actions, type Planning } from './model.ts';

// The scheduling engine (schedule-review.ts) seen from the planning pages (model.ts).
export const planning = () => actions;

// A view of the engine, worked out again after each render().
export const usePlanning = <T,>(read: (planning: Planning) => T): T => useModel(() => read(actions), []);
