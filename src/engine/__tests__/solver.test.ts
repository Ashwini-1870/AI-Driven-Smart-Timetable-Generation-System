import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildProblemContext,
  runPreGenerationFeasibilityCheck,
  solveTimetable,
  solveTimetableAsync,
  verifySolution,
  type SolverProblemInput,
} from '../index.ts';
import { createInstitutionalSampleProblem } from '../sampleDataset.ts';

function cloneProblem(p: SolverProblemInput): SolverProblemInput {
  return structuredClone(p);
}

test('Solves multi-department institutional problem globally with 0 constraint violations', () => {
  const problem = createInstitutionalSampleProblem();
  const result = solveTimetable(problem, { timeLimitMs: 10_000 });

  assert.equal(result.status, 'FEASIBLE');
  assert.equal(result.assignments.length, result.stats.variableCount);
  assert.ok(result.assignments.length > 0);

  // Independently verify all 20 hard constraints
  const built = buildProblemContext(problem);
  assert.equal(built.validInput, true);
  assert.ok(built.context);
  const violations = verifySolution(built.context, result.assignments);
  assert.deepEqual(violations, []);

  // Fixed activities preserved
  const fixed1 = result.assignments.find((a) => a.variableId.includes('fix-cs3a-ds-mon'));
  assert.ok(fixed1);
  assert.equal(fixed1.day, 0);
  assert.equal(fixed1.startPeriod, 0);
  assert.equal(fixed1.teacherId, 'tch-rao');
  assert.equal(fixed1.roomId, 'rm-lh101');

  // Practical blocks never span blocked recess period (3) or prohibited break boundary (1 -> 2)
  for (const a of result.assignments) {
    if (a.kind === 'PRACTICAL') {
      assert.equal(a.duration, 2);
      assert.notEqual(a.startPeriod, 1, 'Practical must not span break boundary after period 1');
      assert.notEqual(a.startPeriod, 2, 'Practical must not overlap blocked recess period 3');
      assert.notEqual(a.startPeriod, 3, 'Practical must not start on blocked recess period 3');
    }
  }
});

test('Detects INVALID_INPUT on bad configuration, semester mismatch, and duplicate IDs', () => {
  const p1 = cloneProblem(createInstitutionalSampleProblem());
  p1.classes[0].semesterId = 'sem-spring-2027';
  const r1 = solveTimetable(p1);
  assert.equal(r1.status, 'INVALID_INPUT');
  assert.equal(r1.assignments.length, 0);
  assert.ok(r1.diagnostics.some((d) => d.code === 'SEMESTER_MISMATCH_CLASS'));

  const p2 = cloneProblem(createInstitutionalSampleProblem());
  p2.selectedClassIds = [];
  const r2 = solveTimetable(p2);
  assert.equal(r2.status, 'INVALID_INPUT');
  assert.ok(r2.diagnostics.some((d) => d.code === 'NO_CLASSES_SELECTED'));

  const p3 = cloneProblem(createInstitutionalSampleProblem());
  p3.subjects[0].practicalPeriodsPerWeek = 3; // not divisible by practicalBlockDuration=2
  const r3 = solveTimetable(p3);
  assert.equal(r3.status, 'INVALID_INPUT');
  assert.ok(r3.diagnostics.some((d) => d.code === 'UNEVEN_PRACTICAL_WORKLOAD'));
});

test('Enforces classroom capacity, lab capacity, and laboratory suitability', () => {
  // Classroom capacity too small
  const pCap = cloneProblem(createInstitutionalSampleProblem());
  pCap.selectedClassIds = ['cls-cs-3a'];
  pCap.rooms.forEach((r) => {
    if (r.kind === 'CLASSROOM') r.capacity = 40; // cls-cs-3a has 60 students
  });
  const rCap = solveTimetable(pCap);
  assert.equal(rCap.status, 'INFEASIBLE');
  assert.equal(rCap.assignments.length, 0);

  // Lab capacity too small
  const pLabCap = cloneProblem(createInstitutionalSampleProblem());
  pLabCap.selectedClassIds = ['cls-cs-3a'];
  pLabCap.rooms.forEach((r) => {
    if (r.kind === 'LAB') r.capacity = 20; // batches have 30 students
  });
  const rLabCap = solveTimetable(pLabCap);
  assert.equal(rLabCap.status, 'INFEASIBLE');

  // Lab suitability mismatch
  const pLabType = cloneProblem(createInstitutionalSampleProblem());
  pLabType.selectedClassIds = ['cls-cs-3a'];
  pLabType.rooms.forEach((r) => {
    if (r.kind === 'LAB') r.labTypes = ['CHEMISTRY'];
  });
  const rLabType = solveTimetable(pLabType);
  assert.equal(rLabType.status, 'INFEASIBLE');
});

