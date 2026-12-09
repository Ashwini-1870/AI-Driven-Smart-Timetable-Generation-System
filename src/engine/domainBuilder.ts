import type {
  AcademicClass,
  Batch,
  CSPVariable,
  DiagnosticItem,
  DomainValue,
  FixedActivity,
  Room,
  ScheduleConfig,
  SolverOptions,
  SolverProblemInput,
  Subject,
  Teacher,
} from './types.ts';

export interface IndexedProblemContext {
  problem: SolverProblemInput;
  variables: CSPVariable[];
  domains: DomainValue[][];
  classes: AcademicClass[];
  batches: Batch[];
  teachers: Teacher[];
  rooms: Room[];
  subjects: Subject[];
  classIdxById: Map<string, number>;
  batchIdxById: Map<string, number>;
  batchToClassIdx: Int32Array;
  teacherIdxById: Map<string, number>;
  roomIdxById: Map<string, number>;
  subjectIdxById: Map<string, number>;
  subjectKeyMaxSameDay: Int32Array;
  numSubjectKeys: number;
  teacherUnavailableMask: Uint8Array;
  roomUnavailableMask: Uint8Array;
  blockedPeriodMask: Uint8Array;
  prohibitedBreakAfterMask: Uint8Array;
  schedulableDaysCount: number;
}

export interface BuildProblemOutcome {
  validInput: boolean;
  diagnostics: DiagnosticItem[];
  context?: IndexedProblemContext;
}

export function isSpanCrossingProhibitedBreak(
  startPeriod: number,
  duration: number,
  prohibitedBreakAfterMask: Uint8Array,
  blockedPeriodMask: Uint8Array,
  periodsPerDay: number,
): boolean {
  if (startPeriod < 0 || duration <= 0 || startPeriod + duration > periodsPerDay) {
    return true;
  }
  for (let offset = 0; offset < duration; offset++) {
    const p = startPeriod + offset;
    if (blockedPeriodMask[p] !== 0) {
      return true;
    }
    if (offset < duration - 1 && prohibitedBreakAfterMask[p] !== 0) {
      return true;
    }
  }
  return false;
}

