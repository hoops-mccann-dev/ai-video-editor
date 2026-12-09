import { recordingIssues } from "./recording-view.ts";

/**
 * The recording check: what main can tell the person before Record is
 * pressed, so a problem is named before a long take and not after it. It is
 * pure: main gathers the facts (devices still present, free space on the
 * recordings drive) and this module estimates the size of a take and words
 * the verdict.
 */

/**
 * Bits per pixel that lossless FFV1 (intra only, level 3) needs for a screen,
 * as a conservative planning figure. Measured with FFmpeg n8.1 on this
 * project's capture settings (`-c:v ffv1 -level 3 -g 1 -slices 16 -slicecrc 1`,
 * `bgr0`), per frame of pixels, 2026-12-09:
 *
 * - flat desktop content: code editor text on dark 0.28, black text on white
 *   0.24, gradient wallpaper 0.72, the synthetic test pattern (`testsrc2`,
 *   which the test capture records) 0.65 at 1080p, 0.69 at 720p, 1.5 at
 *   320x180;
 * - UI screenshots with photographic imagery (this project's own preview
 *   mock-ups, scaled to 1080p) 5.0 to 6.5;
 * - full-screen moving picture with sensor-like noise: 8.8 (noise 3) to 13.5
 *   (noise 8), the worst case a desktop meets (playing a noisy film).
 *
 * Ordinary screen work is well under 1 bit per pixel and a screen with a
 * photo or video area reaches 4 to 6, so 4 is above all the flat cases and
 * most mixed ones, and below the noisy-video worst case. A take that goes
 * over the estimate is still recorded (a full disk keeps what was written);
 * it is a planning figure, not a limit.
 */
export const screenBitsPerPixel = 4;

/**
 * The same for the camera file (FFV1 `yuv422p`): sensor noise dominates.
 * Measured with a noise-added test picture at 720p: noise level 2 gives 3.5
 * bits per pixel, 4 gives 6.0, 8 gives 8.2; a clean picture (colour bars)
 * gives 0.05. 6 is a webcam in ordinary indoor light.
 */
export const cameraBitsPerPixel = 6;

/** Matroska headers, cues and the per-slice checksums. */
export const containerOverhead = 1.02;

/**
 * Stop rewrites the take: with sound the aligned copy is written beside the
 * working segment (and a take with pauses joins a third copy), and a camera
 * recording is copied into the library. The disk must hold about two takes
 * at that moment, so the minutes that fit safely are half the raw figure.
 */
export const finishingFactor = 2;

/** Room kept free for the display copy and project files made after a take. */
export const recordingReserveBytes = 4 * 1024 ** 3;

/** Under this many safe minutes the check warns. */
export const warnBelowMinutes = 60;

/** Under this many safe minutes the check blocks Record. */
export const blockBelowMinutes = 5;

/** Largest figure reported; a bigger drive is "plenty". */
export const maxReportedMinutes = 99_999;

export interface TakeSettings {
  /** Captured picture size in pixels (already even, as capture records it). */
  width: number;
  height: number;
  frameRate: number;
  /** A camera recorded alongside; its size in pixels, or null for none. */
  camera: { width: number; height: number } | null;
  /** Audio channels in the take's single track; 0 for no sound. */
  audioChannels: number;
  sampleRate: number;
}

export interface TakeEstimate {
  /** Whole bytes per minute of recording, by part, and in total. */
  screen: number;
  camera: number;
  audio: number;
  total: number;
}

function positive(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0)
    throw new Error(`The ${name} must be zero or more.`);
  return value;
}

/**
 * Bytes one minute of a take needs on disk: the screen as FFV1, the camera as
 * FFV1 in 4:2:2, the sound as 16-bit PCM, plus container overhead. The camera
 * file is written at the screen's constant frame rate.
 */
export function estimateTakeBytesPerMinute(
  settings: TakeSettings,
): TakeEstimate {
  const rate = positive(settings.frameRate, "frame rate");
  const pixels = (size: { width: number; height: number }) =>
    positive(size.width, "width") * positive(size.height, "height");
  const framesPerMinute = rate * 60;
  const screen = (pixels(settings) * framesPerMinute * screenBitsPerPixel) / 8;
  const camera = settings.camera
    ? (pixels(settings.camera) * framesPerMinute * cameraBitsPerPixel) / 8
    : 0;
  // 16-bit PCM: two bytes per sample per channel.
  const audio =
    positive(settings.audioChannels, "audio channels") *
    2 *
    positive(settings.sampleRate, "sample rate") *
    60;
  const part = (bytes: number) => Math.ceil(bytes * containerOverhead);
  const parts = {
    screen: part(screen),
    camera: part(camera),
    audio: part(audio),
  };
  return { ...parts, total: parts.screen + parts.camera + parts.audio };
}

/**
 * Whole minutes of recording that fit on a drive with `freeBytes` free: the
 * reserve is kept back and the finishing copy is allowed for (see
 * `finishingFactor`). Zero when even a short take would not fit.
 */
