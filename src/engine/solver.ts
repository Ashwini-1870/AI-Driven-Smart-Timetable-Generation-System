import { buildProblemContext, type IndexedProblemContext } from './domainBuilder.ts';
import { DomainStore } from './domains.ts';
import { runPreGenerationFeasibilityCheck } from './feasibilityChecker.ts';
import { OccupancyTracker } from './occupancy.ts';
import { TrailOpKind, UndoTrail } from './trail.ts';
import type {
  CSPVariable,
  DiagnosticItem,
  DomainValue,
  ScheduledAssignment,
  SolverOptions,
  SolverResult,
  SolverStats,
} from './types.ts';
import { verifySolution } from './verifier.ts';

interface SearchFrame {
  varIdx: number;
  candidateValIndices: number[];
  nextCandidatePtr: number;
  trailCheckpoint: number;
  stateKey: string | null;
  hasActivePlacement: boolean;
  failedTeacherRoomCombos: Map<string, Array<{ teacherIdx: number; roomIdx: number }>>;
}

const DEFAULT_TIME_LIMIT_MS = 15_000;
const DEFAULT_PROGRESS_INTERVAL_MS = 200;
const MAX_FAILURE_CACHE_ENTRIES = 100_000;
const ASYNC_YIELD_EVERY_NODES = 2048;

export function solveTimetable(
  problem: Parameters<typeof buildProblemContext>[0],
  options: SolverOptions = {},
): SolverResult {
  const runner = createSolverSession(problem, options);
  if (runner.earlyResult) {
    return runner.earlyResult;
  }
  return runner.runSync();
}

export async function solveTimetableAsync(
  problem: Parameters<typeof buildProblemContext>[0],
  options: SolverOptions = {},
): Promise<SolverResult> {
  const runner = createSolverSession(problem, options);
  if (runner.earlyResult) {
    return runner.earlyResult;
  }
  return runner.runAsync();
}

