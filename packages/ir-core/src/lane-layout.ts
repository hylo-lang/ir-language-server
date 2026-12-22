// Places the lanes of a slice like a layered graph turned sideways. Kept in step with
// `Sources/IRCore/LaneLayout.swift`.

import type { IRValue } from './model.ts';
import type { Slice, SliceMember } from './slice.ts';

/** A member of a slice drawn in a lane, spanning lines `first...last`. */
export interface Lane {
  /** The member drawn. */
  member: SliceMember;
  /** The position of the lane, 0 being the closest to the code. */
  index: number;
  /** The first line of the lane. */
  first: number;
  /** The last line of the lane. */
  last: number;
}

/** A lane, with its position among those at the same distance. */
interface PlacedLane extends Lane {
  sublane: number;
}

/**
 * Returns the lanes of `slice` ordered from left to right by signed distance, and their number.
 *
 * The farthest values of the backward slice are leftmost and the farthest values of the forward
 * slice closest to the code. Values at the same distance whose spans do not overlap share a lane;
 * otherwise they are ordered by the lane of their neighbor toward the criterion, keeping subtrees
 * together. The farthest distances are dropped first to use at most `maxLanes` lanes, except that
 * the criterion's is always kept. Values occurring once have no lane.
 *
 * Performance: O(n · k · log(n)) where n is the number of values of the slice and k the number of
 * lanes before dropping any.
 */
export function laneLayout(slice: Slice, maxLanes: number): { lanes: Lane[]; count: number } {
  // The lanes at each signed distance.
  const levels = new Map<number, PlacedLane[]>();
  let reach = 0;
  for (const member of slice.members) {
    const { definition } = member.value;
    const lines = (definition ? [definition, ...member.uses] : member.uses).map((o) => o.line);
    if (lines.length < 2) continue;
    const first = lines.reduce((a, b) => Math.min(a, b));
    const last = lines.reduce((a, b) => Math.max(a, b));
    const level = levels.get(member.distance) ?? [];
    level.push({ member, index: 0, first, last, sublane: 0 });
    levels.set(member.distance, level);
    reach = Math.max(reach, Math.abs(member.distance));
  }

  // Fill distances outward from the criterion, so that each value's neighbor is placed first.
  const sublaneOf = new Map<IRValue, number>();
  const widths = new Map<number, number>();
  for (let i = 0; i <= 2 * reach; i++) {
    const d = i % 2 === 1 ? (i + 1) / 2 : 0 - i / 2;
    const level = levels.get(d) ?? [];
    const key = new Map(level.map((l) => [l, neighborSublane(slice, l.member, sublaneOf)]));
    level.sort((a, b) => key.get(a)! - key.get(b)! || a.first - b.first);
    const occupied: Lane[][] = [];
    for (const l of level) {
      let k = 0;
      while (occupied[k] && !insert(l, occupied[k]!)) k++;
      occupied[k] ??= [l];
      l.sublane = k;
      sublaneOf.set(l.member.value, k);
    }
    widths.set(d, occupied.length);
  }

  // Drop the farthest distances until the lanes fit.
  let from = [...levels.keys()].reduce((a, b) => Math.min(a, b), 0);
  let to = [...levels.keys()].reduce((a, b) => Math.max(a, b), 0);
  let count = [...widths.values()].reduce((a, b) => a + b, 0);
  while (count > maxLanes && from < to) {
    count -= widths.get(to > -from ? to-- : from++)!;
  }

  // Number positions from the left; in the backward slice, sublane 0 is next to the criterion.
  const lanes: Lane[] = [];
  let left = 0;
  for (let d = from; d <= to; d++) {
    const width = widths.get(d)!;
    for (const { member, first, last, sublane } of levels.get(d) ?? []) {
      const offset = d < 0 ? width - 1 - sublane : sublane;
      lanes.push({ member, index: count - 1 - left - offset, first, last });
    }
    left += width;
  }
  return { lanes, count };
}

/** Inserts `l` in `lanes`, which are disjoint and in line order, unless it overlaps one of them. */
function insert(l: Lane, lanes: Lane[]): boolean {
  // Find the number of lanes starting no later than the end of `l`.
  let low = 0;
  let high = lanes.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (lanes[middle]!.first <= l.last) low = middle + 1;
    else high = middle;
  }
  if (low > 0 && lanes[low - 1]!.last >= l.first) return false;
  lanes.splice(low, 0, l);
  return true;
}

/**
 * Returns the smallest sublane among the neighbors of `m` one edge closer to the criterion of
 * `slice`, according to `sublaneOf`, or 0 if none is placed.
 */
function neighborSublane(slice: Slice, m: SliceMember, sublaneOf: Map<IRValue, number>): number {
  const closer = m.distance - Math.sign(m.distance);
  const neighbors =
    m.distance > 0
      ? (m.value.definition?.instruction?.operands ?? [])
      : m.uses.flatMap((u) => u.instruction?.result ?? []);
  const placed = neighbors.flatMap((n) =>
    slice.distance.get(n) === closer ? (sublaneOf.get(n) ?? []) : []
  );
  return placed.reduce((a, b) => Math.min(a, b), placed[0] ?? 0);
}