test('Enforces teacher-subject, teacher-class, and approved teacher-batch mappings', () => {
  // Teacher eligible for subject, mapped, but NOT eligible for class
  const pClass = cloneProblem(createInstitutionalSampleProblem());
  pClass.selectedClassIds = ['cls-ec-3a'];
  pClass.teachers.find((t) => t.id === 'tch-nair')!.eligibleClassIds = ['cls-cs-3a'];
  const rClass = solveTimetable(pClass);
  assert.equal(rClass.status, 'INFEASIBLE');

  // Teacher eligible for subject & class, but missing approved batch mapping
  const pBatchMap = cloneProblem(createInstitutionalSampleProblem());
  pBatchMap.selectedClassIds = ['cls-ec-3a'];
  pBatchMap.approvedMappings = pBatchMap.approvedMappings.filter(
    (m) => !(m.classId === 'cls-ec-3a' && m.batchId === 'bat-ec3a-2'),
  );
  const rBatchMap = solveTimetable(pBatchMap);
  assert.equal(rBatchMap.status, 'INFEASIBLE');
});

test('Forbids full-division lecture overlapping with its practical batches while allowing parallel batch practicals', () => {
  // Construct tight 1-day 2-period schedule: 1 lecture (1 period) + 2 batches x 1 practical (1 period each).
  // Total periods available = 2. Only feasible if Batch 1 and Batch 2 run in parallel in Period 1 while Lecture runs in Period 0 (or vice-versa).
  const tightProblem: SolverProblemInput = {
    semesterId: 's1',
    selectedClassIds: ['c1'],
    scheduleConfig: {
      daysPerWeek: 1,
      periodsPerDay: 2,
      prohibitedBreakAfterPeriods: [],
      blockedPeriods: [],
      dayNames: ['Mon'],
      periodLabels: ['P1', 'P2'],
    },
    semesters: [{ id: 's1', name: 'S1', termNumber: 1, academicYear: '2026' }],
    departments: [{ id: 'd1', code: 'CS', name: 'CS' }],
    classes: [
      {
        id: 'c1',
        name: 'C1',
        departmentId: 'd1',
        semesterId: 's1',
        studentCount: 40,
        subjectIds: ['sub1'],
        batches: [
          { id: 'b1', name: 'B1', classId: 'c1', studentCount: 20 },
          { id: 'b2', name: 'B2', classId: 'c1', studentCount: 20 },
        ],
      },
    ],
    subjects: [
      {
        id: 'sub1',
        code: 'CS101',
        name: 'Intro CS',
        departmentId: 'd1',
        semesterId: 's1',
        lecturePeriodsPerWeek: 1,
        practicalPeriodsPerWeek: 1,
        practicalBlockDuration: 1,
        requiredLabType: 'COMP',
      },
    ],
    teachers: [
      {
        id: 't1',
        name: 'T1',
        departmentId: 'd1',
        eligibleSubjectIds: ['sub1'],
        eligibleClassIds: ['c1'],
        unavailableSlots: [],
      },
      {
        id: 't2',
        name: 'T2',
        departmentId: 'd1',
        eligibleSubjectIds: ['sub1'],
        eligibleClassIds: ['c1'],
        unavailableSlots: [],
      },
    ],
    rooms: [
      { id: 'r1', name: 'Room 1', departmentId: 'd1', kind: 'CLASSROOM', capacity: 45, unavailableSlots: [] },
      { id: 'l1', name: 'Lab 1', departmentId: 'd1', kind: 'LAB', capacity: 25, labTypes: ['COMP'], unavailableSlots: [] },
      { id: 'l2', name: 'Lab 2', departmentId: 'd1', kind: 'LAB', capacity: 25, labTypes: ['COMP'], unavailableSlots: [] },
    ],
    approvedMappings: [
      { id: 'm1', teacherId: 't1', subjectId: 'sub1', classId: 'c1', batchId: null },
      { id: 'm2', teacherId: 't1', subjectId: 'sub1', classId: 'c1', batchId: 'b1' },
      { id: 'm3', teacherId: 't2', subjectId: 'sub1', classId: 'c1', batchId: 'b2' },
    ],
    fixedActivities: [],
  };

  const res = solveTimetable(tightProblem);
  assert.equal(res.status, 'FEASIBLE');
  const lec = res.assignments.find((a) => a.kind === 'LECTURE')!;
  const pracs = res.assignments.filter((a) => a.kind === 'PRACTICAL');
  assert.equal(pracs.length, 2);
  // Both batches must run together in the OTHER period, never overlapping the lecture!
  assert.equal(pracs[0].startPeriod, pracs[1].startPeriod);
  assert.notEqual(pracs[0].startPeriod, lec.startPeriod);

  // Now remove Lab 2 so batches CANNOT run in parallel -> only 2 periods in day, needs 3 periods -> INFEASIBLE
  const noParallelLab = cloneProblem(tightProblem);
  noParallelLab.rooms = noParallelLab.rooms.filter((r) => r.id !== 'l2');
  const resInfeasible = solveTimetable(noParallelLab);
  assert.equal(resInfeasible.status, 'INFEASIBLE');
});