function createSolverSession(
  problem: Parameters<typeof buildProblemContext>[0],
  options: SolverOptions,
): {
  earlyResult?: SolverResult;
  runSync: () => SolverResult;
  runAsync: () => Promise<SolverResult>;
} {
  const startTime = performance.now();

  const emptyStats = (varCount = 0, avgDomain = 0): SolverStats => ({
    nodesExplored: 0,
    backtracks: 0,
    forwardPrunings: 0,
    undoOperations: 0,
    cacheHits: 0,
    cacheWrites: 0,
    elapsedMs: Math.round((performance.now() - startTime) * 100) / 100,
    variableCount: varCount,
    assignedCount: 0,
    averageInitialDomainSize: avgDomain,
  });

  if (options.signal?.aborted) {
    return {
      earlyResult: {
        status: 'CANCELLED',
        assignments: [],
        diagnostics: [{ code: 'CANCELLED', severity: 'INFO', message: 'Generation cancelled before start.' }],
        stats: emptyStats(),
      },
      runSync: () => emptyStats() as never,
      runAsync: async () => emptyStats() as never,
    };
  }

  let ctx: IndexedProblemContext;
  let preCheckDiagnostics: DiagnosticItem[];
  try {
    const buildOutcome = buildProblemContext(problem, options);
    const feasibility = runPreGenerationFeasibilityCheck(
      buildOutcome.validInput,
      buildOutcome.diagnostics,
      buildOutcome.context,
    );

    if (!feasibility.validInput || !buildOutcome.context) {
      return {
        earlyResult: {
          status: 'INVALID_INPUT',
          assignments: [],
          diagnostics: feasibility.diagnostics,
          stats: emptyStats(),
        },
        runSync: () => emptyStats() as never,
        runAsync: async () => emptyStats() as never,
      };
    }

    ctx = buildOutcome.context;
    preCheckDiagnostics = feasibility.diagnostics;

    if (!feasibility.feasible) {
      return {
        earlyResult: {
          status: 'INFEASIBLE',
          assignments: [],
          diagnostics: preCheckDiagnostics,
          stats: emptyStats(
            ctx.variables.length,
            computeAvgDomainSize(ctx.domains),
          ),
        },
        runSync: () => emptyStats() as never,
        runAsync: async () => emptyStats() as never,
      };
    }
  } catch (err) {
    return {
      earlyResult: {
        status: 'ERROR',
        assignments: [],
        diagnostics: [
          {
            code: 'SOLVER_INIT_ERROR',
            severity: 'ERROR',
            message: err instanceof Error ? err.message : 'Unexpected error initializing solver.',
          },
        ],
        stats: emptyStats(),
      },
      runSync: () => emptyStats() as never,
      runAsync: async () => emptyStats() as never,
    };
  }

  const timeLimitMs = options.timeLimitMs ?? DEFAULT_TIME_LIMIT_MS;
  const maxNodes = options.maxNodes;
  const enableFailureCaching = options.enableFailureCaching ?? true;
  const progressIntervalMs = options.progressIntervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS;

  const { variables, domains } = ctx;
  const numVars = variables.length;
  const avgDomain = computeAvgDomainSize(domains);
  const { daysPerWeek, periodsPerDay } = ctx.problem.scheduleConfig;
  const totalSlots = daysPerWeek * periodsPerDay;

  const domainStore = new DomainStore(domains);
  const occupancy = new OccupancyTracker({
    numTeachers: ctx.teachers.length,
    numRooms: ctx.rooms.length,
    numClasses: ctx.classes.length,
    numBatches: ctx.batches.length,
    numSubjectKeys: ctx.numSubjectKeys,
    daysPerWeek,
    periodsPerDay,
  });
  const trail = new UndoTrail(Math.max(4096, numVars * 16));

  const assignedValIdx = new Int32Array(numVars).fill(-1);
  let assignedCount = 0;

  // Precompute conflict adjacency list for fast Forward Checking
  const neighbors = buildConflictNeighbors(ctx);

  // Precompute static constrainedness score for deterministic MRV tie-breaking
  const varDegree = new Int32Array(numVars);
  for (let i = 0; i < numVars; i++) {
    varDegree[i] = neighbors[i].length;
  }

  let nodesExplored = 0;
  let backtracks = 0;
  let forwardPrunings = 0;
  let cacheHits = 0;
  let cacheWrites = 0;
  let lastProgressReport = startTime;

  const failureCache = new Set<string>();

  const trailHandlers = {
    onUnassignVar: (varIdx: number) => {
      assignedValIdx[varIdx] = -1;
      assignedCount--;
    },
    onRestoreDomain: (varIdx: number) => {
      domainStore.restoreOne(varIdx);
    },
    onReleaseTeacher: (flatSlotIdx: number) => {
      const teacherIdx = Math.floor(flatSlotIdx / totalSlots);
      occupancy.releaseTeacherSlot(flatSlotIdx, teacherIdx);
    },
    onReleaseRoom: (flatSlotIdx: number) => {
      occupancy.roomOccupied[flatSlotIdx] = 0;
    },
    onReleaseClassLecture: (flatSlotIdx: number) => {
      occupancy.classLectureOccupied[flatSlotIdx] = 0;
    },
    onReleaseBatch: (flatSlotIdx: number) => {
      occupancy.batchOccupied[flatSlotIdx] = 0;
    },
    onDecClassBatchCount: (flatSlotIdx: number) => {
      occupancy.classBatchActiveCount[flatSlotIdx]--;
    },
    onDecSubjectDayCount: (flatDayIdx: number) => {
      occupancy.subjectDayCount[flatDayIdx]--;
    },
  };

  function placeAssignment(varIdx: number, valIdx: number): void {
    const v = variables[varIdx];
    const val = domainStore.getValue(varIdx, valIdx);
    assignedValIdx[varIdx] = valIdx;
    assignedCount++;
    trail.push(TrailOpKind.ASSIGN_VAR, varIdx);

    occupancy.place(
      {
        teacherIdx: val.teacherIdx,
        roomIdx: val.roomIdx,
        classIdx: v.classIdx,
        batchIdx: v.batchIdx,
        subjectKeyIdx: v.subjectKeyIdx,
        day: val.day,
        startSlot: val.startSlot,
        duration: val.duration,
      },
      trail,
    );
  }

  /**
   * Forward Checking: prunes all values from conflicting unassigned neighbors
   * that are incompatible with `(varIdx, valIdx)` or current occupancy.
   * Returns false immediately upon any domain wipeout.
   */
  function forwardCheck(varIdx: number, valIdx: number): boolean {
    const v = variables[varIdx];
    const val = domainStore.getValue(varIdx, valIdx);
    const neighborList = neighbors[varIdx];
    const valEndSlot = val.startSlot + val.duration;

    for (let n = 0; n < neighborList.length; n++) {
      const uIdx = neighborList[n];
      if (assignedValIdx[uIdx] !== -1) continue;

      const u = variables[uIdx];
      const maxSameDay = ctx.subjectKeyMaxSameDay[u.subjectKeyIdx];
      const sameSubjectKey = u.subjectKeyIdx === v.subjectKeyIdx;
      const isSiblingOrder =
        sameSubjectKey && !v.isFixed && !u.isFixed;

      // Iterate backward over active positions so swapping out pruned values doesn't skip elements
      let pos = domainStore.getActiveCount(uIdx) - 1;
      while (pos >= 0) {
        const uVal = domainStore.getActiveValAt(uIdx, pos);
        let conflict = false;

        // 1. Sibling symmetry ordering: sessionIndex(i) < sessionIndex(j) => startSlot(i) < startSlot(j)
        if (isSiblingOrder) {
          if (u.sessionIndex > v.sessionIndex && uVal.startSlot <= val.startSlot) {
            conflict = true;
          } else if (u.sessionIndex < v.sessionIndex && uVal.startSlot >= val.startSlot) {
            conflict = true;
          }
        }

        // 2. Same-day subject limit
        if (!conflict && sameSubjectKey && uVal.day === val.day) {
          if (occupancy.subjectDayCount[u.subjectKeyIdx * daysPerWeek + uVal.day] >= maxSameDay) {
            conflict = true;
          }
        }

        // 3. Teacher weekly limit
        if (!conflict) {
          const teacherMax = ctx.teachers[uVal.teacherIdx].maxWeeklyPeriods;
          if (
            teacherMax !== undefined &&
            occupancy.teacherWeeklyAssigned[uVal.teacherIdx] + uVal.duration > teacherMax
          ) {
            conflict = true;
          }
        }

        // 4. Time overlap checks against the newly placed activity `(v, val)`
        if (!conflict) {
          const uEndSlot = uVal.startSlot + uVal.duration;
          const slotsOverlap = uVal.startSlot < valEndSlot && val.startSlot < uEndSlot;
          if (slotsOverlap) {
            if (uVal.teacherIdx === val.teacherIdx) {
              conflict = true;
            } else if (uVal.roomIdx === val.roomIdx) {
              conflict = true;
            } else if (u.classIdx === v.classIdx) {
              if (u.batchIdx < 0 || v.batchIdx < 0 || u.batchIdx === v.batchIdx) {
                conflict = true;
              }
            }
          }
        }

        if (conflict) {
          domainStore.pruneValue(uIdx, uVal.valIndex, trail);
          forwardPrunings++;
          if (domainStore.getActiveCount(uIdx) === 0) {
            return false; // Domain wipeout!
          }
        }

        pos--;
      }
    }

    // Class-level lookahead: remaining unassigned full-division lecture periods for affected class
    // must never exceed slots where neither a lecture nor any practical batch of that class is active.
    const cBase = v.classIdx * totalSlots;
    let remLecturePeriods = 0;
    const remBySubjKey = new Map<number, number>();
    for (let i = 0; i < numVars; i++) {
      if (assignedValIdx[i] === -1 && variables[i].classIdx === v.classIdx && variables[i].batchIdx < 0) {
        remLecturePeriods += variables[i].duration;
        const sk = variables[i].subjectKeyIdx;
        remBySubjKey.set(sk, (remBySubjKey.get(sk) ?? 0) + 1);
      }
    }
    if (remLecturePeriods > 0) {
      let freeSlotsForLectures = 0;
      const freeByDay = new Int32Array(daysPerWeek);
      for (let d = 0; d < daysPerWeek; d++) {
        const dBase = cBase + d * periodsPerDay;
        let dayFree = 0;
        for (let p = 0; p < periodsPerDay; p++) {
          if (
            ctx.blockedPeriodMask[p] === 0 &&
            occupancy.classLectureOccupied[dBase + p] === 0 &&
            occupancy.classBatchActiveCount[dBase + p] === 0
          ) {
            dayFree++;
          }
        }
        freeByDay[d] = dayFree;
        freeSlotsForLectures += dayFree;
      }
      if (remLecturePeriods > freeSlotsForLectures) {
        return false;
      }

      // Per-subject distinct-day capacity check & per-day total subject cap (sound Hall/pigeonhole bounds)
      const daySubjectSumCap = new Int32Array(daysPerWeek);
      for (const [sk, remSessions] of remBySubjKey.entries()) {
        const maxSame = ctx.subjectKeyMaxSameDay[sk];
        const skBase = sk * daysPerWeek;
        let maxPossible = 0;
        for (let d = 0; d < daysPerWeek; d++) {
          const cap = maxSame - occupancy.subjectDayCount[skBase + d];
          if (cap > 0) {
            daySubjectSumCap[d] += cap;
            if (freeByDay[d] > 0) {
              maxPossible += cap < freeByDay[d] ? cap : freeByDay[d];
            }
          }
        }
        if (remSessions > maxPossible) {
          return false;
        }
      }

      let maxTotalLecturesPossible = 0;
      for (let d = 0; d < daysPerWeek; d++) {
        maxTotalLecturesPossible +=
          freeByDay[d] < daySubjectSumCap[d] ? freeByDay[d] : daySubjectSumCap[d];
      }
      if (remLecturePeriods > maxTotalLecturesPossible) {
        return false;
      }
    }

    return true;
  }

  // Precompute period metadata for dynamic LCV candidate ordering
  const periodCanJoinPractical = new Uint8Array(periodsPerDay);
  const periodSegmentParity = new Int32Array(periodsPerDay);
  const periodPartner = new Int32Array(periodsPerDay).fill(-1);
  {
    let segStart = 0;
    for (let p = 0; p < periodsPerDay; p++) {
      if (ctx.blockedPeriodMask[p] !== 0) {
        segStart = p + 1;
        continue;
      }
      const offset = p - segStart;
      periodSegmentParity[p] = offset & 1;
      const segEnd = (() => {
        let e = p;
        while (e + 1 < periodsPerDay && ctx.blockedPeriodMask[e + 1] === 0 && ctx.prohibitedBreakAfterMask[e] === 0) {
          e++;
        }
        return e;
      })();
      if (segEnd - segStart + 1 >= 2) {
        periodCanJoinPractical[p] = 1;
        const partner = (offset & 1) === 0 ? p + 1 : p - 1;
        if (partner >= segStart && partner <= segEnd) {
          periodPartner[p] = partner;
        }
      }
      if (ctx.prohibitedBreakAfterMask[p] !== 0) {
        segStart = p + 1;
      }
    }
  }

  /**
   * Orders active candidate values of `varIdx` using least-constraining value (LCV) heuristics:
   * - Practicals prefer already-active batch slots (parallel batch packing) and balanced days.
   * - Lectures prefer singleton periods or pairing with an existing lecture in a 2-period slot,
   *   and days with fewer class lectures.
   */
  function getOrderedCandidates(varIdx: number): number[] {
    const indices = domainStore.getSortedActiveValIndices(varIdx);
    if (indices.length <= 1) return indices;

    const v = variables[varIdx];
    const cBase = v.classIdx * totalSlots;

    if (v.duration > 1) {
      const dayPracCount = new Int32Array(daysPerWeek);
      for (let d = 0; d < daysPerWeek; d++) {
        const dBase = cBase + d * periodsPerDay;
        let cnt = 0;
        for (let p = 0; p < periodsPerDay; p++) {
          if (occupancy.classBatchActiveCount[dBase + p] > 0) cnt++;
        }
        dayPracCount[d] = cnt;
      }

      const scores = new Int32Array(indices.length);
      for (let i = 0; i < indices.length; i++) {
        const dv = domainStore.getValue(varIdx, indices[i]);
        const unaligned = periodSegmentParity[dv.startPeriod] % v.duration === 0 ? 0 : 1;
        // Prefer slots where another batch of the same class already has a practical running
        const hasParallelBatch = occupancy.classBatchActiveCount[cBase + dv.startSlot] > 0 ? 0 : 1;
        const dayLoad = hasParallelBatch === 0 ? 0 : dayPracCount[dv.day];
        scores[i] = unaligned * 10000 + hasParallelBatch * 1000 + dayLoad * 10;
      }

      const order = indices.map((valIdx, pos) => ({ valIdx, score: scores[pos], pos }));
      order.sort((a, b) => (a.score !== b.score ? a.score - b.score : a.pos - b.pos));
      return order.map((o) => o.valIdx);
    }

    // Lecture (duration === 1)
    const dayLecCount = new Int32Array(daysPerWeek);
    for (let d = 0; d < daysPerWeek; d++) {
      const dBase = cBase + d * periodsPerDay;
      let cnt = 0;
      for (let p = 0; p < periodsPerDay; p++) {
        if (occupancy.classLectureOccupied[dBase + p] !== 0) cnt++;
      }
      dayLecCount[d] = cnt;
    }

    const order = indices.map((valIdx, pos) => {
      const dv = domainStore.getValue(varIdx, valIdx);
      let slotScore = 2; // 0 = singleton or pairs with existing lecture, 1 = other
      if (periodCanJoinPractical[dv.startPeriod] === 0) {
        slotScore = 0;
      } else {
        const partner = periodPartner[dv.startPeriod];
        if (partner >= 0) {
          const partnerSlot = dv.day * periodsPerDay + partner;
          if (occupancy.classLectureOccupied[cBase + partnerSlot] !== 0) {
            slotScore = 0;
          } else if (occupancy.classBatchActiveCount[cBase + partnerSlot] > 0) {
            slotScore = 3; // unlikely since batches shouldn't run beside lectures, but keep safe
          } else {
            slotScore = 1;
          }
        }
      }
      const score = slotScore * 1000 + dayLecCount[dv.day] * 10;
      return { valIdx, score, pos };
    });

    order.sort((a, b) => (a.score !== b.score ? a.score - b.score : a.pos - b.pos));
    return order.map((o) => o.valIdx);
  }

  /**
   * Minimum Remaining Values (MRV) variable selection with deterministic
   * degree & duration tie-breaking.
   */
  function selectMRVVariable(): number {
    let bestIdx = -1;
    let bestDomainSize = Infinity;
    let bestDuration = -1;
    let bestDegree = -1;

    for (let i = 0; i < numVars; i++) {
      if (assignedValIdx[i] !== -1) continue;
      const size = domainStore.getActiveCount(i);
      if (size === 0) {
        return i;
      }
      const v = variables[i];
      if (
        size < bestDomainSize ||
        (size === bestDomainSize &&
          (v.duration > bestDuration ||
            (v.duration === bestDuration && varDegree[i] > bestDegree)))
      ) {
        bestIdx = i;
        bestDomainSize = size;
        bestDuration = v.duration;
        bestDegree = varDegree[i];
        if (size === 1 && v.isFixed) break;
      }
    }
    return bestIdx;
  }

  const relTeacherMask = new Uint8Array(ctx.teachers.length);
  const relRoomMask = new Uint8Array(ctx.rooms.length);
  const relClassMask = new Uint8Array(ctx.classes.length);
  const relBatchMask = new Uint8Array(ctx.batches.length);
  const relSubjectKeyMask = new Uint8Array(ctx.numSubjectKeys);
  const relSlotMask = new Uint8Array(totalSlots);

  /**
   * Builds a logically sound canonical cache key projected onto ONLY the
   * resources, slots, subject-day counters, and sibling bounds that can
   * possibly affect the remaining unassigned variables `U`.
   */
  function computeFailureStateKey(): string {
    relTeacherMask.fill(0);
    relRoomMask.fill(0);
    relClassMask.fill(0);
    relBatchMask.fill(0);
    relSubjectKeyMask.fill(0);
    relSlotMask.fill(0);

    const unassignedParts: string[] = [];
    const siblingBounds: string[] = [];
    const teacherLoadParts: string[] = [];

    for (let i = 0; i < numVars; i++) {
      if (assignedValIdx[i] !== -1) continue;
      unassignedParts.push(i.toString(36));

      const v = variables[i];
      relClassMask[v.classIdx] = 1;
      if (v.batchIdx >= 0) relBatchMask[v.batchIdx] = 1;
      relSubjectKeyMask[v.subjectKeyIdx] = 1;

      for (const tIdx of v.allowedTeacherIndices) relTeacherMask[tIdx] = 1;
      for (const rIdx of v.allowedRoomIndices) relRoomMask[rIdx] = 1;

      const activeCount = domainStore.getActiveCount(i);
      for (let pos = 0; pos < activeCount; pos++) {
        const dv = domainStore.getActiveValAt(i, pos);
        for (let off = 0; off < dv.duration; off++) {
          relSlotMask[dv.startSlot + off] = 1;
        }
      }

      if (!v.isFixed && v.siblingIndices.length > 1) {
        let hasAssignedSibling = false;
        let minBound = -1;
        let maxBound = Infinity;
        for (const sibIdx of v.siblingIndices) {
          const sibValIdx = assignedValIdx[sibIdx];
          if (sibValIdx !== -1) {
            hasAssignedSibling = true;
            const sibSlot = domainStore.getValue(sibIdx, sibValIdx).startSlot;
            if (sibIdx < i && sibSlot > minBound) minBound = sibSlot;
            if (sibIdx > i && sibSlot < maxBound) maxBound = sibSlot;
          }
        }
        if (hasAssignedSibling) {
          siblingBounds.push(`${i.toString(36)}:${minBound}:${maxBound === Infinity ? '' : maxBound}`);
        }
      }
    }

    const tParts: string[] = [];
    for (let t = 0; t < ctx.teachers.length; t++) {
      if (relTeacherMask[t] === 0) continue;
      if (ctx.teachers[t].maxWeeklyPeriods !== undefined && occupancy.teacherWeeklyAssigned[t] > 0) {
        teacherLoadParts.push(`${t.toString(36)}:${occupancy.teacherWeeklyAssigned[t]}`);
      }
      const base = t * totalSlots;
      for (let s = 0; s < totalSlots; s++) {
        if (relSlotMask[s] !== 0 && occupancy.teacherOccupied[base + s] !== 0) {
          tParts.push((base + s).toString(36));
        }
      }
    }

    const rParts: string[] = [];
    for (let r = 0; r < ctx.rooms.length; r++) {
      if (relRoomMask[r] === 0) continue;
      const base = r * totalSlots;
      for (let s = 0; s < totalSlots; s++) {
        if (relSlotMask[s] !== 0 && occupancy.roomOccupied[base + s] !== 0) {
          rParts.push((base + s).toString(36));
        }
      }
    }

    const cParts: string[] = [];
    for (let c = 0; c < ctx.classes.length; c++) {
      if (relClassMask[c] === 0) continue;
      const base = c * totalSlots;
      for (let s = 0; s < totalSlots; s++) {
        if (relSlotMask[s] === 0) continue;
        const lec = occupancy.classLectureOccupied[base + s];
        const bat = occupancy.classBatchActiveCount[base + s] > 0 ? 1 : 0;
        if (lec !== 0 || bat !== 0) {
          cParts.push(`${(base + s).toString(36)}:${lec}${bat}`);
        }
      }
    }

    const bParts: string[] = [];
    for (let b = 0; b < ctx.batches.length; b++) {
      if (relBatchMask[b] === 0) continue;
      const base = b * totalSlots;
      for (let s = 0; s < totalSlots; s++) {
        if (relSlotMask[s] !== 0 && occupancy.batchOccupied[base + s] !== 0) {
          bParts.push((base + s).toString(36));
        }
      }
    }

    const sdParts: string[] = [];
    for (let sk = 0; sk < ctx.numSubjectKeys; sk++) {
      if (relSubjectKeyMask[sk] === 0) continue;
      const base = sk * daysPerWeek;
      for (let d = 0; d < daysPerWeek; d++) {
        const cnt = occupancy.subjectDayCount[base + d];
        if (cnt !== 0) {
          sdParts.push(`${(base + d).toString(36)}:${cnt}`);
        }
      }
    }

    return [
      unassignedParts.join(','),
      tParts.join(','),
      teacherLoadParts.join(','),
      rParts.join(','),
      cParts.join(','),
      bParts.join(','),
      sdParts.join(','),
      siblingBounds.join(','),
    ].join('#');
  }

  function reportProgress(force = false): void {
    if (!options.onProgress) return;
    const now = performance.now();
    if (!force && now - lastProgressReport < progressIntervalMs) return;
    lastProgressReport = now;
    options.onProgress({
      nodesExplored,
      backtracks,
      assignedCount,
      totalVariables: numVars,
      cacheHits,
      elapsedMs: Math.round((now - startTime) * 100) / 100,
    });
  }

  function buildStats(): SolverStats {
    return {
      nodesExplored,
      backtracks,
      forwardPrunings,
      undoOperations: trail.undoCount,
      cacheHits,
      cacheWrites,
      elapsedMs: Math.round((performance.now() - startTime) * 100) / 100,
      variableCount: numVars,
      assignedCount,
      averageInitialDomainSize: avgDomain,
    };
  }

  function finalizeSuccess(): SolverResult {
    const assignments: ScheduledAssignment[] = [];
    for (let i = 0; i < numVars; i++) {
      const valIdx = assignedValIdx[i];
      if (valIdx === -1) {
        return {
          status: 'ERROR',
          assignments: [],
          diagnostics: [
            {
              code: 'INCOMPLETE_INTERNAL_SOLUTION',
              severity: 'ERROR',
              message: `Internal safeguard triggered: variable "${variables[i].id}" remained unassigned.`,
            },
          ],
          stats: buildStats(),
        };
      }
      const v = variables[i];
      const val = domainStore.getValue(i, valIdx);
      assignments.push({
        variableId: v.id,
        semesterId: v.semesterId,
        departmentId: v.departmentId,
        classId: v.classId,
        batchId: v.batchId,
        subjectId: v.subjectId,
        teacherId: val.teacherId,
        roomId: val.roomId,
        kind: v.kind,
        day: val.day,
        startPeriod: val.startPeriod,
        duration: val.duration,
        isFixed: v.isFixed,
      });
    }

    const verificationErrors = verifySolution(ctx, assignments, options);
    if (verificationErrors.length > 0) {
      return {
        status: 'ERROR',
        assignments: [],
        diagnostics: verificationErrors,
        stats: buildStats(),
      };
    }

    reportProgress(true);
    return {
      status: 'FEASIBLE',
      assignments,
      diagnostics: preCheckDiagnostics,
      stats: buildStats(),
    };
  }

  function prepareInitialState(): SolverResult | SearchFrame[] {
    // 1. Place all fixed activities first and run Forward Checking
    for (let i = 0; i < numVars; i++) {
      const v = variables[i];
      if (!v.isFixed) continue;
      if (domainStore.getActiveCount(i) !== 1) {
        return {
          status: 'INFEASIBLE',
          assignments: [],
          diagnostics: [
            ...preCheckDiagnostics,
            {
              code: 'FIXED_DOMAIN_INVALID',
              severity: 'ERROR',
              message: `Fixed activity "${v.fixedActivityId}" has no valid domain assignment.`,
              entityId: v.fixedActivityId,
            },
          ],
          stats: buildStats(),
        };
      }

      const val = domainStore.getValue(i, 0);
      const teacherMax = ctx.teachers[val.teacherIdx].maxWeeklyPeriods;
      if (
        !occupancy.canPlace({
          teacherIdx: val.teacherIdx,
          roomIdx: val.roomIdx,
          classIdx: v.classIdx,
          batchIdx: v.batchIdx,
          subjectKeyIdx: v.subjectKeyIdx,
          day: val.day,
          startSlot: val.startSlot,
          duration: val.duration,
          maxSameDayCount: ctx.subjectKeyMaxSameDay[v.subjectKeyIdx],
          teacherMaxWeeklyPeriods: teacherMax,
        })
      ) {
        return {
          status: 'INFEASIBLE',
          assignments: [],
          diagnostics: [
            ...preCheckDiagnostics,
            {
              code: 'FIXED_ACTIVITY_PLACEMENT_CONFLICT',
              severity: 'ERROR',
              message: `Fixed activity "${v.fixedActivityId}" conflicts with another fixed activity or exceeds constraints.`,
              entityId: v.fixedActivityId,
            },
          ],
          stats: buildStats(),
        };
      }

      placeAssignment(i, 0);
      nodesExplored++;
      if (!forwardCheck(i, 0)) {
        return {
          status: 'INFEASIBLE',
          assignments: [],
          diagnostics: [
            ...preCheckDiagnostics,
            {
              code: 'FIXED_ACTIVITY_FORWARD_CHECK_WIPEOUT',
              severity: 'ERROR',
              message: `Fixed activity "${v.fixedActivityId}" eliminates all valid slots for another required activity.`,
              entityId: v.fixedActivityId,
            },
          ],
          stats: buildStats(),
        };
      }
    }

    if (assignedCount === numVars) {
      return finalizeSuccess();
    }

    const firstVar = selectMRVVariable();
    if (firstVar === -1 || domainStore.getActiveCount(firstVar) === 0) {
      return {
        status: 'INFEASIBLE',
        assignments: [],
        diagnostics: [
          ...preCheckDiagnostics,
          {
            code: 'ROOT_DOMAIN_WIPEOUT',
            severity: 'ERROR',
            message: 'No feasible assignment exists under the current hard constraints.',
          },
        ],
        stats: buildStats(),
      };
    }

    const rootFrame: SearchFrame = {
      varIdx: firstVar,
      candidateValIndices: getOrderedCandidates(firstVar),
      nextCandidatePtr: 0,
      trailCheckpoint: trail.checkpoint(),
      stateKey: enableFailureCaching ? computeFailureStateKey() : null,
      hasActivePlacement: false,
      failedTeacherRoomCombos: new Map(),
    };

    return [rootFrame];
  }

  const roomAllowBitSets = variables.map((v) => new Set(v.allowedRoomIndices));
  const teacherAllowBitSets = variables.map((v) => new Set(v.allowedTeacherIndices));

  function areRoomsEquivalentForRemaining(r1: number, r2: number, currentVarIdx: number): boolean {
    if (r1 === r2) return true;
    const base1 = r1 * totalSlots;
    const base2 = r2 * totalSlots;
    for (let s = 0; s < totalSlots; s++) {
      if (
        occupancy.roomOccupied[base1 + s] !== occupancy.roomOccupied[base2 + s] ||
        ctx.roomUnavailableMask[base1 + s] !== ctx.roomUnavailableMask[base2 + s]
      ) {
        return false;
      }
    }
    for (let i = 0; i < numVars; i++) {
      if (i === currentVarIdx || assignedValIdx[i] !== -1) continue;
      if (roomAllowBitSets[i].has(r1) !== roomAllowBitSets[i].has(r2)) {
        return false;
      }
    }
    return true;
  }

  function areTeachersEquivalentForRemaining(t1: number, t2: number, currentVarIdx: number): boolean {
    if (t1 === t2) return true;
    if (
      ctx.teachers[t1].maxWeeklyPeriods !== ctx.teachers[t2].maxWeeklyPeriods ||
      occupancy.teacherWeeklyAssigned[t1] !== occupancy.teacherWeeklyAssigned[t2]
    ) {
      return false;
    }
    const base1 = t1 * totalSlots;
    const base2 = t2 * totalSlots;
    for (let s = 0; s < totalSlots; s++) {
      if (
        occupancy.teacherOccupied[base1 + s] !== occupancy.teacherOccupied[base2 + s] ||
        ctx.teacherUnavailableMask[base1 + s] !== ctx.teacherUnavailableMask[base2 + s]
      ) {
        return false;
      }
    }
    for (let i = 0; i < numVars; i++) {
      if (i === currentVarIdx || assignedValIdx[i] !== -1) continue;
      if (teacherAllowBitSets[i].has(t1) !== teacherAllowBitSets[i].has(t2)) {
        return false;
      }
    }
    return true;
  }

  function recordFailedCombo(frame: SearchFrame, val: DomainValue): void {
    const key = String(val.startSlot);
    let list = frame.failedTeacherRoomCombos.get(key);
    if (!list) {
      list = [];
      frame.failedTeacherRoomCombos.set(key, list);
    }
    list.push({ teacherIdx: val.teacherIdx, roomIdx: val.roomIdx });
  }

  function isEquivalentToFailedCombo(frame: SearchFrame, val: DomainValue): boolean {
    const list = frame.failedTeacherRoomCombos.get(String(val.startSlot));
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      const prev = list[i];
      if (
        areTeachersEquivalentForRemaining(prev.teacherIdx, val.teacherIdx, frame.varIdx) &&
        areRoomsEquivalentForRemaining(prev.roomIdx, val.roomIdx, frame.varIdx)
      ) {
        return true;
      }
    }
    return false;
  }

  type LoopAbortReason = 'SOLVED' | 'INFEASIBLE' | 'TIMEOUT' | 'CANCELLED';

  function stepFrame(stack: SearchFrame[]): LoopAbortReason | null {
    const frame = stack[stack.length - 1];

    if (frame.hasActivePlacement) {
      trail.rollbackTo(frame.trailCheckpoint, trailHandlers);
      frame.hasActivePlacement = false;
      const prevValIdx = frame.candidateValIndices[frame.nextCandidatePtr - 1];
      recordFailedCombo(frame, domainStore.getValue(frame.varIdx, prevValIdx));
    }

    if (frame.nextCandidatePtr >= frame.candidateValIndices.length) {
      // Exhausted all candidates without aborting => proven failed state
      if (
        enableFailureCaching &&
        frame.stateKey !== null &&
        failureCache.size < MAX_FAILURE_CACHE_ENTRIES
      ) {
        failureCache.add(frame.stateKey);
        cacheWrites++;
      }
      stack.pop();
      if (stack.length > 0) {
        backtracks++;
      } else {
        return 'INFEASIBLE';
      }
      return null;
    }

    const valIdx = frame.candidateValIndices[frame.nextCandidatePtr++];
    const v = variables[frame.varIdx];
    const val: DomainValue = domainStore.getValue(frame.varIdx, valIdx);

    if (isEquivalentToFailedCombo(frame, val)) {
      return null;
    }

    nodesExplored++;

    const teacherMax = ctx.teachers[val.teacherIdx].maxWeeklyPeriods;

    if (
      !occupancy.canPlace({
        teacherIdx: val.teacherIdx,
        roomIdx: val.roomIdx,
        classIdx: v.classIdx,
        batchIdx: v.batchIdx,
        subjectKeyIdx: v.subjectKeyIdx,
        day: val.day,
        startSlot: val.startSlot,
        duration: val.duration,
        maxSameDayCount: ctx.subjectKeyMaxSameDay[v.subjectKeyIdx],
        teacherMaxWeeklyPeriods: teacherMax,
      })
    ) {
      recordFailedCombo(frame, val);
      backtracks++;
      return null;
    }

    frame.trailCheckpoint = trail.checkpoint();
    placeAssignment(frame.varIdx, valIdx);

    if (!forwardCheck(frame.varIdx, valIdx)) {
      trail.rollbackTo(frame.trailCheckpoint, trailHandlers);
      recordFailedCombo(frame, val);
      backtracks++;
      return null;
    }

    if (assignedCount === numVars) {
      return 'SOLVED';
    }

    const nextVar = selectMRVVariable();
    if (nextVar === -1 || domainStore.getActiveCount(nextVar) === 0) {
      trail.rollbackTo(frame.trailCheckpoint, trailHandlers);
      recordFailedCombo(frame, val);
      backtracks++;
      return null;
    }

    const nextKey = enableFailureCaching ? computeFailureStateKey() : null;
    if (nextKey !== null && failureCache.has(nextKey)) {
      cacheHits++;
      trail.rollbackTo(frame.trailCheckpoint, trailHandlers);
      recordFailedCombo(frame, val);
      backtracks++;
      return null;
    }

    frame.hasActivePlacement = true;
    stack.push({
      varIdx: nextVar,
      candidateValIndices: getOrderedCandidates(nextVar),
      nextCandidatePtr: 0,
      trailCheckpoint: trail.checkpoint(),
      stateKey: nextKey,
      hasActivePlacement: false,
      failedTeacherRoomCombos: new Map(),
    });

    return null;
  }

  function checkAbort(): 'CANCELLED' | 'TIMEOUT' | null {
    if (options.signal?.aborted) return 'CANCELLED';
    if (maxNodes !== undefined && nodesExplored >= maxNodes) return 'TIMEOUT';
    if ((nodesExplored & 63) === 0 || nodesExplored === 0) {
      if (performance.now() - startTime >= timeLimitMs) return 'TIMEOUT';
    }
    return null;
  }

  function buildAbortResult(reason: LoopAbortReason): SolverResult {
    if (reason === 'SOLVED') {
      return finalizeSuccess();
    }
    reportProgress(true);
    if (reason === 'CANCELLED') {
      return {
        status: 'CANCELLED',
        assignments: [],
        diagnostics: [
          ...preCheckDiagnostics,
          { code: 'CANCELLED', severity: 'INFO', message: 'Timetable generation was cancelled.' },
        ],
        stats: buildStats(),
      };
    }
    if (reason === 'TIMEOUT') {
      return {
        status: 'TIMEOUT',
        assignments: [],
        diagnostics: [
          ...preCheckDiagnostics,
          {
            code: 'TIMEOUT',
            severity: 'WARNING',
            message: `Solver exceeded limit (${timeLimitMs} ms / ${nodesExplored} nodes) before finding a complete timetable.`,
          },
        ],
        stats: buildStats(),
      };
    }
    return {
      status: 'INFEASIBLE',
      assignments: [],
      diagnostics: [
        ...preCheckDiagnostics,
        {
          code: 'EXHAUSTIVE_INFEASIBLE',
          severity: 'ERROR',
          message: 'Exhaustive CSP search proved no conflict-free timetable satisfies all hard constraints.',
        },
      ],
      stats: buildStats(),
    };
  }

  return {
    runSync(): SolverResult {
      try {
        const init = prepareInitialState();
        if (!Array.isArray(init)) return init;
        const stack = init;

        while (stack.length > 0) {
          const abort = checkAbort();
          if (abort) return buildAbortResult(abort);
          if ((nodesExplored & 127) === 0) reportProgress(false);

          const outcome = stepFrame(stack);
          if (outcome !== null) {
            return buildAbortResult(outcome);
          }
        }
        return buildAbortResult('INFEASIBLE');
      } catch (err) {
        return {
          status: 'ERROR',
          assignments: [],
          diagnostics: [
            {
              code: 'SOLVER_RUNTIME_ERROR',
              severity: 'ERROR',
              message: err instanceof Error ? err.message : 'Unexpected solver runtime failure.',
            },
          ],
          stats: buildStats(),
        };
      }
    },

    async runAsync(): Promise<SolverResult> {
      try {
        const init = prepareInitialState();
        if (!Array.isArray(init)) return init;
        const stack = init;

        while (stack.length > 0) {
          const abort = checkAbort();
          if (abort) return buildAbortResult(abort);
          if ((nodesExplored & 127) === 0) reportProgress(false);

          const outcome = stepFrame(stack);
          if (outcome !== null) {
            return buildAbortResult(outcome);
          }
          if (nodesExplored > 0 && nodesExplored % ASYNC_YIELD_EVERY_NODES === 0) {
            await new Promise<void>((resolve) => setImmediate(resolve));
            const postYieldAbort = checkAbort();
            if (postYieldAbort) return buildAbortResult(postYieldAbort);
          }
        }
        return buildAbortResult('INFEASIBLE');
      } catch (err) {
        return {
          status: 'ERROR',
          assignments: [],
          diagnostics: [
            {
              code: 'SOLVER_RUNTIME_ERROR',
              severity: 'ERROR',
              message: err instanceof Error ? err.message : 'Unexpected solver runtime failure.',
            },
          ],
          stats: buildStats(),
        };
      }
    },
  };
}