export function buildProblemContext(
  problem: SolverProblemInput,
  options: SolverOptions = {},
): BuildProblemOutcome {
  const diagnostics: DiagnosticItem[] = [];
  const preventSameDay = options.preventSameDayDuplicateActivities ?? true;

  // 1. Validate schedule config
  const cfg: ScheduleConfig | undefined = problem.scheduleConfig;
  if (!cfg || !Number.isInteger(cfg.daysPerWeek) || cfg.daysPerWeek <= 0 || cfg.daysPerWeek > 7) {
    diagnostics.push({
      code: 'INVALID_SCHEDULE_CONFIG',
      severity: 'ERROR',
      message: 'scheduleConfig.daysPerWeek must be an integer between 1 and 7.',
    });
  }
  if (!cfg || !Number.isInteger(cfg.periodsPerDay) || cfg.periodsPerDay <= 0 || cfg.periodsPerDay > 24) {
    diagnostics.push({
      code: 'INVALID_SCHEDULE_CONFIG',
      severity: 'ERROR',
      message: 'scheduleConfig.periodsPerDay must be an integer between 1 and 24.',
    });
  }
  if (diagnostics.length > 0) {
    return { validInput: false, diagnostics };
  }

  const daysPerWeek = cfg.daysPerWeek;
  const periodsPerDay = cfg.periodsPerDay;
  const totalSlots = daysPerWeek * periodsPerDay;

  const blockedPeriodMask = new Uint8Array(periodsPerDay);
  for (const bp of cfg.blockedPeriods ?? []) {
    if (!Number.isInteger(bp) || bp < 0 || bp >= periodsPerDay) {
      diagnostics.push({
        code: 'INVALID_BLOCKED_PERIOD',
        severity: 'ERROR',
        message: `Blocked period index ${bp} is out of range [0, ${periodsPerDay - 1}].`,
      });
    } else {
      blockedPeriodMask[bp] = 1;
    }
  }

  const prohibitedBreakAfterMask = new Uint8Array(periodsPerDay);
  for (const pb of cfg.prohibitedBreakAfterPeriods ?? []) {
    if (!Number.isInteger(pb) || pb < 0 || pb >= periodsPerDay - 1) {
      diagnostics.push({
        code: 'INVALID_BREAK_BOUNDARY',
        severity: 'ERROR',
        message: `prohibitedBreakAfterPeriods entry ${pb} is out of range [0, ${periodsPerDay - 2}].`,
      });
    } else {
      prohibitedBreakAfterMask[pb] = 1;
    }
  }

  let schedulablePeriodsPerDay = 0;
  for (let p = 0; p < periodsPerDay; p++) {
    if (blockedPeriodMask[p] === 0) schedulablePeriodsPerDay++;
  }
  if (schedulablePeriodsPerDay === 0) {
    diagnostics.push({
      code: 'NO_SCHEDULABLE_PERIODS',
      severity: 'ERROR',
      message: 'All periods in the day are blocked; no activities can be scheduled.',
    });
  }

  // 2. Validate semester and selected classes
  if (!problem.semesterId) {
    diagnostics.push({
      code: 'MISSING_SEMESTER',
      severity: 'ERROR',
      message: 'Active semesterId is required.',
    });
  }
  if (problem.semesters.length > 0 && !problem.semesters.some((s) => s.id === problem.semesterId)) {
    diagnostics.push({
      code: 'UNKNOWN_SEMESTER',
      severity: 'ERROR',
      message: `Semester "${problem.semesterId}" does not exist in semesters list.`,
      entityId: problem.semesterId,
    });
  }

  if (!Array.isArray(problem.selectedClassIds) || problem.selectedClassIds.length === 0) {
    diagnostics.push({
      code: 'NO_CLASSES_SELECTED',
      severity: 'ERROR',
      message: 'At least one class must be selected for timetable generation.',
    });
  }

  // Check duplicate entity IDs
  const deptIds = checkUniqueIds(problem.departments, 'department', diagnostics);
  const subjectById = checkUniqueIdsMap(problem.subjects, 'subject', diagnostics);
  const teacherById = checkUniqueIdsMap(problem.teachers, 'teacher', diagnostics);
  const roomById = checkUniqueIdsMap(problem.rooms, 'room', diagnostics);
  const classById = checkUniqueIdsMap(problem.classes, 'class', diagnostics);
  checkUniqueIds(problem.fixedActivities, 'fixedActivity', diagnostics);

  // Validate teacher/room capacities & references
  for (const r of problem.rooms) {
    if (!Number.isFinite(r.capacity) || r.capacity <= 0) {
      diagnostics.push({
        code: 'INVALID_ROOM_CAPACITY',
        severity: 'ERROR',
        message: `Room "${r.name}" (${r.id}) must have a positive capacity.`,
        entityId: r.id,
      });
    }
  }

  for (const t of problem.teachers) {
    if (t.maxWeeklyPeriods !== undefined && (!Number.isInteger(t.maxWeeklyPeriods) || t.maxWeeklyPeriods < 0)) {
      diagnostics.push({
        code: 'INVALID_TEACHER_MAX_PERIODS',
        severity: 'ERROR',
        message: `Teacher "${t.name}" (${t.id}) has invalid maxWeeklyPeriods.`,
        entityId: t.id,
      });
    }
  }

  // Validate selected classes
  const selectedClasses: AcademicClass[] = [];
  const seenSelectedClassIds = new Set<string>();
  const seenBatchIds = new Set<string>();

  for (const cid of problem.selectedClassIds ?? []) {
    if (seenSelectedClassIds.has(cid)) {
      diagnostics.push({
        code: 'DUPLICATE_SELECTED_CLASS',
        severity: 'ERROR',
        message: `Class "${cid}" appears more than once in selectedClassIds.`,
        entityId: cid,
      });
      continue;
    }
    seenSelectedClassIds.add(cid);

    const cls = classById.get(cid);
    if (!cls) {
      diagnostics.push({
        code: 'UNKNOWN_CLASS',
        severity: 'ERROR',
        message: `Selected class "${cid}" was not found.`,
        entityId: cid,
      });
      continue;
    }
    if (cls.semesterId !== problem.semesterId) {
      diagnostics.push({
        code: 'SEMESTER_MISMATCH_CLASS',
        severity: 'ERROR',
        message: `Class "${cls.name}" belongs to semester "${cls.semesterId}", not active semester "${problem.semesterId}".`,
        entityId: cls.id,
      });
      continue;
    }
    if (deptIds.size > 0 && !deptIds.has(cls.departmentId)) {
      diagnostics.push({
        code: 'UNKNOWN_DEPARTMENT',
        severity: 'ERROR',
        message: `Class "${cls.name}" references unknown department "${cls.departmentId}".`,
        entityId: cls.id,
      });
    }
    if (!Number.isFinite(cls.studentCount) || cls.studentCount <= 0) {
      diagnostics.push({
        code: 'INVALID_CLASS_SIZE',
        severity: 'ERROR',
        message: `Class "${cls.name}" must have a positive studentCount.`,
        entityId: cls.id,
      });
    }
    for (const b of cls.batches) {
      if (seenBatchIds.has(b.id)) {
        diagnostics.push({
          code: 'DUPLICATE_BATCH_ID',
          severity: 'ERROR',
          message: `Duplicate batch ID "${b.id}" detected.`,
          entityId: b.id,
        });
      }
      seenBatchIds.add(b.id);
      if (b.classId !== cls.id) {
        diagnostics.push({
          code: 'BATCH_CLASS_MISMATCH',
          severity: 'ERROR',
          message: `Batch "${b.name}" (${b.id}) has classId "${b.classId}" instead of "${cls.id}".`,
          entityId: b.id,
        });
      }
      if (!Number.isFinite(b.studentCount) || b.studentCount <= 0) {
        diagnostics.push({
          code: 'INVALID_BATCH_SIZE',
          severity: 'ERROR',
          message: `Batch "${b.name}" (${b.id}) must have a positive studentCount.`,
          entityId: b.id,
        });
      }
    }

    // Check duplicate subject assignments in class.subjectIds
    const seenClassSubjects = new Set<string>();
    for (const sid of cls.subjectIds) {
      if (seenClassSubjects.has(sid)) {
        diagnostics.push({
          code: 'DUPLICATE_CLASS_SUBJECT',
          severity: 'ERROR',
          message: `Subject "${sid}" is assigned multiple times to class "${cls.name}".`,
          entityId: cls.id,
        });
      }
      seenClassSubjects.add(sid);
      const subj = subjectById.get(sid);
      if (!subj) {
        diagnostics.push({
          code: 'UNKNOWN_SUBJECT',
          severity: 'ERROR',
          message: `Class "${cls.name}" references unknown subject "${sid}".`,
          entityId: sid,
        });
      } else {
        if (subj.semesterId !== problem.semesterId) {
          diagnostics.push({
            code: 'SEMESTER_MISMATCH_SUBJECT',
            severity: 'ERROR',
            message: `Subject "${subj.code}" belongs to semester "${subj.semesterId}", not "${problem.semesterId}".`,
            entityId: subj.id,
          });
        }
        if (
          subj.lecturePeriodsPerWeek < 0 ||
          subj.practicalPeriodsPerWeek < 0 ||
          !Number.isInteger(subj.lecturePeriodsPerWeek) ||
          !Number.isInteger(subj.practicalPeriodsPerWeek)
        ) {
          diagnostics.push({
            code: 'INVALID_SUBJECT_WORKLOAD',
            severity: 'ERROR',
            message: `Subject "${subj.code}" has invalid weekly period counts.`,
            entityId: subj.id,
          });
        }
        if (subj.practicalPeriodsPerWeek > 0) {
          if (!Number.isInteger(subj.practicalBlockDuration) || subj.practicalBlockDuration <= 0) {
            diagnostics.push({
              code: 'INVALID_PRACTICAL_DURATION',
              severity: 'ERROR',
              message: `Subject "${subj.code}" must have a positive integer practicalBlockDuration.`,
              entityId: subj.id,
            });
          } else if (subj.practicalPeriodsPerWeek % subj.practicalBlockDuration !== 0) {
            diagnostics.push({
              code: 'UNEVEN_PRACTICAL_WORKLOAD',
              severity: 'ERROR',
              message: `Subject "${subj.code}" practicalPeriodsPerWeek (${subj.practicalPeriodsPerWeek}) is not divisible by practicalBlockDuration (${subj.practicalBlockDuration}).`,
              entityId: subj.id,
            });
          }
          if (cls.batches.length === 0) {
            diagnostics.push({
              code: 'MISSING_BATCHES_FOR_PRACTICAL',
              severity: 'ERROR',
              message: `Class "${cls.name}" has practical subject "${subj.code}" but defines no student batches.`,
              entityId: cls.id,
            });
          }
        }
      }
    }

    selectedClasses.push(cls);
  }

  // Validate fixed activities in scope of active semester & selected classes
  const fixedInScope: FixedActivity[] = [];
  for (const fa of problem.fixedActivities) {
    if (fa.semesterId !== problem.semesterId) {
      if (seenSelectedClassIds.has(fa.classId)) {
        diagnostics.push({
          code: 'SEMESTER_MISMATCH_FIXED_ACTIVITY',
          severity: 'ERROR',
          message: `Fixed activity "${fa.id}" belongs to semester "${fa.semesterId}", not "${problem.semesterId}".`,
          entityId: fa.id,
        });
      }
      continue;
    }
    if (!seenSelectedClassIds.has(fa.classId)) {
      continue;
    }
    const cls = classById.get(fa.classId);
    const subj = subjectById.get(fa.subjectId);
    const teacher = teacherById.get(fa.teacherId);
    const room = roomById.get(fa.roomId);

    if (!cls || !subj || !teacher || !room) {
      diagnostics.push({
        code: 'INVALID_FIXED_ACTIVITY_REF',
        severity: 'ERROR',
        message: `Fixed activity "${fa.id}" references a missing class, subject, teacher, or room.`,
        entityId: fa.id,
      });
      continue;
    }
    if (!cls.subjectIds.includes(fa.subjectId)) {
      diagnostics.push({
        code: 'FIXED_ACTIVITY_UNASSIGNED_SUBJECT',
        severity: 'ERROR',
        message: `Fixed activity "${fa.id}" subject "${subj.code}" is not assigned to class "${cls.name}".`,
        entityId: fa.id,
      });
    }
    if (fa.day < 0 || fa.day >= daysPerWeek || !Number.isInteger(fa.day)) {
      diagnostics.push({
        code: 'INVALID_FIXED_DAY',
        severity: 'ERROR',
        message: `Fixed activity "${fa.id}" day ${fa.day} is out of range.`,
        entityId: fa.id,
      });
    }
    if (
      fa.startPeriod < 0 ||
      fa.duration <= 0 ||
      fa.startPeriod + fa.duration > periodsPerDay ||
      !Number.isInteger(fa.startPeriod) ||
      !Number.isInteger(fa.duration)
    ) {
      diagnostics.push({
        code: 'INVALID_FIXED_PERIOD',
        severity: 'ERROR',
        message: `Fixed activity "${fa.id}" period/duration (${fa.startPeriod}, +${fa.duration}) is out of range.`,
        entityId: fa.id,
      });
    }
    if (fa.kind === 'LECTURE' && fa.batchId != null) {
      diagnostics.push({
        code: 'INVALID_FIXED_LECTURE_BATCH',
        severity: 'ERROR',
        message: `Fixed lecture "${fa.id}" must not specify a batchId.`,
        entityId: fa.id,
      });
    }
    if (fa.kind === 'PRACTICAL') {
      if (!fa.batchId || !cls.batches.some((b) => b.id === fa.batchId)) {
        diagnostics.push({
          code: 'INVALID_FIXED_PRACTICAL_BATCH',
          severity: 'ERROR',
          message: `Fixed practical "${fa.id}" references invalid batch "${fa.batchId ?? ''}" for class "${cls.name}".`,
          entityId: fa.id,
        });
      }
      if (fa.duration !== subj.practicalBlockDuration) {
        diagnostics.push({
          code: 'FIXED_PRACTICAL_DURATION_MISMATCH',
          severity: 'ERROR',
          message: `Fixed practical "${fa.id}" duration (${fa.duration}) does not match subject "${subj.code}" practicalBlockDuration (${subj.practicalBlockDuration}).`,
          entityId: fa.id,
        });
      }
    }
    fixedInScope.push(fa);
  }

  if (diagnostics.some((d) => d.severity === 'ERROR')) {
    return { validInput: false, diagnostics };
  }

  // 3. Build integer indices for O(1) solver structures
  const batches: Batch[] = [];
  const classIdxById = new Map<string, number>();
  const batchIdxById = new Map<string, number>();
  const batchToClassIdxList: number[] = [];

  selectedClasses.forEach((cls, cIdx) => {
    classIdxById.set(cls.id, cIdx);
    for (const b of cls.batches) {
      const bIdx = batches.length;
      batches.push(b);
      batchIdxById.set(b.id, bIdx);
      batchToClassIdxList.push(cIdx);
    }
  });
  const batchToClassIdx = Int32Array.from(batchToClassIdxList);

  const teacherIdxById = new Map<string, number>();
  problem.teachers.forEach((t, idx) => teacherIdxById.set(t.id, idx));

  const roomIdxById = new Map<string, number>();
  problem.rooms.forEach((r, idx) => roomIdxById.set(r.id, idx));

  const subjectIdxById = new Map<string, number>();
  problem.subjects.forEach((s, idx) => subjectIdxById.set(s.id, idx));

  // Build availability bitmasks
  const teacherUnavailableMask = new Uint8Array(problem.teachers.length * totalSlots);
  problem.teachers.forEach((t, tIdx) => {
    for (const slot of t.unavailableSlots ?? []) {
      if (slot.day >= 0 && slot.day < daysPerWeek && slot.period >= 0 && slot.period < periodsPerDay) {
        teacherUnavailableMask[tIdx * totalSlots + slot.day * periodsPerDay + slot.period] = 1;
      }
    }
  });

  const roomUnavailableMask = new Uint8Array(problem.rooms.length * totalSlots);
  problem.rooms.forEach((r, rIdx) => {
    for (const slot of r.unavailableSlots ?? []) {
      if (slot.day >= 0 && slot.day < daysPerWeek && slot.period >= 0 && slot.period < periodsPerDay) {
        roomUnavailableMask[rIdx * totalSlots + slot.day * periodsPerDay + slot.period] = 1;
      }
    }
  });

  // Index approved teacher mappings
  // Key: `${subjectId}::${classId}::${batchId ?? '__ALL__'}`
  const approvedMappingIndex = new Map<string, Set<number>>();
  for (const m of problem.approvedMappings) {
    const tIdx = teacherIdxById.get(m.teacherId);
    if (tIdx === undefined) continue;
    const key = `${m.subjectId}::${m.classId}::${m.batchId ?? '__ALL__'}`;
    let set = approvedMappingIndex.get(key);
    if (!set) {
      set = new Set<number>();
      approvedMappingIndex.set(key, set);
    }
    set.add(tIdx);
  }

  // Group fixed activities by (classId, batchId ?? '__ALL__', subjectId, kind)
  const fixedByKey = new Map<string, FixedActivity[]>();
  for (const fa of fixedInScope) {
    const key = `${fa.classId}::${fa.batchId ?? '__ALL__'}::${fa.subjectId}::${fa.kind}`;
    let list = fixedByKey.get(key);
    if (!list) {
      list = [];
      fixedByKey.set(key, list);
    }
    list.push(fa);
  }

  // 4. Create CSPVariables and build Domains
  const variables: CSPVariable[] = [];
  const domains: DomainValue[][] = [];
  const subjectKeyMaxSameDayList: number[] = [];
  let nextSubjectKeyIdx = 0;

  for (const cls of selectedClasses) {
    const cIdx = classIdxById.get(cls.id)!;

    for (const sid of cls.subjectIds) {
      const subj = subjectById.get(sid)!;
      const sIdx = subjectIdxById.get(sid)!;

      // A. Lecture sessions for full division (batchId = null)
      if (subj.lecturePeriodsPerWeek > 0) {
        const keyStr = `${cls.id}::__ALL__::${subj.id}::LECTURE`;
        const fixedList = fixedByKey.get(keyStr) ?? [];
        const fixedPeriodsSum = fixedList.reduce((acc, f) => acc + f.duration, 0);

        if (fixedPeriodsSum > subj.lecturePeriodsPerWeek) {
          diagnostics.push({
            code: 'FIXED_EXCEEDS_LECTURE_WORKLOAD',
            severity: 'ERROR',
            message: `Fixed lectures (${fixedPeriodsSum} periods) exceed required weekly lectures (${subj.lecturePeriodsPerWeek}) for "${subj.code}" in class "${cls.name}".`,
            entityId: cls.id,
          });
          continue;
        }

        const remainingLectures = subj.lecturePeriodsPerWeek - fixedPeriodsSum;
        const totalSessionsInWeek = fixedList.length + remainingLectures;
        const subjectKeyIdx = nextSubjectKeyIdx++;
        subjectKeyMaxSameDayList.push(
          preventSameDay
            ? Math.max(1, Math.ceil(totalSessionsInWeek / daysPerWeek))
            : totalSessionsInWeek,
        );

        const allowedTeacherIndices = getAllowedTeachers(
          problem.teachers,
          teacherIdxById,
          approvedMappingIndex,
          subj.id,
          cls.id,
          null,
        );
        const allowedRoomIndices = getAllowedRooms(
          problem.rooms,
          'CLASSROOM',
          cls.studentCount,
          undefined,
        );

        const unfixedSiblingIndices: number[] = [];
        let sessionCounter = 0;

        for (const fa of fixedList) {
          const varIdx = variables.length;
          const v: CSPVariable = {
            index: varIdx,
            id: `${cls.id}:${subj.id}:LEC:FIXED:${fa.id}`,
            kind: 'LECTURE',
            semesterId: problem.semesterId,
            departmentId: cls.departmentId,
            classId: cls.id,
            classIdx: cIdx,
            batchId: null,
            batchIdx: -1,
            subjectId: subj.id,
            subjectIdx: sIdx,
            subjectKeyIdx,
            duration: fa.duration,
            sessionIndex: sessionCounter++,
            totalSessionsInWeek,
            isFixed: true,
            fixedActivityId: fa.id,
            requiredStudentCount: cls.studentCount,
            requiredRoomKind: 'CLASSROOM',
            allowedTeacherIndices,
            allowedRoomIndices,
            siblingIndices: [],
          };
          variables.push(v);
          domains.push(
            buildFixedDomain(
              fa,
              v,
              problem,
              teacherIdxById,
              roomIdxById,
              teacherUnavailableMask,
              roomUnavailableMask,
              blockedPeriodMask,
              prohibitedBreakAfterMask,
              diagnostics,
            ),
          );
        }

        for (let i = 0; i < remainingLectures; i++) {
          const varIdx = variables.length;
          unfixedSiblingIndices.push(varIdx);
          const v: CSPVariable = {
            index: varIdx,
            id: `${cls.id}:${subj.id}:LEC:${i + 1}`,
            kind: 'LECTURE',
            semesterId: problem.semesterId,
            departmentId: cls.departmentId,
            classId: cls.id,
            classIdx: cIdx,
            batchId: null,
            batchIdx: -1,
            subjectId: subj.id,
            subjectIdx: sIdx,
            subjectKeyIdx,
            duration: 1,
            sessionIndex: sessionCounter++,
            totalSessionsInWeek,
            isFixed: false,
            requiredStudentCount: cls.studentCount,
            requiredRoomKind: 'CLASSROOM',
            allowedTeacherIndices,
            allowedRoomIndices,
            siblingIndices: unfixedSiblingIndices,
          };
          variables.push(v);
          domains.push(
            buildUnfixedDomain(
              v,
              problem,
              daysPerWeek,
              periodsPerDay,
              teacherUnavailableMask,
              roomUnavailableMask,
              blockedPeriodMask,
              prohibitedBreakAfterMask,
            ),
          );
        }
      }

      // B. Practical sessions per batch
      if (subj.practicalPeriodsPerWeek > 0) {
        const blockDuration = subj.practicalBlockDuration;
        for (const batch of cls.batches) {
          const bIdx = batchIdxById.get(batch.id)!;
          const keyStr = `${cls.id}::${batch.id}::${subj.id}::PRACTICAL`;
          const fixedList = fixedByKey.get(keyStr) ?? [];
          const fixedPeriodsSum = fixedList.reduce((acc, f) => acc + f.duration, 0);

          if (fixedPeriodsSum > subj.practicalPeriodsPerWeek) {
            diagnostics.push({
              code: 'FIXED_EXCEEDS_PRACTICAL_WORKLOAD',
              severity: 'ERROR',
              message: `Fixed practicals (${fixedPeriodsSum} periods) exceed required weekly practicals (${subj.practicalPeriodsPerWeek}) for "${subj.code}" in batch "${batch.name}".`,
              entityId: batch.id,
            });
            continue;
          }

          const remainingPeriods = subj.practicalPeriodsPerWeek - fixedPeriodsSum;
          const remainingBlocks = remainingPeriods / blockDuration;
          const totalSessionsInWeek = fixedList.length + remainingBlocks;
          const subjectKeyIdx = nextSubjectKeyIdx++;
          subjectKeyMaxSameDayList.push(
            preventSameDay
              ? Math.max(1, Math.ceil(totalSessionsInWeek / daysPerWeek))
              : totalSessionsInWeek,
          );

          const allowedTeacherIndices = getAllowedTeachers(
            problem.teachers,
            teacherIdxById,
            approvedMappingIndex,
            subj.id,
            cls.id,
            batch.id,
          );
          const allowedRoomIndices = getAllowedRooms(
            problem.rooms,
            'LAB',
            batch.studentCount,
            subj.requiredLabType,
          );

          const unfixedSiblingIndices: number[] = [];
          let sessionCounter = 0;

          for (const fa of fixedList) {
            const varIdx = variables.length;
            const v: CSPVariable = {
              index: varIdx,
              id: `${cls.id}:${batch.id}:${subj.id}:PRAC:FIXED:${fa.id}`,
              kind: 'PRACTICAL',
              semesterId: problem.semesterId,
              departmentId: cls.departmentId,
              classId: cls.id,
              classIdx: cIdx,
              batchId: batch.id,
              batchIdx: bIdx,
              subjectId: subj.id,
              subjectIdx: sIdx,
              subjectKeyIdx,
              duration: fa.duration,
              sessionIndex: sessionCounter++,
              totalSessionsInWeek,
              isFixed: true,
              fixedActivityId: fa.id,
              requiredStudentCount: batch.studentCount,
              requiredRoomKind: 'LAB',
              requiredLabType: subj.requiredLabType,
              allowedTeacherIndices,
              allowedRoomIndices,
              siblingIndices: [],
            };
            variables.push(v);
            domains.push(
              buildFixedDomain(
                fa,
                v,
                problem,
                teacherIdxById,
                roomIdxById,
                teacherUnavailableMask,
                roomUnavailableMask,
                blockedPeriodMask,
                prohibitedBreakAfterMask,
                diagnostics,
              ),
            );
          }

          for (let i = 0; i < remainingBlocks; i++) {
            const varIdx = variables.length;
            unfixedSiblingIndices.push(varIdx);
            const v: CSPVariable = {
              index: varIdx,
              id: `${cls.id}:${batch.id}:${subj.id}:PRAC:${i + 1}`,
              kind: 'PRACTICAL',
              semesterId: problem.semesterId,
              departmentId: cls.departmentId,
              classId: cls.id,
              classIdx: cIdx,
              batchId: batch.id,
              batchIdx: bIdx,
              subjectId: subj.id,
              subjectIdx: sIdx,
              subjectKeyIdx,
              duration: blockDuration,
              sessionIndex: sessionCounter++,
              totalSessionsInWeek,
              isFixed: false,
              requiredStudentCount: batch.studentCount,
              requiredRoomKind: 'LAB',
              requiredLabType: subj.requiredLabType,
              allowedTeacherIndices,
              allowedRoomIndices,
              siblingIndices: unfixedSiblingIndices,
            };
            variables.push(v);
            domains.push(
              buildUnfixedDomain(
                v,
                problem,
                daysPerWeek,
                periodsPerDay,
                teacherUnavailableMask,
                roomUnavailableMask,
                blockedPeriodMask,
                prohibitedBreakAfterMask,
              ),
            );
          }
        }
      }
    }
  }

  if (variables.length === 0) {
    diagnostics.push({
      code: 'NO_REQUIRED_ACTIVITIES',
      severity: 'ERROR',
      message: 'Selected classes have zero required weekly lecture or practical activities.',
    });
    return { validInput: false, diagnostics };
  }

  if (diagnostics.some((d) => d.severity === 'ERROR' && d.code.startsWith('FIXED_EXCEEDS'))) {
    return { validInput: false, diagnostics };
  }

  return {
    validInput: true,
    diagnostics,
    context: {
      problem,
      variables,
      domains,
      classes: selectedClasses,
      batches,
      teachers: problem.teachers,
      rooms: problem.rooms,
      subjects: problem.subjects,
      classIdxById,
      batchIdxById,
      batchToClassIdx,
      teacherIdxById,
      roomIdxById,
      subjectIdxById,
      subjectKeyMaxSameDay: Int32Array.from(subjectKeyMaxSameDayList),
      numSubjectKeys: nextSubjectKeyIdx,
      teacherUnavailableMask,
      roomUnavailableMask,
      blockedPeriodMask,
      prohibitedBreakAfterMask,
      schedulableDaysCount: daysPerWeek,
    },
  };
}

