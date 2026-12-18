import { useBridgeView } from '../bridge.js';

// frontend/feedback-bridge.js: the feedback board (feedback.js) seen from React.
export const feedback = () => window.DefterdarFeedback;

export const useFeedback = (read) => useBridgeView(feedback, read);
