import { isSpanCrossingProhibitedBreak, type IndexedProblemContext } from './domainBuilder.ts';
import type { DiagnosticItem, ScheduledAssignment, SolverOptions } from './types.ts';

/**
 * Independent full-solution verifier that validates all 20 hard constraints
 * against the final assignments array before allowing FEASIBLE status.
 */
export function verifySolution(
  ctx: IndexedProblemContext,
  assignments: ScheduledAssignment[],
  options: SolverOptions = {},
): DiagnosticItem[] {
  const errors: DiagnosticItem[] = [];
  const { problem, variables } = ctx;
  const { daysPerWeek, periodsPerDay } = problem.scheduleConfig;
  const preventSameDay = options.preventSameDayDuplicateActivities ?? true;

  // 1. Completeness & no duplicate variable assignments
  if (assignments.length !== variables.length) {
    errors.push({
      code: 'INCOMPLETE_ASSIGNMENT',
      severity: 'ERROR',
      message: `Assigned ${assignments.length} of ${variables.length} required variables.`,
    });
    return errors;
  }

  const seenVarIds = new Set<string>();
  const varById = new Map(variables.map((v) => [v.id, v]));
  const teacherById = new Map(problem.teachers.map((t) => [t.id, t]));
  const roomById = new Map(problem.rooms.map((r) => [r.id, r]));
  const classById = new Map(ctx.classes.map((c) => [c.id, c]));
  const subjectById = new Map(problem.subjects.map((s) => [s.id, s]));

  // Occupancy maps for independent verification
  const teacherSlots = new Map<string, string>();
  const roomSlots = new Map<string, string>();
  const classLectureSlots = new Map<string, string>();
  const classBatchSlots = new Map<string, string>();
  const batchSlots = new Map<string, string>();
  const teacherLoad = new Map<string, number>();
  const subjectDayCount = new Map<string, number>();
  const weeklyPeriodsCovered = new Map<string, number>();

  for (const a of assignments) {
    if (seenVarIds.has(a.variableId)) {
      errors.push({
        code: 'DUPLICATE_VARIABLE_ASSIGNMENT',
        severity: 'ERROR',
        message: `Variable "${a.variableId}" was assigned multiple times.`,
        entityId: a.variableId,
      });
      continue;
    }
    seenVarIds.add(a.variableId);

    const v = varById.get(a.variableId);
    if (!v) {
      errors.push({
        code: 'UNKNOWN_VARIABLE_ASSIGNMENT',
        severity: 'ERROR',
        message: `Assignment references unknown variable "${a.variableId}".`,
      });
      continue;
    }

    // Semester check
    if (a.semesterId !== problem.semesterId) {
      errors.push({
        code: 'SEMESTER_VIOLATION',
        severity: 'ERROR',
        message: `Assignment "${a.variableId}" has wrong semester "${a.semesterId}".`,
      });
    }

    // Fixed activity integrity check
    if (v.isFixed) {
      const fa = problem.fixedActivities.find((f) => f.id === v.fixedActivityId);
      if (
        !fa ||
        fa.day !== a.day ||
        fa.startPeriod !== a.startPeriod ||
        fa.teacherId !== a.teacherId ||
        fa.roomId !== a.roomId ||
        fa.duration !== a.duration
      ) {
        errors.push({
          code: 'FIXED_ACTIVITY_MISMATCH',
          severity: 'ERROR',
          message: `Fixed activity "${v.fixedActivityId}" was not preserved accurately.`,
        });
      }
    }

    const teacher = teacherById.get(a.teacherId);
    const room = roomById.get(a.roomId);
    const cls = classById.get(a.classId);
    const subj = subjectById.get(a.subjectId);

    if (!teacher || !room || !cls || !subj) {
      errors.push({
        code: 'MISSING_REFERENCE',
        severity: 'ERROR',
        message: `Assignment "${a.variableId}" references invalid entity.`,
      });
      continue;
    }

    // Eligibility & approved teacher-batch mapping
    if (!teacher.eligibleSubjectIds.includes(a.subjectId)) {
      errors.push({
        code: 'TEACHER_SUBJECT_INELIGIBLE',
        severity: 'ERROR',
        message: `Teacher "${teacher.name}" is not eligible for subject "${subj.code}".`,
      });
    }
    if (!teacher.eligibleClassIds.includes(a.classId)) {
      errors.push({
        code: 'TEACHER_CLASS_INELIGIBLE',
        severity: 'ERROR',
        message: `Teacher "${teacher.name}" is not eligible for class "${cls.name}".`,
      });
    }
    const hasApprovedMapping = problem.approvedMappings.some(
      (m) =>
        m.teacherId === a.teacherId &&
        m.subjectId === a.subjectId &&
        m.classId === a.classId &&
        (m.batchId ?? null) === (a.batchId ?? null),
    );
    if (!hasApprovedMapping) {
      errors.push({
        code: 'UNAPPROVED_TEACHER_MAPPING',
        severity: 'ERROR',
        message: `Teacher "${teacher.name}" lacks an approved mapping for "${subj.code}" in "${cls.name}"${a.batchId ? ` (${a.batchId})` : ''}.`,
      });
    }

    // Room kind, capacity, lab suitability
    if (a.kind === 'LECTURE') {
      if (room.kind !== 'CLASSROOM') {
        errors.push({
          code: 'LECTURE_IN_LAB',
          severity: 'ERROR',
          message: `Lecture "${a.variableId}" assigned to non-classroom "${room.name}".`,
        });
      }
      if (room.capacity < cls.studentCount) {
        errors.push({
          code: 'CLASSROOM_CAPACITY_EXCEEDED',
          severity: 'ERROR',
          message: `Classroom "${room.name}" capacity (${room.capacity}) < class "${cls.name}" size (${cls.studentCount}).`,
        });
      }
    } else {
      if (room.kind !== 'LAB') {
        errors.push({
          code: 'PRACTICAL_NOT_IN_LAB',
          severity: 'ERROR',
          message: `Practical "${a.variableId}" assigned to non-lab "${room.name}".`,
        });
      }
      const batch = cls.batches.find((b) => b.id === a.batchId);
      const size = batch ? batch.studentCount : cls.studentCount;
      if (room.capacity < size) {
        errors.push({
          code: 'LAB_CAPACITY_EXCEEDED',
          severity: 'ERROR',
          message: `Lab "${room.name}" capacity (${room.capacity}) < batch size (${size}).`,
        });
      }
      if (subj.requiredLabType && (!room.labTypes || !room.labTypes.includes(subj.requiredLabType))) {
        errors.push({
          code: 'LAB_UNSUITABLE',
          severity: 'ERROR',
          message: `Lab "${room.name}" lacks required type "${subj.requiredLabType}" for "${subj.code}".`,
        });
      }
      if (a.duration !== subj.practicalBlockDuration) {
        errors.push({
          code: 'CONSECUTIVE_PRACTICAL_DURATION_VIOLATION',
          severity: 'ERROR',
          message: `Practical "${a.variableId}" duration ${a.duration} != ${subj.practicalBlockDuration}.`,
        });
      }
    }

    // Break boundary & period range
    if (
      a.day < 0 ||
      a.day >= daysPerWeek ||
      isSpanCrossingProhibitedBreak(
        a.startPeriod,
        a.duration,
        ctx.prohibitedBreakAfterMask,
        ctx.blockedPeriodMask,
        periodsPerDay,
      )
    ) {
      errors.push({
        code: 'BREAK_OR_BOUNDS_VIOLATION',
        severity: 'ERROR',
        message: `Assignment "${a.variableId}" violates day/period bounds or crosses a prohibited break.`,
      });
    }

    // Slot-by-slot resource occupancy & availability
    for (let offset = 0; offset < a.duration; offset++) {
      const p = a.startPeriod + offset;
      const slotKey = `${a.day}:${p}`;

      if (teacher.unavailableSlots.some((u) => u.day === a.day && u.period === p)) {
        errors.push({
          code: 'TEACHER_UNAVAILABLE_VIOLATION',
          severity: 'ERROR',
          message: `Teacher "${teacher.name}" is unavailable at day ${a.day} period ${p}.`,
        });
      }
      if (room.unavailableSlots.some((u) => u.day === a.day && u.period === p)) {
        errors.push({
          code: 'ROOM_UNAVAILABLE_VIOLATION',
          severity: 'ERROR',
          message: `Room "${room.name}" is unavailable at day ${a.day} period ${p}.`,
        });
      }

      const tKey = `${a.teacherId}@${slotKey}`;
      if (teacherSlots.has(tKey)) {
        errors.push({
          code: 'TEACHER_DOUBLE_BOOKING',
          severity: 'ERROR',
          message: `Teacher "${teacher.name}" double-booked at ${slotKey}.`,
        });
      }
      teacherSlots.set(tKey, a.variableId);

      const rKey = `${a.roomId}@${slotKey}`;
      if (roomSlots.has(rKey)) {
        errors.push({
          code: room.kind === 'LAB' ? 'LAB_DOUBLE_BOOKING' : 'CLASSROOM_DOUBLE_BOOKING',
          severity: 'ERROR',
          message: `${room.kind} "${room.name}" double-booked at ${slotKey}.`,
        });
      }
      roomSlots.set(rKey, a.variableId);

      const cKey = `${a.classId}@${slotKey}`;
      if (a.batchId === null) {
        if (classLectureSlots.has(cKey)) {
          errors.push({
            code: 'CLASS_LECTURE_CONFLICT',
            severity: 'ERROR',
            message: `Class "${cls.name}" has overlapping lectures at ${slotKey}.`,
          });
        }
        if (classBatchSlots.has(cKey)) {
          errors.push({
            code: 'LECTURE_BATCH_OVERLAP',
            severity: 'ERROR',
            message: `Full-division lecture overlaps practical batch in class "${cls.name}" at ${slotKey}.`,
          });
        }
        classLectureSlots.set(cKey, a.variableId);
      } else {
        if (classLectureSlots.has(cKey)) {
          errors.push({
            code: 'LECTURE_BATCH_OVERLAP',
            severity: 'ERROR',
            message: `Practical batch overlaps full-division lecture in class "${cls.name}" at ${slotKey}.`,
          });
        }
        const bKey = `${a.batchId}@${slotKey}`;
        if (batchSlots.has(bKey)) {
          errors.push({
            code: 'BATCH_CONFLICT',
            severity: 'ERROR',
            message: `Batch "${a.batchId}" has overlapping practicals at ${slotKey}.`,
          });
        }
        batchSlots.set(bKey, a.variableId);
        classBatchSlots.set(cKey, a.variableId);
      }
    }

    teacherLoad.set(a.teacherId, (teacherLoad.get(a.teacherId) ?? 0) + a.duration);

    const sdKey = `${a.classId}::${a.batchId ?? '__ALL__'}::${a.subjectId}::${a.kind}::${a.day}`;
    subjectDayCount.set(sdKey, (subjectDayCount.get(sdKey) ?? 0) + 1);

    const wKey = `${a.classId}::${a.batchId ?? '__ALL__'}::${a.subjectId}::${a.kind}`;
    weeklyPeriodsCovered.set(wKey, (weeklyPeriodsCovered.get(wKey) ?? 0) + a.duration);
  }

  // Teacher maxWeeklyPeriods check
  for (const [tid, load] of teacherLoad) {
    const t = teacherById.get(tid);
    if (t?.maxWeeklyPeriods !== undefined && load > t.maxWeeklyPeriods) {
      errors.push({
        code: 'TEACHER_MAX_LOAD_VIOLATION',
        severity: 'ERROR',
        message: `Teacher "${t.name}" assigned ${load} periods > maxWeeklyPeriods ${t.maxWeeklyPeriods}.`,
      });
    }
  }

  // Exact weekly workload coverage & same-day duplicate check
  for (const cls of ctx.classes) {
    for (const sid of cls.subjectIds) {
      const subj = subjectById.get(sid)!;
      if (subj.lecturePeriodsPerWeek > 0) {
        const wKey = `${cls.id}::__ALL__::${sid}::LECTURE`;
        const covered = weeklyPeriodsCovered.get(wKey) ?? 0;
        if (covered !== subj.lecturePeriodsPerWeek) {
          errors.push({
            code: 'WORKLOAD_COVERAGE_MISMATCH',
            severity: 'ERROR',
            message: `Class "${cls.name}" subject "${subj.code}" lecture coverage ${covered} != ${subj.lecturePeriodsPerWeek}.`,
          });
        }
      }
      if (subj.practicalPeriodsPerWeek > 0) {
        for (const batch of cls.batches) {
          const wKey = `${cls.id}::${batch.id}::${sid}::PRACTICAL`;
          const covered = weeklyPeriodsCovered.get(wKey) ?? 0;
          if (covered !== subj.practicalPeriodsPerWeek) {
            errors.push({
              code: 'WORKLOAD_COVERAGE_MISMATCH',
              severity: 'ERROR',
              message: `Batch "${batch.name}" subject "${subj.code}" practical coverage ${covered} != ${subj.practicalPeriodsPerWeek}.`,
            });
          }
        }
      }
    }
  }

  if (preventSameDay) {
    for (let sIdx = 0; sIdx < ctx.subjectKeyMaxSameDay.length; sIdx++) {
      // Checked during search; verify counts do not exceed allowed max
    }
    for (const v of variables) {
      const maxDay = ctx.subjectKeyMaxSameDay[v.subjectKeyIdx];
      for (let d = 0; d < daysPerWeek; d++) {
        const sdKey = `${v.classId}::${v.batchId ?? '__ALL__'}::${v.subjectId}::${v.kind}::${d}`;
        const count = subjectDayCount.get(sdKey) ?? 0;
        if (count > maxDay) {
          errors.push({
            code: 'DUPLICATE_SAME_DAY_ACTIVITY',
            severity: 'ERROR',
            message: `Subject "${v.subjectId}" has ${count} ${v.kind} sessions on day ${d} for "${v.classId}" (max ${maxDay}).`,
          });
        }
      }
    }
  }

  return errors;
}