export function minutesThatFit(
  freeBytes: number,
  bytesPerMinute: number,
): number {
  if (!(bytesPerMinute > 0)) throw new Error("A minute of recording has size.");
  const usable = positive(freeBytes, "free space") - recordingReserveBytes;
  if (usable <= 0) return 0;
  return Math.min(
    maxReportedMinutes,
    Math.floor(usable / (bytesPerMinute * finishingFactor)),
  );
}

export type RecordingCheckStatus = "ok" | "warn" | "block";

export type RecordingCheckSource =
  "recording" | "screen" | "microphone" | "computer_sound" | "camera" | "disk";

export interface RecordingCheckProblem {
  severity: "warn" | "block";
  source: RecordingCheckSource;
  /** A plain sentence for the person. */
  message: string;
}

export interface RecordingCheckView {
  /** The worst severity among the problems; "ok" when there are none. */
  status: RecordingCheckStatus;
  /** Free bytes on the drive recordings are written to; null if unknown. */
  free_bytes: number | null;
  /** The estimate for the chosen screen, camera and sound. */
  bytes_per_minute: number;
  /** Minutes of recording that fit safely; null when free space is unknown. */
  minutes: number | null;
  problems: RecordingCheckProblem[];
}

/** The plain sentences the check uses (the numbers in them are filled in). */
export const recordingCheckMessages = Object.freeze({
  camera: "This camera is no longer connected. Choose it again.",
  computerSound:
    "Computer sound is not available here, so only the microphone is recorded.",
  noSound: "No microphone is chosen, so this recording will have no sound.",
  diskUnknown:
    "The free space on this drive could not be checked. Make sure there is room before a long recording.",
  diskNone:
    "There is not enough free space on this drive to record. Free some space first.",
  diskBlock: (minutes: number) =>
    `Only about ${minutes} minute${minutes === 1 ? "" : "s"} of recording fit${minutes === 1 ? "s" : ""} on this drive. Free some space before you record.`,
  diskWarn: (minutes: number) =>
    `About ${minutes} minutes of recording fit on this drive. Free some space for a longer recording.`,
} as const);

/** What main found out; the check turns it into a verdict. */
export interface RecordingCheckFacts {
  /** Why recording is impossible on this computer, or null. */
  unavailable: string | null;
  /** A take is already running. */
  busy: boolean;
  /** The chosen screen or area; null when the display is not available. */
  screen: { width: number; height: number } | null;
  frameRate: number;
  microphone: "none" | "present" | "missing";
  /** Whether Record computer sound was asked for, and if it can be. */
  computerSound: "off" | "present" | "missing";
  camera:
    | { state: "none" }
    | { state: "missing" }
    | { state: "present"; width: number; height: number };
  /** Free bytes on the recordings drive; null when it could not be read. */
  freeBytes: number | null;
}

/** The worst of two severities. */
function worst(
  a: RecordingCheckStatus,
  b: RecordingCheckStatus,
): RecordingCheckStatus {
  const order = ["ok", "warn", "block"] as const;
  return order[Math.max(order.indexOf(a), order.indexOf(b))]!;
}

/**
 * The verdict for a recording about to be started: one problem per thing the
 * person can act on, the worst one deciding `status`. Block means Record
 * should not be offered; warn means it can go ahead.
 */
export function checkRecording(facts: RecordingCheckFacts): RecordingCheckView {
  const problems: RecordingCheckProblem[] = [];
  const add = (
    severity: "warn" | "block",
    source: RecordingCheckSource,
    message: string,
  ) => problems.push({ severity, source, message });
  if (facts.unavailable !== null) add("block", "recording", facts.unavailable);
  if (facts.busy) add("block", "recording", recordingIssues.busy);
  if (facts.screen === null) add("block", "screen", recordingIssues.device);
  if (facts.microphone === "missing")
    add("block", "microphone", recordingIssues.device);
  if (facts.camera.state === "missing")
    add("block", "camera", recordingCheckMessages.camera);
  if (facts.computerSound === "missing")
    add("warn", "computer_sound", recordingCheckMessages.computerSound);
  const hasSound =
    facts.microphone === "present" || facts.computerSound === "present";
  if (facts.microphone === "none" && !hasSound)
    add("warn", "microphone", recordingCheckMessages.noSound);

  // The size of a take, from what will actually be recorded.
  const size = facts.screen ?? { width: 0, height: 0 };
  const estimate = estimateTakeBytesPerMinute({
    width: size.width,
    height: size.height,
    frameRate: facts.frameRate,
    camera:
      facts.camera.state === "present"
        ? { width: facts.camera.width, height: facts.camera.height }
        : null,
    audioChannels: hasSound ? 2 : 0,
    sampleRate: 48_000,
  });
  const perMinute = Math.max(1, estimate.total);

  let minutes: number | null = null;
  if (facts.freeBytes === null)
    add("warn", "disk", recordingCheckMessages.diskUnknown);
  else {
    minutes = minutesThatFit(facts.freeBytes, perMinute);
    if (minutes < blockBelowMinutes)
      add(
        "block",
        "disk",
        minutes === 0
          ? recordingCheckMessages.diskNone
          : recordingCheckMessages.diskBlock(minutes),
      );
    else if (minutes < warnBelowMinutes)
      add("warn", "disk", recordingCheckMessages.diskWarn(minutes));
  }
  const status = problems.reduce<RecordingCheckStatus>(
    (all, problem) => worst(all, problem.severity),
    "ok",
  );
  return {
    status,
    free_bytes: facts.freeBytes,
    bytes_per_minute: perMinute,
    minutes,
    problems,
  };
}

