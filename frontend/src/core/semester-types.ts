// What the browser reads from the local server's semester API (server/planner.ts) and from the reports
// the scheduler writes (prototype/run_job.py, prototype/team_model.py). A report is JSON from the
// database, so every part may be missing.

export interface TermSummary {
  id: string;
  name: string;
  courses?: number;
}

export interface Revision {
  revision: number;
  label: string;
  saved_at: string;
}

export type RunMode = 'fill' | 'fix' | 'restart';

export interface RunSettings {
  seconds?: number;
  engine?: 'builtin' | 'team';
  /** Leave out the fewest sections when they cannot all fit, instead of stopping. */
  leaveOut?: boolean;
  /** Placed classes keep their day and time. */
  freezeTimes?: boolean;
  /** Placed classes stay; only those without a place or in a conflict are looked at. */
  keep?: 'fill' | 'fix';
  avoidTeaching?: boolean;
  /** Places only the finals or only the midterms. */
  examType?: 'Final' | 'Midterm';
  reschedule?: boolean;
  weights?: Record<string, number>;
  relaxations?: Record<string, unknown>;
}

export type Metrics = Record<string, number>;

/** An import of an Excel file, or a scheduling run, of one semester revision. */
export interface Job {
  id: string;
  kind: 'courses' | 'exams' | 'import';
  revision: number;
  status: 'queued' | 'running' | 'ready' | 'failed' | 'cancelled' | 'applied';
  created_at?: string;
  error?: string;
  metrics?: Metrics;
  settings?: RunSettings;
}

/** Why one unplaced section could not be placed. */
export interface SectionEvidence {
  section: string;
  course: string;
  instructor?: string;
  verdict?: string;
  decisionNeeded?: string;
}

export interface RunReport {
  metrics?: Metrics;
  findings?: string[];
  violations?: string[];
  relaxationReport?: Record<string, unknown>;
  disruption?: { dayChanges?: number; sameDayTimeShifts?: number; roomOnlyChanges?: number; unchangedMeetings?: number };
  changes?: Record<string, unknown>[];
  allocations?: Record<string, unknown>[];
  teamModel?: { leftOut?: { section: string; reason: string }[] };
  diagnostics?: { unplacedGroups?: Record<string, unknown>[]; sectionEvidence?: SectionEvidence[] };
}

export interface ReviewedRun extends Job {
  report?: RunReport;
}
