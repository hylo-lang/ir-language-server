// What viewers draw for a slice, whatever they draw it with. The Swift core has no counterpart: the
// language server leaves drawing to its clients.

import { laneLayout } from './lane-layout.ts';
import type { Occurrence } from './model.ts';
import type { Slice } from './slice.ts';

/** What a lane draws on one line. */
export interface LaneMark {
  /** The position of the lane, 0 being the closest to the code. */
  index: number;
  /** The signed distance of the lane's value from the criterion. */
  distance: number;
  /** `true` iff the lane continues to the line above. */
  up: boolean;
  /** `true` iff the lane continues to the line below. */
  down: boolean;
  /** What the line does with the lane's value, if anything. */
  event: 'definition' | 'use' | undefined;
}

/** What viewers draw for a slice. */
export interface SliceView {
  /** The marks of the lanes on each line having any, by line. */
  marks: Map<number, LaneMark[]>;
  /** The number of positions that the lanes occupy. */
  laneCount: number;
  /** The signed distance of each name to emphasize. */
  names: Map<Occurrence, number>;
}

/** Returns what to draw for `slice`, whose lanes are laid out in a column made by `laneGeometry`. */
export function sliceView(slice: Slice): SliceView {
  const names = new Map<Occurrence, number>();
  for (const { value, distance, uses } of slice.members) {
    const shown = distance === 0 ? value.occurrences : uses;
    for (const o of shown) names.set(o, distance);
    if (value.definition) names.set(value.definition, distance);
  }

  const { lanes, count } = laneLayout(slice, Math.floor(lanesWidth / minLaneSpacing));
  const marks = new Map<number, LaneMark[]>();
  for (const { member, index, first, last } of lanes) {
    const events = new Map<number, LaneMark['event']>(member.uses.map((u) => [u.line, 'use']));
    if (member.value.definition) events.set(member.value.definition.line, 'definition');
    for (let l = first; l <= last; l++) {
      const m: LaneMark = {
        index,
        distance: member.distance,
        up: l > first,
        down: l < last,
        event: events.get(l)
      };
      const row = marks.get(l);
      if (row === undefined) marks.set(l, [m]);
      else row.push(m);
    }
  }
  return { marks, laneCount: count, names };
}

/** The spacing between lanes when there is room. */
const laneSpacing = 8;

/** The smallest spacing between lanes. */
const minLaneSpacing = 4;

/** The width of the lanes, whatever their number. */
const lanesWidth = 80;

/** The space between the closest lane and the code. */
const stubLength = 14;

/** The width of the lane column, which is constant so that showing a slice does not move the code. */
export const columnWidth: number = lanesWidth + stubLength;

/** The geometry of the lane column on one line. */
export interface LaneGeometry {
  /** The distance between two lanes. */
  spacing: number;
  /** The height of the line. */
  lineHeight: number;
}

/** Returns the geometry of a column of `laneCount` lanes on lines as high as `lineHeight`. */
export function laneGeometry(laneCount: number, lineHeight: number): LaneGeometry {
  return { spacing: Math.min(laneSpacing, lanesWidth / Math.max(1, laneCount)), lineHeight };
}

/**
 * Returns an SVG image drawing `marks` on one line of a lane column, in the colors that `color`
 * gives to signed distances, with an arrowhead of the color of `distance`, the line's, if the line
 * uses the value of a lane.
 *
 * A definition is a dot on its lane. A use joins its lane to the code, and the lanes it crosses are
 * broken around it.
 */
export function laneSVG(
  marks: readonly LaneMark[],
  distance: number,
  { spacing, lineHeight: h }: LaneGeometry,
  color: (distance: number) => string
): string {
  const mid = h / 2;
  const x = (index: number) => columnWidth - stubLength - (index + 0.5) * spacing;
  const radius = Math.min(4, spacing / 2);
  const gap = 3;
  const tip = columnWidth - 1;

  const uses = marks.filter((m) => m.event === 'use');
  const outermostUse = Math.max(-1, ...uses.map((m) => m.index));
  const parts: string[] = [];
  const stroke = (d: string, m: LaneMark) =>
    parts.push(
      `<path d="${d}" stroke="${color(m.distance)}" stroke-width="${m.distance === 0 ? 2.2 : 1.5}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
    );

  for (const m of marks) {
    const lx = x(m.index);
    if (m.event === 'use') {
      const end = tip - 6;
      if (m.up && m.down) {
        stroke(`M${lx} 0V${h}M${lx} ${mid}H${end}`, m);
      } else if (m.up) {
        stroke(`M${lx} 0V${mid - radius}Q${lx} ${mid} ${lx + radius} ${mid}H${end}`, m);
      } else if (m.down) {
        stroke(`M${end} ${mid}H${lx + radius}Q${lx} ${mid} ${lx} ${mid + radius}V${h}`, m);
      } else {
        stroke(`M${lx} ${mid}H${end}`, m);
      }
    } else if (m.index < outermostUse && m.up && m.down) {
      stroke(`M${lx} 0V${mid - gap}M${lx} ${mid + gap}V${h}`, m);
    } else if (m.up || m.down) {
      stroke(`M${lx} ${m.up ? 0 : mid}V${m.down ? h : mid}`, m);
    }
  }
  if (uses.length > 0) {
    parts.push(
      `<path d="M${tip} ${mid}L${tip - 6} ${mid - 3.2}L${tip - 4.3} ${mid}L${tip - 6} ${mid + 3.2}Z" fill="${color(distance)}"/>`
    );
  }
  for (const m of marks) {
    if (m.event === 'definition') {
      parts.push(`<circle cx="${x(m.index)}" cy="${mid}" r="3.1" fill="${color(m.distance)}"/>`);
    }
  }
  return image(parts.join(''), h);
}

/**
 * Returns an SVG image writing `text`, which has no characters special to XML, in `color` on a line
 * of the lane column as high as `lineHeight`. About 17 characters fit.
 */
export function hintSVG(text: string, lineHeight: number, color: string): string {
  return image(
    `<text x="2" y="${lineHeight / 2}" dominant-baseline="central" font-family="sans-serif" font-size="10" fill="${color}">${text}</text>`,
    lineHeight
  );
}

/** Returns an SVG image of `contents`, as large as a line of the lane column. */
function image(contents: string, h: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${columnWidth}" height="${h}" viewBox="0 0 ${columnWidth} ${h}">${contents}</svg>`;
}

/** The number of distances told apart by color on each side of the criterion. */
export const distanceSteps = 6;

/** Returns the step of signed distance `d` from the criterion, in `-distanceSteps...distanceSteps`. */
export function distanceStep(d: number): number {
  return Math.max(-distanceSteps, Math.min(distanceSteps, d));
}

/**
 * The colors of the steps on a dark background, from the farthest of the backward slice to the
 * farthest of the forward slice.
 */
const darkColors = [
  '#5a4bbf',
  '#6563d9',
  '#5a7cf0',
  '#4a9cf2',
  '#3fc2e6',
  '#5fe3c9',
  '#3fb950',
  '#f5d547',
  '#f6a93b',
  '#f07a3a',
  '#e5533f',
  '#d23a5c',
  '#b52f78'
];

/** Returns the color of signed distance `d` from the criterion, as `#rrggbb`. */
export function distanceColor(d: number): string {
  return darkColors[distanceStep(d) + distanceSteps]!;
}