// --- exchange validation (preload and main) -------------------------------

function invalid(): never {
  throw new Error("Invalid recording check exchange.");
}

function exact(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    invalid();
  return value as Record<string, unknown>;
}

function whole(value: unknown, max: number): void {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > max
  )
    invalid();
}

function sentence(value: unknown): void {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 300 ||
    /[\u0000-\u001f\u007f]/u.test(value)
  )
    invalid();
}

export function assertRecordingCheckView(
  value: unknown,
): asserts value is RecordingCheckView {
  const view = exact(value, [
    "status",
    "free_bytes",
    "bytes_per_minute",
    "minutes",
    "problems",
  ]);
  if (!["ok", "warn", "block"].includes(view.status as string)) invalid();
  if (view.free_bytes !== null) whole(view.free_bytes, Number.MAX_SAFE_INTEGER);
  whole(view.bytes_per_minute, Number.MAX_SAFE_INTEGER);
  if (view.minutes !== null) whole(view.minutes, maxReportedMinutes);
  if (!Array.isArray(view.problems) || view.problems.length > 16) invalid();
  let level: RecordingCheckStatus = "ok";
  for (const problem of view.problems) {
    const item = exact(problem, ["severity", "source", "message"]);
    if (item.severity !== "warn" && item.severity !== "block") invalid();
    if (
      ![
        "recording",
        "screen",
        "microphone",
        "computer_sound",
        "camera",
        "disk",
      ].includes(item.source as string)
    )
      invalid();
    sentence(item.message);
    level = worst(level, item.severity);
  }
  // The status is the worst problem, never something else.
  if (level !== view.status) invalid();
}

/**
 * Ask main for the live level of the chosen microphone and, when asked for,
 * the computer's own sound. Asking keeps the meter running and returns the
 * levels since the last ask; asking for neither stops it (it also stops by
 * itself a few seconds after the last ask).
 */
export interface RecordingLevelsRequest {
  schema_version: "1.0";
  microphone_id: string | null;
  desktop_audio: boolean;
}

export type RecordingLevelStatus = "starting" | "live" | "failed";

export interface RecordingLevel {
  status: RecordingLevelStatus;
  /** Highest peak since the last ask, dBFS (-120 is silence); null until live. */
  peak_db: number | null;
  /** RMS level since the last ask, dBFS; null until live. */
  rms_db: number | null;
  /** A peak at or above -0.5 dBFS since the last ask. */
  clipping: boolean;
}

export interface RecordingLevelsView {
  /** Null when not asked for. */
  microphone: RecordingLevel | null;
  desktop_audio: RecordingLevel | null;
  /** A plain sentence when a source could not be measured. */
  message: string | null;
}

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u;

export function assertRecordingLevelsRequest(
  value: unknown,
): asserts value is RecordingLevelsRequest {
  const request = exact(value, [
    "schema_version",
    "microphone_id",
    "desktop_audio",
  ]);
  if (request.schema_version !== "1.0") invalid();
  if (
    request.microphone_id !== null &&
    (typeof request.microphone_id !== "string" ||
      !idPattern.test(request.microphone_id))
  )
    invalid();
  if (typeof request.desktop_audio !== "boolean") invalid();
}

function assertLevel(value: unknown): void {
  const level = exact(value, ["status", "peak_db", "rms_db", "clipping"]);
  if (!["starting", "live", "failed"].includes(level.status as string))
    invalid();
  for (const key of ["peak_db", "rms_db"] as const) {
    const db = level[key];
    if (db !== null && (typeof db !== "number" || !(db >= -120 && db <= 60)))
      invalid();
  }
  if (typeof level.clipping !== "boolean") invalid();
  if ((level.peak_db === null) !== (level.rms_db === null)) invalid();
}

export function assertRecordingLevelsView(
  value: unknown,
): asserts value is RecordingLevelsView {
  const view = exact(value, ["microphone", "desktop_audio", "message"]);
  if (view.microphone !== null) assertLevel(view.microphone);
  if (view.desktop_audio !== null) assertLevel(view.desktop_audio);
  if (view.message !== null) sentence(view.message);
}
