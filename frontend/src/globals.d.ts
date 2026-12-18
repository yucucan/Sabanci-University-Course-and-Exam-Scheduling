// What the classic data scripts (index.html) and a few workspace modules put on window.
import type { Course, Workspace } from '../../shared/workspace';
import type { SharedSemester } from './core/shared-session.ts';

declare global {
  interface Window {
    /** The starting workspace (data.js, replaced by sabanci.js and fall2026-data.js). */
    EXAMPLE_DATA: Workspace;
    /** The import check shared with the server (workspace-schema.js). */
    WorkspaceSchema?: {
      validateWorkspaceImport(input: unknown, options?: { exampleCourses?: Workspace['courses'] }): Workspace;
      /** The workspace's tables, in the order a new semester lists them. */
      WORKSPACE_TABLE_KEYS?: string[];
    };
    /** The introductory catalogue (catalog.js) and the demonstration workspace (sabanci.js). */
    SABANCI_CATALOG?: Course[];
    SABANCI_DEMO_DATA?: Workspace;
    /** The shared semester session (src/core/shared.ts), for the DOM checks. */
    DefterdarShared?: SharedSemester;
    /** The open shared semester's name, or '' (src/core/shared.ts). */
    sharedSemesterName?: () => string;
    /** The Turkish label for an English one, when Turkish is on (src/core/ui-enhancements.ts). */
    translateDefterdar?: (text: string) => string;
    /** Issue counts for the sidebar badge, worked out once per render (src/core/ui-enhancements.ts). */
    __lastIssuesSummary: { len: number; hard: number } | null;
  }
}

export {};
