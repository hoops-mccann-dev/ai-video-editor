import {
  defaultPlannedMinutes,
  recordingCodecs,
  recordingIssues,
  type PlannedMinutes,
  type RecordingCodec,
  type RecordingQuality,
} from "./recording-view.ts";
import {
  leanCameraBitsPerSecond,
  leanScreenBitsPerSecond,
  waitingBitsPerSecond,
} from "./recording-rates.ts";

/**
 * The recording check: what main can tell the person before Record is
 * pressed, so a problem is named before a long take and not after it. It is
 * pure: main gathers the facts (devices still present, free space on the
 * recordings drive) and this module estimates the size of a take and words
 * the verdict.
 */

export {
  defaultPlannedMinutes,
  isPlannedMinutes,
  plannedMinuteChoices,
  type PlannedMinutes,
} from "./recording-view.ts";

/** Bits per pixel of one frame from a size in GiB for one minute. */
function bitsPerPixel(
  gibPerMinute: number,
  width: number,
  height: number,
  frameRate: number,
): number {
  return (gibPerMinute * 1024 ** 3 * 8) / (width * height * frameRate * 60);
}

/**
 * Planning figures for the screen file, per pixel of each frame, from the
 * owner's measurements on real footage (2026-12-09, 1440p, FFmpeg n8.1):
 *
 * - lossless FFV1 (intra only, so it scales with the frame rate): 0.8 GB a
 *   minute on desktop UI and 3.9 GB a minute on busy 3D game footage at 30
 *   fps; the busy figure is planned for, 5.05 bits per pixel;
 * - small preset, H.264 (h264_amf, constant QP 16) 0.31 GB a minute and HEVC
 *   (hevc_amf, QP 18) 0.16 GB a minute on the busy clip at 60 fps.
 *
 * (A GB is read as 1024^3 bytes, the cautious way.) These are planning
 * figures, not limits: a take that is larger than the estimate is still
 * recorded, a full disk keeps what was written.
 */
export const screenBitsPerPixel = {
  lossless: bitsPerPixel(3.9, 2560, 1440, 30),
  h264: bitsPerPixel(0.31, 2560, 1440, 60),
  hevc: bitsPerPixel(0.16, 2560, 1440, 60),
} as const;

/**
 * The small preset's figures were measured at 60 fps. Inter-frame coding
 * needs more per frame at a lower rate, so a 30 fps take is planned at the
 * same bytes a minute as the 60 fps figure (an upper bound, not a halving).
 */
export const hardwarePlanningFrameRate = 60;

/**
 * The camera file. Lossless is FFV1 `yuv422p`, sensor noise dominating:
 * measured with a noise-added test picture at 720p, noise level 2 gives 3.5
 * bits per pixel, 4 gives 6.0, 8 gives 8.2; a clean picture 0.05. 6 is a
 * webcam in ordinary indoor light. The small preset's camera is the same
 * encoder at a slightly coarser quantiser (H.264 QP 18, HEVC QP 20): a
 * synthetic 720p30 picture with light sensor noise (noise level 4, AMD AMF,
 * 2026-12-09) cost 0.95 bits per pixel as H.264 at QP 18 and 0.69 as HEVC at
 * QP 18; heavier noise (levels 10 and 20) cost 3.2 to 5.1, so those figures
 * are for a clean webcam, rounded up to 1.0 and 0.75. This is synthetic, not
 * a measured webcam.
 */
export const cameraBitsPerPixel = {
  lossless: 6,
  h264: 1.0,
  hevc: 0.75,
} as const;

/** The camera of the small preset is planned at its own 30 fps. */
export const cameraPlanningFrameRate = 30;

/** Matroska headers, cues and the per-slice checksums. */
export const containerOverhead = 1.02;

/**
 * Stop writes the finished file beside the working segments (one pass: the
 * segments' video is copied once and the sound is joined from small
 * audio-only files), so the disk holds about two takes at that moment; a
 * video-only single-segment take is only renamed. The minutes that fit
 * safely are therefore half the raw figure.
 */
export const finishingFactor = 2;

/**
 * A lossless camera file is re-encoded per segment to align it with the
 * screen and then joined, so with pauses it briefly exists three times.
 * (The small preset's camera is small enough that this is not planned for.)
 */
export const losslessCameraFinishingFactor = 3;

/** Room kept free for the display copy and project files made after a take. */
export const recordingReserveBytes = 4 * 1024 ** 3;

