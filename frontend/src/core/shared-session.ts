// The shared semester session that shared.js keeps (sign-in, the open semester, saving, runs), as the
// React pages see it. shared.js fills the object in; its JSDoc type points here.

/** The session at one moment (sharedSemester.snapshot()). */
export interface SemesterSnapshot {
  initialized: boolean;
  error: string;
  message: string;
  /** The signed-in planner, if any. */
  user: { email: string; [key: string]: unknown } | null | undefined;
  /** The open semester's id, or null for the local browser workspace. */
  term: string | null | undefined;
  savedName: string;
  role: 'owner' | 'editor' | 'viewer' | null | undefined;
  revision: number | null | undefined;
  /** An edit is waiting to be saved. */
  pending: boolean;
  saving: boolean;
  busy: boolean;
  // Lists and run results the Shared semesters page draws.
  terms: unknown;
  jobs: unknown;
  revisions: unknown;
  report: unknown;
  comparison: unknown;
  historicalArchive: unknown;
  choosingAccount: unknown;
  loginEmail: unknown;
  inspectedSection: unknown;
  pollNote: unknown;
}

export interface SharedSemester {
  /** The local server is there (shared semesters can be used), not a file or a test page. */
  online: boolean;
  snapshot(): SemesterSnapshot;
  subscribe(listener: () => void): () => void;
  /** Runs an action of the Shared semesters page (open, save, run, undo…). */
  handle(action: string, form?: unknown, id?: unknown): Promise<unknown>;
  inspect(section: string): void;
  rerender(): void;
}