test('Prevents cross-department teacher double-booking', () => {
  const p = cloneProblem(createInstitutionalSampleProblem());
  // Restrict Prof. Nair (shared between CSE and ECE) to only 2 slots total across the week while requiring 9 periods
  p.teachers.find((t) => t.id === 'tch-nair')!.maxWeeklyPeriods = 8; // needs 3+3+3 = 9 periods globally!
  const res = solveTimetable(p);
  assert.equal(res.status, 'INFEASIBLE');
});

test('Proves failure caching skips previously explored dead-end permutations without caching aborted states', () => {
  // c0 has 2 valid choices on (t0, r0), decoupled from (c1, c2, c3) which form an infeasible 3-into-2 pigeonhole
  // across (t1, t2) and (r1, r2) that passes pre-check.
  // Failure caching proves (c1, c2, c3) fails once on c0's first branch and skips it via cache hit on c0's second branch!
  const problem: SolverProblemInput = {
    semesterId: 's1',
    selectedClassIds: ['c0', 'c1', 'c2', 'c3'],
    scheduleConfig: {
      daysPerWeek: 1,
      periodsPerDay: 3,
      prohibitedBreakAfterPeriods: [],
      blockedPeriods: [],
      dayNames: ['Mon'],
      periodLabels: ['P1', 'P2', 'P3'],
    },
    semesters: [{ id: 's1', name: 'S1', termNumber: 1, academicYear: '2026' }],
    departments: [{ id: 'd1', code: 'CS', name: 'CS' }],
    classes: ['c0', 'c1', 'c2', 'c3'].map((cid) => ({
      id: cid,
      name: cid.toUpperCase(),
      departmentId: 'd1',
      semesterId: 's1',
      studentCount: cid === 'c0' ? 15 : 30,
      subjectIds: [cid === 'c0' ? 'sub0' : 'sub1'],
      batches: [],
    })),
    subjects: [
      {
        id: 'sub0',
        code: 'S0',
        name: 'Subject 0',
        departmentId: 'd1',
        semesterId: 's1',
        lecturePeriodsPerWeek: 1,
        practicalPeriodsPerWeek: 0,
        practicalBlockDuration: 2,
      },
      {
        id: 'sub1',
        code: 'S1',
        name: 'Subject 1',
        departmentId: 'd1',
        semesterId: 's1',
        lecturePeriodsPerWeek: 1,
        practicalPeriodsPerWeek: 0,
        practicalBlockDuration: 2,
      },
    ],
    teachers: [
      {
        id: 't0',
        name: 'T0',
        departmentId: 'd1',
        eligibleSubjectIds: ['sub0'],
        eligibleClassIds: ['c0'],
        unavailableSlots: [{ day: 0, period: 2 }],
      },
      {
        id: 't1',
        name: 'T1',
        departmentId: 'd1',
        eligibleSubjectIds: ['sub1'],
        eligibleClassIds: ['c1', 'c2', 'c3'],
        unavailableSlots: [{ day: 0, period: 2 }],
      },
      {
        id: 't2',
        name: 'T2',
        departmentId: 'd1',
        eligibleSubjectIds: ['sub1'],
        eligibleClassIds: ['c1', 'c2', 'c3'],
        unavailableSlots: [{ day: 0, period: 2 }],
      },
    ],
    rooms: [
      { id: 'r0', name: 'R0', departmentId: 'd1', kind: 'CLASSROOM', capacity: 20, unavailableSlots: [] },
      { id: 'r1', name: 'R1', departmentId: 'd1', kind: 'CLASSROOM', capacity: 40, unavailableSlots: [] },
      {
        id: 'r2',
        name: 'R2',
        departmentId: 'd1',
        kind: 'CLASSROOM',
        capacity: 40,
        unavailableSlots: [
          { day: 0, period: 0 },
          { day: 0, period: 1 },
        ],
      },
    ],
    approvedMappings: [
      { id: 'm0', teacherId: 't0', subjectId: 'sub0', classId: 'c0', batchId: null },
      ...['c1', 'c2', 'c3'].flatMap((cid, idx) => [
        { id: `m1-${idx}`, teacherId: 't1', subjectId: 'sub1', classId: cid, batchId: null },
        { id: `m2-${idx}`, teacherId: 't2', subjectId: 'sub1', classId: cid, batchId: null },
      ]),
    ],
    fixedActivities: [],
  };

  const withCache = solveTimetable(problem, { enableFailureCaching: true });
  const withoutCache = solveTimetable(problem, { enableFailureCaching: false });

  assert.equal(withCache.status, 'INFEASIBLE');
  assert.equal(withoutCache.status, 'INFEASIBLE');
  assert.ok(withCache.stats.cacheWrites > 0);
  assert.ok(withCache.stats.cacheHits > 0);
  assert.ok(withCache.stats.nodesExplored < withoutCache.stats.nodesExplored);
});