/** Under this many safe minutes the check blocks Record. */
export const blockBelowMinutes = 5;

/** Largest figure reported; a bigger drive is "plenty". */
export const maxReportedMinutes = 99_999;

/** "45 min", "1 h 50 min", "2 h"; very large drives read "more than 99 h". */
export function durationWords(minutes: number): string {
  const whole = Math.max(0, Math.floor(minutes));
  if (whole >= 100 * 60) return "more than 99 h";
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/**
 * A drive in a few words for a sentence: "C:" or a network share; "This
 * drive" for a system without drive letters.
 */
export function driveName(path: string): string {
  return (
    /^[A-Za-z]:/u.exec(path)?.[0].toUpperCase() ??
    /^\\\\[^\\]+\\[^\\]+/u.exec(path)?.[0] ??
    "This drive"
  );
}

/**
 * Size of an hour of recording, as the dialog words it beside a quality
 * choice: one decimal under 10 GB, whole GB above (GB of 10^9 bytes, which is
 * how drives are sold).
 */
export function perHourWords(bytesPerHour: number): string {
  const gb = positive(bytesPerHour, "size") / 1e9;
  const tenths = Math.max(0.1, Math.round(gb * 10) / 10);
  return tenths < 10
    ? `about ${tenths.toFixed(1)} GB per hour`
    : `about ${Math.round(gb)} GB per hour`;
}

export interface TakeSettings {
  /** Captured picture size in pixels (already even, as capture records it). */
  width: number;
  height: number;
  frameRate: number;
  /** How the take is stored; the small preset needs its codec. */
  format: RecordingFormat;
  /** A camera recorded alongside; its size in pixels, or null for none. */
  camera: { width: number; height: number } | null;
  /** Audio channels in the take's single track; 0 for no sound. */
  audioChannels: number;
  sampleRate: number;
  /**
   * Separate sound files kept beside the mixed track (the microphone and the
   * computer sound: 2, or 0). Each is planned as stereo 16-bit PCM, the
   * cautious size, whatever the microphone really delivers.
   */
  stemFiles?: number;
}

/** What a take is stored as: lossless, or the small preset in a codec. */
export type RecordingFormat =
  | { quality: "lossless" }
  | { quality: "high_quality"; codec: RecordingCodec }
  | { quality: "lean"; codec: RecordingCodec }
  | { quality: "waiting"; codec: RecordingCodec };

export interface TakeEstimate {
  /** Whole bytes per minute of recording, by part, and in total. */
  screen: number;
  camera: number;
  audio: number;
  /** The separate sound files; 0 without them. */
  stems: number;
  total: number;
  /**
   * Bytes per minute the drive must hold at the busiest moment (Stop): the
   * total times the finishing factor, the camera by its own.
   */
  peak: number;
}

function positive(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0)
    throw new Error(`The ${name} must be zero or more.`);
  return value;
}

/**
 * Bytes one minute of a take needs on disk: the screen and camera in the
 * chosen format, the sound as 16-bit PCM, plus container overhead.
 */
export function estimateTakeBytesPerMinute(
  settings: TakeSettings,
): TakeEstimate {
  const rate = positive(settings.frameRate, "frame rate");
  const pixels = (size: { width: number; height: number }) =>
    positive(size.width, "width") * positive(size.height, "height");
  const lossless = settings.format.quality === "lossless";
  const codec =
    settings.format.quality === "lossless" ? null : settings.format.codec;
  const waiting = settings.format.quality === "waiting";
  const lean = settings.format.quality === "lean" || waiting;
  // Lossless is intra-only: bytes follow the frame rate. The small preset is
  // planned at its measured rate (see hardwarePlanningFrameRate).
  const screenRate = lossless ? rate : hardwarePlanningFrameRate;
  // The lean preset is a bitrate cap, so its size is the rate itself.
  const screen = waiting
    ? (waitingBitsPerSecond(codec!) * 60) / 8
    : lean
      ? (leanScreenBitsPerSecond(
          codec!,
          Math.max(1, settings.width),
          Math.max(1, settings.height),
          rate,
        ) *
          60) /
        8
      : (pixels(settings) *
          screenRate *
          60 *
          screenBitsPerPixel[codec ?? "lossless"]) /
        8;
  const cameraRate = lossless ? rate : cameraPlanningFrameRate;
  // Waiting records the screen only, whatever camera is chosen.
  const camera =
    settings.camera && !waiting
      ? lean
        ? (leanCameraBitsPerSecond(
            codec!,
            Math.max(1, settings.camera.width),
            Math.max(1, settings.camera.height),
          ) *
            60) /
          8
        : (pixels(settings.camera) *
            cameraRate *
            60 *
            cameraBitsPerPixel[codec ?? "lossless"]) /
          8
      : 0;
  // 16-bit PCM: two bytes per sample per channel.
  const audio =
    positive(settings.audioChannels, "audio channels") *
    2 *
    positive(settings.sampleRate, "sample rate") *
    60;
  const stems =
    positive(settings.stemFiles ?? 0, "separate sound files") *
    2 *
    2 *
    positive(settings.sampleRate, "sample rate") *
    60;
  const part = (bytes: number) => Math.ceil(bytes * containerOverhead);
  const parts = {
    screen: part(screen),
    camera: part(camera),
    audio: part(audio),
    stems: part(stems),
  };
  const total = parts.screen + parts.camera + parts.audio + parts.stems;
  return {
    ...parts,
    total,
    // The separate sounds are aligned segment by segment (the raw file goes
    // once its aligned copy exists) and joined, like the mixed track: about
    // two of them exist at the busiest moment.
    peak:
      (parts.screen + parts.audio + parts.stems) * finishingFactor +
      parts.camera *
        (lossless ? losslessCameraFinishingFactor : finishingFactor),
  };
}

