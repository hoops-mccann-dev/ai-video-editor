/**
 * Pure helpers of the Full editor's audio lane and Volume tool: decoding a
 * recording's peak summary, mapping it through the edit (cuts and speed) to
 * output-time columns, and laying out the part-volume changes as bands and
 * list rows. Display only: nothing here reads or writes media or the draft.
 */
import { gainIntervals, gainLimits, type GainRange } from "./gain.ts";
import { viewSourceAt } from "./speed.ts";
import type { WaveformView } from "./waveform-view.ts";

export interface DecodedPeaks {
  peaksPerSecond: number;
  count: number;
  /** [min, max] signed bytes of each peak, `count` pairs. */
  data: Int8Array;
}

/** The clip fields the lane needs; a project's clip views satisfy it. */
export interface LaneClip {
  sourceId: string;
  timelineStartUs: number;
  timelineEndUs: number;
  sourceStartUs: number;
  sourceEndUs: number;
  speed?: number;
}

/** Null for a recording without audio (or a summary that does not decode). */
export function decodePeaks(
  view: Pick<WaveformView, "peaks_per_second" | "count" | "peaks">,
): DecodedPeaks | null {
  if (view.count <= 0 || view.peaks_per_second <= 0) return null;
  const binary = atob(view.peaks);
  if (binary.length < view.count * 2) return null;
  const data = new Int8Array(view.count * 2);
  for (let index = 0; index < data.length; index++)
    data[index] = (binary.charCodeAt(index) << 24) >> 24;
  return { peaksPerSecond: view.peaks_per_second, count: view.count, data };
}

/**
 * The waveform in `columns` equal slices of the output timeline: the lowest
 * and highest peak, as -1..1, over what each slice plays. A slice shows the
 * source time its clip plays, so cuts and speed-ups are already applied; a
 * stretch without peaks is flat. Interleaved [min, max] per column, or null
 * when no recording of the edit has audio.
 */
export function laneColumns(
  clips: readonly LaneClip[],
  peaks: ReadonlyMap<string, DecodedPeaks>,
  durationUs: number,
  columns: number,
): Float32Array | null {
  if (
    !Number.isInteger(columns) ||
    columns < 1 ||
    durationUs <= 0 ||
    !clips.some((clip) => peaks.has(clip.sourceId))
  )
    return null;
  const result = new Float32Array(columns * 2);
  const ordered = [...clips].sort(
    (a, b) => a.timelineStartUs - b.timelineStartUs,
  );
  let first = 0;
  for (let column = 0; column < columns; column++) {
    const from = Math.floor((column * durationUs) / columns);
    const to = Math.max(
      from + 1,
      Math.floor(((column + 1) * durationUs) / columns),
    );
    while (first < ordered.length && ordered[first]!.timelineEndUs <= from)
      first++;
    let low = 127;
    let high = -128;
    for (let index = first; index < ordered.length; index++) {
      const clip = ordered[index]!;
      if (clip.timelineStartUs >= to) break;
      const summary = peaks.get(clip.sourceId);
      if (!summary) continue;
      const start = Math.max(from, clip.timelineStartUs);
      const end = Math.min(to, clip.timelineEndUs);
      if (end <= start) continue;
      const a = viewSourceAt(clip, start);
      const b = viewSourceAt(clip, end);
      const firstPeak = Math.floor((a * summary.peaksPerSecond) / 1_000_000);
      const lastPeak = Math.max(
        firstPeak,
        Math.ceil((b * summary.peaksPerSecond) / 1_000_000) - 1,
      );
      for (
        let peak = Math.max(0, firstPeak);
        peak <= lastPeak && peak < summary.count;
        peak++
      ) {
        low = Math.min(low, summary.data[peak * 2]!);
        high = Math.max(high, summary.data[peak * 2 + 1]!);
      }
    }
    if (low <= high) {
      result[column * 2] = Math.max(-1, low / 128);
      result[column * 2 + 1] = Math.min(1, high / 127);
    }
  }
  return result;
}