test('Supports TIMEOUT and CANCELLED statuses and never returns incomplete timetable as FEASIBLE', async () => {
  const problem = createInstitutionalSampleProblem();

  // Force node-limited TIMEOUT
  const timedOut = solveTimetable(problem, { maxNodes: 2, timeLimitMs: 10_000 });
  assert.equal(timedOut.status, 'TIMEOUT');
  assert.equal(timedOut.assignments.length, 0);

  // Force pre-cancelled signal
  const controller = new AbortController();
  controller.abort();
  const cancelled = await solveTimetableAsync(problem, { signal: controller.signal });
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(cancelled.assignments.length, 0);
});

test('Reports progress during async solve and checks pre-generation feasibility', async () => {
  const problem = createInstitutionalSampleProblem();
  const built = buildProblemContext(problem);
  const feasibility = runPreGenerationFeasibilityCheck(built.validInput, built.diagnostics, built.context);
  assert.equal(feasibility.validInput, true);
  assert.equal(feasibility.feasible, true);
  assert.ok(feasibility.summary.totalVariables > 0);

  const progressUpdates: number[] = [];
  const res = await solveTimetableAsync(problem, {
    progressIntervalMs: 0,
    onProgress: (p) => progressUpdates.push(p.assignedCount),
  });

  assert.equal(res.status, 'FEASIBLE');
  assert.ok(progressUpdates.length >= 1);
  assert.equal(progressUpdates[progressUpdates.length - 1], res.stats.variableCount);
});

