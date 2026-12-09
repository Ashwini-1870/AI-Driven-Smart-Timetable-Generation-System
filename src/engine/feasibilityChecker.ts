import type { IndexedProblemContext } from './domainBuilder.ts';
import type { DiagnosticItem, FeasibilityCheckResult } from './types.ts';

/**
 * Pre-generation feasibility checker.
 * Evaluates input validity, variable domain non-emptiness, fixed activity
 * mutual consistency, teacher/room capacity & availability supply vs demand,
 * and class weekly slot capacity before launching backtracking search.
 */
export function runPreGenerationFeasibilityCheck(
  validInput: boolean,
  initialDiagnostics: DiagnosticItem[],
  ctx?: IndexedProblemContext,
): FeasibilityCheckResult {
  const diagnostics: DiagnosticItem[] = [...initialDiagnostics];

  if (!validInput || !ctx) {
    return {
      validInput: false,
      feasible: false,
      diagnostics,
      summary: {
        totalVariables: 0,
        fixedVariables: 0,
        totalRequiredPeriods: 0,
        selectedClassCount: 0,
      },
    };
  }

  const { variables, domains, problem } = ctx;
  const { daysPerWeek, periodsPerDay } = problem.scheduleConfig;
  const totalSlots = daysPerWeek * periodsPerDay;

  let fixedVariables = 0;
  let totalRequiredPeriods = 0;

  // 1. Check every variable has at least one valid domain value
  for (let i = 0; i < variables.length; i++) {
    const v = variables[i];
    totalRequiredPeriods += v.duration;
    if (v.isFixed) fixedVariables++;

    if (domains[i].length === 0) {
      let reason = `Variable "${v.id}" has an empty initial domain.`;
      if (v.allowedTeacherIndices.length === 0) {
        reason = `No eligible approved teacher mapped for ${v.kind} "${v.subjectId}" in class "${v.classId}"${v.batchId ? ` (batch ${v.batchId})` : ''}.`;
      } else if (v.allowedRoomIndices.length === 0) {
        reason = `No suitable ${v.requiredRoomKind}${v.requiredLabType ? ` (${v.requiredLabType})` : ''} with capacity >= ${v.requiredStudentCount} for "${v.id}".`;
      } else {
        reason = `No conflict-free time/teacher/room slot available for "${v.id}" (duration ${v.duration}, check availability and break boundaries).`;
      }
      diagnostics.push({
        code: 'EMPTY_INITIAL_DOMAIN',
        severity: 'ERROR',
        message: reason,
        entityId: v.id,
      });
    }
  }

  // 2. Check fixed activities do not conflict with each other
  const fixedVars = variables.filter((v) => v.isFixed && domains[v.index].length === 1);
  for (let i = 0; i < fixedVars.length; i++) {
    const vi = fixedVars[i];
    const di = domains[vi.index][0];
    for (let j = i + 1; j < fixedVars.length; j++) {
      const vj = fixedVars[j];
      const dj = domains[vj.index][0];
      if (di.day !== dj.day) continue;
      const overlap =
        di.startPeriod < dj.startPeriod + dj.duration &&
        dj.startPeriod < di.startPeriod + di.duration;
      if (!overlap) continue;

      if (di.teacherIdx === dj.teacherIdx) {
        diagnostics.push({
          code: 'FIXED_TEACHER_CONFLICT',
          severity: 'ERROR',
          message: `Fixed activities "${vi.fixedActivityId}" and "${vj.fixedActivityId}" double-book teacher "${di.teacherId}".`,
          entityId: vi.fixedActivityId,
        });
      }
      if (di.roomIdx === dj.roomIdx) {
        diagnostics.push({
          code: 'FIXED_ROOM_CONFLICT',
          severity: 'ERROR',
          message: `Fixed activities "${vi.fixedActivityId}" and "${vj.fixedActivityId}" double-book room "${di.roomId}".`,
          entityId: vi.fixedActivityId,
        });
      }
      if (vi.classIdx === vj.classIdx) {
        if (vi.batchIdx === -1 || vj.batchIdx === -1 || vi.batchIdx === vj.batchIdx) {
          diagnostics.push({
            code: 'FIXED_CLASS_BATCH_CONFLICT',
            severity: 'ERROR',
            message: `Fixed activities "${vi.fixedActivityId}" and "${vj.fixedActivityId}" conflict for class "${vi.classId}".`,
            entityId: vi.fixedActivityId,
          });
        }
      }
    }
  }

  // 3. Per-class weekly slot supply vs demand
  let schedulablePeriodsPerWeek = 0;
  for (let p = 0; p < periodsPerDay; p++) {
    if (ctx.blockedPeriodMask[p] === 0) schedulablePeriodsPerWeek += daysPerWeek;
  }

  for (let cIdx = 0; cIdx < ctx.classes.length; cIdx++) {
    const cls = ctx.classes[cIdx];
    let lecturePeriods = 0;
    const batchPeriods = new Map<number, number>();
    for (const v of variables) {
      if (v.classIdx !== cIdx) continue;
      if (v.batchIdx < 0) {
        lecturePeriods += v.duration;
      } else {
        batchPeriods.set(v.batchIdx, (batchPeriods.get(v.batchIdx) ?? 0) + v.duration);
      }
    }
    const maxBatchPeriods = batchPeriods.size > 0 ? Math.max(...batchPeriods.values()) : 0;
    const minClassSlotsNeeded = lecturePeriods + maxBatchPeriods;
    if (minClassSlotsNeeded > schedulablePeriodsPerWeek) {
      diagnostics.push({
        code: 'CLASS_WEEKLY_CAPACITY_EXCEEDED',
        severity: 'ERROR',
        message: `Class "${cls.name}" requires at least ${minClassSlotsNeeded} weekly slots (${lecturePeriods} lectures + ${maxBatchPeriods} batch practicals), exceeding ${schedulablePeriodsPerWeek} available slots.`,
        entityId: cls.id,
      });
    }
  }

  // 4. Dedicated teacher demand vs teacher availability & maxWeeklyPeriods
  const dedicatedTeacherDemand = new Int32Array(ctx.teachers.length);
  for (const v of variables) {
    if (v.allowedTeacherIndices.length === 1) {
      dedicatedTeacherDemand[v.allowedTeacherIndices[0]] += v.duration;
    }
  }
  for (let tIdx = 0; tIdx < ctx.teachers.length; tIdx++) {
    const t = ctx.teachers[tIdx];
    const demand = dedicatedTeacherDemand[tIdx];
    if (demand === 0) continue;

    let availSlots = 0;
    const base = tIdx * totalSlots;
    for (let day = 0; day < daysPerWeek; day++) {
      for (let p = 0; p < periodsPerDay; p++) {
        if (ctx.blockedPeriodMask[p] === 0 && ctx.teacherUnavailableMask[base + day * periodsPerDay + p] === 0) {
          availSlots++;
        }
      }
    }

    if (demand > availSlots) {
      diagnostics.push({
        code: 'TEACHER_AVAILABILITY_INSUFFICIENT',
        severity: 'ERROR',
        message: `Teacher "${t.name}" is exclusively required for ${demand} periods/week, but only has ${availSlots} available slots.`,
        entityId: t.id,
      });
    }
    if (t.maxWeeklyPeriods !== undefined && demand > t.maxWeeklyPeriods) {
      diagnostics.push({
        code: 'TEACHER_MAX_LOAD_EXCEEDED',
        severity: 'ERROR',
        message: `Teacher "${t.name}" is exclusively required for ${demand} periods/week, exceeding maxWeeklyPeriods (${t.maxWeeklyPeriods}).`,
        entityId: t.id,
      });
    }
  }

  // 5. Global classroom & lab supply vs demand
  let totalLectureDemand = 0;
  let totalLabDemand = 0;
  for (const v of variables) {
    if (v.requiredRoomKind === 'CLASSROOM') totalLectureDemand += v.duration;
    else totalLabDemand += v.duration;
  }

  let totalClassroomSlots = 0;
  let totalLabSlots = 0;
  for (let rIdx = 0; rIdx < ctx.rooms.length; rIdx++) {
    const r = ctx.rooms[rIdx];
    const base = rIdx * totalSlots;
    let avail = 0;
    for (let day = 0; day < daysPerWeek; day++) {
      for (let p = 0; p < periodsPerDay; p++) {
        if (ctx.blockedPeriodMask[p] === 0 && ctx.roomUnavailableMask[base + day * periodsPerDay + p] === 0) {
          avail++;
        }
      }
    }
    if (r.kind === 'CLASSROOM') totalClassroomSlots += avail;
    else totalLabSlots += avail;
  }

  if (totalLectureDemand > totalClassroomSlots) {
    diagnostics.push({
      code: 'GLOBAL_CLASSROOM_SUPPLY_INSUFFICIENT',
      severity: 'ERROR',
      message: `Global lecture demand (${totalLectureDemand} periods) exceeds total available classroom capacity (${totalClassroomSlots} slot-periods).`,
    });
  }
  if (totalLabDemand > totalLabSlots) {
    diagnostics.push({
      code: 'GLOBAL_LAB_SUPPLY_INSUFFICIENT',
      severity: 'ERROR',
      message: `Global laboratory demand (${totalLabDemand} periods) exceeds total available laboratory capacity (${totalLabSlots} slot-periods).`,
    });
  }

  const hasErrors = diagnostics.some((d) => d.severity === 'ERROR');
  return {
    validInput: true,
    feasible: !hasErrors,
    diagnostics,
    summary: {
      totalVariables: variables.length,
      fixedVariables,
      totalRequiredPeriods,
      selectedClassCount: ctx.classes.length,
    },
  };
}