/**
 * Whole minutes of recording that fit on a drive with `freeBytes` free: the
 * reserve is kept back and the finishing copy is allowed for. `peakBytesPerMinute`
 * is the estimate's `peak`. Zero when even a short take would not fit.
 */
export function minutesThatFit(
  freeBytes: number,
  peakBytesPerMinute: number,
): number {
  if (!(peakBytesPerMinute > 0))
    throw new Error("A minute of recording has size.");
  const usable = positive(freeBytes, "free space") - recordingReserveBytes;
  if (usable <= 0) return 0;
  return Math.min(maxReportedMinutes, Math.floor(usable / peakBytesPerMinute));
}

export type RecordingCheckStatus = "ok" | "warn" | "block";

export type RecordingCheckSource =
  | "recording"
  | "screen"
  | "window"
  | "microphone"
  | "computer_sound"
  | "camera"
  | "disk"
  | "format"
  | "folder";

const checkSources: readonly RecordingCheckSource[] = [
  "recording",
  "screen",
  "window",
  "microphone",
  "computer_sound",
  "camera",
  "disk",
  "format",
  "folder",
];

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
  /** How the take will be stored: what the request resolves to here. */
  format: { quality: RecordingQuality; codec: RecordingCodec | null };
  /** The recordings folder (a display path; the page never sends one). */
  folder: { path: string; is_default: boolean };
  /** The estimate for the chosen screen, camera and sound. */
  bytes_per_minute: number;
  /**
   * Bytes an hour of each format needs at the chosen screen, frame rate,
   * camera and sound; null when this computer cannot record that format
   * (the small one without a hardware encoder). No new measurement: the same
   * estimate as `bytes_per_minute`, for both formats.
   */
  per_hour_bytes: {
    lossless: number | null;
    high_quality: number | null;
    /** The default preset, "Smaller files" (a bitrate cap). */
    lean: number | null;
    /** "Waiting": the screen only at 5 fps and about 1 Mbit/s. */
    waiting: number | null;
  };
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
  windowGone: recordingIssues.windowGone,
  formatFallback:
    "This computer has no video encoder for the small recording format, so this recording is saved without compression. The files are very large.",
  noEncoder: recordingIssues.noEncoder,
  codecUnavailable: recordingIssues.codecUnavailable,
  folderMissing: recordingIssues.folderMissing,
  diskUnknown:
    "The free space on this drive could not be checked. Make sure there is room before a long recording.",
  diskNone:
    "There is not enough free space on this drive to record. Free some space first.",
  diskBlock: (minutes: number) =>
    `Only about ${minutes} minute${minutes === 1 ? "" : "s"} of recording fit${minutes === 1 ? "s" : ""} on this drive. Free some space before you record.`,
  diskWarn: (drive: string, minutes: number, planned: number) =>
    `${drive} holds about ${durationWords(minutes)} of this format; you planned ${durationWords(planned)}. Choose a smaller format or another folder.`,
} as const);

export type RecordingFormatProblem =
  "fallback" | "no_encoder" | "codec_unavailable";