function checkUniqueIds<T extends { id: string }>(
  items: T[],
  label: string,
  diagnostics: DiagnosticItem[],
): Set<string> {
  const seen = new Set<string>();
  for (const item of items) {
    if (!item.id) {
      diagnostics.push({
        code: `MISSING_${label.toUpperCase()}_ID`,
        severity: 'ERROR',
        message: `A ${label} entry is missing an ID.`,
      });
    } else if (seen.has(item.id)) {
      diagnostics.push({
        code: `DUPLICATE_${label.toUpperCase()}_ID`,
        severity: 'ERROR',
        message: `Duplicate ${label} ID "${item.id}".`,
        entityId: item.id,
      });
    } else {
      seen.add(item.id);
    }
  }
  return seen;
}

function checkUniqueIdsMap<T extends { id: string }>(
  items: T[],
  label: string,
  diagnostics: DiagnosticItem[],
): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) {
    if (!item.id) {
      diagnostics.push({
        code: `MISSING_${label.toUpperCase()}_ID`,
        severity: 'ERROR',
        message: `A ${label} entry is missing an ID.`,
      });
    } else if (map.has(item.id)) {
      diagnostics.push({
        code: `DUPLICATE_${label.toUpperCase()}_ID`,
        severity: 'ERROR',
        message: `Duplicate ${label} ID "${item.id}".`,
        entityId: item.id,
      });
    } else {
      map.set(item.id, item);
    }
  }
  return map;
}

