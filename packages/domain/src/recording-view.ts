import { assertMediaSummary, type MediaSummary } from "./library.ts";

/**
 * Renderer-visible screen recording state. Device names for FFmpeg, file
 * paths and capture logs stay in main; the renderer only sends opaque ids.
 */
export interface RecordingDisplay {
  id: string;
  label: string;
  width: number;
  height: number;
  primary: boolean;
}

export interface RecordingMicrophone {
  id: string;
  label: string;
}

export interface RecordingCamera {
  id: string;
  label: string;
}

/** A top-level window that can be recorded (Windows). */
export interface RecordingWindow {
  id: string;
  /** The window's title, as the person knows it. */
  label: string;
  width: number;
  height: number;
}

/** The video codecs of the small recording preset. */
export type RecordingCodec = "h264" | "hevc";
export const recordingCodecs: readonly RecordingCodec[] = ["h264", "hevc"];

/**
 * How a take is stored. `lean` ("Smaller files", the default) is a hardware
 * encode with a bitrate cap (HEVC, else H.264; recording-rates.ts).
 * `waiting` is for hours of an unchanging screen: the screen only (no camera)
 * at 5 fps and about 1 Mbit/s (recording-rates.ts), whatever frame rate or
 * camera the request names.
 * `high_quality` is the small preset: a hardware
 * encoder at constant quality (the default whenever this computer has one).
 * `lossless` keeps every captured sample (FFV1); it is a deliberate choice for
 * footage that will be edited heavily (ADR 0009 departure, docs/06).
 */
export type RecordingQuality = "lean" | "waiting" | "high_quality" | "lossless";
export const recordingQualities: readonly RecordingQuality[] = [
  "lean",
  "waiting",
  "high_quality",
  "lossless",
];

/** How the Windows screen picture is read. */
export type RecordingCaptureMethod = "auto" | "ddagrab" | "gdigrab";
export const recordingCaptureMethods: readonly RecordingCaptureMethod[] = [
  "auto",
  "ddagrab",
  "gdigrab",
];

export interface RecordingDevices {
  displays: RecordingDisplay[];
  /** Windows that can be recorded instead of a screen; empty elsewhere. */
  windows: RecordingWindow[];
  microphones: RecordingMicrophone[];
  cameras: RecordingCamera[];
  /**
   * The codecs this computer can encode in hardware for the small preset
   * (H.264 first); empty means only lossless can be recorded.
   */
  hardware_codecs: RecordingCodec[];
  /** Whether this computer can record its own sound (what it plays). */
  desktop_audio: boolean;
  /** Set when recording is not possible on this device. */
  message: string | null;
}

/** Part of a display to record, in its physical pixels. */
export interface RecordingRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The lengths a person can plan a recording for (owner decision U-010). 0 is
 * "No limit": the take runs until it is stopped, and only the free space on
 * the drive bounds it. For a planned length the check warns when the drive
 * holds fewer safe minutes than that.
 */
export const plannedMinuteChoices = [0, 15, 30, 60, 120, 180] as const;
export type PlannedMinutes = (typeof plannedMinuteChoices)[number];

/** The planned length when none is chosen: no limit. */
export const defaultPlannedMinutes: PlannedMinutes = 0;

/** The frame rates a recording can use: film, PAL video, and the two screen rates. */
export const recordingFrameRates = [24, 25, 30, 60] as const;
export type RecordingFrameRate = (typeof recordingFrameRates)[number];

export function isRecordingFrameRate(
  value: unknown,
): value is RecordingFrameRate {
  return recordingFrameRates.includes(value as RecordingFrameRate);
}

export function isPlannedMinutes(value: unknown): value is PlannedMinutes {
  return plannedMinuteChoices.includes(value as PlannedMinutes);
}

export interface RecordingStartRequest {
  schema_version: "1.0";
  display_id: string;
  microphone_id: string | null;
  /** A camera recorded alongside the screen; omitted for none. */
  camera_id?: string | null;
  /** Also record the computer's own sound; omitted means not. */
  desktop_audio?: boolean;
  /** Omitted to record the whole display. */
  region?: RecordingRegion;
  /**
   * Omitted means the small preset when this computer has a hardware encoder
   * and lossless otherwise (the check says which). Asking for
   * `high_quality` explicitly on a computer without one is refused.
   */
  quality?: RecordingQuality;
  /** The small preset's codec; omitted means H.264. */
  codec?: RecordingCodec;
  /** 30 when omitted. */
  frame_rate?: RecordingFrameRate;
  /** Windows: auto (Desktop Duplication where it is certain) when omitted. */
  capture_method?: RecordingCaptureMethod;
  /**
   * Record this window (an id from `windows`) instead of the display; the
   * display id is still sent, but only the window is recorded. Not with a
   * region.
   */
  window_id?: string | null;
  /**
   * The length the person plans to record, for the recording check only: it
   * warns when the drive holds less. One hour when omitted; Start ignores it.
   */
  planned_minutes?: PlannedMinutes;
  /**
   * Record for this shot of the active project's plan (D2). Main checks it
   * against the plan at Start and links the finished take to the shot at
   * Stop (or when an interrupted take is recovered). Omitted means none.
   */
  plan_shot_id?: string;
}

