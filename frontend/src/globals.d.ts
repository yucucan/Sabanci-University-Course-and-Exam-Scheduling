// What the classic data scripts (index.html) and a few workspace modules put on window.
import type { Workspace } from '../../shared/workspace';

declare global {
  interface Window {
    /** The starting workspace (data.js, replaced by sabanci.js and fall2026-data.js). */
    EXAMPLE_DATA: Workspace;
    /** The open shared semester's name, or '' (src/core/shared.js). */
    sharedSemesterName?: () => string;
    /** The Turkish label for an English one, when Turkish is on (src/core/ui-enhancements.js). */
    translateDefterdar?: (text: string) => string;
    /** Issue counts for the sidebar badge, worked out once per render (src/core/ui-enhancements.js). */
    __lastIssuesSummary: { len: number; hard: number } | null;
  }
}

export {};
