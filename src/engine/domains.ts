import { TrailOpKind, UndoTrail } from './trail.ts';
import type { DomainValue } from './types.ts';

/**
 * Reversible sparse-set domain storage for CSP variables.
 * Supports O(1) value pruning during Forward Checking and O(1) exact rollback via UndoTrail.
 */
export class DomainStore {
  public readonly allValues: DomainValue[][];
  public readonly activeCount: Int32Array;
  private readonly domainIndices: Int32Array[];
  private readonly posInDomain: Int32Array[];

  constructor(allValues: DomainValue[][]) {
    this.allValues = allValues;
    const n = allValues.length;
    this.activeCount = new Int32Array(n);
    this.domainIndices = new Array(n);
    this.posInDomain = new Array(n);

    for (let v = 0; v < n; v++) {
      const len = allValues[v].length;
      this.activeCount[v] = len;
      const indices = new Int32Array(len);
      const pos = new Int32Array(len);
      for (let i = 0; i < len; i++) {
        indices[i] = i;
        pos[i] = i;
      }
      this.domainIndices[v] = indices;
      this.posInDomain[v] = pos;
    }
  }

  public getActiveCount(varIdx: number): number {
    return this.activeCount[varIdx];
  }

  /**
   * Returns active DomainValue indices sorted deterministically by valIndex
   * so branching order is completely reproducible regardless of prior pruning.
   */
  public getSortedActiveValIndices(varIdx: number): number[] {
    const count = this.activeCount[varIdx];
    const indices = this.domainIndices[varIdx];
    const result = new Array<number>(count);
    for (let i = 0; i < count; i++) {
      result[i] = indices[i];
    }
    result.sort((a, b) => a - b);
    return result;
  }

  public getActiveValAt(varIdx: number, pos: number): DomainValue {
    const valIdx = this.domainIndices[varIdx][pos];
    return this.allValues[varIdx][valIdx];
  }

  public getValue(varIdx: number, valIdx: number): DomainValue {
    return this.allValues[varIdx][valIdx];
  }

  public pruneValue(varIdx: number, valIdx: number, trail: UndoTrail): boolean {
    const pos = this.posInDomain[varIdx][valIdx];
    const count = this.activeCount[varIdx];
    if (pos >= count) {
      return false; // already pruned
    }

    const lastPos = count - 1;
    if (pos !== lastPos) {
      const indices = this.domainIndices[varIdx];
      const positions = this.posInDomain[varIdx];
      const lastValIdx = indices[lastPos];
      indices[pos] = lastValIdx;
      indices[lastPos] = valIdx;
      positions[lastValIdx] = pos;
      positions[valIdx] = lastPos;
    }

    this.activeCount[varIdx] = lastPos;
    trail.push(TrailOpKind.PRUNE_DOMAIN, varIdx);
    return true;
  }

  public restoreOne(varIdx: number): void {
    this.activeCount[varIdx]++;
  }
}
