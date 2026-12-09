export type RoomKind = 'CLASSROOM' | 'LAB';
export type ActivityKind = 'LECTURE' | 'PRACTICAL';

export type SolverStatus =
  | 'FEASIBLE'
  | 'INFEASIBLE'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'INVALID_INPUT'
  | 'ERROR';

export interface SlotCoord {
  day: number;
  period: number;
}

export interface ScheduleConfig {
  daysPerWeek: number;
  periodsPerDay: number;
  /**
   * Practical blocks cannot span across the boundary between period `p` and `p + 1`
   * for any `p` in this array (0-indexed period). E.g. `1` forbids a block covering periods 1 and 2.
   */
  prohibitedBreakAfterPeriods: number[];
  /**
   * Optional 0-indexed period slots where no academic activity may be scheduled (e.g., dedicated lunch slot).
   */
  blockedPeriods: number[];
  dayNames: string[];
  periodLabels: string[];
}

export interface AcademicSemester {
  id: string;
  name: string;
  termNumber: number;
  academicYear: string;
}

export interface Department {
  id: string;
  code: string;
  name: string;
}

export interface Batch {
  id: string;
  name: string;
  classId: string;
  studentCount: number;
}

export interface AcademicClass {
  id: string;
  name: string;
  departmentId: string;
  semesterId: string;
  studentCount: number;
  subjectIds: string[];
  batches: Batch[];
}

export interface Subject {
  id: string;
  code: string;
  name: string;
  departmentId: string;
  semesterId: string;
  lecturePeriodsPerWeek: number;
  practicalPeriodsPerWeek: number;
  practicalBlockDuration: number;
  requiredLabType?: string;
}

export interface Teacher {
  id: string;
  name: string;
  departmentId: string;
  eligibleSubjectIds: string[];
  eligibleClassIds: string[];
  unavailableSlots: SlotCoord[];
  maxWeeklyPeriods?: number;
}

export interface Room {
  id: string;
  name: string;
  departmentId: string;
  kind: RoomKind;
  capacity: number;
  labTypes?: string[];
  unavailableSlots: SlotCoord[];
}

export interface ApprovedTeacherMapping {
  id: string;
  teacherId: string;
  subjectId: string;
  classId: string;
  /**
   * Null or undefined means full-division lecture mapping.
   * String ID means approved teacher-batch mapping for practicals.
   */
  batchId?: string | null;
}

export interface FixedActivity {
  id: string;
  semesterId: string;
  classId: string;
  batchId?: string | null;
  subjectId: string;
  teacherId: string;
  roomId: string;
  kind: ActivityKind;
  day: number;
  startPeriod: number;
  duration: number;
}

export interface SolverProblemInput {
  semesterId: string;
  selectedClassIds: string[];
  scheduleConfig: ScheduleConfig;
  semesters: AcademicSemester[];
  departments: Department[];
  classes: AcademicClass[];
  subjects: Subject[];
  teachers: Teacher[];
  rooms: Room[];
  approvedMappings: ApprovedTeacherMapping[];
  fixedActivities: FixedActivity[];
}

export interface SolverOptions {
  timeLimitMs?: number;
  maxNodes?: number;
  enableFailureCaching?: boolean;
  /**
   * When true (default), prevents scheduling multiple sessions of the same
   * (class, batch, subject, kind) on the same day unless weekly required sessions
   * exceed available schedulable days.
   */
  preventSameDayDuplicateActivities?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: SolverProgress) => void;
  progressIntervalMs?: number;
}

export interface SolverProgress {
  nodesExplored: number;
  backtracks: number;
  assignedCount: number;
  totalVariables: number;
  cacheHits: number;
  elapsedMs: number;
}

export interface CSPVariable {
  index: number;
  id: string;
  kind: ActivityKind;
  semesterId: string;
  departmentId: string;
  classId: string;
  classIdx: number;
  batchId: string | null;
  batchIdx: number; // -1 for full-division lecture
  subjectId: string;
  subjectIdx: number;
  subjectKeyIdx: number; // unique index for (classId, batchId, subjectId, kind)
  duration: number;
  sessionIndex: number;
  totalSessionsInWeek: number;
  isFixed: boolean;
  fixedActivityId?: string;
  requiredStudentCount: number;
  requiredRoomKind: RoomKind;
  requiredLabType?: string;
  allowedTeacherIndices: number[];
  allowedRoomIndices: number[];
  siblingIndices: number[]; // unfixed sibling variables sharing the same subjectKeyIdx
}

export interface DomainValue {
  valIndex: number;
  day: number;
  startPeriod: number;
  duration: number;
  teacherId: string;
  teacherIdx: number;
  roomId: string;
  roomIdx: number;
  batchId: string | null;
  startSlot: number; // day * periodsPerDay + startPeriod
}

export interface ScheduledAssignment {
  variableId: string;
  semesterId: string;
  departmentId: string;
  classId: string;
  batchId: string | null;
  subjectId: string;
  teacherId: string;
  roomId: string;
  kind: ActivityKind;
  day: number;
  startPeriod: number;
  duration: number;
  isFixed: boolean;
}

export interface SolverStats {
  nodesExplored: number;
  backtracks: number;
  forwardPrunings: number;
  undoOperations: number;
  cacheHits: number;
  cacheWrites: number;
  elapsedMs: number;
  variableCount: number;
  assignedCount: number;
  averageInitialDomainSize: number;
}

export interface DiagnosticItem {
  code: string;
  severity: 'ERROR' | 'WARNING' | 'INFO';
  message: string;
  entityId?: string;
}

export interface FeasibilityCheckResult {
  validInput: boolean;
  feasible: boolean;
  diagnostics: DiagnosticItem[];
  summary: {
    totalVariables: number;
    fixedVariables: number;
    totalRequiredPeriods: number;
    selectedClassCount: number;
  };
}

export interface SolverResult {
  status: SolverStatus;
  assignments: ScheduledAssignment[];
  diagnostics: DiagnosticItem[];
  stats: SolverStats;
}