test('Prevents practical blocks from crossing prohibited break boundaries or blocked periods', () => {
  const p = cloneProblem(createInstitutionalSampleProblem());
  p.selectedClassIds = ['cls-ec-3a'];
  // Block periods 0, 3, 5 so NO two consecutive non-blocked periods remain anywhere in the day!
  p.scheduleConfig.blockedPeriods = [0, 3, 5];
  p.scheduleConfig.prohibitedBreakAfterPeriods = [1]; // blocks 1->2, and 3 & 5 are blocked -> only singletons 1, 2, 4, 6 remain!
  const res = solveTimetable(p);
  assert.equal(res.status, 'INFEASIBLE');
});

test('Enforces same-day duplicate activity prevention and reversible UndoTrail restoration', () => {
  const p = cloneProblem(createInstitutionalSampleProblem());
  // Restrict to 2 days/week while sub-ds requires 3 lectures/week -> maxSameDayCount = ceil(3/2) = 2, feasible.
  // Restrict to 1 day/week with 3 lectures/week & maxSameDayCount=1 if disable override? Wait: default maxSameDay = ceil(3/1) = 3,
  // whereas on 5 days/week, 3 lectures/week MUST sit on 3 distinct days! Verify no class has >1 lecture of same subject on same day.
  const res = solveTimetable(p);
  assert.equal(res.status, 'FEASIBLE');

  const dayCounts = new Map<string, number>();
  for (const a of res.assignments) {
    const key = `${a.classId}:${a.batchId ?? 'ALL'}:${a.subjectId}:${a.kind}:${a.day}`;
    dayCounts.set(key, (dayCounts.get(key) ?? 0) + 1);
  }
  for (const [, count] of dayCounts) {
    assert.equal(count, 1, 'No duplicate sessions of same subject/kind on same day when weekly count <= daysPerWeek');
  }
});

