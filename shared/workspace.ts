// The workspace: every table a semester holds, as the browser keeps it (frontend/src/core) and the
// server stores it (server/workspace-state.ts). frontend/workspace-schema.js checks the same shape
// at run time (WORKSPACE_TABLE_KEYS, SCHEMAS); keep the two in step.

/** Times are "HH:MM"; dates are "YYYY-MM-DD". */
export type Clock = string;
export type IsoDate = string;

export type WeekDay = 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday' | 'Sunday';
/** Sessions use the upper-case day names. */
export type SessionDay = Uppercase<WeekDay>;

/** A blank intake number is '' until the faculty confirms it. */
export type OptionalNumber = number | '';

/** Rows saved in a shared semester carry a stable id (server/workspace-state.ts assigns them). */
export interface Row {
  _id?: string;
}

/** Calendar cells keyed "day-hour" (day 0 is Monday, hour 0–23). */
export type Availability = Record<string, 'Available' | 'Preferred' | 'Unavailable'>;

export interface Campus extends Row { name: string }
export interface Building extends Row { name: string; campus: string }
export interface Faculty extends Row { name: string }
export interface Department extends Row { name: string; abbreviation: string; faculty: string }
export interface BuildingScore extends Row { department: string; building: string; score: number }
export interface ClassroomType extends Row { name: string }
export interface CourseType extends Row { name: string }
export interface TimeBlock extends Row { day: WeekDay; start: Clock; end: Clock }
export interface Travel extends Row { from: string; to: string; minutes: number }

export type StaffRole = 'Instructor' | 'Teaching Assistant' | 'Learning Assistant';
export type StaffPolicy = 'Check Conflicts' | 'Coordinator Only' | 'Team-Taught Pool';
export type BlockPolicy = 'All-Pairs' | 'Multi-Section Choice' | 'Lectures Only' | 'Soft (Weighted)' | 'Off';
export type Enforcement = 'Hard' | 'Soft';

export interface Instructor extends Row {
  name: string;
  surname: string;
  email: string;
  role?: StaffRole;
  faculty: string;
  department: string;
  min: number;
  max: number;
  accessRoomType?: string;
  availability?: Availability;
}

export interface Classroom extends Row {
  code: string;
  name: string;
  capacity: number;
  type: string;
  campus: string;
  building: string;
  gap: number;
  examCapacity?: OptionalNumber;
  equipment?: string;
  availability?: Availability;
}

/** A further weekly meeting of a section or lab. */
export interface Meeting {
  day?: SessionDay | '';
  start?: Clock;
  end?: Clock;
  classroom?: string;
  fixedTime?: boolean;
  /** Teaching blocks still to place (workbook imports). */
  blocks?: number;
}

/** Fields that sections and labs share. */
export interface Session extends Row, Meeting {
  name: string;
  demand: number;
  instructor?: string;
  teachingAssistant?: string;
  learningAssistant?: string;
  staffPolicy?: StaffPolicy;
  fromDate?: IsoDate;
  toDate?: IsoDate;
  additionalMeetings?: Meeting[];
  /** What the room needs: "lab;projector". */
  equipment?: string;
  /** Set on sessions created from a workbook (for example 'lecture'). */
  sourceType?: string;
  /** Weekly hours per meeting, such as "2+1"; a section without one follows its course's patterns. */
  pattern?: string;
  /** Course codes a cross-listed section is taught under, such as "CS 412/ENS 412" (workbook imports). */
  codes?: string;
}

export interface Section extends Session {}

export interface Lab extends Session {
  activityType?: 'Lab' | 'Recitation';
  linkedSection?: string;
  scheduleType: 'Weekly' | 'Biweekly';
  weekAnchor?: IsoDate;
}

export interface Distribution extends Row { term: number; department: string; percentage: number }

export interface Course extends Row {
  code: string;
  name: string;
  scheduleStatus?: 'On' | 'Off';
  department: string;
  patterns?: string;
  catalogEcts?: OptionalNumber;
  // Faculty intake (the intake register): blank until known.
  credits?: OptionalNumber;
  openStatus?: '' | 'Not specified' | 'Planned' | 'Open' | 'Closed';
  doubleCodedCourse?: string;
  specialApproval?: '' | 'Not specified' | 'Required' | 'Not required';
  weeklyHours?: OptionalNumber;
  capacity?: OptionalNumber;
  plannedSections?: OptionalNumber;
  sectionCapacity?: OptionalNumber;
  partOfTerm?: string;
  notes?: string;
  corequisites?: string;
  instructorRequest?: string;
  classRequirements?: string;
  correctionStatus?: '' | 'Not specified' | 'Pending review' | 'Revision requested' | 'Reviewed';
  roomRequest?: string;
  sections: Section[];
  labs: Lab[];
  distributions: Distribution[];
}

