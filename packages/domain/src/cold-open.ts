/**
 * Cold open (ADR 0033): one stretch of the recordings that also plays at the
 * very start of the video, before everything else. It is a repeat, not a
 * move: the stretch stays where it is. Like a gain or a zoom it is anchored
 * to source time, so it follows later trims and cuts of that stretch.
 *
 * The stored draft keeps its own clip map unchanged ("body time"). What
 * plays and is exported is the body with the cold open's pieces laid in
 * front (`effectiveClips`), everything else shifted by their length. A piece
 * is an ordinary clip, so it gets the same joins, zooms, gains, captions and
 * camera layouts as the same moment later in the video.
 */
import { speedLength } from "./speed.ts";

export interface ColdOpen {
  cold_open_id: string;
  source_id: string;
  source_start_us: number;
  source_end_us: number;
}

export const coldOpenLimits = Object.freeze({
  /** Length of the repeated part in the output (and at least its source span). */
  minUs: 1_000_000,
  maxUs: 30_000_000,
});

/** A clip of the draft's own clip map. */
export interface BodyClip {
  clip_id: string;
  track_id: string;
  source_id: string;
  source_start_us: number;
  source_end_us: number;
  timeline_start_us: number;
  timeline_end_us: number;
  enabled: true;
  speed?: number;
}

/** A clip of the played and exported video; `cold_open` marks a repeat. */
export type EffectiveClip = BodyClip & { cold_open?: true };

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/u;

function invalid(): never {
  throw new Error("Invalid cold open.");
}

export function assertColdOpen(value: unknown): asserts value is ColdOpen {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    invalid();
  const open = value as Record<string, unknown>;
  const keys = [
    "cold_open_id",
    "source_id",
    "source_start_us",
    "source_end_us",
  ];
  if (
    Object.keys(open).length !== keys.length ||
    keys.some((key) => !(key in open))
  )
    invalid();
  if (
    typeof open.cold_open_id !== "string" ||
    !idPattern.test(open.cold_open_id) ||
    open.cold_open_id.length > 100 ||
    typeof open.source_id !== "string" ||
    !idPattern.test(open.source_id) ||
    !Number.isSafeInteger(open.source_start_us) ||
    !Number.isSafeInteger(open.source_end_us) ||
    (open.source_start_us as number) < 0 ||
    (open.source_end_us as number) - (open.source_start_us as number) <
      coldOpenLimits.minUs
  )
    invalid();
}

/** The cold open of a draft: valid and inside its source's baseline range. */
export function assertColdOpenFor(
  value: unknown,
  sources: readonly {
    source_id: string;
    source_start_us: number;
    source_end_us: number;
  }[],
): asserts value is ColdOpen {
  assertColdOpen(value);
  const source = sources.find((item) => item.source_id === value.source_id);
  if (
    !source ||
    value.source_start_us < source.source_start_us ||
    value.source_end_us > source.source_end_us
  )
    invalid();
}

/**
 * The pieces of the draft's clips that the cold open repeats, laid end to
 * end from 0, in the order they appear in the edit. Empty when the stretch
 * was cut away entirely.
 */
export function coldOpenPieces(
  coldOpen: ColdOpen | undefined,
  clips: readonly BodyClip[],
): EffectiveClip[] {
  if (!coldOpen) return [];
  const pieces: EffectiveClip[] = [];
  let position = 0;
  for (const clip of [...clips].sort(
    (a, b) => a.timeline_start_us - b.timeline_start_us,
  )) {
    if (!clip.enabled || clip.source_id !== coldOpen.source_id) continue;
    const from = Math.max(coldOpen.source_start_us, clip.source_start_us);
    const to = Math.min(coldOpen.source_end_us, clip.source_end_us);
    if (to <= from) continue;
    const length = speedLength(to - from, clip.speed ?? 1);
    pieces.push({
      clip_id: `${coldOpen.cold_open_id}.${pieces.length + 1}`,
      track_id: clip.track_id,
      source_id: clip.source_id,
      source_start_us: from,
      source_end_us: to,
      timeline_start_us: position,
      timeline_end_us: position + length,
      enabled: true,
      ...(clip.speed ? { speed: clip.speed } : {}),
      cold_open: true,
    });
    position += length;
  }
  return pieces;
}