/**
 * What a start request's quality and codec resolve to on this computer.
 * Omitted quality is the small preset, in H.264 (or the first codec the
 * computer has); with no hardware encoder at all that becomes lossless and
 * says so (`fallback`, a warning). Asking for the small preset or a codec
 * the computer cannot encode is a block, never a change.
 */
export function resolveRecordingFormat(
  request: { quality?: RecordingQuality; codec?: RecordingCodec },
  available: readonly RecordingCodec[],
): { format: RecordingFormat; problem: RecordingFormatProblem | null } {
  const lossless: RecordingFormat = { quality: "lossless" };
  if (request.quality === "lossless")
    return { format: lossless, problem: null };
  // Omitted quality is the lean preset: HEVC when this computer has it, else
  // H.264 at a higher rate (recording-rates.ts). The small preset keeps its
  // own order (H.264 first).
  const quality = request.quality ?? "lean";
  const codec =
    request.codec ??
    (quality === "lean" || quality === "waiting"
      ? (["hevc", "h264"] as const).find((item) => available.includes(item))
      : recordingCodecs.find((item) => available.includes(item)));
  if (codec === undefined)
    return {
      format: lossless,
      problem: request.quality === undefined ? "fallback" : "no_encoder",
    };
  const format: RecordingFormat = { quality, codec };
  if (available.includes(codec)) return { format, problem: null };
  return {
    format,
    problem: available.length === 0 ? "no_encoder" : "codec_unavailable",
  };
}

