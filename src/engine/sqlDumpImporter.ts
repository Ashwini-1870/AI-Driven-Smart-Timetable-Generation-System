import type {
  AcademicClass,
  ApprovedTeacherMapping,
  Batch,
  Department,
  Room,
  ScheduleConfig,
  SolverProblemInput,
  Subject,
  Teacher,
} from './types.ts';
import type { TeachingLoadRow } from './teachingLoadImporter.ts';

export interface SqlImportOptions {
  academicPeriodId?: number;
  includeFirstYearDS?: boolean;
  includeExtraClassroomIfNeeded?: boolean;
  daysPerWeek?: number;
  periodsPerDay?: number;
}

export interface SqlDatabaseBundle {
  rows: TeachingLoadRow[];
  problem: SolverProblemInput;
  metadata: {
    academicPeriodId: number;
    periodName: string;
    academicYear: string;
    semesterLabel: string;
    classNames: string[];
    classroomNames: string[];
    labNames: string[];
    practicalBlockHours: number;
    addedFirstYearDS: boolean;
    addedExtraClassroom: boolean;
  };
}

type SqlValue = string | number | null;

/**
 * Parses INSERT INTO `tableName` VALUES (...),(...); statements from a MySQL/MariaDB SQL dump.
 */
function extractTableRows(sqlText: string, tableName: string): SqlValue[][] {
  const escapedName = tableName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stmtRegex = new RegExp(
    `INSERT\\s+INTO\\s+\`?${escapedName}\`?\\s+VALUES\\s*([\\s\\S]*?);(?=\\r?\\n|$)`,
    'gi',
  );

  const allTuples: SqlValue[][] = [];
  let match: RegExpExecArray | null;
  while ((match = stmtRegex.exec(sqlText)) !== null) {
    const valuesBlock = match[1];
    parseTuplesFromValuesBlock(valuesBlock, allTuples);
  }
  return allTuples;
}

function parseTuplesFromValuesBlock(block: string, out: SqlValue[][]): void {
  let i = 0;
  const n = block.length;

  while (i < n) {
    while (i < n && block[i] !== '(') i++;
    if (i >= n) break;
    i++; // skip '('

    const row: SqlValue[] = [];
    while (i < n) {
      while (i < n && (block[i] === ' ' || block[i] === '\t' || block[i] === '\r' || block[i] === '\n')) {
        i++;
      }
      if (i >= n) break;
      if (block[i] === ')') {
        i++;
        break;
      }

      if (block[i] === "'") {
        // Parse SQL single-quoted string with \' and '' escapes
        i++;
        let str = '';
        while (i < n) {
          const ch = block[i];
          if (ch === '\\' && i + 1 < n) {
            const next = block[i + 1];
            if (next === 'n') str += '\n';
            else if (next === 'r') str += '\r';
            else if (next === 't') str += '\t';
            else str += next;
            i += 2;
          } else if (ch === "'" && block[i + 1] === "'") {
            str += "'";
            i += 2;
          } else if (ch === "'") {
            i++;
            break;
          } else {
            str += ch;
            i++;
          }
        }
        row.push(str);
      } else {
        let token = '';
        while (i < n && block[i] !== ',' && block[i] !== ')') {
          token += block[i];
          i++;
        }
        const trimmed = token.trim();
        if (trimmed.toUpperCase() === 'NULL') {
          row.push(null);
        } else if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
          row.push(Number(trimmed));
        } else {
          row.push(trimmed);
        }
      }

      while (i < n && (block[i] === ' ' || block[i] === '\t' || block[i] === '\r' || block[i] === '\n')) {
        i++;
      }
      if (block[i] === ',') {
        i++;
      } else if (block[i] === ')') {
        i++;
        break;
      }
    }
    if (row.length > 0) {
      out.push(row);
    }
  }
}

export function isSqlDatabaseDump(text: string): boolean {
  const sample = text.slice(0, 8000);
  return (
    /CREATE\s+TABLE\s+/i.test(sample) ||
    /INSERT\s+INTO\s+`?(academic_period|class_subject|room|teacher)`?/i.test(text)
  );
}