export interface StandardRule extends Row {
  name: string;
  type: 'Same Time' | 'Different Time' | 'Same Day' | 'Different Day';
  /** Course codes or section names, comma separated. */
  elements: string;
  enforcement: Enforcement;
  importance: number;
  blockPolicy?: BlockPolicy;
}

export interface OrderRule extends Row {
  name: string;
  before: string;
  after: string;
  enforcement: Enforcement;
  importance: number;
}

export interface Constraint extends Row {
  name: string;
  scope: string;
  requirement: string;
  staffEmails?: string[];
}
export interface SoftConstraint extends Constraint { importance: number }

export interface ExamRoomDetail { room: string; staff: string; range: string }

export interface Exam extends Row {
  course: string;
  type: 'Midterm' | 'Final';
  /** Which midterm of the course: 1, 2, … A name only. */
  number?: OptionalNumber;
  duration: number;
  demand: number;
  preferredClassroomType?: string;
  invigilator?: string;
  date?: IsoDate;
  start?: Clock;
  end?: Clock;
  classroom?: string;
  extraRooms?: string[];
  roomDetails?: ExamRoomDetail[];
  confirmedGroups?: string;
  taCount?: OptionalNumber;
  minGradingDays?: OptionalNumber;
  /** The exam's id in an imported exam workbook, when it came from one. */
  sourceExam?: string;
}

export interface ExamWindow extends Row {
  type: 'Midterm' | 'Final';
  date: IsoDate;
  start: Clock;
  end: Clock;
  /** One of the university's fixed final periods, or a period from an exam workbook: exams start
   * only at its start. */
  officialPeriod?: boolean;
  workbookPeriod?: boolean;
}

export interface Workspace {
  campuses: Campus[];
  buildings: Building[];
  faculties: Faculty[];
  departments: Department[];
  buildingScores: BuildingScore[];
  classroomTypes: ClassroomType[];
  courseTypes: CourseType[];
  timeStructure: TimeBlock[];
  campusTravel: Travel[];
  buildingTravel: Travel[];
  campusBuildingTravel: Travel[];
  instructors: Instructor[];
  classrooms: Classroom[];
  courses: Course[];
  standardRules: StandardRule[];
  orderRules: OrderRule[];
  exams: Exam[];
  examWindows: ExamWindow[];
  hardConstraints: Constraint[];
  softConstraints: SoftConstraint[];
  /** Workbook inputs kept with an imported workspace. */
  modelInputs?: ModelInputs;
}

/** A row of an imported workbook table, keyed by its column names. */
export type WorkbookRow = Record<string, string | number | boolean | null | undefined>;

export interface CourseClashWeight {
  courseA: string;
  courseB: string;
  weight: number;
  source?: 'historical' | 'manual';
  historicalCount?: number;
}

/** One imported workbook (course or exam): its tables by sheet name. */
export interface WorkbookInputs {
  tables?: Record<string, WorkbookRow[]>;
  /** Academic block id → how its sections are kept apart (set on the Planning page). */
  blockPolicies?: Record<string, BlockPolicy>;
  /** Academic block id → soft overlap weight (0–100) when policy is 'Soft (Weighted)'. */
  blockWeights?: Record<string, number>;
  /** Course-pair clash weights (0–100), pre-filled from historical/cohort data or edited manually. */
  clashWeights?: CourseClashWeight[];
  /** Final exam grading deadline (YYYY-MM-DD) for students / (taCount * gradingDays) <= maxGradingLoad. */
  gradingDeadline?: IsoDate;
  /** Maximum students per TA per grading day (L_max). */
  maxGradingLoad?: number;
  [key: string]: unknown;
}

export interface ModelInputs {
  course?: WorkbookInputs;
  exam?: WorkbookInputs;
  /** Exam key → the ids of exams a planner confirmed are held together. */
  confirmedExamGroups?: Record<string, string[]>;
  [key: string]: unknown;
}

/** The workspace's tables (WORKSPACE_TABLE_KEYS in frontend/workspace-schema.js). */
export type TableKey = Exclude<keyof Workspace, 'modelInputs'>;
/** Tables inside each course. */
export type CourseTableKey = 'sections' | 'labs' | 'distributions';
/** Any table a record dialog can edit. */
export type RecordKey = TableKey | CourseTableKey;
