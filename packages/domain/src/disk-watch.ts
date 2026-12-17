import { recordingReserveBytes } from "./recording-check.ts";
export { diskNearlyFullPattern } from "./recording-view.ts";

/**
 * The disk watch of a running take: how many minutes of recording the
 * recordings drive can still take, from the free space and the measured growth
 * of the take's files. Pure: main reads the free space and the take's size
 * every few seconds and feeds them in with a clock, so every rule here is
 * testable without a disk or a timer.
 *
 * The pre-recording check (`recording-check.ts`) answers "will it fit" from a
 * size model; this answers "how long still", from what the take really does,
 * so a long day of recording is never cut off by a full drive.
 */

/** How often main looks at the drive while a take records. */
export const diskWatchIntervalMs = 10_000;

/** The bar names the problem when fewer than this many minutes remain. */
export const diskWarnMinutes = 15;

/** Under this many minutes the take is stopped (and kept) by the app. */
export const diskStopMinutes = 3;

/** The growth is measured over the last minute of recording. */
export const diskGrowthWindowMs = 60_000;

/**
 * A quiet picture can grow far slower than its worst case, then burst; the
 * measured rate is never taken below this share of the model's.
 */
export const diskMinGrowthShare = 0.1;

/** What the size model says about the take being recorded. */
export interface DiskWatchModel {
  /** `TakeEstimate.total`: bytes a minute of the take occupies. */
  bytesPerMinute: number;
  /**
   * How many times the take's size the drive must hold when it is finished
   * (`TakeEstimate.peak / total`): the finished file is written beside the
   * working segments, a lossless camera three times over.
   */
  finishingFactor: number;
}

export interface DiskSample {
  /** A monotonic clock, milliseconds. */
  atMs: number;
  /** Free bytes on the recordings drive. */
  freeBytes: number;
  /** Bytes the take's folder holds now. */
  takeBytes: number;
}

export type DiskAction = "none" | "warn" | "stop";

export interface DiskVerdict {
  /** Minutes of recording left before Stop would no longer have room. */
  minutes: number;
  /** Whether the growth was measured, or still comes from the model. */
  basis: "measured" | "model";
  action: DiskAction;
}

/**
 * Minutes left. The take grows by `rate` a minute and the drive shrinks with
 * it; Stop then needs `finishing - 1` more takes of room plus the reserve the
 * check keeps for the display copy. Solving
 * `free - rate*m >= (finishing - 1) * (take + rate*m) + reserve` for m gives
 * `(free - (finishing - 1) * take - reserve) / (rate * finishing)`. Negative
 * results mean there is already too little room to finish: zero.
 */
export function minutesLeft(input: {
  freeBytes: number;
  takeBytes: number;
  bytesPerMinute: number;
  finishingFactor: number;
}): number {
  const factor = Math.max(1, input.finishingFactor);
  const rate = Math.max(1, input.bytesPerMinute);
  const room =
    input.freeBytes - (factor - 1) * input.takeBytes - recordingReserveBytes;
  return room <= 0 ? 0 : room / (rate * factor);
}

/**
 * The words in the recording bar: "Disk nearly full: about 12 minutes left".
 * Minutes are floored (never promise more than there is) and shown as at
 * least 1.
 */
export function diskNearlyFullWords(minutes: number): string {
  const whole = Math.max(1, Math.floor(minutes));
  return `Disk nearly full: about ${whole} minute${whole === 1 ? "" : "s"} left`;
}

/**
 * Keeps the last minute of samples of one take. Pausing ends the window
 * (`pause()`): a pause grows nothing, so the rate is measured afresh after a
 * resume, and the model serves until a minute of recording has passed again.
 */
export class DiskWatch {
  private readonly model: DiskWatchModel;
  private samples: DiskSample[] = [];

  constructor(model: DiskWatchModel) {
    if (!(model.bytesPerMinute > 0) || !(model.finishingFactor >= 1))
      throw new Error("The size model of a take needs real figures.");
    this.model = model;
  }

  /** Forget the measured window (a pause or a resume). */
  pause(): void {
    this.samples = [];
  }

  /**
   * Adds a sample taken while recording and judges it. The measured rate is
   * the growth between the newest sample and the newest one at least a
   * window older; without such a pair the model's rate is used.
   */
  add(sample: DiskSample): DiskVerdict {
    this.samples.push(sample);
    // Keep one sample older than the window so a full window can be found.
    const cutoff = sample.atMs - diskGrowthWindowMs;
    let oldest = -1;
    for (const [index, item] of this.samples.entries())
      if (item.atMs <= cutoff) oldest = index;
      else break;
    if (oldest > 0) this.samples.splice(0, oldest);
    const base = oldest >= 0 ? this.samples[0]! : null;
    let rate = this.model.bytesPerMinute;
    let basis: DiskVerdict["basis"] = "model";
    if (base && sample.atMs > base.atMs) {
      const measured =
        ((sample.takeBytes - base.takeBytes) * 60_000) /
        (sample.atMs - base.atMs);
      rate = Math.max(measured, this.model.bytesPerMinute * diskMinGrowthShare);
      basis = "measured";
    }
    const minutes = minutesLeft({
      freeBytes: sample.freeBytes,
      takeBytes: sample.takeBytes,
      bytesPerMinute: rate,
      finishingFactor: this.model.finishingFactor,
    });
    return {
      minutes,
      basis,
      action:
        minutes < diskStopMinutes
          ? "stop"
          : minutes < diskWarnMinutes
            ? "warn"
            : "none",
    };
  }
}
