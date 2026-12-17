/**
 * Markers dropped while recording (docs/06): a moment of the take the creator
 * wanted to find again, with an optional short note. A marker's time is media
 * time: microseconds from the first frame of the finished recording, so it is
 * right across Pause and Resume (the paused stretch is not in the recording
 * and not in the time).
 *
 * Markers belong to the recording (its library source), not to a project, so
 * every project made from the recording shows them. They are data: the editor
 * shows them on the timeline, Publish prefers them as chapter starts and the
 * assistant reads them in the project summary.
 */

export const markerLimits = Object.freeze({
  /** Longest note, in characters. */
  note: 200,
  /** Most markers one take keeps. */
  perTake: 200,
});

/** A marker of a recording; `timeUs` is media time of that recording. */
export interface RecordingMarker {
  timeUs: number;
  note: string | null;
}

/** A marker as the project shows it: the recording it belongs to is named. */
export interface ProjectMarker extends RecordingMarker {
  sourceId: string;
}

/** The page asks main to drop a marker at the current take time. */
export interface RecordingMarkRequest {
  schema_version: "1.0";
  /** A few words about the moment; omitted or null for none. */
  note?: string | null;
}

const controlCharacters = /[\u0000-\u001f\u007f]/u;
const sourceIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function invalid(): never {
  throw new Error("Invalid marker.");
}

function whole(value: unknown): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    invalid();
}

function noteOrNull(value: unknown): void {
  if (value === null) return;
  if (
    typeof value !== "string" ||
    value.length > markerLimits.note ||
    controlCharacters.test(value) ||
    value.trim().length === 0 ||
    value !== value.trim()
  )
    invalid();
}

/**
 * The note as kept: spaces around it removed, null when empty. Throws when
 * it is not text, is longer than the limit (measured before trimming, so a
 * pasted block cannot hide behind padding) or holds control characters.
 */
export function cleanMarkerNote(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (
    typeof value !== "string" ||
    value.length > markerLimits.note ||
    controlCharacters.test(value)
  )
    invalid();
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

export function assertRecordingMarkRequest(
  value: unknown,
): asserts value is RecordingMarkRequest {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    invalid();
  const request = value as Record<string, unknown>;
  const keys = Object.keys(request);
  if (
    request.schema_version !== "1.0" ||
    keys.some((key) => key !== "schema_version" && key !== "note")
  )
    invalid();
  if (Object.hasOwn(request, "note") && request.note !== null) {
    if (
      typeof request.note !== "string" ||
      request.note.length > markerLimits.note ||
      controlCharacters.test(request.note)
    )
      invalid();
  }
}

export function assertRecordingMarkers(
  value: unknown,
): asserts value is RecordingMarker[] {
  if (!Array.isArray(value) || value.length > markerLimits.perTake) invalid();
  let last = 0;
  for (const marker of value) {
    if (
      marker === null ||
      typeof marker !== "object" ||
      Array.isArray(marker) ||
      Object.keys(marker).length !== 2 ||
      !Object.hasOwn(marker, "timeUs") ||
      !Object.hasOwn(marker, "note")
    )
      invalid();
    const item = marker as Record<string, unknown>;
    whole(item.timeUs);
    noteOrNull(item.note);
    // Kept in time order.
    if ((item.timeUs as number) < last) invalid();
    last = item.timeUs as number;
  }
}

export function assertProjectMarkers(
  value: unknown,
): asserts value is ProjectMarker[] {
  // Two sources, each with a take's worth.
  if (!Array.isArray(value) || value.length > 2 * markerLimits.perTake)
    invalid();
  for (const marker of value) {
    if (
      marker === null ||
      typeof marker !== "object" ||
      Array.isArray(marker) ||
      Object.keys(marker).length !== 3 ||
      !Object.hasOwn(marker, "sourceId") ||
      !Object.hasOwn(marker, "timeUs") ||
      !Object.hasOwn(marker, "note")
    )
      invalid();
    const item = marker as Record<string, unknown>;
    if (
      typeof item.sourceId !== "string" ||
      !sourceIdPattern.test(item.sourceId)
    )
      invalid();
    whole(item.timeUs);
    noteOrNull(item.note);
  }
}

/** A clip of a committed project, as the project view shows it. */
interface ViewClip {
  sourceId: string;
  timelineStartUs: number;
  timelineEndUs: number;
  sourceStartUs: number;
  sourceEndUs: number;
  speed?: number;
}

/** A marker placed on the edit's own timeline. */
export interface TimelineMarker extends ProjectMarker {
  /** Output time of the marker in the current edit. */
  timelineUs: number;
}

/**
 * The markers that are still in the edit, at their output time. A marker
 * whose moment was cut away has no place on the timeline and is left out
 * (it stays in the recording's data and returns if the cut is undone). A
 * sped-up clip places a marker at its sped-up time.
 */
export function markersOnTimeline(
  clips: readonly ViewClip[],
  markers: readonly ProjectMarker[],
): TimelineMarker[] {
  const placed: TimelineMarker[] = [];
  // A marker inside the cold open (ADR 0033) is placed there as well.
  for (const marker of markers)
    for (const clip of clips) {
      if (
        clip.sourceId !== marker.sourceId ||
        marker.timeUs < clip.sourceStartUs ||
        marker.timeUs >= clip.sourceEndUs
      )
        continue;
      const speed = clip.speed ?? 1;
      const timelineUs =
        clip.timelineStartUs +
        Math.round((marker.timeUs - clip.sourceStartUs) / speed);
      if (timelineUs >= clip.timelineEndUs) continue;
      placed.push({ ...marker, timelineUs });
    }
  return placed.sort((a, b) => a.timelineUs - b.timelineUs);
}