function getAllowedTeachers(
  teachers: Teacher[],
  teacherIdxById: Map<string, number>,
  approvedMappingIndex: Map<string, Set<number>>,
  subjectId: string,
  classId: string,
  batchId: string | null,
): number[] {
  const mappingKey = `${subjectId}::${classId}::${batchId ?? '__ALL__'}`;
  const mappedSet = approvedMappingIndex.get(mappingKey);
  if (!mappedSet || mappedSet.size === 0) {
    return [];
  }

  const eligible: number[] = [];
  for (const tIdx of mappedSet) {
    const teacher = teachers[tIdx];
    const subjectEligible = teacher.eligibleSubjectIds.includes(subjectId);
    const classEligible = teacher.eligibleClassIds.includes(classId);
    if (subjectEligible && classEligible) {
      eligible.push(tIdx);
    }
  }
  eligible.sort((a, b) => a - b);
  return eligible;
}

function getAllowedRooms(
  rooms: Room[],
  requiredKind: 'CLASSROOM' | 'LAB',
  requiredCapacity: number,
  requiredLabType?: string,
): number[] {
  const allowed: number[] = [];
  for (let rIdx = 0; rIdx < rooms.length; rIdx++) {
    const room = rooms[rIdx];
    if (room.kind !== requiredKind) continue;
    if (room.capacity < requiredCapacity) continue;
    if (requiredKind === 'LAB' && requiredLabType) {
      if (!room.labTypes || !room.labTypes.includes(requiredLabType)) {
        continue;
      }
    }
    allowed.push(rIdx);
  }
  return allowed;
}

