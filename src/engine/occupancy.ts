import { TrailOpKind, UndoTrail } from './trail.ts';

/**
 * O(1) resource occupancy tracker backed by flat Uint8Arrays.
 * Tracks teachers, rooms/labs, full-division lectures, practical batches,
 * active batch counts per class/slot (to forbid lecture-vs-batch overlap),
 * and per-(class, batch, subject, kind, day) session counts.
 */
export class OccupancyTracker {
  public readonly totalSlots: number;
  public readonly daysPerWeek: number;
  public readonly periodsPerDay: number;

  public readonly teacherOccupied: Uint8Array;
  public readonly roomOccupied: Uint8Array;
  public readonly classLectureOccupied: Uint8Array;
  public readonly batchOccupied: Uint8Array;
  public readonly classBatchActiveCount: Uint8Array;
  public readonly subjectDayCount: Uint8Array;
  public readonly teacherWeeklyAssigned: Uint16Array;

  constructor(params: {
    numTeachers: number;
    numRooms: number;
    numClasses: number;
    numBatches: number;
    numSubjectKeys: number;
    daysPerWeek: number;
    periodsPerDay: number;
  }) {
    this.daysPerWeek = params.daysPerWeek;
    this.periodsPerDay = params.periodsPerDay;
    this.totalSlots = params.daysPerWeek * params.periodsPerDay;

    this.teacherOccupied = new Uint8Array(params.numTeachers * this.totalSlots);
    this.roomOccupied = new Uint8Array(params.numRooms * this.totalSlots);
    this.classLectureOccupied = new Uint8Array(params.numClasses * this.totalSlots);
    this.batchOccupied = new Uint8Array(params.numBatches * this.totalSlots);
    this.classBatchActiveCount = new Uint8Array(params.numClasses * this.totalSlots);
    this.subjectDayCount = new Uint8Array(params.numSubjectKeys * params.daysPerWeek);
    this.teacherWeeklyAssigned = new Uint16Array(params.numTeachers);
  }

  public canPlace(params: {
    teacherIdx: number;
    roomIdx: number;
    classIdx: number;
    batchIdx: number; // -1 for full-division lecture
    subjectKeyIdx: number;
    day: number;
    startSlot: number;
    duration: number;
    maxSameDayCount: number;
    teacherMaxWeeklyPeriods?: number;
  }): boolean {
    const {
      teacherIdx,
      roomIdx,
      classIdx,
      batchIdx,
      subjectKeyIdx,
      day,
      startSlot,
      duration,
      maxSameDayCount,
      teacherMaxWeeklyPeriods,
    } = params;

    if (
      teacherMaxWeeklyPeriods !== undefined &&
      this.teacherWeeklyAssigned[teacherIdx] + duration > teacherMaxWeeklyPeriods
    ) {
      return false;
    }

    if (this.subjectDayCount[subjectKeyIdx * this.daysPerWeek + day] >= maxSameDayCount) {
      return false;
    }

    const tBase = teacherIdx * this.totalSlots + startSlot;
    const rBase = roomIdx * this.totalSlots + startSlot;
    const cBase = classIdx * this.totalSlots + startSlot;
    const bBase = batchIdx >= 0 ? batchIdx * this.totalSlots + startSlot : -1;

    for (let offset = 0; offset < duration; offset++) {
      if (this.teacherOccupied[tBase + offset] !== 0) return false;
      if (this.roomOccupied[rBase + offset] !== 0) return false;

      if (batchIdx < 0) {
        // Full-division lecture cannot overlap with another lecture OR any active batch of the class
        if (this.classLectureOccupied[cBase + offset] !== 0) return false;
        if (this.classBatchActiveCount[cBase + offset] !== 0) return false;
      } else {
        // Practical batch cannot overlap with itself OR a full-division lecture of its class
        if (this.batchOccupied[bBase + offset] !== 0) return false;
        if (this.classLectureOccupied[cBase + offset] !== 0) return false;
      }
    }

    return true;
  }

  public place(
    params: {
      teacherIdx: number;
      roomIdx: number;
      classIdx: number;
      batchIdx: number;
      subjectKeyIdx: number;
      day: number;
      startSlot: number;
      duration: number;
    },
    trail: UndoTrail,
  ): void {
    const {
      teacherIdx,
      roomIdx,
      classIdx,
      batchIdx,
      subjectKeyIdx,
      day,
      startSlot,
      duration,
    } = params;

    const tBase = teacherIdx * this.totalSlots + startSlot;
    const rBase = roomIdx * this.totalSlots + startSlot;
    const cBase = classIdx * this.totalSlots + startSlot;
    const bBase = batchIdx >= 0 ? batchIdx * this.totalSlots + startSlot : -1;

    for (let offset = 0; offset < duration; offset++) {
      const tFlat = tBase + offset;
      this.teacherOccupied[tFlat] = 1;
      trail.push(TrailOpKind.OCCUPY_TEACHER, tFlat);

      const rFlat = rBase + offset;
      this.roomOccupied[rFlat] = 1;
      trail.push(TrailOpKind.OCCUPY_ROOM, rFlat);

      const cFlat = cBase + offset;
      if (batchIdx < 0) {
        this.classLectureOccupied[cFlat] = 1;
        trail.push(TrailOpKind.OCCUPY_CLASS_LECTURE, cFlat);
      } else {
        const bFlat = bBase + offset;
        this.batchOccupied[bFlat] = 1;
        trail.push(TrailOpKind.OCCUPY_BATCH, bFlat);

        this.classBatchActiveCount[cFlat]++;
        trail.push(TrailOpKind.INC_CLASS_BATCH_COUNT, cFlat);
      }
    }

    const sdFlat = subjectKeyIdx * this.daysPerWeek + day;
    this.subjectDayCount[sdFlat]++;
    trail.push(TrailOpKind.INC_SUBJECT_DAY_COUNT, sdFlat);

    this.teacherWeeklyAssigned[teacherIdx] += duration;
  }

  public releaseTeacherSlot(flatSlotIdx: number, teacherIdxFromSlot: number): void {
    this.teacherOccupied[flatSlotIdx] = 0;
    this.teacherWeeklyAssigned[teacherIdxFromSlot]--;
  }

  /**
   * Produces a canonical, collision-free string signature of the current global
   * resource occupancy and per-(class,batch,subject,kind,day) state.
   * Used exclusively for logically sound failure caching.
   */
  public buildOccupancySignature(): string {
    // Encode set bit indices concisely in hex/base36 for compact, exact keys
    const parts: string[] = [];
    parts.push(encodeNonZeroBytes(this.teacherOccupied));
    parts.push(encodeNonZeroBytes(this.roomOccupied));
    parts.push(encodeNonZeroBytes(this.classLectureOccupied));
    parts.push(encodeNonZeroBytes(this.batchOccupied));
    parts.push(encodeNonZeroBytes(this.subjectDayCount));
    return parts.join('|');
  }
}

function encodeNonZeroBytes(arr: Uint8Array): string {
  const tokens: string[] = [];
  for (let i = 0; i < arr.length; i++) {
    const val = arr[i];
    if (val !== 0) {
      tokens.push(val === 1 ? i.toString(36) : `${i.toString(36)}:${val.toString(36)}`);
    }
  }
  return tokens.join(',');
}
