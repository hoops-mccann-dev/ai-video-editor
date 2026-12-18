import type {
  RecordingCheckProblem,
  RecordingCheckView,
} from "../../../packages/domain/src/recording-check.ts";
import {
  defaultPlannedMinutes,
  durationWords,
  perHourWords,
  type PlannedMinutes,
} from "../../../packages/domain/src/recording-check.ts";
import type { RecordingFormatPreference } from "../../../packages/domain/src/preferences.ts";
import type {
  RecordingCodec,
  RecordingFrameRate,
  RecordingQuality,
} from "../../../packages/domain/src/recording-view.ts";

/**
 * Pure helpers of the New recording dialog: what the quality choice starts
 * at, the room line under the form, the notice above it and the level
 * meters' scale and falloff. Kept free of the page so they can be tested.
 */

/** The quietest level a meter shows; anything below reads as silence. */
export const meterFloorDb = -60;

/** Above this the meter turns yellow, and above `meterRedDb` red. */
export const meterYellowDb = -12;
export const meterRedDb = -3;

/** How fast a meter falls back after a loud moment, in dB a second. */
export const meterFallDbPerSecond = 24;

/** How long the peak mark stays before it falls, in milliseconds. */
export const meterPeakHoldMs = 1200;

/** Where `db` sits on the meter, 0 (silence) to 1 (full scale). */
export function meterFraction(db: number | null): number {
  if (db === null || !Number.isFinite(db) || db <= meterFloorDb) return 0;
  if (db >= 0) return 1;
  return (db - meterFloorDb) / -meterFloorDb;
}

/**
 * The level a meter shows after `elapsedMs`: it jumps up to a louder
 * reading at once and falls back smoothly, so it neither lags a loud word
 * nor flickers between asks.
 */
export function meterLevel(
  shown: number,
  reading: number | null,
  elapsedMs: number,
): number {
  const target =
    reading === null ? meterFloorDb : Math.max(meterFloorDb, reading);
  if (target >= shown) return Math.min(0, target);
  const fallen = shown - (meterFallDbPerSecond * Math.max(0, elapsedMs)) / 1000;
  return Math.max(target, fallen, meterFloorDb);
}

/** The readout beside a meter: whole dB, or a dash when there is nothing. */
export function meterReadout(db: number | null): string {
  if (db === null || db <= meterFloorDb) return "—";
  return `${Math.round(Math.min(0, db))} dB`;
}

/** What the dialog starts with, from the stored preference and the computer. */
export interface QualityChoice {
  quality: RecordingQuality;
  codec: RecordingCodec;
  frameRate: RecordingFrameRate;
  /** The length planned for the take, for the room check. */
  plannedMinutes: PlannedMinutes;
  /** True when this computer has no hardware encoder for the small format. */
  losslessOnly: boolean;
}

/**
 * The preference decides, unless the computer cannot do it: without a
 * hardware encoder only lossless is offered; a preferred codec the computer
 * lacks becomes the one it has (H.264 first). HEVC is never offered as a
 * control; it is kept when the preference asks for it and it is available.
 */
export function initialQuality(
  preference: RecordingFormatPreference,
  hardware: readonly RecordingCodec[],
): QualityChoice {
  const losslessOnly = hardware.length === 0;
  // The lean preset prefers HEVC, then H.264 (at a higher rate).
  const codec: RecordingCodec =
    (preference.quality === "lean" || preference.quality === "waiting") &&
    hardware.includes("hevc")
      ? "hevc"
      : hardware.includes(preference.codec)
        ? preference.codec
        : (hardware[0] ?? "h264");
  return {
    // Lossless is no longer offered as a choice (owner, 18 Dec): a stored
    // lossless preference opens on Smaller files. It stays only as what a
    // computer without a hardware encoder can record.
    quality: losslessOnly
      ? "lossless"
      : preference.quality === "lossless"
        ? "lean"
        : preference.quality,
    codec,
    frameRate: preference.frameRate,
    // The old default of one hour was stored for everyone; it now opens on
    // "No limit", the new default.
    plannedMinutes:
      preference.plannedMinutes === undefined ||
      preference.plannedMinutes === 60
        ? defaultPlannedMinutes
        : preference.plannedMinutes,
    losslessOnly,
  };
}

export { durationWords };

/**
 * The muted size lines beside the quality choices, from the check: "about 18
 * GB per hour" for each format the computer can record. An empty text means
 * the size is not known yet.
 */
export function sizeLines(check: RecordingCheckView | null): {
  lean: string;
  waiting: string;
  high_quality: string;
  lossless: string;
} {
  const line = (bytes: number | null | undefined) =>
    bytes === null || bytes === undefined ? "" : perHourWords(bytes);
  return {
    lean: line(check?.per_hour_bytes.lean),
    waiting: line(check?.per_hour_bytes.waiting),
    high_quality: line(check?.per_hour_bytes.high_quality),
    lossless: line(check?.per_hour_bytes.lossless),
  };
}

/**
 * Where recordings go, in a few words: the drive for the app's own folder
 * ("C:"), the folder and its drive for a chosen one ("Videos on D:"). On a
 * system without drive letters the default reads "this device" and a chosen
 * folder by its name.
 */
export function folderPlace(path: string, isDefault: boolean): string {
  const trimmed = path.replace(/[\\/]+$/u, "");
  const drive =
    /^[A-Za-z]:/u.exec(trimmed)?.[0].toUpperCase() ??
    /^\\\\[^\\]+\\[^\\]+/u.exec(trimmed)?.[0] ??
    null;
  const name = trimmed.split(/[\\/]/u).pop() ?? "";
  if (isDefault) return drive ?? "this device";
  if (!name || name === drive) return drive ?? (trimmed || "/");
  return drive ? `${name} on ${drive}` : name;
}

/** The footer line: how long a take can be, and where it is written. */
export function roomLine(check: RecordingCheckView): string {
  const place = folderPlace(check.folder.path, check.folder.is_default);
  const preposition = /^[A-Za-z]:$|^this device$|^\\\\/u.test(place)
    ? "on"
    : "in";
  if (check.minutes === null) return `Saved ${preposition} ${place}`;
  if (check.minutes === 0) return `No room ${preposition} ${place}`;
  const about = check.minutes >= 100 * 60 ? "" : "about ";
  return `Room for ${about}${durationWords(check.minutes)} ${preposition} ${place}`;
}

/** The one problem shown above the footer: the first block, else the first warning. */
export function worstProblem(
  problems: readonly RecordingCheckProblem[],
): RecordingCheckProblem | null {
  return (
    problems.find((problem) => problem.severity === "block") ??
    problems[0] ??
    null
  );
}
