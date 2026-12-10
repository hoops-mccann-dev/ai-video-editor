/**
 * Pure helpers of the timeline's marker lane (docs/06, docs/20): which
 * marker is current, where Previous and Next marker go, and which labels
 * fit beside their flags.
 */

/** A marker as the lane needs it: its output time. */
export interface LaneMarker {
  timelineUs: number;
}

/** How far before a marker the playhead may sit and still count as on it. */
export const markerToleranceUs = 50_000;

/** The label a marker shows: its note, else "Marker N" (1-based, by order). */
export function markerLabel(note: string | null, index: number): string {
  return note !== null && note.trim().length > 0
    ? note.trim()
    : `Marker ${index + 1}`;
}

/**
 * The index of the current marker: the last one at or before the playhead
 * (a playhead within the tolerance before it counts as on it), or -1 when
 * the playhead is before the first. `markers` are in time order.
 */
export function currentMarkerIndex(
  markers: readonly LaneMarker[],
  playheadUs: number,
  toleranceUs: number = markerToleranceUs,
): number {
  let found = -1;
  for (const [index, marker] of markers.entries())
    if (marker.timelineUs <= playheadUs + toleranceUs) found = index;
  return found;
}

/** The marker before the playhead, or undefined at the first one. */
export function previousMarker<T extends LaneMarker>(
  markers: readonly T[],
  playheadUs: number,
  toleranceUs: number = markerToleranceUs,
): T | undefined {
  let found: T | undefined;
  for (const marker of markers)
    if (marker.timelineUs < playheadUs - toleranceUs) found = marker;
  return found;
}

/** The marker after the playhead, or undefined at the last one. */
export function nextMarker<T extends LaneMarker>(
  markers: readonly T[],
  playheadUs: number,
  toleranceUs: number = markerToleranceUs,
): T | undefined {
  return markers.find((marker) => marker.timelineUs > playheadUs + toleranceUs);
}

export interface LabelSlot {
  /** Flag position in pixels from the lane's left edge. */
  x: number;
  label: string;
}

/**
 * The label to draw beside each flag: whole when it fits before the next
 * flag (or the lane's end), cut with an ellipsis when at least four
 * characters fit, otherwise null so labels never collide. Flags are drawn
 * regardless.
 */
export function fitMarkerLabels(
  slots: readonly LabelSlot[],
  laneWidth: number,
  options: { charWidth: number; flagWidth: number; gap: number } = {
    charWidth: 5.6,
    flagWidth: 12,
    gap: 6,
  },
): (string | null)[] {
  return slots.map((slot, index) => {
    const limit = slots[index + 1]?.x ?? laneWidth;
    const room = limit - slot.x - options.flagWidth - options.gap;
    const chars = Math.floor(room / options.charWidth);
    if (chars >= slot.label.length) return slot.label;
    if (chars >= 4) return `${slot.label.slice(0, chars - 1)}…`;
    return null;
  });
}
