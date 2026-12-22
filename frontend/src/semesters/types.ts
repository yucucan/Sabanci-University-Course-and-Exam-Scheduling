// What the Shared semesters page reads from the local server's semester API (server/planner.ts) and
// from the run reports the solvers write (prototype/run_job.py, prototype/team_model.py). Only the
// fields the page reads are named; a report is JSON from PostgreSQL, so every part may be missing.

/** A table of records: one column per key (Rows.tsx). */
export type Records = Record<string, unknown>[];

/** A semester the planner can open, with their role in it. */
export interface TermSummary {
  id: string;
  name: string;
  role: string;
}

/** A semester of the BannerWeb archive that can be loaded into the database. */
export interface HistoricalTerm {
  term: string;
  label: string;
  courses: number;
  sections: number;
}
export interface HistoricalArchive {
  terms?: HistoricalTerm[];
  benchmarkSummary?: {
    filesVerified: number;
    strictPlacementRatePct: number;
    totalStrictPlaced: number;
    totalSectionsTested: number;
    totalHardViolations: number;
    secondsPerSemester?: number;
    avgStrictSolveMsPerSemester: number;
  };
}

export interface Revision {
  revision: number;
  label: string;
  email: string;
  saved_at: string;
}

export interface RunSettings {
  seconds?: number;
  fitAll?: boolean;
  engine?: 'builtin' | 'team';
  /** Team model: leave out the fewest sections when they cannot all fit, instead of stopping. */
  leaveOut?: boolean;
  /** Rules the run may bend (the Run form's relaxation options). */
  relaxations?: Record<string, unknown>;
}

/** A scheduling run of a semester revision. */
export interface Job {
  id: string;
  kind: 'courses' | 'exams' | string;
  revision: number;
  status: string;
  created_at?: string;
  error?: string;
  metrics?: Record<string, number> & { sections?: number; exams?: number; placed?: number };
  settings?: RunSettings;
}

/** The team model's part of a report (prototype/team_model.py). */
export interface TeamReport {
  solver?: string;
  gap?: number | null;
  leftOut?: { section: string; reason: string }[];
  keptFromBuiltin?: string[];
  modelErrors?: string[];
  blocksFeasible?: boolean | null;
  objective?: number;
  stage1?: number;
  seconds?: number;
  soft?: Record<string, unknown>;
  weights?: Record<string, unknown>;
  notes?: string[];
}

/** How far a run moves the published schedule. */
export interface RunDisruption {
  unchangedMeetings: number;
  roomOnlyChanges: number;
  sameDayTimeShifts: number;
  dayChanges: number;
  newlyPlacedMeetings: number;
  displacedMeetings: number;
  affectedInstructors?: string[];
  affectedDepartments?: string[];
}

/** Why one unplaced section could not be placed. */
export interface SectionEvidence {
  section: string;
  course: string;
  activityType: string;
  tierLabel: string;
  sectionInevitable?: boolean;
  canFitWithoutMovingOthers?: boolean;
  demand?: number;
  neededSeats?: number;
  partLengths?: number[];
  dateRange?: string;
  linkedActivities?: string;
  instructor?: string;
  instructorRoleNote?: string;
  instructorRoleStatus?: string;
  academicBlocks?: string[];
  eligibleRooms?: { count?: number; maxCompatibleCapacity?: number; requiredType?: string; sampleRooms?: string[] };
  verdict?: string;
  proofScope?: string;
  whatItDoesNotEstablish?: string;
  decisionNeeded?: string;
  inspectedPartIndex?: number;
  inspectedPartBlocks?: number;
  eliminationCounts?: { totalGridWindows?: number; selfValidWindows?: number; openWindows?: number; byRule?: Record<string, number> };
  candidateWindows?: { window: string; status: string; rule: string; detail: string }[];
}

export interface RunDiagnostics {
  inputHash?: string;
  summary?: string;
  unplacedCount?: number;
  unplacedGroups?: Records;
  strictUnplacedGroups?: Records;
  startingUnplacedGroups?: Records;
  waysToFitAll?: string[];
  sectionEvidence?: SectionEvidence[];
  certifiedSummary?: {
    minTotalOmitted?: number;
    upperBoundPlaced?: number;
    totalSections?: number;
    placedSections?: number;
    meetsCertifiedUpperBound?: boolean;
    disjointBounds?: { scope: string; minOmitted: number; arithmetic: string }[];
  };
}

export interface RelaxationReport {
  activeRelaxations?: string[];
  totalExceptions?: number;
  strictBaselineUnplaced?: number | null;
  unplacedWithStartingSettings?: number;
  exceptions?: Records;
}

/** A solver's report on a run. */
export interface RunReport {
  method?: string;
  coverage?: string;
  version?: string;
  searchAttempts?: number;
  elapsedSeconds?: number;
  violations?: string[];
  findings?: string[];
  metrics?: Record<string, number> & { sections?: number; exams?: number; placed?: number };
  teamModel?: TeamReport;
  disruption?: RunDisruption;
  provenance?: Record<string, unknown> & { inputHash?: string; configuredBudgetSeconds?: number };
  roomStage?: Record<string, unknown> & { status?: string };
  weights?: Record<string, unknown>;
  comparisons?: Records;
  changes?: Records;
  allocations?: Records;
  diagnostics?: RunDiagnostics;
  relaxationReport?: RelaxationReport;
}

/** A run with its report, as the page reviews or compares it. */
export interface ReviewedRun extends Job {
  report?: RunReport;
}
