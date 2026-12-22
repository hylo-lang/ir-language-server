// Program slices over def-use edges. Kept in step with `Sources/IRCore/Slice.swift`.

import type { IRValue, Occurrence } from './model.ts';

/** A value of a slice. */
export interface SliceMember {
  /** The value. */
  value: IRValue;
  /**
   * The signed number of def-use edges between the slicing criterion and `value`: positive in the
   * forward slice, negative in the backward slice, 0 for the criterion.
   */
  distance: number;
  /** The uses of `value` along the slice's def-use edges. */
  uses: Occurrence[];
}

/**
 * The program slice of a value, its criterion: the values it transitively depends on (the backward
 * slice) and the values transitively depending on it (the forward slice).
 *
 * Only def-use edges are followed: a slice does not say what flows through memory.
 */
export class Slice {
  /** The value whose slice this is. */
  readonly criterion: IRValue;

  /** The signed distance of each value of the slice; see `SliceMember.distance`. */
  readonly distance: Map<IRValue, number> = new Map();

  /**
   * The signed distance of each line of the slice: the distance of the nearest use or definition it
   * contains, forward distances taking precedence, 0 for the criterion's definition.
   */
  readonly lineDistance: Map<number, number> = new Map();

  /** The values of the slice, the criterion first. */
  readonly members: SliceMember[];

  /** Creates the slice of `v`; performance: O(n) where n is the number of occurrences in its function. */
  constructor(v: IRValue) {
    this.criterion = v;
    for (const [w, d] of reach(v, (x) => x.definition?.instruction?.operands ?? [])) {
      // Not `-d`, which is a distinct negative zero for the criterion.
      this.distance.set(w, 0 - d);
      // Values come nearest first.
      const line = w.definition?.line;
      if (line !== undefined && !this.lineDistance.has(line)) this.lineDistance.set(line, 0 - d);
    }
    for (const [w, d] of reach(v, (x) => x.uses.flatMap((u) => u.instruction?.result ?? []))) {
      this.distance.set(w, d);
      for (const u of w.uses) {
        // A forward distance already set is no greater.
        if ((this.lineDistance.get(u.line) ?? 0) <= 0) this.lineDistance.set(u.line, d + 1);
      }
    }
    if (v.definition) this.lineDistance.set(v.definition.line, 0);

    this.members = [...this.distance].map(([value, distance]) => ({
      value,
      distance,
      // A value of the backward slice may have uses outside the slice.
      uses: distance >= 0 ? value.uses : value.uses.filter((u) => this.leadsToCriterion(u))
    }));
  }

  /** Returns `true` iff `u` is a use by a value of the backward slice or by the criterion. */
  private leadsToCriterion(u: Occurrence): boolean {
    const r = u.instruction?.result;
    return r !== undefined && (this.distance.get(r) ?? 1) <= 0;
  }
}

/**
 * Returns the values reached from `start` through `next`, `start` included, each with the smallest
 * number of steps reaching it, in order of steps.
 */
function reach(start: IRValue, next: (v: IRValue) => IRValue[]): Map<IRValue, number> {
  const steps = new Map([[start, 0]]);
  // A map iterates over the entries added meanwhile.
  for (const [v, d] of steps) {
    for (const w of next(v)) {
      if (!steps.has(w)) steps.set(w, d + 1);
    }
  }
  return steps;
}
