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
import { getInstitutionalDbRooms, getSqlScheduleConfig } from './sqlDumpImporter.ts';

export interface TeachingLoadRow {
  id: string;
  srNo?: number;
  facultyName: string;
  subjectName: string;
  className: string;
  thLoad: number;
  prLoad: number;
  practicalBlockDuration: number;
  requiredLabType?: string;
}

export interface BuildFromLoadOptions {
  semesterId?: string;
  semesterName?: string;
  academicYear?: string;
  daysPerWeek?: number;
  periodsPerDay?: number;
  defaultBatchesPerClass?: number;
  classroomCount?: number;
  labCount?: number;
  customRooms?: Room[];
}

/**
 * Exact 2025-26 Sem-II Teaching Load (DS) extracted from the user's teaching load sheet (Total = 194 hrs).
 * Splits combined division entries (e.g. SY A & B) cleanly across SY-DS-A and SY-DS-B so batch
 * practical hours and faculty totals match the 194-hour sheet verbatim.
 */
export function get2025SemIIDSTeachingLoadRows(): TeachingLoadRow[] {
  return [
    { id: 'ds-1', srNo: 1, facultyName: 'Dr. U. M. Patil', subjectName: 'Machine Learning - I', className: 'SY-DS-A', thLoad: 4, prLoad: 6, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-2a', srNo: 2, facultyName: 'Prof. Kiran Dinkar Chaudhari', subjectName: 'Open Elective (Project Management)', className: 'SY-DS-A', thLoad: 3, prLoad: 0, practicalBlockDuration: 2 },
    { id: 'ds-2b', srNo: 2, facultyName: 'Prof. Kiran Dinkar Chaudhari', subjectName: 'Open Elective (Project Management)', className: 'SY-DS-B', thLoad: 3, prLoad: 0, practicalBlockDuration: 2 },
    { id: 'ds-2c', srNo: 2, facultyName: 'Prof. Kiran Dinkar Chaudhari', subjectName: 'Information Security', className: 'TY-DS', thLoad: 5, prLoad: 6, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-2d', srNo: 2, facultyName: 'Prof. Kiran Dinkar Chaudhari', subjectName: 'Disaster Management and Preparedness', className: 'TY-DS', thLoad: 2, prLoad: 0, practicalBlockDuration: 2 },
    { id: 'ds-3a', srNo: 3, facultyName: 'Dr. Sanjekar Priti Shivaji', subjectName: 'Data Structures', className: 'SY-DS-A', thLoad: 4, prLoad: 6, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-3b', srNo: 3, facultyName: 'Dr. Sanjekar Priti Shivaji', subjectName: 'Data Structures', className: 'SY-DS-B', thLoad: 0, prLoad: 6, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-3c', srNo: 3, facultyName: 'Dr. Sanjekar Priti Shivaji', subjectName: 'Environmental Science Tutorial', className: 'SY-DS-A', thLoad: 1, prLoad: 0, practicalBlockDuration: 2 },
    { id: 'ds-4a', srNo: 4, facultyName: 'Prof. Juberahamad MoSalim Khatik', subjectName: 'Web Engineering Laboratory', className: 'SY-DS-B', thLoad: 0, prLoad: 12, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-4b', srNo: 4, facultyName: 'Prof. Juberahamad MoSalim Khatik', subjectName: 'Time Series Analysis', className: 'TY-DS', thLoad: 4, prLoad: 4, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-5a', srNo: 5, facultyName: 'Prof. Yogeshkumar Raghunath Pathak', subjectName: 'Natural Language Text Processing', className: 'TY-DS', thLoad: 4, prLoad: 6, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-5b', srNo: 5, facultyName: 'Prof. Yogeshkumar Raghunath Pathak', subjectName: 'Advanced Statistics Laboratory', className: 'TY-DS', thLoad: 0, prLoad: 8, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-6a', srNo: 6, facultyName: 'Prof. Kalias Dhanraj Deore', subjectName: 'Economics and Financial Management', className: 'SY-DS-A', thLoad: 3, prLoad: 0, practicalBlockDuration: 2 },
    { id: 'ds-6b', srNo: 6, facultyName: 'Prof. Kalias Dhanraj Deore', subjectName: 'Economics and Financial Management', className: 'SY-DS-B', thLoad: 3, prLoad: 0, practicalBlockDuration: 2 },
    { id: 'ds-6c', srNo: 6, facultyName: 'Prof. Kalias Dhanraj Deore', subjectName: 'Social Network Analysis* + NPTEL', className: 'BTech-DS', thLoad: 6, prLoad: 0, practicalBlockDuration: 2 },
    { id: 'ds-6d', srNo: 6, facultyName: 'Prof. Kalias Dhanraj Deore', subjectName: 'Advanced Statistics Laboratory', className: 'TY-DS', thLoad: 0, prLoad: 4, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-8a', srNo: 8, facultyName: 'Prof. Sunetra Prabhakar Salunkhe', subjectName: 'Machine Learning - I', className: 'SY-DS-B', thLoad: 4, prLoad: 6, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-8b', srNo: 8, facultyName: 'Prof. Sunetra Prabhakar Salunkhe', subjectName: 'DAA Lab', className: 'SY-AIDS', thLoad: 0, prLoad: 8, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-10a', srNo: 10, facultyName: 'Dr. Manisha Shantaram Patil', subjectName: 'Statistics for Data Science Lab', className: 'SY-DS-A', thLoad: 0, prLoad: 6, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-10b', srNo: 10, facultyName: 'Dr. Manisha Shantaram Patil', subjectName: 'Statistics for Data Science Lab', className: 'SY-DS-B', thLoad: 0, prLoad: 6, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-10c', srNo: 10, facultyName: 'Dr. Manisha Shantaram Patil', subjectName: 'High Performance Computing* + NPTEL', className: 'BTech-DS', thLoad: 6, prLoad: 0, practicalBlockDuration: 2 },
    { id: 'ds-10d', srNo: 10, facultyName: 'Dr. Manisha Shantaram Patil', subjectName: 'Time Series Analysis', className: 'TY-DS', thLoad: 0, prLoad: 2, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-11a', srNo: 11, facultyName: 'Prof. Santosh kumar Bhandare', subjectName: 'Web Engineering Laboratory', className: 'SY-DS-A', thLoad: 0, prLoad: 12, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-11b', srNo: 11, facultyName: 'Prof. Santosh kumar Bhandare', subjectName: 'Data Structures', className: 'SY-DS-B', thLoad: 4, prLoad: 0, practicalBlockDuration: 2 },
    { id: 'ds-11c', srNo: 11, facultyName: 'Prof. Santosh kumar Bhandare', subjectName: 'Web Development Lab', className: 'SY-AIDS', thLoad: 0, prLoad: 2, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-12a', srNo: 12, facultyName: 'Prof. Priyanka D. Langewar', subjectName: 'Machine Learning-III (Reinforcement Learning)', className: 'TY-DS', thLoad: 4, prLoad: 6, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-12b', srNo: 12, facultyName: 'Prof. Priyanka D. Langewar', subjectName: 'Applied Data Science Engineering Laboratory', className: 'TY-DS', thLoad: 0, prLoad: 6, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-12c', srNo: 12, facultyName: 'Prof. Priyanka D. Langewar', subjectName: 'Fundamentals of Data Analysis', className: 'SY-DS-A', thLoad: 2, prLoad: 0, practicalBlockDuration: 2 },
    { id: 'ds-13a', srNo: 13, facultyName: 'Prof. Tejal Girase', subjectName: 'OOPJ Using Java', className: 'SY-DS-A', thLoad: 3, prLoad: 6, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-13b', srNo: 13, facultyName: 'Prof. Tejal Girase', subjectName: 'OOPJ Using Java', className: 'SY-DS-B', thLoad: 3, prLoad: 6, practicalBlockDuration: 2, requiredLabType: 'COMPUTING' },
    { id: 'ds-13c', srNo: 13, facultyName: 'Prof. Tejal Girase', subjectName: 'Fundamentals of Data Analysis', className: 'SY-DS-B', thLoad: 2, prLoad: 0, practicalBlockDuration: 2 },
  ];
}

export function getSampleTeachingLoadCsvTemplate(): string {
  const rows = get2025SemIIDSTeachingLoadRows();
  const header = 'SrNo,Faculty,Subject,Class,TH_Load,PR_Load,Block_Duration,Lab_Type';
  const lines = rows.map((r) =>
    [
      r.srNo ?? '',
      r.facultyName,
      r.subjectName,
      r.className,
      r.thLoad,
      r.prLoad,
      r.practicalBlockDuration,
      r.requiredLabType ?? '',
    ]
      .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
      .join(','),
  );
  return [header, ...lines].join('\n');
}

export function parseTeachingLoadCsv(csvText: string): TeachingLoadRow[] {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    throw new Error('CSV file must include a header row and at least one teaching load row.');
  }

  const delimiter = lines[0].includes('\t') && !lines[0].includes(',') ? '\t' : ',';
  const headers = splitDelimitedLine(lines[0], delimiter).map((h) => h.trim().toLowerCase());

  const findCol = (candidates: string[]): number =>
    headers.findIndex((h) => candidates.some((c) => h === c || h.includes(c)));

  const srIdx = findCol(['sr', 'srno', 'sr. no']);
  const facultyIdx = findCol(['faculty', 'teacher', 'instructor', 'name of the faculty']);
  const subjectIdx = findCol(['subject', 'course', 'name of subject']);
  const classIdx = findCol(['class', 'division', 'section', 'semester']);
  const thIdx = findCol(['th', 'th_load', 'th load', 'theory', 'lecture']);
  const prIdx = findCol(['pr', 'pr_load', 'pr load', 'practical', 'lab load']);
  const blockIdx = findCol(['block', 'block_duration', 'duration']);
  const labTypeIdx = findCol(['lab_type', 'lab type', 'required_lab']);

  if (facultyIdx === -1 || subjectIdx === -1) {
    throw new Error(
      'CSV header must contain Faculty and Subject columns (e.g. Faculty,Subject,Class,TH_Load,PR_Load).',
    );
  }

  const parsed: TeachingLoadRow[] = [];
  let lastFaculty = '';

  for (let i = 1; i < lines.length; i++) {
    const cells = splitDelimitedLine(lines[i], delimiter);
    const rawFaculty = (cells[facultyIdx] ?? '').trim();
    const rawSubject = (cells[subjectIdx] ?? '').trim();
    if (!rawSubject || rawSubject.toLowerCase() === 'total load') continue;

    if (rawFaculty) lastFaculty = rawFaculty;
    if (!lastFaculty) continue;

    const th = thIdx >= 0 ? parseIntSafe(cells[thIdx]) : 0;
    const pr = prIdx >= 0 ? parseIntSafe(cells[prIdx]) : 0;
    if (th === 0 && pr === 0) continue;

    const className = (classIdx >= 0 ? cells[classIdx] : '')?.trim() || inferClassFromSubject(rawSubject);
    const blockDur = blockIdx >= 0 ? Math.max(1, parseIntSafe(cells[blockIdx]) || 2) : 2;
    const labType =
      (labTypeIdx >= 0 ? cells[labTypeIdx] : '')?.trim() || (pr > 0 ? 'COMPUTING' : undefined);

    parsed.push({
      id: `csv-${i}`,
      srNo: srIdx >= 0 ? parseIntSafe(cells[srIdx]) || undefined : undefined,
      facultyName: lastFaculty,
      subjectName: rawSubject,
      className,
      thLoad: th,
      prLoad: pr,
      practicalBlockDuration: blockDur,
      requiredLabType: labType || undefined,
    });
  }

  if (parsed.length === 0) {
    throw new Error('No valid teaching load entries with non-zero TH or PR hours were found.');
  }

  return parsed;
}

/**
 * Converts normalized TeachingLoadRow[] into a complete SolverProblemInput ready for
 * pre-generation feasibility checks and CSP timetable generation.
 */
export function buildProblemFromTeachingLoad(
  rows: TeachingLoadRow[],
  options: BuildFromLoadOptions = {},
): SolverProblemInput {
  const semesterId = options.semesterId ?? 'sem-2025-26-ii';
  const semesterName = options.semesterName ?? '2025-26 Sem-II (Data Science)';
  const academicYear = options.academicYear ?? '2025–2026';
  const daysPerWeek = options.daysPerWeek ?? 6;
  const periodsPerDay = options.periodsPerDay ?? 8; // P1..P3, P4 Recess, P5..P8 => 7 schedulable/day = 42/wk over 6 days
  const defaultBatchesPerClass = options.defaultBatchesPerClass ?? 3;

  const scheduleConfig: ScheduleConfig = getSqlScheduleConfig(daysPerWeek, periodsPerDay);

  const departments: Department[] = [
    { id: 'dept-ds', code: 'DS', name: 'Data Science' },
    { id: 'dept-aids', code: 'AIDS', name: 'Artificial Intelligence & Data Science' },
  ];

  // Group rows by class to determine practical batch counts cleanly
  const classNames = Array.from(new Set(rows.map((r) => r.className.trim() || 'SY-DS-A')));

  // Group by (className, subjectName)
  interface SubjectGroup {
    className: string;
    subjectName: string;
    totalTh: number;
    totalPr: number;
    blockDuration: number;
    requiredLabType?: string;
    thFaculty: string[];
    prAllocations: { facultyName: string; prHours: number }[];
  }

  const groupMap = new Map<string, SubjectGroup>();
  for (const r of rows) {
    const cls = r.className.trim() || 'SY-DS-A';
    const sub = r.subjectName.trim();
    const key = `${cls}::${sub}`;
    let grp = groupMap.get(key);
    if (!grp) {
      grp = {
        className: cls,
        subjectName: sub,
        totalTh: 0,
        totalPr: 0,
        blockDuration: Math.max(1, r.practicalBlockDuration || 2),
        requiredLabType: r.requiredLabType,
        thFaculty: [],
        prAllocations: [],
      };
      groupMap.set(key, grp);
    }
    if (r.thLoad > 0) {
      grp.totalTh += r.thLoad;
      if (!grp.thFaculty.includes(r.facultyName)) grp.thFaculty.push(r.facultyName);
    }
    if (r.prLoad > 0) {
      grp.totalPr += r.prLoad;
      if (!grp.requiredLabType && r.requiredLabType) grp.requiredLabType = r.requiredLabType;
      grp.prAllocations.push({ facultyName: r.facultyName, prHours: r.prLoad });
    }
  }

  // Determine batch count per class:
  // Use defaultBatchesPerClass when all PR loads for that class divide evenly by (defaultBatchesPerClass * blockDur);
  // otherwise find the largest divisor (or 1) so every batch gets an integer number of practical blocks.
  const batchesByClass = new Map<string, Batch[]>();
  const classIdsByName = new Map<string, string>();

  for (const clsName of classNames) {
    const classId = `cls-${slugify(clsName)}`;
    classIdsByName.set(clsName, classId);

    const classGroups = Array.from(groupMap.values()).filter((g) => g.className === clsName && g.totalPr > 0);
    let batchCount = 0;
    if (classGroups.length > 0) {
      const fitsDefault = classGroups.every(
        (g) =>
          g.totalPr % (defaultBatchesPerClass * g.blockDuration) === 0 &&
          g.prAllocations.every((a) => a.prHours % g.blockDuration === 0),
      );
      if (fitsDefault) {
        batchCount = defaultBatchesPerClass;
      } else {
        // Pick largest batch count in [default..1] dividing all totalPr / blockDuration
        batchCount = 1;
        for (let cand = defaultBatchesPerClass; cand >= 1; cand--) {
          if (classGroups.every((g) => g.totalPr % (cand * g.blockDuration) === 0)) {
            batchCount = cand;
            break;
          }
        }
      }
    }

    const batches: Batch[] = Array.from({ length: batchCount }, (_, i) => ({
      id: `bat-${slugify(clsName)}-${i + 1}`,
      name: `${clsName} B${i + 1}`,
      classId,
      studentCount: 24,
    }));
    batchesByClass.set(clsName, batches);
  }

  // Build Teachers
  const facultyNames = Array.from(new Set(rows.map((r) => r.facultyName.trim())));
  const teacherIdByName = new Map<string, string>();
  const teacherMap = new Map<string, Teacher>();

  for (const name of facultyNames) {
    const id = `tch-${slugify(name)}`;
    teacherIdByName.set(name, id);
    const totalLoad = rows
      .filter((r) => r.facultyName.trim() === name)
      .reduce((sum, r) => sum + r.thLoad + r.prLoad, 0);
    teacherMap.set(name, {
      id,
      name,
      departmentId: 'dept-ds',
      eligibleSubjectIds: [],
      eligibleClassIds: [],
      unavailableSlots: [],
      maxWeeklyPeriods: Math.max(totalLoad, 20),
    });
  }

  // Build Subjects, Classes, and Approved Mappings
  const subjects: Subject[] = [];
  const subjectIdsByClass = new Map<string, string[]>();
  const approvedMappings: ApprovedTeacherMapping[] = [];
  let mapSeq = 1;

  for (const grp of groupMap.values()) {
    const classId = classIdsByName.get(grp.className)!;
    const batches = batchesByClass.get(grp.className) ?? [];
    const subjectId = `sub-${slugify(grp.className)}-${slugify(grp.subjectName)}`;
    const code = makeShortCode(grp.subjectName, subjects.length + 1);

    const prPerBatch = batches.length > 0 && grp.totalPr > 0 ? grp.totalPr / batches.length : 0;

    subjects.push({
      id: subjectId,
      code,
      name: grp.subjectName,
      departmentId: grp.className.toUpperCase().includes('AIDS') ? 'dept-aids' : 'dept-ds',
      semesterId,
      lecturePeriodsPerWeek: grp.totalTh,
      practicalPeriodsPerWeek: prPerBatch,
      practicalBlockDuration: grp.blockDuration,
      requiredLabType: prPerBatch > 0 ? grp.requiredLabType || 'COMPUTING' : undefined,
    });

    const list = subjectIdsByClass.get(classId) ?? [];
    list.push(subjectId);
    subjectIdsByClass.set(classId, list);

    // Lecture mappings
    for (const fName of grp.thFaculty) {
      const tch = teacherMap.get(fName)!;
      if (!tch.eligibleSubjectIds.includes(subjectId)) tch.eligibleSubjectIds.push(subjectId);
      if (!tch.eligibleClassIds.includes(classId)) tch.eligibleClassIds.push(classId);
      approvedMappings.push({
        id: `map-${mapSeq++}`,
        teacherId: tch.id,
        subjectId,
        classId,
        batchId: null,
      });
    }

    // Practical batch mappings (proportional distribution matching exact faculty PR hours)
    if (prPerBatch > 0 && batches.length > 0) {
      let batchCursor = 0;
      for (const alloc of grp.prAllocations) {
        const tch = teacherMap.get(alloc.facultyName)!;
        if (!tch.eligibleSubjectIds.includes(subjectId)) tch.eligibleSubjectIds.push(subjectId);
        if (!tch.eligibleClassIds.includes(classId)) tch.eligibleClassIds.push(classId);

        const batchesForTeacher = Math.max(1, Math.round(alloc.prHours / prPerBatch));
        for (let k = 0; k < batchesForTeacher && batchCursor < batches.length; k++) {
          const batch = batches[batchCursor++];
          approvedMappings.push({
            id: `map-${mapSeq++}`,
            teacherId: tch.id,
            subjectId,
            classId,
            batchId: batch.id,
          });
        }
      }
      // If any batch remains unmapped (e.g. rounding on custom CSV), map remaining to first PR teacher
      while (batchCursor < batches.length && grp.prAllocations.length > 0) {
        const fallbackTch = teacherMap.get(grp.prAllocations[0].facultyName)!;
        approvedMappings.push({
          id: `map-${mapSeq++}`,
          teacherId: fallbackTch.id,
          subjectId,
          classId,
          batchId: batches[batchCursor++].id,
        });
      }
    }
  }

  const classes: AcademicClass[] = classNames.map((clsName) => {
    const classId = classIdsByName.get(clsName)!;
    const batches = batchesByClass.get(clsName) ?? [];
    const studentCount = batches.length > 0 ? batches.length * 24 : 65;
    return {
      id: classId,
      name: clsName,
      departmentId: clsName.toUpperCase().includes('AIDS') ? 'dept-aids' : 'dept-ds',
      semesterId,
      studentCount,
      subjectIds: subjectIdsByClass.get(classId) ?? [],
      batches,
    };
  });

  const classroomCount = Math.max(options.classroomCount ?? 5, classes.length);
  const labCount = Math.max(options.labCount ?? 10, 6);
  const labTypesUsed = Array.from(
    new Set(subjects.map((s) => s.requiredLabType).filter((x): x is string => Boolean(x))),
  );
  if (labTypesUsed.length === 0) labTypesUsed.push('COMPUTING');

  let rooms: Room[];
  if (options.customRooms && options.customRooms.length > 0) {
    rooms = options.customRooms.map((r) =>
      r.kind === 'LAB' ? { ...r, labTypes: Array.from(new Set([...(r.labTypes ?? []), ...labTypesUsed])) } : r,
    );
  } else {
    rooms = getInstitutionalDbRooms(classroomCount, labCount).map((r) =>
      r.kind === 'LAB'
        ? { ...r, labTypes: labTypesUsed, capacity: Math.max(r.capacity, 25) }
        : r,
    );
  }

  return {
    semesterId,
    selectedClassIds: classes.map((c) => c.id),
    scheduleConfig,
    semesters: [
      {
        id: semesterId,
        name: semesterName,
        termNumber: 2,
        academicYear,
      },
    ],
    departments,
    classes,
    subjects,
    teachers: Array.from(teacherMap.values()),
    rooms,
    approvedMappings,
    fixedActivities: [],
  };
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function parseIntSafe(val: string | undefined): number {
  if (!val) return 0;
  const n = Number.parseInt(val.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function inferClassFromSubject(subjectName: string): string {
  const upper = subjectName.toUpperCase();
  if (upper.includes('AIDS')) return 'SY-AIDS';
  if (upper.includes('BTECH') || upper.includes('B.TECH')) return 'BTech-DS';
  if (upper.includes('(TY)') || upper.includes('- TY') || upper.includes(' TY')) return 'TY-DS';
  if (upper.includes('(SY)- B') || upper.includes('(SY)-B')) return 'SY-DS-B';
  if (upper.includes('(SY)- A') || upper.includes('(SY)-A')) return 'SY-DS-A';
  return 'SY-DS-A';
}

function slugify(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

function makeShortCode(subjectName: string, index: number): string {
  const words = subjectName
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && !['and', 'for', 'of', 'the', 'using'].includes(w.toLowerCase()));
  const initials = words
    .slice(0, 3)
    .map((w) => w[0].toUpperCase())
    .join('');
  return `${initials || 'DS'}${String(index).padStart(2, '0')}`;
}
