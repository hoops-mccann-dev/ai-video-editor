/**
 * Level meter for the recording dialog: FFmpeg command line and parsers that
 * turn an audio input into a stream of short-window peak and RMS levels
 * (dBFS). Nothing is recorded; FFmpeg logs the measurements and the audio is
 * discarded.
 */
import { audioInputArguments, type AudioInput } from "./capture.ts";

/** The quietest level reported; digital silence (FFmpeg's "-inf") reads as this. */
export const meterFloorDb = -120;

/** A peak at or above this is treated as clipping (half a dB of margin). */
export const clippingPeakDb = -0.5;

/** One measurement window: 100 ms at 48 kHz, so ten updates a second. */
export const meterWindowSamples = 4800;

export interface LevelOptions {
  /**
   * An FFmpeg audio filter applied before measuring. Production never sets
   * it; tests use `volume=8` to present a hot, clipping input.
   */
  prefilter?: string;
}

/**
 * FFmpeg arguments that open one audio source and log, for every 100 ms of
 * sound, the overall peak and RMS level as `lavfi.astats.Overall.*` lines on
 * stderr (see `LevelParser`). Samples are resampled to 48 kHz first so every
 * window is the same length whatever the device delivers.
 */
export function levelMeterArguments(
  source: AudioInput,
  options: LevelOptions = {},
): string[] {
  return [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "info",
    "-nostats",
    ...audioInputArguments(source),
    "-vn",
    "-af",
    levelFilters(options).join(","),
    "-f",
    "null",
    "-",
  ];
}

/**
 * The same measurement over a finished file's first audio stream, used by the
 * recording dialog's test take: the loudest 100 ms windows of what was
 * recorded. The input is a file main wrote, never a page-supplied path.
 */
export function fileLevelArguments(file: string): string[] {
  return [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "info",
    "-nostats",
    "-i",
    file,
    "-vn",
    "-map",
    "0:a:0",
    "-af",
    levelFilters({}).join(","),
    "-f",
    "null",
    "-",
  ];
}

function levelFilters(options: LevelOptions): string[] {
  if (
    options.prefilter !== undefined &&
    !/^[\w=:.,+-]{1,120}$/u.test(options.prefilter)
  )
    throw new Error("The level filter is not valid.");
  return [
    ...(options.prefilter ? [options.prefilter] : []),
    "aresample=48000",
    `asetnsamples=n=${meterWindowSamples}:p=0`,
    // Per-window figures, not cumulative ones: reset after every frame.
    "astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=Peak_level+RMS_level",
    // Without `file`, ametadata prints through FFmpeg's log, which reaches
    // stderr at once; `file=-` is block-buffered when it is a pipe and
    // delivers nothing for seconds.
    "ametadata=mode=print",
  ];
}

export interface LevelSample {
  /** Highest sample in the window, dBFS (0 is full scale; a float source may exceed it). */
  peakDb: number;
  /** Root-mean-square level of the window, dBFS. */
  rmsDb: number;
}

function parseDb(text: string): number | null {
  const value = text.trim().toLowerCase();
  if (value === "-inf" || value === "-infinity") return meterFloorDb;
  if (!/^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/u.test(value)) return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.min(60, Math.max(meterFloorDb, number));
}

/**
 * Reads FFmpeg's `ametadata` print stream: a `frame:N pts:...` header followed
 * by `lavfi.astats.Overall.Peak_level=...` and `...RMS_level=...`. A window is
 * reported as soon as it has both figures. Chunks may end mid-line, lines may
 * end in CRLF, a window may lose either figure, and silence is "-inf";
 * nothing here throws on text it does not understand.
 */
export class LevelParser {
  private rest = "";
  private peak: number | null = null;
  private rms: number | null = null;

  /** Feeds a chunk of output; returns the windows it completed. */
  push(chunk: string): LevelSample[] {
    const samples: LevelSample[] = [];
    const lines = (this.rest + chunk).split(/\r?\n/u);
    // The last piece may be a line still being written; a line is never
    // longer than a few hundred bytes, so anything bigger is garbage.
    this.rest = lines.pop() ?? "";
    if (this.rest.length > 4096) this.rest = "";
    for (const raw of lines) {
      // At the log level the lines carry "[Parsed_ametadata_3 @ 0x...] ".
      const line = raw.replace(/^\[[^\]]{1,80}\]\s*/u, "").trim();
      if (line.startsWith("frame:")) {
        // A new window: whatever the last one lacked is lost.
        this.peak = null;
        this.rms = null;
        continue;
      }
      const match =
        /^lavfi\.astats\.Overall\.(Peak_level|RMS_level)=(.*)$/u.exec(line);
      if (!match) continue;
      const value = parseDb(match[2]!);
      if (value === null) continue;
      if (match[1] === "Peak_level") this.peak = value;
      else this.rms = value;
      if (this.peak !== null && this.rms !== null) {
        samples.push({ peakDb: this.peak, rmsDb: this.rms });
        this.peak = null;
        this.rms = null;
      }
    }
    return samples;
  }
}

export interface LevelReading {
  /** The highest peak since the last reading, dBFS. */
  peakDb: number;
  /** The mean-power RMS level since the last reading, dBFS. */
  rmsDb: number;
  /** A peak at or above `clippingPeakDb` happened since the last reading. */
  clipping: boolean;
}

/**
 * Folds the windows that arrive between two polls into one reading, so a
 * short loud peak is never missed by a slow poll.
 */
export class LevelWindow {
  private peak = meterFloorDb;
  private power = 0;
  private count = 0;

  add(sample: LevelSample): void {
    this.peak = Math.max(this.peak, sample.peakDb);
    this.power += 10 ** (sample.rmsDb / 10);
    this.count += 1;
  }

  /** Whether any window has arrived since the last reading. */
  get fresh(): boolean {
    return this.count > 0;
  }

  /** The reading for the windows since the last call, or null when none. */
  take(): LevelReading | null {
    if (this.count === 0) return null;
    const rms = 10 * Math.log10(this.power / this.count);
    const reading: LevelReading = {
      peakDb: this.peak,
      rmsDb: Math.min(60, Math.max(meterFloorDb, rms)),
      clipping: this.peak >= clippingPeakDb,
    };
    this.peak = meterFloorDb;
    this.power = 0;
    this.count = 0;
    return reading;
  }
}