function buildConflictNeighbors(ctx: IndexedProblemContext): Int32Array[] {
  const { variables } = ctx;
  const n = variables.length;
  const teacherSets = variables.map((v) => new Set(v.allowedTeacherIndices));
  const roomSets = variables.map((v) => new Set(v.allowedRoomIndices));

  const neighborLists: number[][] = Array.from({ length: n }, () => []);

  for (let i = 0; i < n; i++) {
    const vi = variables[i];
    for (let j = i + 1; j < n; j++) {
      const vj = variables[j];
      let related = false;

      if (vi.subjectKeyIdx === vj.subjectKeyIdx) {
        related = true;
      } else if (vi.classIdx === vj.classIdx && (vi.batchIdx < 0 || vj.batchIdx < 0 || vi.batchIdx === vj.batchIdx)) {
        related = true;
      } else {
        for (const t of vi.allowedTeacherIndices) {
          if (teacherSets[j].has(t)) {
            related = true;
            break;
          }
        }
        if (!related) {
          for (const r of vi.allowedRoomIndices) {
            if (roomSets[j].has(r)) {
              related = true;
              break;
            }
          }
        }
      }

      if (related) {
        neighborLists[i].push(j);
        neighborLists[j].push(i);
      }
    }
  }

  return neighborLists.map((list) => Int32Array.from(list));
}

function computeAvgDomainSize(domains: DomainValue[][]): number {
  if (domains.length === 0) return 0;
  let sum = 0;
  for (const d of domains) sum += d.length;
  return Math.round((sum / domains.length) * 100) / 100;
}