/** Ask main to let the user drag out an area of a display. */
export interface RecordingRegionRequest {
  schema_version: "1.0";
  display_id: string;
}

/** The chosen area, or null when the user cancelled. */
export interface RecordingRegionResult {
  region: RecordingRegion | null;
}

/** A take cut short by a crash or forced quit, offered for recovery. */
export interface InterruptedTake {
  id: string;
  /** When the take started (ISO 8601). */
  createdAt: string;
}

export interface InterruptedTakes {
  takes: InterruptedTake[];
}

export interface InterruptedTakeRequest {
  schema_version: "1.0";
  take_id: string;
}

/** Smallest area worth recording, in physical pixels. */
export const minimumRegionSize = 64;

export type RecordingStatus =
  | "idle"
  | "starting"
  | "recording"
  | "paused"
  | "finishing"
  | "finished"
  | "failed";

export interface RecordingView {
  status: RecordingStatus;
  elapsedUs: number;
  /** Frames FFmpeg had to repeat or drop because capture fell behind. */
  missedFrames: number;
  /** The imported take once finished. */
  media: MediaSummary | null;
  message: string | null;
  /**
   * Markers dropped into the take so far (docs/06). Main always sends it;
   * it is optional only so older fixtures stay valid.
   */
  markers?: number;
}

export const recordingIssues = Object.freeze({
  unavailable: "Screen recording needs FFmpeg screen capture on this device.",
  wayland:
    "Screen recording needs an X11 session on Linux. Sign in with an X11 session to record.",
  busy: "A recording is already in progress.",
  device: "The selected screen or microphone is no longer available.",
  windowGone: "The window you chose is no longer open. Choose it again.",
  noEncoder:
    "This computer has no video encoder for the small recording format. Choose lossless instead.",
  codecUnavailable:
    "This computer cannot record in the chosen video format. Choose H.264, or lossless.",
  folderMissing:
    "The recordings folder is not available. Connect its drive, or choose another folder or the default one.",
  folderNotWritable: "That folder cannot be written to. Choose another folder.",
  start:
    "Recording could not start. Check screen and microphone permissions and try again.",
  microphone:
    "The microphone could not be opened. Close other apps that use it, or choose another microphone, then try again.",
  camera:
    "The camera could not be opened. Close other apps that use it, or choose another camera, then try again.",
  desktopAudio:
    "The computer sound could not be recorded. Turn off Record computer sound, or try again.",
  interrupted:
    "Recording stopped unexpectedly. The part recorded so far was kept.",
  diskFull: "Recording stopped: the disk is full. The take is saved.",
  finish: "The recording could not be saved. Try recording again.",
  extras:
    "The recording was saved, but its markers or separate sound files could not be kept.",
  planShot:
    "That shot is not in the plan. Choose another shot, or record without one.",
  planLink:
    "The recording was saved, but it could not be linked to its shot in the plan. Link it from the plan.",
  empty: "Nothing was recorded.",
  region: "Choose a larger area to record.",
  recover:
    "This recording could not be recovered. You can try again or discard it.",
  regionUnavailable:
    "Recording part of the screen is not available on this device.",
} as const);

/**
 * The warning the bar shows while the drive runs low (the one message with a
 * number in it): "Disk nearly full: about 12 minutes left".
 */
export const diskNearlyFullPattern =
  /^Disk nearly full: about \d{1,5} minutes? left$/u;

const messages = new Set<string>(Object.values(recordingIssues));
const statuses = new Set<string>([
  "idle",
  "starting",
  "recording",
  "paused",
  "finishing",
  "finished",
  "failed",
]);
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u;

function invalid(): never {
  throw new Error("Invalid recording exchange.");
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

function count(value: unknown): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    invalid();
}

function label(value: unknown): void {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 200 ||
    /[\u0000-\u001f\u007f]/u.test(value)
  )
    invalid();
}

function id(value: unknown): void {
  if (typeof value !== "string" || !idPattern.test(value)) invalid();
}

function message(value: unknown): void {
  if (
    value !== null &&
    (typeof value !== "string" ||
      !(messages.has(value) || diskNearlyFullPattern.test(value)))
  )
    invalid();
}