/** What main found out; the check turns it into a verdict. */
export interface RecordingCheckFacts {
  /** Why recording is impossible on this computer, or null. */
  unavailable: string | null;
  /** A take is already running. */
  busy: boolean;
  /** The chosen screen, area or window; null when it is not available. */
  screen: { width: number; height: number } | null;
  /** Whether the recording is of a window (missing) or a screen. */
  window: "none" | "present" | "missing";
  frameRate: number;
  /** The format the request resolved to, and what is wrong with it. */
  format: RecordingFormat;
  formatProblem: RecordingFormatProblem | null;
  /** The recordings folder; `missing` when its drive is not there. */
  folder: { path: string; isDefault: boolean; missing: boolean };
  microphone: "none" | "present" | "missing";
  /** Whether Record computer sound was asked for, and if it can be. */
  computerSound: "off" | "present" | "missing";
  camera:
    | { state: "none" }
    | { state: "missing" }
    | { state: "present"; width: number; height: number };
  /** Free bytes on the recordings drive; null when it could not be read. */
  freeBytes: number | null;
  /** The length the person planned; one hour when omitted. */
  plannedMinutes?: PlannedMinutes;
  /**
   * The codec the small preset would use here, null when the computer has no
   * hardware encoder; when omitted, the format's own codec (H.264 if the
   * format is lossless).
   */
  highQualityCodec?: RecordingCodec | null;
  /**
   * The codec the lean preset would use here (HEVC when the computer has it,
   * else H.264), null without a hardware encoder; when omitted, the format's
   * own codec if it is lean, else HEVC.
   */
  leanCodec?: RecordingCodec | null;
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
 * The size model of the take the facts describe, in `format` (the request's
 * own by default): the same estimate the check words and the disk watch of a
 * running take starts from.
 */
export function estimateForFacts(
  facts: RecordingCheckFacts,
  format: RecordingFormat = facts.format,
): TakeEstimate {
  const size = facts.screen ?? { width: 0, height: 0 };
  const hasSound =
    facts.microphone === "present" || facts.computerSound === "present";
  return estimateTakeBytesPerMinute({
    width: size.width,
    height: size.height,
    frameRate: facts.frameRate,
    format,
    camera:
      facts.camera.state === "present"
        ? { width: facts.camera.width, height: facts.camera.height }
        : null,
    audioChannels: hasSound ? 2 : 0,
    sampleRate: 48_000,
    // Both sounds recorded: each also kept as its own file.
    stemFiles:
      facts.microphone === "present" && facts.computerSound === "present"
        ? 2
        : 0,
  });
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
  if (facts.window === "missing")
    add("block", "window", recordingCheckMessages.windowGone);
  else if (facts.screen === null)
    add("block", "screen", recordingIssues.device);
  if (facts.folder.missing)
    add("block", "folder", recordingCheckMessages.folderMissing);
  if (facts.formatProblem === "fallback")
    add("warn", "format", recordingCheckMessages.formatFallback);
  else if (facts.formatProblem === "no_encoder")
    add("block", "format", recordingCheckMessages.noEncoder);
  else if (facts.formatProblem === "codec_unavailable")
    add("block", "format", recordingCheckMessages.codecUnavailable);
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
  const take = (format: RecordingFormat) => estimateForFacts(facts, format);
  const estimate = take(facts.format);
  const perMinute = Math.max(1, estimate.total);
  const peak = Math.max(1, estimate.peak);
  const highCodec =
    facts.highQualityCodec === undefined
      ? facts.format.quality === "high_quality"
        ? facts.format.codec
        : "h264"
      : facts.highQualityCodec;
  const leanCodec =
    facts.leanCodec === undefined
      ? facts.format.quality === "lean"
        ? facts.format.codec
        : "hevc"
      : facts.leanCodec;
  const waitingCodec =
    facts.leanCodec === undefined
      ? facts.format.quality === "waiting"
        ? facts.format.codec
        : "hevc"
      : facts.leanCodec;
  const perHour = (format: RecordingFormat) =>
    Math.max(1, take(format).total * 60);
  const planned = facts.plannedMinutes ?? defaultPlannedMinutes;

  let minutes: number | null = null;
  if (facts.freeBytes === null)
    add("warn", "disk", recordingCheckMessages.diskUnknown);
  else {
    minutes = minutesThatFit(facts.freeBytes, peak);
    if (minutes < blockBelowMinutes)
      add(
        "block",
        "disk",
        minutes === 0
          ? recordingCheckMessages.diskNone
          : recordingCheckMessages.diskBlock(minutes),
      );
    else if (planned > 0 && minutes < planned)
      add(
        "warn",
        "disk",
        recordingCheckMessages.diskWarn(
          driveName(facts.folder.path),
          minutes,
          planned,
        ),
      );
  }
  const status = problems.reduce<RecordingCheckStatus>(
    (all, problem) => worst(all, problem.severity),
    "ok",
  );
  return {
    status,
    free_bytes: facts.freeBytes,
    format: {
      quality: facts.format.quality,
      codec: facts.format.quality === "lossless" ? null : facts.format.codec,
    },
    folder: { path: facts.folder.path, is_default: facts.folder.isDefault },
    bytes_per_minute: perMinute,
    per_hour_bytes: {
      lossless: perHour({ quality: "lossless" }),
      high_quality:
        highCodec === null
          ? null
          : perHour({ quality: "high_quality", codec: highCodec }),
      lean:
        leanCodec === null
          ? null
          : perHour({ quality: "lean", codec: leanCodec }),
      waiting:
        waitingCodec === null
          ? null
          : perHour({ quality: "waiting", codec: waitingCodec }),
    },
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
    "format",
    "folder",
    "bytes_per_minute",
    "per_hour_bytes",
    "minutes",
    "problems",
  ]);
  const format = exact(view.format, ["quality", "codec"]);
  if (
    !["lean", "waiting", "high_quality", "lossless"].includes(
      format.quality as string,
    )
  )
    invalid();
  if (
    format.codec !== null &&
    !recordingCodecs.includes(format.codec as RecordingCodec)
  )
    invalid();
  if ((format.quality !== "lossless") !== (format.codec !== null)) invalid();
  const folder = exact(view.folder, ["path", "is_default"]);
  if (
    typeof folder.path !== "string" ||
    folder.path.length < 1 ||
    folder.path.length > 1024 ||
    /[\u0000-\u001f\u007f]/u.test(folder.path) ||
    typeof folder.is_default !== "boolean"
  )
    invalid();
  if (!["ok", "warn", "block"].includes(view.status as string)) invalid();
  if (view.free_bytes !== null) whole(view.free_bytes, Number.MAX_SAFE_INTEGER);
  whole(view.bytes_per_minute, Number.MAX_SAFE_INTEGER);
  const perHour = exact(view.per_hour_bytes, [
    "lossless",
    "high_quality",
    "lean",
    "waiting",
  ]);
  for (const key of ["lossless", "high_quality", "lean", "waiting"] as const)
    if (perHour[key] !== null) whole(perHour[key], Number.MAX_SAFE_INTEGER);
  if (view.minutes !== null) whole(view.minutes, maxReportedMinutes);
  if (!Array.isArray(view.problems) || view.problems.length > 16) invalid();
  let level: RecordingCheckStatus = "ok";
  for (const problem of view.problems) {
    const item = exact(problem, ["severity", "source", "message"]);
    if (item.severity !== "warn" && item.severity !== "block") invalid();
    if (!checkSources.includes(item.source as RecordingCheckSource)) invalid();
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