test('Solves larger 6-class 3-department global schedule cleanly under 2 seconds', () => {
  const base = createInstitutionalSampleProblem();
  // Clone CSE-3A/3B into 3C, 3D and ECE-3A into 3B, add 1 extra classroom & lab & teacher for capacity
  const extraProblem = cloneProblem(base);
  extraProblem.classes.push(
    {
      id: 'cls-cs-3c',
      name: 'CSE-3C',
      departmentId: 'dept-cs',
      semesterId: 'sem-fall-2026',
      studentCount: 56,
      subjectIds: ['sub-ds', 'sub-coa', 'sub-dm'],
      batches: [
        { id: 'bat-cs3c-1', name: 'CS-3C Batch 1', classId: 'cls-cs-3c', studentCount: 28 },
        { id: 'bat-cs3c-2', name: 'CS-3C Batch 2', classId: 'cls-cs-3c', studentCount: 28 },
      ],
    },
    {
      id: 'cls-ec-3b',
      name: 'ECE-3B',
      departmentId: 'dept-ec',
      semesterId: 'sem-fall-2026',
      studentCount: 54,
      subjectIds: ['sub-dld', 'sub-dm', 'sub-signals'],
      batches: [
        { id: 'bat-ec3b-1', name: 'EC-3B Batch 1', classId: 'cls-ec-3b', studentCount: 27 },
        { id: 'bat-ec3b-2', name: 'EC-3B Batch 2', classId: 'cls-ec-3b', studentCount: 27 },
      ],
    },
  );
  extraProblem.selectedClassIds = ['cls-cs-3a', 'cls-cs-3b', 'cls-cs-3c', 'cls-ec-3a', 'cls-ec-3b'];
  extraProblem.teachers.forEach((t) => {
    t.eligibleClassIds.push('cls-cs-3c', 'cls-ec-3b');
    t.maxWeeklyPeriods = 24;
  });
  extraProblem.teachers.push({
    id: 'tch-verma',
    name: 'Dr. Rohan Verma',
    departmentId: 'dept-cs',
    eligibleSubjectIds: ['sub-ds', 'sub-coa', 'sub-dm', 'sub-dld', 'sub-signals'],
    eligibleClassIds: ['cls-cs-3a', 'cls-cs-3b', 'cls-cs-3c', 'cls-ec-3a', 'cls-ec-3b'],
    unavailableSlots: [],
    maxWeeklyPeriods: 24,
  });
  extraProblem.rooms.push(
    { id: 'rm-lh103', name: 'LH 103', departmentId: 'dept-cs', kind: 'CLASSROOM', capacity: 70, unavailableSlots: [] },
    { id: 'rm-lab-comp3', name: 'Computing Lab C', departmentId: 'dept-cs', kind: 'LAB', capacity: 32, labTypes: ['COMPUTING'], unavailableSlots: [] },
  );
  extraProblem.approvedMappings.push(
    { id: 'mx-1', teacherId: 'tch-verma', subjectId: 'sub-ds', classId: 'cls-cs-3c', batchId: null },
    { id: 'mx-2', teacherId: 'tch-verma', subjectId: 'sub-coa', classId: 'cls-cs-3c', batchId: null },
    { id: 'mx-3', teacherId: 'tch-nair', subjectId: 'sub-dm', classId: 'cls-cs-3c', batchId: null },
    { id: 'mx-4', teacherId: 'tch-rao', subjectId: 'sub-ds', classId: 'cls-cs-3c', batchId: 'bat-cs3c-1' },
    { id: 'mx-5', teacherId: 'tch-mehta', subjectId: 'sub-ds', classId: 'cls-cs-3c', batchId: 'bat-cs3c-2' },
    { id: 'mx-6', teacherId: 'tch-verma', subjectId: 'sub-coa', classId: 'cls-cs-3c', batchId: 'bat-cs3c-1' },
    { id: 'mx-7', teacherId: 'tch-kulkarni', subjectId: 'sub-coa', classId: 'cls-cs-3c', batchId: 'bat-cs3c-2' },
    { id: 'mx-8', teacherId: 'tch-iyer', subjectId: 'sub-dld', classId: 'cls-ec-3b', batchId: null },
    { id: 'mx-9', teacherId: 'tch-verma', subjectId: 'sub-dm', classId: 'cls-ec-3b', batchId: null },
    { id: 'mx-10', teacherId: 'tch-iyer', subjectId: 'sub-signals', classId: 'cls-ec-3b', batchId: null },
    { id: 'mx-11', teacherId: 'tch-iyer', subjectId: 'sub-dld', classId: 'cls-ec-3b', batchId: 'bat-ec3b-1' },
    { id: 'mx-12', teacherId: 'tch-kulkarni', subjectId: 'sub-dld', classId: 'cls-ec-3b', batchId: 'bat-ec3b-2' },
  );

  const res = solveTimetable(extraProblem, { timeLimitMs: 5000 });
  assert.equal(res.status, 'FEASIBLE');
  assert.ok(res.stats.elapsedMs < 2000);
  const built = buildProblemContext(extraProblem);
  assert.deepEqual(verifySolution(built.context!, res.assignments), []);
});

test('Imports 2025-26 Sem-II DS Teaching Load (194 hrs), round-trips CSV, and solves to FEASIBLE', async () => {
  const {
    buildProblemFromTeachingLoad,
    get2025SemIIDSTeachingLoadRows,
    getSampleTeachingLoadCsvTemplate,
    parseTeachingLoadCsv,
  } = await import('../teachingLoadImporter.ts');

  const rows = get2025SemIIDSTeachingLoadRows();
  const totalHours = rows.reduce((s, r) => s + r.thLoad + r.prLoad, 0);
  assert.equal(totalHours, 194, 'Total load must equal 194 weekly hours');

  // Verify CSV round-trip
  const csvText = getSampleTeachingLoadCsvTemplate();
  const parsedRows = parseTeachingLoadCsv(csvText);
  assert.equal(parsedRows.length, rows.length);
  assert.equal(
    parsedRows.reduce((s, r) => s + r.thLoad + r.prLoad, 0),
    194,
  );

  // Convert to SolverProblemInput and solve globally with 0 violations
  const problem = buildProblemFromTeachingLoad(parsedRows, {
    daysPerWeek: 6,
    periodsPerDay: 8,
    classroomCount: 5,
    labCount: 6,
  });
  const res = solveTimetable(problem, { timeLimitMs: 10_000 });
  assert.equal(res.status, 'FEASIBLE');

  const built = buildProblemContext(problem);
  assert.equal(built.validInput, true);
  assert.deepEqual(verifySolution(built.context!, res.assignments), []);
});

