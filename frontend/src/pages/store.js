import { useBridgeView } from '../bridge.js';

// frontend/pages-bridge.js: the pages with no model of their own (Guide, welcome, Page not found).
export const pages = () => window.DefterdarPages;

export const usePages = (read) => useBridgeView(pages, read);