/** "+4 dB", "−6 dB", "+2.5 dB": the sign always shown, a real minus sign. */
export function formatDb(gainDb: number): string {
  const value = Math.abs(gainDb);
  const text = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return `${gainDb < 0 ? "−" : "+"}${text} dB`;
}

/** m:ss, with one decimal when the time is not a whole second. */
export function shortTime(us: number): string {
  const tenths = Math.round(Math.max(0, us) / 100_000);
  const seconds = Math.floor(tenths / 10);
  const text = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return tenths % 10 === 0 ? text : `${text}.${tenths % 10}`;
}

export interface GainBand {
  gainId: string;
  gainDb: number;
  label: string;
  /** Position and width as fractions of the output timeline. */
  left: number;
  width: number;
}

/** The tinted bands of the audio lane, one per stretch the edit keeps. */
export function gainBands(
  gains: readonly GainRange[],
  clips: readonly LaneClip[],
  durationUs: number,
): GainBand[] {
  if (durationUs <= 0) return [];
  return gainIntervals(gains, clips).map((interval) => ({
    gainId: interval.gainId,
    gainDb: interval.gainDb,
    label: formatDb(interval.gainDb),
    left: Math.min(1, Math.max(0, interval.startUs / durationUs)),
    width: Math.min(1, (interval.endUs - interval.startUs) / durationUs),
  }));
}

export interface GainRow {
  gainId: string;
  gainDb: number;
  label: string;
  /** Output range the edit keeps of the change; absent when cut out. */
  range?: { startUs: number; endUs: number };
}

/** The "Volume changes" list: in time order, ones cut out of the edit last. */
export function gainRows(
  gains: readonly GainRange[],
  clips: readonly LaneClip[],
): GainRow[] {
  const rows = gains.map((gain): GainRow => {
    const pieces = gainIntervals([gain], clips);
    const row: GainRow = {
      gainId: gain.gain_id,
      gainDb: gain.gain_db,
      label: formatDb(gain.gain_db),
    };
    if (pieces.length)
      row.range = {
        startUs: pieces[0]!.startUs,
        endUs: pieces[pieces.length - 1]!.endUs,
      };
    return row;
  });
  return rows.sort(
    (a, b) =>
      (a.range?.startUs ?? Number.POSITIVE_INFINITY) -
      (b.range?.startUs ?? Number.POSITIVE_INFINITY),
  );
}

/** Length of a part taken from the playhead when nothing is marked. */
export const defaultGainPartUs = 2_000_000;

export interface GainPart {
  /** An existing change under the playhead, or a new one. */
  gainId: string | null;
  startUs: number;
  endUs: number;
}

/**
 * The part the Volume tool acts on: the marked range, else the change under
 * the playhead, else two seconds from the playhead. Undefined when none of
 * them is long enough to carry a volume change.
 */
export function gainPart(options: {
  marks: { inUs?: number | undefined; outUs?: number | undefined };
  durationUs: number;
  headUs: number;
  rows: readonly GainRow[];
}): GainPart | undefined {
  const { inUs, outUs } = options.marks;
  if (
    inUs !== undefined &&
    outUs !== undefined &&
    outUs - inUs >= gainLimits.minDurationUs &&
    outUs <= options.durationUs
  )
    return { gainId: null, startUs: inUs, endUs: outUs };
  const under = options.rows.find(
    (row) =>
      row.range &&
      options.headUs >= row.range.startUs &&
      options.headUs < row.range.endUs,
  );
  if (under?.range)
    return {
      gainId: under.gainId,
      startUs: under.range.startUs,
      endUs: under.range.endUs,
    };
  const endUs = Math.min(
    options.headUs + defaultGainPartUs,
    options.durationUs,
  );
  return endUs - options.headUs >= gainLimits.minDurationUs
    ? { gainId: null, startUs: options.headUs, endUs }
    : undefined;
}
