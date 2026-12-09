/**
 * Reversible undo trail for O(1) incremental state restoration during backtracking.
 * Stores flat typed arrays to minimize GC pressure inside tight CSP loops.
 */
export const TrailOpKind = {
  ASSIGN_VAR: 1,
  PRUNE_DOMAIN: 2,
  OCCUPY_TEACHER: 3,
  OCCUPY_ROOM: 4,
  OCCUPY_CLASS_LECTURE: 5,
  OCCUPY_BATCH: 6,
  INC_CLASS_BATCH_COUNT: 7,
  INC_SUBJECT_DAY_COUNT: 8,
} as const;

export type TrailOpKind = (typeof TrailOpKind)[keyof typeof TrailOpKind];

export class UndoTrail {
  private kinds: Int32Array;
  private arg1: Int32Array;
  private arg2: Int32Array;
  private length = 0;
  private capacity: number;
  public undoCount = 0;

  constructor(initialCapacity = 8192) {
    this.capacity = initialCapacity;
    this.kinds = new Int32Array(initialCapacity);
    this.arg1 = new Int32Array(initialCapacity);
    this.arg2 = new Int32Array(initialCapacity);
  }

  public checkpoint(): number {
    return this.length;
  }

  public push(kind: TrailOpKind, a1: number, a2 = 0): void {
    if (this.length >= this.capacity) {
      this.grow();
    }
    const idx = this.length++;
    this.kinds[idx] = kind;
    this.arg1[idx] = a1;
    this.arg2[idx] = a2;
  }

  public rollbackTo(
    checkpoint: number,
    handlers: {
      onUnassignVar: (varIdx: number) => void;
      onRestoreDomain: (varIdx: number) => void;
      onReleaseTeacher: (flatSlotIdx: number) => void;
      onReleaseRoom: (flatSlotIdx: number) => void;
      onReleaseClassLecture: (flatSlotIdx: number) => void;
      onReleaseBatch: (flatSlotIdx: number) => void;
      onDecClassBatchCount: (flatSlotIdx: number) => void;
      onDecSubjectDayCount: (flatDayIdx: number) => void;
    },
  ): void {
    while (this.length > checkpoint) {
      this.length--;
      this.undoCount++;
      const kind = this.kinds[this.length] as TrailOpKind;
      const a1 = this.arg1[this.length];
      switch (kind) {
        case TrailOpKind.ASSIGN_VAR:
          handlers.onUnassignVar(a1);
          break;
        case TrailOpKind.PRUNE_DOMAIN:
          handlers.onRestoreDomain(a1);
          break;
        case TrailOpKind.OCCUPY_TEACHER:
          handlers.onReleaseTeacher(a1);
          break;
        case TrailOpKind.OCCUPY_ROOM:
          handlers.onReleaseRoom(a1);
          break;
        case TrailOpKind.OCCUPY_CLASS_LECTURE:
          handlers.onReleaseClassLecture(a1);
          break;
        case TrailOpKind.OCCUPY_BATCH:
          handlers.onReleaseBatch(a1);
          break;
        case TrailOpKind.INC_CLASS_BATCH_COUNT:
          handlers.onDecClassBatchCount(a1);
          break;
        case TrailOpKind.INC_SUBJECT_DAY_COUNT:
          handlers.onDecSubjectDayCount(a1);
          break;
      }
    }
  }

  private grow(): void {
    const nextCap = this.capacity * 2;
    const nextKinds = new Int32Array(nextCap);
    const nextArg1 = new Int32Array(nextCap);
    const nextArg2 = new Int32Array(nextCap);
    nextKinds.set(this.kinds);
    nextArg1.set(this.arg1);
    nextArg2.set(this.arg2);
    this.kinds = nextKinds;
    this.arg1 = nextArg1;
    this.arg2 = nextArg2;
    this.capacity = nextCap;
  }
}
