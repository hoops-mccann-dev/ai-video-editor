/**
 * Part gain: a louder or quieter stretch of a recording's own audio (voice
 * and, for a recording with separate sound files, its computer sound
 * together, so the Computer sound level keeps setting their balance). A gain
 * is a draft edit anchored to source time, so it follows cuts like a zoom.
 * Music and sound effects are not touched: they have their own level.
 *
 * The audio outside a range is never altered; inside it the gain is reached
 * over a short ramp from each real edge so the change does not click.
 */
import { viewTimelineAt } from "./speed.ts";

export interface GainRange {
  gain_id: string;
  source_id: string;
  source_start_us: number;
  source_end_us: number;
  /** Level change in dB, in 0.5 dB steps, never 0 (remove the range instead). */
  gain_db: number;
}

export interface GainClip {
  sourceId: string;
  timelineStartUs: number;
  timelineEndUs: number;
  sourceStartUs: number;
  sourceEndUs: number;
  speed?: number;
}

/** A stretch of output time with its gain; edges ramp unless said otherwise. */
export interface GainInterval {
  gainId: string;
  startUs: number;
  endUs: number;
  gainDb: number;
  rampIn: boolean;
  rampOut: boolean;
}

export const gainLimits = Object.freeze({
  minDb: -24,
  maxDb: 12,
  stepDb: 0.5,
  minDurationUs: 100_000,
  maxGains: 128,
  /** Length of the ramp into and out of a range (at most a third of it). */
  rampUs: 10_000,
});

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/u;

function invalid(): never {
  throw new Error("Invalid gain.");
}

export function assertGainRange(value: unknown): asserts value is GainRange {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    invalid();
  const gain = value as Record<string, unknown>;
  const keys = [
    "gain_id",
    "source_id",
    "source_start_us",
    "source_end_us",
    "gain_db",
  ];
  if (
    Object.keys(gain).length !== keys.length ||
    keys.some((key) => !(key in gain))
  )
    invalid();
  if (
    typeof gain.gain_id !== "string" ||
    !idPattern.test(gain.gain_id) ||
    typeof gain.source_id !== "string" ||
    !idPattern.test(gain.source_id) ||
    !Number.isSafeInteger(gain.source_start_us) ||
    !Number.isSafeInteger(gain.source_end_us) ||
    (gain.source_start_us as number) < 0 ||
    (gain.source_end_us as number) - (gain.source_start_us as number) <
      gainLimits.minDurationUs ||
    typeof gain.gain_db !== "number" ||
    !Number.isFinite(gain.gain_db) ||
    gain.gain_db === 0 ||
    gain.gain_db < gainLimits.minDb ||
    gain.gain_db > gainLimits.maxDb ||
    Math.abs(gain.gain_db * 2 - Math.round(gain.gain_db * 2)) > 1e-9
  )
    invalid();
}

/**
 * Gains of a draft: valid, within their sources' ranges, unique ids, and
 * never overlapping another gain of the same source.
 */
export function assertGainRanges(
  value: unknown,
  sources: readonly {
    source_id: string;
    source_start_us: number;
    source_end_us: number;
  }[],
): asserts value is GainRange[] {
  if (!Array.isArray(value) || value.length > gainLimits.maxGains) invalid();
  const ids = new Set<string>();
  for (const gain of value) {
    assertGainRange(gain);
    const source = sources.find((item) => item.source_id === gain.source_id);
    if (
      !source ||
      gain.source_start_us < source.source_start_us ||
      gain.source_end_us > source.source_end_us ||
      ids.has(gain.gain_id)
    )
      invalid();
    ids.add(gain.gain_id);
  }
  const gains = value as GainRange[];
  for (const [index, gain] of gains.entries())
    for (const other of gains.slice(index + 1))
      if (
        other.source_id === gain.source_id &&
        gain.source_start_us < other.source_end_us &&
        other.source_start_us < gain.source_end_us
      )
        invalid();
}

/**
 * Output-time stretches the clip map keeps of each gain. Pieces of one gain
 * that meet across a cut inside it are one stretch, so the level holds
 * through the cut and only the real ends ramp.
 */
export function gainIntervals(
  gains: readonly GainRange[],
  clips: readonly GainClip[],
): GainInterval[] {
  const pieces: GainInterval[] = [];
  for (const gain of gains)
    for (const clip of clips) {
      if (clip.sourceId !== gain.source_id) continue;
      const from = Math.max(gain.source_start_us, clip.sourceStartUs);
      const to = Math.min(gain.source_end_us, clip.sourceEndUs);
      if (to <= from) continue;
      const startUs = viewTimelineAt(clip, from);
      const endUs = Math.min(clip.timelineEndUs, viewTimelineAt(clip, to));
      if (endUs <= startUs) continue;
      pieces.push({
        gainId: gain.gain_id,
        startUs,
        endUs,
        gainDb: gain.gain_db,
        rampIn: from === gain.source_start_us,
        rampOut: to === gain.source_end_us,
      });
    }
  pieces.sort((a, b) => a.startUs - b.startUs);
  const merged: GainInterval[] = [];
  for (const piece of pieces) {
    const last = merged[merged.length - 1];
    if (
      last &&
      last.gainId === piece.gainId &&
      !last.rampOut &&
      !piece.rampIn &&
      last.endUs === piece.startUs
    ) {
      last.endUs = piece.endUs;
      last.rampOut = piece.rampOut;
    } else merged.push({ ...piece });
  }
  return merged;
}

/**
 * Output stretches of the window [startUs, endUs), shifted to start at 0.
 * An edge cut by the window does not ramp: the clip simply starts or ends
 * at that level.
 */
export function windowGainIntervals(
  intervals: readonly GainInterval[],
  startUs: number,
  endUs: number,
): GainInterval[] {
  const result: GainInterval[] = [];
  for (const item of intervals) {
    const from = Math.max(item.startUs, startUs);
    const to = Math.min(item.endUs, endUs);
    if (to <= from) continue;
    result.push({
      ...item,
      startUs: from - startUs,
      endUs: to - startUs,
      rampIn: item.rampIn && item.startUs >= startUs,
      rampOut: item.rampOut && item.endUs <= endUs,
    });
  }
  return result;
}

/** The linear amplitude factor of an interval's gain. */
export function gainFactor(gainDb: number): number {
  return 10 ** (gainDb / 20);
}