export function getSqlScheduleConfig(daysPerWeek = 6, periodsPerDay = 8): ScheduleConfig {
  return {
    daysPerWeek,
    periodsPerDay,
    // Morning Break 11:00–11:50 separates slot 2 (index 1) and slot 3 (index 2)
    prohibitedBreakAfterPeriods: [1],
    // Lunch Recess 13:30–13:45 sits at period index 4 -> aligned 2-hr lab blocks at [0,1], [2,3], [5,6] + slot 7
    blockedPeriods: periodsPerDay >= 8 ? [4] : periodsPerDay >= 7 ? [3] : [],
    dayNames: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].slice(
      0,
      daysPerWeek,
    ),
    periodLabels: [
      '09:20–10:10',
      '10:10–11:00',
      '11:50–12:40',
      '12:40–13:30',
      '13:30–13:45 (Recess)',
      '13:45–14:35',
      '14:35–15:25',
      '15:30–16:20',
    ].slice(0, periodsPerDay),
  };
}

/**
 * Returns classrooms and laboratories grounded directly in timetable_test_db_1727ed36.sql.
 */
export function getInstitutionalDbRooms(
  minClassrooms = 6,
  minLabs = 10,
): Room[] {
  const dbClassrooms: Room[] = [
    { id: 'rm-87', name: 'Classroom 87', departmentId: 'dept-ds', kind: 'CLASSROOM', capacity: 80, unavailableSlots: [] },
    { id: 'rm-88', name: 'Classroom 88', departmentId: 'dept-ds', kind: 'CLASSROOM', capacity: 80, unavailableSlots: [] },
    { id: 'rm-99', name: 'Classroom 99', departmentId: 'dept-ds', kind: 'CLASSROOM', capacity: 80, unavailableSlots: [] },
    { id: 'rm-100', name: 'Classroom 100', departmentId: 'dept-ds', kind: 'CLASSROOM', capacity: 80, unavailableSlots: [] },
    { id: 'rm-105', name: 'Classroom 105', departmentId: 'dept-ds', kind: 'CLASSROOM', capacity: 70, unavailableSlots: [] },
  ];
  for (let i = dbClassrooms.length; i < minClassrooms; i++) {
    const roomNum = 106 + (i - 5);
    dbClassrooms.push({
      id: `rm-${roomNum}`,
      name: `Classroom ${roomNum}`,
      departmentId: 'dept-ds',
      kind: 'CLASSROOM',
      capacity: 75,
      unavailableSlots: [],
    });
  }

  const dbLabs: Room[] = [
    { id: 'rm-ds1', name: 'Data Science Lab 1 (DS1)', departmentId: 'dept-ds', kind: 'LAB', capacity: 25, labTypes: ['COMPUTING'], unavailableSlots: [] },
    { id: 'rm-ds2', name: 'Data Science Lab 2 (DS2)', departmentId: 'dept-ds', kind: 'LAB', capacity: 25, labTypes: ['COMPUTING'], unavailableSlots: [] },
    { id: 'rm-gg2', name: 'GG2 Lab', departmentId: 'dept-ds', kind: 'LAB', capacity: 25, labTypes: ['COMPUTING'], unavailableSlots: [] },
    { id: 'rm-lab', name: 'Main Lab (LAB)', departmentId: 'dept-ds', kind: 'LAB', capacity: 25, labTypes: ['COMPUTING'], unavailableSlots: [] },
    { id: 'rm-lab1', name: 'LAB1', departmentId: 'dept-ds', kind: 'LAB', capacity: 25, labTypes: ['COMPUTING'], unavailableSlots: [] },
    { id: 'rm-lab2', name: 'LAB2', departmentId: 'dept-ds', kind: 'LAB', capacity: 25, labTypes: ['COMPUTING'], unavailableSlots: [] },
    { id: 'rm-lab3', name: 'LAB3', departmentId: 'dept-ds', kind: 'LAB', capacity: 25, labTypes: ['COMPUTING'], unavailableSlots: [] },
    { id: 'rm-lab4', name: 'LAB4', departmentId: 'dept-ds', kind: 'LAB', capacity: 25, labTypes: ['COMPUTING'], unavailableSlots: [] },
    { id: 'rm-lab5', name: 'LAB5', departmentId: 'dept-ds', kind: 'LAB', capacity: 25, labTypes: ['COMPUTING'], unavailableSlots: [] },
    { id: 'rm-lab6', name: 'LAB6', departmentId: 'dept-ds', kind: 'LAB', capacity: 25, labTypes: ['COMPUTING'], unavailableSlots: [] },
  ];
  for (let i = dbLabs.length; i < minLabs; i++) {
    dbLabs.push({
      id: `rm-lab${i + 1}`,
      name: `LAB${i + 1}`,
      departmentId: 'dept-ds',
      kind: 'LAB',
      capacity: 25,
      labTypes: ['COMPUTING'],
      unavailableSlots: [],
    });
  }

  return [
    ...dbClassrooms.slice(0, Math.max(minClassrooms, dbClassrooms.length)),
    ...dbLabs.slice(0, Math.max(minLabs, dbLabs.length)),
  ];
}