function buildFixedDomain(
  fa: FixedActivity,
  variable: CSPVariable,
  problem: SolverProblemInput,
  teacherIdxById: Map<string, number>,
  roomIdxById: Map<string, number>,
  teacherUnavailableMask: Uint8Array,
  roomUnavailableMask: Uint8Array,
  blockedPeriodMask: Uint8Array,
  prohibitedBreakAfterMask: Uint8Array,
  diagnostics: DiagnosticItem[],
): DomainValue[] {
  const tIdx = teacherIdxById.get(fa.teacherId)!;
  const rIdx = roomIdxById.get(fa.roomId)!;
  const { daysPerWeek, periodsPerDay } = problem.scheduleConfig;
  const totalSlots = daysPerWeek * periodsPerDay;

  let valid = true;
  if (!variable.allowedTeacherIndices.includes(tIdx)) {
    diagnostics.push({
      code: 'FIXED_TEACHER_INELIGIBLE',
      severity: 'WARNING',
      message: `Fixed activity "${fa.id}" teacher "${fa.teacherId}" violates teacher-subject, teacher-class, or approved teacher-batch mapping.`,
      entityId: fa.id,
    });
    valid = false;
  }
  if (!variable.allowedRoomIndices.includes(rIdx)) {
    diagnostics.push({
      code: 'FIXED_ROOM_UNSUITABLE',
      severity: 'WARNING',
      message: `Fixed activity "${fa.id}" room "${fa.roomId}" violates room kind, capacity, or laboratory suitability.`,
      entityId: fa.id,
    });
    valid = false;
  }
  if (
    isSpanCrossingProhibitedBreak(
      fa.startPeriod,
      fa.duration,
      prohibitedBreakAfterMask,
      blockedPeriodMask,
      periodsPerDay,
    )
  ) {
    diagnostics.push({
      code: 'FIXED_CROSSES_BREAK',
      severity: 'WARNING',
      message: `Fixed activity "${fa.id}" overlaps a blocked period or crosses a prohibited break boundary.`,
      entityId: fa.id,
    });
    valid = false;
  }

  for (let offset = 0; offset < fa.duration && valid; offset++) {
    const slot = fa.day * periodsPerDay + fa.startPeriod + offset;
    if (teacherUnavailableMask[tIdx * totalSlots + slot] !== 0) {
      diagnostics.push({
        code: 'FIXED_TEACHER_UNAVAILABLE',
        severity: 'WARNING',
        message: `Fixed activity "${fa.id}" falls on an unavailable slot for teacher "${fa.teacherId}".`,
        entityId: fa.id,
      });
      valid = false;
    }
    if (roomUnavailableMask[rIdx * totalSlots + slot] !== 0) {
      diagnostics.push({
        code: 'FIXED_ROOM_UNAVAILABLE',
        severity: 'WARNING',
        message: `Fixed activity "${fa.id}" falls on an unavailable slot for room "${fa.roomId}".`,
        entityId: fa.id,
      });
      valid = false;
    }
  }

  if (!valid) {
    return [];
  }

  return [
    {
      valIndex: 0,
      day: fa.day,
      startPeriod: fa.startPeriod,
      duration: fa.duration,
      teacherId: fa.teacherId,
      teacherIdx: tIdx,
      roomId: fa.roomId,
      roomIdx: rIdx,
      batchId: variable.batchId,
      startSlot: fa.day * periodsPerDay + fa.startPeriod,
    },
  ];
}