/** A region with non-negative whole-pixel bounds of at least the minimum. */
export function assertRecordingRegion(
  value: unknown,
): asserts value is RecordingRegion {
  const region = exact(value, ["x", "y", "width", "height"]);
  for (const key of ["x", "y", "width", "height"] as const) count(region[key]);
  if (
    (region.width as number) < minimumRegionSize ||
    (region.height as number) < minimumRegionSize ||
    (region.width as number) > 16_384 ||
    (region.height as number) > 16_384
  )
    invalid();
}

const optionalStartKeys = [
  "camera_id",
  "desktop_audio",
  "region",
  "quality",
  "codec",
  "frame_rate",
  "capture_method",
  "window_id",
  "planned_minutes",
  "plan_shot_id",
] as const;

export function assertRecordingStartRequest(
  value: unknown,
): asserts value is RecordingStartRequest {
  const present = optionalStartKeys.filter(
    (key) =>
      value !== null && typeof value === "object" && Object.hasOwn(value, key),
  );
  const request = exact(value, [
    "schema_version",
    "display_id",
    "microphone_id",
    ...present,
  ]);
  if (request.schema_version !== "1.0") invalid();
  id(request.display_id);
  if (request.microphone_id !== null) id(request.microphone_id);
  if (present.includes("camera_id") && request.camera_id !== null)
    id(request.camera_id);
  if (
    present.includes("desktop_audio") &&
    typeof request.desktop_audio !== "boolean"
  )
    invalid();
  if (present.includes("region")) assertRecordingRegion(request.region);
  if (
    present.includes("quality") &&
    !recordingQualities.includes(request.quality as RecordingQuality)
  )
    invalid();
  if (
    present.includes("codec") &&
    !recordingCodecs.includes(request.codec as RecordingCodec)
  )
    invalid();
  if (
    present.includes("frame_rate") &&
    !isRecordingFrameRate(request.frame_rate)
  )
    invalid();
  if (
    present.includes("capture_method") &&
    !recordingCaptureMethods.includes(
      request.capture_method as RecordingCaptureMethod,
    )
  )
    invalid();
  if (
    present.includes("planned_minutes") &&
    !isPlannedMinutes(request.planned_minutes)
  )
    invalid();
  if (
    present.includes("plan_shot_id") &&
    (typeof request.plan_shot_id !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u.test(request.plan_shot_id))
  )
    invalid();
  if (present.includes("window_id") && request.window_id !== null)
    id(request.window_id);
  // A window is recorded whole.
  if (
    present.includes("window_id") &&
    request.window_id !== null &&
    present.includes("region")
  )
    invalid();
}

const takeIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export function assertInterruptedTakes(
  value: unknown,
): asserts value is InterruptedTakes {
  const result = exact(value, ["takes"]);
  if (!Array.isArray(result.takes) || result.takes.length > 32) invalid();
  for (const take of result.takes) {
    const item = exact(take, ["id", "createdAt"]);
    if (typeof item.id !== "string" || !takeIdPattern.test(item.id)) invalid();
    if (
      typeof item.createdAt !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u.test(item.createdAt)
    )
      invalid();
  }
}

export function assertInterruptedTakeRequest(
  value: unknown,
): asserts value is InterruptedTakeRequest {
  const request = exact(value, ["schema_version", "take_id"]);
  if (
    request.schema_version !== "1.0" ||
    typeof request.take_id !== "string" ||
    !takeIdPattern.test(request.take_id)
  )
    invalid();
}

export function assertRecordingRegionRequest(
  value: unknown,
): asserts value is RecordingRegionRequest {
  const request = exact(value, ["schema_version", "display_id"]);
  if (request.schema_version !== "1.0") invalid();
  id(request.display_id);
}

export function assertRecordingRegionResult(
  value: unknown,
): asserts value is RecordingRegionResult {
  const result = exact(value, ["region"]);
  if (result.region !== null) assertRecordingRegion(result.region);
}