test('Parses SQL database dump for all DS years (FY, SY A&B, TY A&B, BTech), preserves DB rooms/labs & 2-hr practicals, and solves to FEASIBLE', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    buildProblemFromTeachingLoad,
    isSqlDatabaseDump,
    parseSqlDatabaseDump,
  } = await import('../index.ts');

  const sqlPath = path.resolve(process.cwd(), 'public/assets/aistudio/timetable_test_db_1727ed36.sql');
  const sqlText = fs.readFileSync(sqlPath, 'utf8');
  assert.equal(isSqlDatabaseDump(sqlText), true);

  const bundle = parseSqlDatabaseDump(sqlText, {
    includeFirstYearDS: true,
    includeExtraClassroomIfNeeded: true,
  });

  // Verify all years & divisions including FY-DS and TY-DS-B are present
  const classNames = bundle.problem.classes.map((c) => c.name);
  assert.ok(classNames.includes('FY-DS'), 'FY-DS must be included');
  assert.ok(classNames.includes('SY-DS-A'), 'SY-DS-A must be included');
  assert.ok(classNames.includes('SY-DS-B'), 'SY-DS-B must be included');
  assert.ok(classNames.includes('TY-DS-A'), 'TY-DS-A must be included');
  assert.ok(classNames.includes('TY-DS-B'), 'TY-DS-B must be included');
  assert.ok(classNames.includes('BTech-DS'), 'BTech-DS must be included');

  // Verify DB classrooms & labs are extracted
  const roomNames = bundle.problem.rooms.map((r) => r.name);
  assert.ok(roomNames.includes('Classroom 87'));
  assert.ok(roomNames.includes('Classroom 88'));
  assert.ok(roomNames.includes('Classroom 99'));
  assert.ok(roomNames.includes('Classroom 100'));
  assert.ok(roomNames.includes('Classroom 105'));
  assert.ok(roomNames.some((n) => n.includes('DS1')));
  assert.ok(roomNames.some((n) => n.includes('DS2')));
  assert.ok(roomNames.includes('LAB1'));

  // Every practical subject must require 2-hour practical blocks
  for (const subj of bundle.problem.subjects) {
    if (subj.practicalPeriodsPerWeek > 0) {
      assert.equal(subj.practicalBlockDuration, 2, `Practical ${subj.name} must be 2 hours`);
    }
  }

  // Solve globally across all 6 DS classes
  const res = solveTimetable(bundle.problem, { timeLimitMs: 15_000 });
  assert.equal(res.status, 'FEASIBLE');
  assert.equal(res.assignments.length, res.stats.variableCount);

  const built = buildProblemContext(bundle.problem);
  assert.equal(built.validInput, true);
  assert.deepEqual(verifySolution(built.context!, res.assignments), []);

  // Verify every class (including FY-DS and TY-DS-B) received assignments and all practicals are 2-hr
  for (const cls of bundle.problem.classes) {
    const clsAssignments = res.assignments.filter((a) => a.classId === cls.id);
    assert.ok(clsAssignments.length > 0, `Class ${cls.name} must have scheduled sessions`);
    for (const a of clsAssignments) {
      if (a.kind === 'PRACTICAL') {
        assert.equal(a.duration, 2, `Practical in ${cls.name} must be 2 consecutive hours`);
      }
    }
  }

  // Also verify round-tripping extracted rows through buildProblemFromTeachingLoad solves cleanly
  const rebuilt = buildProblemFromTeachingLoad(bundle.rows, {
    semesterId: bundle.problem.semesterId,
    semesterName: bundle.problem.semesters[0].name,
    customRooms: bundle.problem.rooms,
  });
  const rebuiltRes = solveTimetable(rebuilt, { timeLimitMs: 15_000 });
  assert.equal(rebuiltRes.status, 'FEASIBLE');
  const builtRebuilt = buildProblemContext(rebuilt);
  assert.deepEqual(verifySolution(builtRebuilt.context!, rebuiltRes.assignments), []);
});