function buildUnfixedDomain(
  variable: CSPVariable,
  problem: SolverProblemInput,
  daysPerWeek: number,
  periodsPerDay: number,
  teacherUnavailableMask: Uint8Array,
  roomUnavailableMask: Uint8Array,
  blockedPeriodMask: Uint8Array,
  prohibitedBreakAfterMask: Uint8Array,
): DomainValue[] {
  if (variable.allowedTeacherIndices.length === 0 || variable.allowedRoomIndices.length === 0) {
    return [];
  }

  const totalSlots = daysPerWeek * periodsPerDay;
  const values: DomainValue[] = [];
  let valIndex = 0;

  for (let day = 0; day < daysPerWeek; day++) {
    for (let startPeriod = 0; startPeriod <= periodsPerDay - variable.duration; startPeriod++) {
      if (
        isSpanCrossingProhibitedBreak(
          startPeriod,
          variable.duration,
          prohibitedBreakAfterMask,
          blockedPeriodMask,
          periodsPerDay,
        )
      ) {
        continue;
      }

      const startSlot = day * periodsPerDay + startPeriod;

      // Filter teachers available across the full duration
      const availTeachers: number[] = [];
      for (const tIdx of variable.allowedTeacherIndices) {
        let ok = true;
        const base = tIdx * totalSlots + startSlot;
        for (let offset = 0; offset < variable.duration; offset++) {
          if (teacherUnavailableMask[base + offset] !== 0) {
            ok = false;
            break;
          }
        }
        if (ok) availTeachers.push(tIdx);
      }
      if (availTeachers.length === 0) continue;

      // Filter rooms available across the full duration
      const availRooms: number[] = [];
      for (const rIdx of variable.allowedRoomIndices) {
        let ok = true;
        const base = rIdx * totalSlots + startSlot;
        for (let offset = 0; offset < variable.duration; offset++) {
          if (roomUnavailableMask[base + offset] !== 0) {
            ok = false;
            break;
          }
        }
        if (ok) availRooms.push(rIdx);
      }
      if (availRooms.length === 0) continue;

      for (const tIdx of availTeachers) {
        const teacher = problem.teachers[tIdx];
        for (const rIdx of availRooms) {
          const room = problem.rooms[rIdx];
          values.push({
            valIndex: valIndex++,
            day,
            startPeriod,
            duration: variable.duration,
            teacherId: teacher.id,
            teacherIdx: tIdx,
            roomId: room.id,
            roomIdx: rIdx,
            batchId: variable.batchId,
            startSlot,
          });
        }
      }
    }
  }

  // Least-constraining value ordering:
  // - For 1-period lectures: prefer periods that cannot participate in any 2-period practical block
  //   (e.g. singleton periods between break boundaries), then align with day/period parity.
  // - For multi-period practicals: prefer aligned non-stranding blocks (contiguous segment offset % duration === 0)
  //   so blocks pack cleanly without stranding single periods.
  const segmentStartOffset = new Int32Array(periodsPerDay);
  let segStart = 0;
  for (let p = 0; p < periodsPerDay; p++) {
    if (blockedPeriodMask[p] !== 0) {
      segStart = p + 1;
      continue;
    }
    segmentStartOffset[p] = p - segStart;
    if (prohibitedBreakAfterMask[p] !== 0) {
      segStart = p + 1;
    }
  }

  const canJoinPracticalAtPeriod = new Uint8Array(periodsPerDay);
  for (let p = 0; p < periodsPerDay; p++) {
    const canStartHere =
      p + 1 < periodsPerDay &&
      !isSpanCrossingProhibitedBreak(p, 2, prohibitedBreakAfterMask, blockedPeriodMask, periodsPerDay);
    const canEndHere =
      p - 1 >= 0 &&
      !isSpanCrossingProhibitedBreak(p - 1, 2, prohibitedBreakAfterMask, blockedPeriodMask, periodsPerDay);
    if (canStartHere || canEndHere) {
      canJoinPracticalAtPeriod[p] = 1;
    }
  }

  values.sort((a, b) => {
    if (variable.duration === 1) {
      const aBreaksLab = canJoinPracticalAtPeriod[a.startPeriod];
      const bBreaksLab = canJoinPracticalAtPeriod[b.startPeriod];
      if (aBreaksLab !== bBreaksLab) return aBreaksLab - bBreaksLab;
    } else {
      const aUnaligned = segmentStartOffset[a.startPeriod] % variable.duration === 0 ? 0 : 1;
      const bUnaligned = segmentStartOffset[b.startPeriod] % variable.duration === 0 ? 0 : 1;
      if (aUnaligned !== bUnaligned) return aUnaligned - bUnaligned;
    }
    if (a.day !== b.day) return a.day - b.day;
    if (a.startPeriod !== b.startPeriod) return a.startPeriod - b.startPeriod;
    if (a.teacherIdx !== b.teacherIdx) return a.teacherIdx - b.teacherIdx;
    return a.roomIdx - b.roomIdx;
  });

  for (let i = 0; i < values.length; i++) {
    values[i].valIndex = i;
  }

  return values;
}