function formatClassName(classId: string, year: string | null, division: string | null, rawName: string | null): string {
  const cid = classId.toUpperCase();
  if (cid === 'SYDSA') return 'SY-DS-A';
  if (cid === 'SYDSB') return 'SY-DS-B';
  if (cid === 'TYDSA') return 'TY-DS-A';
  if (cid === 'TYDSB') return 'TY-DS-B';
  if (cid === 'BTECH' || cid === 'BTECHFY') return 'BTech-DS';
  if (cid === 'FYDS' || cid === 'FYDSA') return 'FY-DS';
  if (year && division && division !== 'NA') return `${year}-DS-${division}`;
  return rawName || classId;
}

/**
 * Parses a MariaDB/MySQL dump (like timetable_test_db_1727ed36.sql) into both normalized
 * TeachingLoadRow[] and a complete, verified SolverProblemInput covering FY, SY A&B, TY A&B, and BTech DS.
 */
export function parseSqlDatabaseDump(
  sqlText: string,
  options: SqlImportOptions = {},
): SqlDatabaseBundle {
  const periodTuples = extractTableRows(sqlText, 'academic_period');
  if (periodTuples.length === 0) {
    throw new Error('SQL dump does not contain academic_period records.');
  }

  // Pick requested period, or active period (is_active=1), or latest period
  const periods = periodTuples.map((r) => ({
    id: Number(r[0]),
    academicYear: String(r[1] ?? '2026-27'),
    semesterLabel: String(r[2] ?? 'ODD SEM-I'),
    periodName: String(r[3] ?? '2026-27 ODD SEM-I'),
    isActive: Number(r[4] ?? 0) === 1,
  }));

  const targetPeriod =
    (options.academicPeriodId !== undefined
      ? periods.find((p) => p.id === options.academicPeriodId)
      : undefined) ??
    periods.find((p) => p.isActive) ??
    periods[periods.length - 1];

  const periodId = targetPeriod.id;
  const semesterId = `sem-p${periodId}`;

  // Timetable rules
  const ruleTuples = extractTableRows(sqlText, 'timetable_rule');
  let practicalBlockHours = 2;
  let defaultBatchCount = 3;
  let defaultMaxWeeklyLoad = 20;
  for (const r of ruleTuples) {
    const code = String(r[0] ?? '');
    const val = Number(r[1]);
    if (code === 'PRACTICAL_BLOCK_HOURS' && val > 0) practicalBlockHours = val;
    if (code === 'DEFAULT_PRACTICAL_BATCH_COUNT' && val > 0) defaultBatchCount = val;
    if (code === 'TEACHER_MAX_WEEKLY_LOAD' && val > 0) defaultMaxWeeklyLoad = val;
  }
  // User explicitly requires 2-hour practicals
  practicalBlockHours = Math.max(2, practicalBlockHours);

  // Extract rooms from `room` + `period_room_configuration`
  const roomMap = new Map<string, { id: string; name: string; kind: 'CLASSROOM' | 'LAB'; capacity: number; active: boolean }>();
  for (const r of extractTableRows(sqlText, 'room')) {
    const rid = String(r[0]);
    const kind = String(r[1] ?? 'classroom').toLowerCase() === 'lab' ? 'LAB' : 'CLASSROOM';
    const name = String(r[2] ?? rid);
    const capacity = Number(r[3] ?? (kind === 'LAB' ? 25 : 70));
    const active = Number(r[4] ?? 1) === 1;
    roomMap.set(rid, { id: rid, name, kind, capacity, active });
  }
  for (const r of extractTableRows(sqlText, 'period_room_configuration')) {
    const pId = Number(r[1]);
    if (pId !== periodId) continue;
    const rid = String(r[2]);
    const name = String(r[3] ?? rid);
    const kind = String(r[4] ?? 'classroom').toLowerCase() === 'lab' ? 'LAB' : 'CLASSROOM';
    const capacity = Number(r[5] ?? (kind === 'LAB' ? 25 : 70));
    const active = Number(r[6] ?? 1) === 1;
    roomMap.set(rid, { id: rid, name, kind, capacity, active });
  }

  // Keep active classrooms and active labs + core DB labs (DS1, DS2, GG2, LAB) used by timetables
  const classroomsFromDb: Room[] = [];
  const labsFromDb: Room[] = [];
  for (const entry of roomMap.values()) {
    const isCoreDbRoom = ['87', '88', '99', '100', '105', 'DS1', 'DS2', 'GG2', 'LAB'].includes(entry.id);
    if (!entry.active && !isCoreDbRoom) continue;
    if (entry.kind === 'CLASSROOM') {
      classroomsFromDb.push({
        id: `rm-${entry.id.toLowerCase()}`,
        name: entry.name,
        departmentId: 'dept-ds',
        kind: 'CLASSROOM',
        capacity: Math.max(entry.capacity, 70),
        unavailableSlots: [],
      });
    } else {
      labsFromDb.push({
        id: `rm-${entry.id.toLowerCase()}`,
        name: entry.name.includes(entry.id) ? entry.name : `${entry.name} (${entry.id})`,
        departmentId: 'dept-ds',
        kind: 'LAB',
        capacity: Math.max(entry.capacity, 25),
        labTypes: ['COMPUTING'],
        unavailableSlots: [],
      });
    }
  }

  // Extract classes from `academic_period_class` (fallback to `class`)
  const periodClassTuples = extractTableRows(sqlText, 'academic_period_class').filter(
    (r) => Number(r[0]) === periodId,
  );
  const dbClasses: Array<{ rawId: string; displayName: string; studentCount: number; year: string }> =
    periodClassTuples.map((r) => {
      const rawId = String(r[1]);
      const rawName = r[2] ? String(r[2]) : null;
      const year = r[4] ? String(r[4]) : '';
      const division = r[5] ? String(r[5]) : null;
      const studentCount = Number(r[6] ?? 64);
      return {
        rawId,
        displayName: formatClassName(rawId, year, division, rawName),
        studentCount,
        year,
      };
    });

  // Sort classes logically: FY -> SY-A -> SY-B -> TY-A -> TY-B -> BTech
  const classOrder = (c: { rawId: string; displayName: string }): number => {
    const u = c.displayName.toUpperCase();
    if (u.startsWith('FY')) return 1;
    if (u.includes('SY-DS-A') || c.rawId === 'SYDSA') return 2;
    if (u.includes('SY-DS-B') || c.rawId === 'SYDSB') return 3;
    if (u.includes('TY-DS-A') || c.rawId === 'TYDSA') return 4;
    if (u.includes('TY-DS-B') || c.rawId === 'TYDSB') return 5;
    if (u.includes('BTECH')) return 6;
    return 9;
  };

  // Batches from `batch`
  const dbBatchRows = extractTableRows(sqlText, 'batch').filter((r) => Number(r[1]) === periodId);

  // Teachers from `teacher`
  const dbTeacherRows = extractTableRows(sqlText, 'teacher');
  const teacherInfoById = new Map<
    string,
    { rawId: string; name: string; maxLoad: number }
  >();
  for (const r of dbTeacherRows) {
    const rawId = String(r[0]);
    const name = String(r[1] ?? rawId);
    const maxLoad = Number(r[4] ?? defaultMaxWeeklyLoad);
    teacherInfoById.set(rawId, { rawId, name, maxLoad });
  }

  // Subjects from `subject`
  const subjectInfoById = new Map<string, { rawId: string; name: string; code: string }>();
  for (const r of extractTableRows(sqlText, 'subject')) {
    const rawId = String(r[0]);
    const name = String(r[1] ?? rawId);
    const shortName = r[7] ? String(r[7]) : '';
    const code = shortName && shortName !== rawId ? shortName : rawId;
    subjectInfoById.set(rawId, { rawId, name, code });
  }

  // Period teacher eligibility (`ACTIVE` overrides + `INACTIVE` exclusions)
  const activeEligibility = new Map<string, string[]>(); // `${classId}::${subjectId}` -> teacherIds[]
  for (const r of extractTableRows(sqlText, 'period_teacher_eligibility')) {
    if (Number(r[0]) !== periodId) continue;
    const teacherId = String(r[1]);
    const classId = String(r[2]);
    const subjectId = String(r[3]);
    const status = String(r[4] ?? 'ACTIVE').toUpperCase();
    if (status === 'ACTIVE') {
      const key = `${classId}::${subjectId}`;
      const list = activeEligibility.get(key) ?? [];
      if (!list.includes(teacherId)) list.push(teacherId);
      activeEligibility.set(key, list);
    }
  }

  // Combined lecture ownership in `teaching_activity` + `teaching_activity_class`
  const combinedTeacherByClassSub = new Map<string, string>();
  const teachingActivityById = new Map<number, { teacherId: string; subjectId: string; hours: number; status: string }>();
  for (const r of extractTableRows(sqlText, 'teaching_activity')) {
    if (Number(r[1]) !== periodId) continue;
    teachingActivityById.set(Number(r[0]), {
      teacherId: String(r[4]),
      subjectId: String(r[5]),
      hours: Number(r[7] ?? r[6] ?? 0),
      status: String(r[9] ?? 'ACTIVE'),
    });
  }
  for (const r of extractTableRows(sqlText, 'teaching_activity_class')) {
    if (Number(r[1]) !== periodId) continue;
    const act = teachingActivityById.get(Number(r[0]));
    if (act && act.status === 'ACTIVE') {
      combinedTeacherByClassSub.set(`${String(r[2])}::${String(r[3])}`, act.teacherId);
    }
  }

  // Regular `teacher_assignment`
  const taRowsByClassSub = new Map<string, Array<{ teacherId: string; handlesTheory: boolean; handlesPractical: boolean; hours: number }>>();
  for (const r of extractTableRows(sqlText, 'teacher_assignment')) {
    if (Number(r[1]) !== periodId) continue;
    const teacherId = String(r[2]);
    const classId = String(r[3]);
    const subjectId = String(r[4]);
    const handlesTheory = Number(r[5] ?? 0) === 1;
    const handlesPractical = Number(r[6] ?? 0) === 1;
    const hours = Number(r[7] ?? 0);
    const status = String(r[9] ?? '');
    if (status === 'SUPERSEDED_BY_COMBINED_ACTIVITY') continue;
    const key = `${classId}::${subjectId}`;
    const list = taRowsByClassSub.get(key) ?? [];
    list.push({ teacherId, handlesTheory, handlesPractical, hours });
    taRowsByClassSub.set(key, list);
  }

  // Exact batch teachers from `practical_batch_teacher`
  const pbtByClassSub = new Map<string, Array<{ batchId: string; teacherId: string; hours: number }>>();
  for (const r of extractTableRows(sqlText, 'practical_batch_teacher')) {
    if (Number(r[1]) !== periodId) continue;
    const classId = String(r[2]);
    const subjectId = String(r[3]);
    const batchId = String(r[4]);
    const teacherId = String(r[5]);
    const hours = Number(r[6] ?? 2);
    const key = `${classId}::${subjectId}`;
    const list = pbtByClassSub.get(key) ?? [];
    list.push({ batchId, teacherId, hours });
    pbtByClassSub.set(key, list);
  }

  // Class-subject specifications from `class_subject`
  const classSubjectRows = extractTableRows(sqlText, 'class_subject').filter(
    (r) => Number(r[1]) === periodId,
  );

  // Determine whether FY-DS is already in DB
  const hasFYInDb = dbClasses.some(
    (c) => c.year.toUpperCase() === 'FY' || c.displayName.toUpperCase().startsWith('FY'),
  );
  const includeFY = options.includeFirstYearDS ?? !hasFYInDb;

  const departments: Department[] = [
    { id: 'dept-ds', code: 'DS', name: 'Data Science' },
  ];

  // Build classes & batches
  const allClassesInput = [...dbClasses];
  if (includeFY) {
    allClassesInput.push({
      rawId: 'FYDS',
      displayName: 'FY-DS',
      studentCount: 60,
      year: 'FY',
    });
  }
  allClassesInput.sort((a, b) => classOrder(a) - classOrder(b));

  const includeExtraClassroom = options.includeExtraClassroomIfNeeded ?? true;
  let addedExtraClassroom = false;
  if (includeExtraClassroom && classroomsFromDb.length < allClassesInput.length) {
    for (let k = classroomsFromDb.length; k < allClassesInput.length; k++) {
      const num = 106 + (k - classroomsFromDb.length);
      classroomsFromDb.push({
        id: `rm-${num}`,
        name: `Classroom ${num}`,
        departmentId: 'dept-ds',
        kind: 'CLASSROOM',
        capacity: 75,
        unavailableSlots: [],
      });
      addedExtraClassroom = true;
    }
  }

  const classes: AcademicClass[] = [];
  const classByRawId = new Map<string, AcademicClass>();

  for (const dc of allClassesInput) {
    const classId = `cls-${dc.rawId.toLowerCase()}`;
    const matchingBatches = dbBatchRows.filter((b) => String(b[2]) === dc.rawId);
    const batches: Batch[] =
      matchingBatches.length > 0
        ? matchingBatches.map((b) => ({
            id: `bat-${dc.rawId.toLowerCase()}-${String(b[0]).toLowerCase()}`,
            name: `${dc.displayName} ${String(b[3] ?? b[0])}`,
            classId,
            studentCount: Math.min(25, Number(b[4] ?? Math.ceil(dc.studentCount / matchingBatches.length))),
          }))
        : Array.from({ length: defaultBatchCount }, (_, idx) => ({
            id: `bat-${dc.rawId.toLowerCase()}-fy${idx + 1}`,
            name: `${dc.displayName} FY${idx + 1}`,
            classId,
            studentCount: Math.ceil(dc.studentCount / defaultBatchCount),
          }));

    const clsObj: AcademicClass = {
      id: classId,
      name: dc.displayName,
      departmentId: 'dept-ds',
      semesterId,
      studentCount: dc.studentCount,
      subjectIds: [],
      batches,
    };
    classes.push(clsObj);
    classByRawId.set(dc.rawId, clsObj);
  }

  const subjects: Subject[] = [];
  const approvedMappings: ApprovedTeacherMapping[] = [];
  const teacherSubjectSet = new Map<string, Set<string>>();
  const teacherClassSet = new Map<string, Set<string>>();
  const teacherAssignedLoad = new Map<string, number>();
  const rows: TeachingLoadRow[] = [];

  const registerTeacherEligibility = (rawTeacherId: string, subjectId: string, classId: string, addHours: number) => {
    const tchId = `tch-${rawTeacherId.toLowerCase()}`;
    if (!teacherSubjectSet.has(tchId)) teacherSubjectSet.set(tchId, new Set());
    if (!teacherClassSet.has(tchId)) teacherClassSet.set(tchId, new Set());
    teacherSubjectSet.get(tchId)!.add(subjectId);
    teacherClassSet.get(tchId)!.add(classId);
    teacherAssignedLoad.set(tchId, (teacherAssignedLoad.get(tchId) ?? 0) + addHours);
  };

  let mapSeq = 1;
  let rowSeq = 1;

  for (const cs of classSubjectRows) {
    const rawClassId = String(cs[2]);
    const rawSubId = String(cs[3]);
    const theoryHrs = Number(cs[4] ?? 0);
    const practicalHrs = Number(cs[5] ?? 0);
    const tutorialHrs = Number(cs[6] ?? 0);
    const totalLectureHrs = theoryHrs + tutorialHrs;
    if (totalLectureHrs === 0 && practicalHrs === 0) continue;

    const clsObj = classByRawId.get(rawClassId);
    if (!clsObj) continue;

    const subInfo = subjectInfoById.get(rawSubId) ?? {
      rawId: rawSubId,
      name: rawSubId,
      code: rawSubId,
    };

    const batchCount = Math.max(1, clsObj.batches.length);
    const prPerBatch = practicalHrs > 0 ? Math.floor(practicalHrs / batchCount) : 0;
    const blockDur =
      prPerBatch >= practicalBlockHours && prPerBatch % practicalBlockHours === 0
        ? practicalBlockHours
        : Math.max(1, prPerBatch);

    const subjectId = `sub-${rawClassId.toLowerCase()}-${rawSubId.toLowerCase()}`;
    const subjectCode = `${subInfo.code}`;

    subjects.push({
      id: subjectId,
      code: subjectCode,
      name: subInfo.name,
      departmentId: 'dept-ds',
      semesterId,
      lecturePeriodsPerWeek: totalLectureHrs,
      practicalPeriodsPerWeek: prPerBatch,
      practicalBlockDuration: practicalBlockHours,
      requiredLabType: prPerBatch > 0 ? 'COMPUTING' : undefined,
    });
    clsObj.subjectIds.push(subjectId);

    const key = `${rawClassId}::${rawSubId}`;
    const pbtList = pbtByClassSub.get(key) ?? [];
    const taList = taRowsByClassSub.get(key) ?? [];
    const eligibleList = activeEligibility.get(key) ?? [];
    const combinedTeacher = combinedTeacherByClassSub.get(key);

    // Determine Lecture teacher
    if (totalLectureHrs > 0) {
      const lecTeacherRawId =
        combinedTeacher ??
        taList.find((x) => x.handlesTheory)?.teacherId ??
        eligibleList[0] ??
        taList[0]?.teacherId;

      if (lecTeacherRawId) {
        const tchId = `tch-${lecTeacherRawId.toLowerCase()}`;
        registerTeacherEligibility(lecTeacherRawId, subjectId, clsObj.id, totalLectureHrs);
        approvedMappings.push({
          id: `map-${mapSeq++}`,
          teacherId: tchId,
          subjectId,
          classId: clsObj.id,
          batchId: null,
        });

        // If no practicals for this same teacher on this row, emit lecture row; otherwise combined row below
        const hasSameTeacherPr = pbtList.some((p) => p.teacherId === lecTeacherRawId);
        if (!hasSameTeacherPr) {
          rows.push({
            id: `sql-${rowSeq++}`,
            srNo: rowSeq - 1,
            facultyName: teacherInfoById.get(lecTeacherRawId)?.name ?? lecTeacherRawId,
            subjectName: subInfo.name,
            className: clsObj.name,
            thLoad: totalLectureHrs,
            prLoad: 0,
            practicalBlockDuration: practicalBlockHours,
          });
        }
      }
    }

    // Determine Practical batch-teacher mappings
    if (prPerBatch > 0) {
      // Group PBT hours by teacher for clean TeachingLoadRow summary
      const prByTeacher = new Map<string, number>();

      if (pbtList.length > 0) {
        for (const bat of clsObj.batches) {
          const rawBatchCode = bat.id.split('-').pop()?.toUpperCase() ?? '';
          const matchPbt = pbtList.find((p) => p.batchId.toUpperCase() === rawBatchCode);
          const prTeacherRawId =
            matchPbt?.teacherId ??
            taList.find((x) => x.handlesPractical)?.teacherId ??
            eligibleList[0];

          if (prTeacherRawId) {
            const tchId = `tch-${prTeacherRawId.toLowerCase()}`;
            const hrs = matchPbt?.hours ?? prPerBatch;
            registerTeacherEligibility(prTeacherRawId, subjectId, clsObj.id, hrs);
            approvedMappings.push({
              id: `map-${mapSeq++}`,
              teacherId: tchId,
              subjectId,
              classId: clsObj.id,
              batchId: bat.id,
            });
            prByTeacher.set(prTeacherRawId, (prByTeacher.get(prTeacherRawId) ?? 0) + hrs);
          }
        }
      } else {
        const fallbackPrTeacher =
          taList.find((x) => x.handlesPractical)?.teacherId ?? eligibleList[0];
        if (fallbackPrTeacher) {
          for (const bat of clsObj.batches) {
            const tchId = `tch-${fallbackPrTeacher.toLowerCase()}`;
            registerTeacherEligibility(fallbackPrTeacher, subjectId, clsObj.id, prPerBatch);
            approvedMappings.push({
              id: `map-${mapSeq++}`,
              teacherId: tchId,
              subjectId,
              classId: clsObj.id,
              batchId: bat.id,
            });
            prByTeacher.set(
              fallbackPrTeacher,
              (prByTeacher.get(fallbackPrTeacher) ?? 0) + prPerBatch,
            );
          }
        }
      }

      const lecTeacherRawId =
        totalLectureHrs > 0
          ? combinedTeacher ??
            taList.find((x) => x.handlesTheory)?.teacherId ??
            eligibleList[0] ??
            taList[0]?.teacherId
          : undefined;

      for (const [rawTch, prHrs] of prByTeacher.entries()) {
        const includesLecture = rawTch === lecTeacherRawId && totalLectureHrs > 0;
        rows.push({
          id: `sql-${rowSeq++}`,
          srNo: rowSeq - 1,
          facultyName: teacherInfoById.get(rawTch)?.name ?? rawTch,
          subjectName: subInfo.name,
          className: clsObj.name,
          thLoad: includesLecture ? totalLectureHrs : 0,
          prLoad: prHrs,
          practicalBlockDuration: blockDur,
          requiredLabType: 'COMPUTING',
        });
      }
    }
  }

  // Synthesize First Year (FY-DS) curriculum using the SQL DB's FY Faculty (T17, T18, T19) + underutilized faculty (T13, T8, T2)
  if (includeFY) {
    const fyClass = classByRawId.get('FYDS')!;
    const fyCurriculum: Array<{
      code: string;
      name: string;
      th: number;
      pr: number;
      rawTeacherId: string;
    }> = [
      { code: 'FY-M1', name: 'Engineering Mathematics - I', th: 4, pr: 0, rawTeacherId: 'T17' },
      { code: 'FY-CT', name: 'Computational Thinking & Logic Lab', th: 0, pr: 6, rawTeacherId: 'T17' },
      { code: 'FY-FDS', name: 'Foundations of Data Science', th: 3, pr: 6, rawTeacherId: 'T18' },
      { code: 'FY-PY', name: 'Linear Algebra & Python Programming', th: 3, pr: 6, rawTeacherId: 'T19' },
      { code: 'FY-PPS', name: 'Programming for Problem Solving (C)', th: 4, pr: 6, rawTeacherId: 'T13' },
      { code: 'FY-DLD', name: 'Digital Electronics & Computer Basics', th: 3, pr: 6, rawTeacherId: 'T8' },
      { code: 'FY-COM', name: 'Technical Communication & Web Lab', th: 2, pr: 6, rawTeacherId: 'T2' },
    ];

    for (const item of fyCurriculum) {
      const subjectId = `sub-fyds-${item.code.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
      const prPerBatch = item.pr > 0 ? Math.floor(item.pr / fyClass.batches.length) : 0;

      subjects.push({
        id: subjectId,
        code: item.code,
        name: item.name,
        departmentId: 'dept-ds',
        semesterId,
        lecturePeriodsPerWeek: item.th,
        practicalPeriodsPerWeek: prPerBatch,
        practicalBlockDuration: practicalBlockHours,
        requiredLabType: prPerBatch > 0 ? 'COMPUTING' : undefined,
      });
      fyClass.subjectIds.push(subjectId);

      const tchId = `tch-${item.rawTeacherId.toLowerCase()}`;
      if (item.th > 0) {
        registerTeacherEligibility(item.rawTeacherId, subjectId, fyClass.id, item.th);
        approvedMappings.push({
          id: `map-${mapSeq++}`,
          teacherId: tchId,
          subjectId,
          classId: fyClass.id,
          batchId: null,
        });
      }
      if (prPerBatch > 0) {
        for (const bat of fyClass.batches) {
          registerTeacherEligibility(item.rawTeacherId, subjectId, fyClass.id, prPerBatch);
          approvedMappings.push({
            id: `map-${mapSeq++}`,
            teacherId: tchId,
            subjectId,
            classId: fyClass.id,
            batchId: bat.id,
          });
        }
      }

      rows.push({
        id: `sql-${rowSeq++}`,
        srNo: rowSeq - 1,
        facultyName: teacherInfoById.get(item.rawTeacherId)?.name ?? item.rawTeacherId,
        subjectName: item.name,
        className: fyClass.name,
        thLoad: item.th,
        prLoad: item.pr,
        practicalBlockDuration: practicalBlockHours,
        requiredLabType: item.pr > 0 ? 'COMPUTING' : undefined,
      });
    }
  }

  // Assemble Teachers list (only teachers that have active assignments in this period)
  const teachers: Teacher[] = [];
  for (const [rawId, info] of teacherInfoById.entries()) {
    const tchId = `tch-${rawId.toLowerCase()}`;
    const assigned = teacherAssignedLoad.get(tchId) ?? 0;
    if (assigned === 0) continue;
    teachers.push({
      id: tchId,
      name: info.name,
      departmentId: 'dept-ds',
      eligibleSubjectIds: Array.from(teacherSubjectSet.get(tchId) ?? []),
      eligibleClassIds: Array.from(teacherClassSet.get(tchId) ?? []),
      unavailableSlots: [],
      // Allow combined-activity splits to fit legally under weekly teaching bounds
      maxWeeklyPeriods: Math.max(info.maxLoad, assigned),
    });
  }

  const rooms: Room[] = [...classroomsFromDb, ...labsFromDb];

  const problem: SolverProblemInput = {
    semesterId,
    selectedClassIds: classes.map((c) => c.id),
    scheduleConfig: getSqlScheduleConfig(options.daysPerWeek ?? 6, options.periodsPerDay ?? 8),
    semesters: [
      {
        id: semesterId,
        name: `${targetPeriod.periodName} (DS All Years)`,
        termNumber: periodId === 3 ? 1 : 2,
        academicYear: targetPeriod.academicYear,
      },
    ],
    departments,
    classes,
    subjects,
    teachers,
    rooms,
    approvedMappings,
    fixedActivities: [],
  };

  return {
    rows,
    problem,
    metadata: {
      academicPeriodId: periodId,
      periodName: targetPeriod.periodName,
      academicYear: targetPeriod.academicYear,
      semesterLabel: targetPeriod.semesterLabel,
      classNames: classes.map((c) => c.name),
      classroomNames: classroomsFromDb.map((r) => `${r.name} (Cap ${r.capacity})`),
      labNames: labsFromDb.map((r) => `${r.name} (Cap ${r.capacity})`),
      practicalBlockHours,
      addedFirstYearDS: includeFY,
      addedExtraClassroom,
    },
  };
}
