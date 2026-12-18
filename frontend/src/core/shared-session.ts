// The shared semester session that shared.js keeps (sign-in, the open semester, saving, runs), as the
// React pages see it. shared.js fills the object in; its JSDoc type points here.
import type { HistoricalArchive, Job, ReviewedRun, Revision, TermSummary } from '../semesters/types.ts';

/** The session at one moment (sharedSemester.snapshot()). */
export interface SemesterSnapshot {
  initialized: boolean;
  error: string;
  message: string;
  /** The signed-in planner, if any. */
  user: { email: string; local?: boolean; [key: string]: unknown } | null | undefined;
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
  terms: TermSummary[];
  jobs: Job[];
  revisions: Revision[];
  /** The run under review, and the run it is compared with. */
  report: ReviewedRun | null;
  comparison: ReviewedRun | null;
  historicalArchive: HistoricalArchive | null;
  /** A local planner is choosing a planner account. */
  choosingAccount: boolean;
  /** The email a sign-in code was sent to. */
  loginEmail: string;
  inspectedSection: string;
  pollNote: string;
}

export interface SharedSemester {
  /** The local server is there (shared semesters can be used), not a file or a test page. */
  online: boolean;
  snapshot(): SemesterSnapshot;
  subscribe(listener: () => void): () => void;
  /** Runs an action of the Shared semesters page (open, save, run, undo…). */
  handle(action: string, form?: FormData | null, id?: string): Promise<unknown>;
  inspect(section: string): void;
  rerender(): void;
}