export function assertRecordingDevices(
  value: unknown,
): asserts value is RecordingDevices {
  const devices = exact(value, [
    "displays",
    "windows",
    "microphones",
    "cameras",
    "hardware_codecs",
    "desktop_audio",
    "message",
  ]);
  if (typeof devices.desktop_audio !== "boolean") invalid();
  if (
    !Array.isArray(devices.hardware_codecs) ||
    devices.hardware_codecs.length > 2 ||
    new Set(devices.hardware_codecs).size !== devices.hardware_codecs.length ||
    devices.hardware_codecs.some(
      (codec) => !recordingCodecs.includes(codec as RecordingCodec),
    ) ||
    !Array.isArray(devices.windows) ||
    devices.windows.length > 64
  )
    invalid();
  for (const window of devices.windows) {
    const item = exact(window, ["id", "label", "width", "height"]);
    id(item.id);
    label(item.label);
    count(item.width);
    count(item.height);
  }
  if (
    !Array.isArray(devices.displays) ||
    !Array.isArray(devices.microphones) ||
    !Array.isArray(devices.cameras) ||
    devices.displays.length > 16 ||
    devices.microphones.length > 64 ||
    devices.cameras.length > 16
  )
    invalid();
  for (const camera of devices.cameras) {
    const item = exact(camera, ["id", "label"]);
    id(item.id);
    label(item.label);
  }
  for (const display of devices.displays) {
    const item = exact(display, ["id", "label", "width", "height", "primary"]);
    id(item.id);
    label(item.label);
    count(item.width);
    count(item.height);
    if (typeof item.primary !== "boolean") invalid();
  }
  for (const microphone of devices.microphones) {
    const item = exact(microphone, ["id", "label"]);
    id(item.id);
    label(item.label);
  }
  message(devices.message);
}

export function assertRecordingView(
  value: unknown,
): asserts value is RecordingView {
  const hasMarkers =
    value !== null &&
    typeof value === "object" &&
    Object.hasOwn(value, "markers");
  const view = exact(value, [
    "status",
    "elapsedUs",
    "missedFrames",
    "media",
    "message",
    ...(hasMarkers ? ["markers"] : []),
  ]);
  if (typeof view.status !== "string" || !statuses.has(view.status)) invalid();
  if (hasMarkers) {
    count(view.markers);
    if ((view.markers as number) > 200) invalid();
  }
  count(view.elapsedUs);
  count(view.missedFrames);
  if (view.media !== null) assertMediaSummary(view.media);
  if ((view.media !== null) !== (view.status === "finished")) invalid();
  message(view.message);
}

/**
 * A live picture of the chosen camera in the recording dialog. Asking with a
 * camera id starts (or keeps) the preview and returns its newest frame;
 * asking with null stops it. Main reads the camera; the page never does.
 */
export interface CameraPreviewRequest {
  schema_version: "1.0";
  camera_id: string | null;
}

export type CameraPreviewStatus = "off" | "starting" | "live" | "failed";

export interface CameraPreviewView {
  status: CameraPreviewStatus;
  /** The newest frame as a small JPEG, or null. */
  jpeg_base64: string | null;
  /** A plain sentence when the camera could not be shown. */
  message: string | null;
}

/** About 64 kB of JPEG; a 480 pixel wide frame is far smaller. */
export const cameraPreviewMaxBase64 = 512 * 1024;

export function assertCameraPreviewRequest(
  value: unknown,
): asserts value is CameraPreviewRequest {
  const request = exact(value, ["schema_version", "camera_id"]);
  if (request.schema_version !== "1.0") invalid();
  if (request.camera_id !== null) id(request.camera_id);
}

export function assertCameraPreviewView(
  value: unknown,
): asserts value is CameraPreviewView {
  const view = exact(value, ["status", "jpeg_base64", "message"]);
  if (!["off", "starting", "live", "failed"].includes(view.status as string))
    invalid();
  if (
    view.jpeg_base64 !== null &&
    (typeof view.jpeg_base64 !== "string" ||
      view.jpeg_base64.length > cameraPreviewMaxBase64 ||
      !/^[A-Za-z0-9+/]+={0,2}$/u.test(view.jpeg_base64))
  )
    invalid();
  if (
    view.message !== null &&
    (typeof view.message !== "string" || view.message.length > 300)
  )
    invalid();
}

/**
 * Where recordings are written. The page never sends a path: main shows a
 * native folder dialog (`recording:choose-folder`) or restores the default
 * (`recording:reset-folder`) and reports the result for display only.
 */
export interface RecordingFolderView {
  /** The folder, as a path for the person to read. */
  path: string;
  /** True for the app's own folder, false for one the person chose. */
  is_default: boolean;
  /** Free bytes on that folder's drive; null when it cannot be read. */
  free_bytes: number | null;
  /** False when the dialog was cancelled and nothing changed. */
  changed: boolean;
}

export function assertRecordingFolderView(
  value: unknown,
): asserts value is RecordingFolderView {
  const view = exact(value, ["path", "is_default", "free_bytes", "changed"]);
  if (
    typeof view.path !== "string" ||
    view.path.length < 1 ||
    view.path.length > 1024 ||
    /[\u0000-\u001f\u007f]/u.test(view.path) ||
    typeof view.is_default !== "boolean" ||
    typeof view.changed !== "boolean"
  )
    invalid();
  if (view.free_bytes !== null) count(view.free_bytes);
}