/** Output length of the cold open (0 when it has no pieces). */
export function coldOpenLengthUs(
  coldOpen: ColdOpen | undefined,
  clips: readonly BodyClip[],
): number {
  return coldOpenPieces(coldOpen, clips).reduce(
    (sum, piece) => sum + (piece.timeline_end_us - piece.timeline_start_us),
    0,
  );
}

/** The clips that play: the cold open's pieces, then the body shifted. */
export function effectiveClips(timeline: {
  clips: readonly BodyClip[];
  cold_open?: ColdOpen;
}): EffectiveClip[] {
  const pieces = coldOpenPieces(timeline.cold_open, timeline.clips);
  const shift = pieces.length ? pieces[pieces.length - 1]!.timeline_end_us : 0;
  return [
    ...pieces,
    ...timeline.clips.map((clip) =>
      shift
        ? {
            ...clip,
            timeline_start_us: clip.timeline_start_us + shift,
            timeline_end_us: clip.timeline_end_us + shift,
          }
        : { ...clip },
    ),
  ];
}

/** Output duration of what plays and is exported. */
export function effectiveDurationUs(timeline: {
  duration_us: number;
  clips: readonly BodyClip[];
  cold_open?: ColdOpen;
}): number {
  return (
    timeline.duration_us + coldOpenLengthUs(timeline.cold_open, timeline.clips)
  );
}

/**
 * Body time of an output time of the played video, or null while the cold
 * open plays (it is not part of the draft's own clip map).
 */
export function bodyTimeOf(
  timeline: { clips: readonly BodyClip[]; cold_open?: ColdOpen },
  outputUs: number,
): number | null {
  const length = coldOpenLengthUs(timeline.cold_open, timeline.clips);
  return outputUs < length ? null : outputUs - length;
}

/** Camel-case clip of a view, `coldOpen` marking a repeat. */
export interface ViewClipOf {
  id: string;
  sourceId: string;
  timelineStartUs: number;
  timelineEndUs: number;
  sourceStartUs: number;
  sourceEndUs: number;
  speed?: number;
  coldOpen?: true;
}

export function viewClipOf(clip: EffectiveClip): ViewClipOf {
  return {
    id: clip.clip_id,
    sourceId: clip.source_id,
    timelineStartUs: clip.timeline_start_us,
    timelineEndUs: clip.timeline_end_us,
    sourceStartUs: clip.source_start_us,
    sourceEndUs: clip.source_end_us,
    ...(clip.speed ? { speed: clip.speed } : {}),
    ...(clip.cold_open ? { coldOpen: true as const } : {}),
  };
}

/** The view clips without the cold open, back in body time. */
export function bodyViewClips<
  T extends {
    timelineStartUs: number;
    timelineEndUs: number;
    coldOpen?: true;
  },
>(clips: readonly T[]): T[] {
  const shift = clips
    .filter((clip) => clip.coldOpen)
    .reduce((end, clip) => Math.max(end, clip.timelineEndUs), 0);
  return clips
    .filter((clip) => !clip.coldOpen)
    .map((clip) =>
      shift
        ? {
            ...clip,
            timelineStartUs: clip.timelineStartUs - shift,
            timelineEndUs: clip.timelineEndUs - shift,
          }
        : clip,
    );
}

/** Output end of the cold open in a view's clips (0 when there is none). */
export function viewColdOpenEndUs(
  clips: readonly { timelineEndUs: number; coldOpen?: true }[],
): number {
  return clips
    .filter((clip) => clip.coldOpen)
    .reduce((end, clip) => Math.max(end, clip.timelineEndUs), 0);
}
