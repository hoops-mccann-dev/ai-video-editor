/** Renderer-visible export state. Paths stay in main; only the file name is shown. */

import {
  assertShortExportOptions,
  type ShortExportOptions,
} from "./short-clips-view.ts";

/**
 * The master is the default and the only lossless choice. The others are
 * explicit lossy share copies: a generic smaller MP4 and the YouTube presets
 * (1080p, 1440p, 4K H.264 with AAC at 48 kHz).
 */
export const exportProfiles = [
  "lossless_master",
  "smaller_mp4",
  "youtube_1080p",
  "youtube_1440p",
  "youtube_4k",
] as const;
export type ExportProfileChoice = (typeof exportProfiles)[number];

/**
 * Loudness of the exported audio: as the project's Volume setting says
 * (to -16 LUFS when it is on, untouched otherwise), or normalised to a fixed
 * target for this export (-14 LUFS is YouTube's reference level).
 */
export const exportLoudness = ["project", "-16", "-14"] as const;
export type ExportLoudnessChoice = (typeof exportLoudness)[number];

export const exportIssues = Object.freeze({
  busy: "Another export is running. Wait for it or cancel it first.",
  inactive: "Open this project before exporting.",
  failed: "The export could not be completed. Your project is unchanged.",
  verification:
    "The exported file did not match the edited draft, so it was not saved.",
  cancelled: "Export cancelled. No file was saved.",
  storage:
    "The export finished but its record could not be saved. The file is in place.",
  tools: "FFmpeg is needed to export. Install FFmpeg and try again.",
  integrity:
    "The edit could not be checked, so nothing was exported. Reopen the project and try again.",
  sourceMissing:
    "A video file of this project is missing. Go to Home to find it again.",
  noClips:
    "There are no current clips to render. Find clips in Clips first, or turn clips off.",
  queueIncomplete:
    "The video was saved, but some clips could not be rendered. The others are saved.",
  queueCancelled:
    "The video was saved. The clips that were not finished were cancelled.",
} as const);

/** Fixed explanations for drafts the verified exporter refuses to convert. */
export const exportUnsupported = Object.freeze([
  "This video's pixel format cannot be exported losslessly yet.",
  "This video's dimensions cannot be exported.",
  "Non-square pixels cannot be exported yet.",
  "Interlaced video cannot be exported yet.",
  "Rotated video cannot be exported yet.",
  "Variable frame rate video cannot be exported yet.",
  "This video's frame timing cannot be verified.",
  "This audio format cannot be exported losslessly yet.",
  "Audio that starts after the video cannot be exported yet.",
  "This audio channel layout cannot be exported yet.",
  "These sources use different video or audio formats. Exporting them together needs a conversion that is not available yet.",
  "This draft has no exportable clips.",
  "This draft has no exportable frames.",
  "A clip has an invalid source range.",
  "A clip refers to an unknown source.",
  "This source has no video stream.",
  "This source cannot be read.",
  "Graphics cannot be drawn on video of this precision yet.",
  "Music and sound effects need a recording that has audio to mix them into.",
  "A music or sound file of this video is missing or was changed. Add it again in Magic Edit.",
] as const);

export type { ShortExportOptions };

const messageSet = new Set<string>([
  ...Object.values(exportIssues),
  ...exportUnsupported,
]);

export interface ExportResultView {
  fileName: string;
  /** The name of the folder it was saved in, such as "Videos"; never a path. */
  folderName: string;
  profile: ExportProfileChoice;
  durationUs: number;
  frameCount: number;
  outputBytes: number;
  /** Decoded output equals the canonical render (master only). */
  samplesEqual: boolean;
  draftSequence: number;
  /** SubRip captions written beside the video, if any. */
  captionsFileName: string | null;
  /** Captions were drawn into the exported frames. */
  captionsBurnedIn: boolean;
  /** Audio was cleaned (noise reduction and/or loudness) before encoding. */
  audioCleaned: boolean;
  /** The loudness the audio was normalised to, or null when it was not. */
  loudnessLufs: -16 | -14 | null;
}

export const queueItemStates = [
  "waiting",
  "running",
  "done",
  "failed",
  "cancelled",
] as const;
export type QueueItemState = (typeof queueItemStates)[number];

/** One render of a queued export: the main video, then each clip. */
export interface ExportQueueItem {
  kind: "video" | "short";
  /** "Video", or the clip's title. */
  label: string;
  state: QueueItemState;
  /** Progress of this item while it runs. */
  fraction: number | null;
  /** The file name once the item is written, never a path. */
  fileName: string | null;
}

export interface ExportView {
  status: "idle" | "running" | "cancelling" | "completed" | "failed";
  projectId: string | null;
  profile: ExportProfileChoice | null;
  phase: "rendering" | "verifying" | null;
  /** Completion between 0 and 1 while running (of the current item in a queue). */
  fraction: number | null;
  result: ExportResultView | null;
  message: string | null;
  /** The items of a queued export (video, then clips); null for a single export. */
  queue: ExportQueueItem[] | null;
}

export interface ExportProjectRequest {
  schema_version: "1.0";
  project_id: string;
}

export interface ExportStartRequest extends ExportProjectRequest {
  profile: ExportProfileChoice;
  loudness: ExportLoudnessChoice;
  /**
   * Render the project's current clips after the video, with these clip
   * options, into the folder the video is saved in; null for the video only.
   */
  shorts: ShortExportOptions | null;
}

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/u;

function invalid(): never {
  throw new Error("Invalid export exchange.");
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
    Object.getOwnPropertySymbols(value).length !== 0 ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    invalid();
  return value as Record<string, unknown>;
}

function nonNegative(value: unknown): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    invalid();
}

function profile(value: unknown): asserts value is ExportProfileChoice {
  if (!exportProfiles.includes(value as ExportProfileChoice)) invalid();
}

export function assertExportProjectRequest(
  value: unknown,
): asserts value is ExportProjectRequest {
  const request = exact(value, ["schema_version", "project_id"]);
  if (
    request.schema_version !== "1.0" ||
    typeof request.project_id !== "string" ||
    !idPattern.test(request.project_id)
  )
    invalid();
}

export function assertExportStartRequest(
  value: unknown,
): asserts value is ExportStartRequest {
  const request = exact(value, [
    "schema_version",
    "project_id",
    "profile",
    "loudness",
    "shorts",
  ]);
  if (
    request.schema_version !== "1.0" ||
    typeof request.project_id !== "string" ||
    !idPattern.test(request.project_id)
  )
    invalid();
  profile(request.profile);
  if (!exportLoudness.includes(request.loudness as ExportLoudnessChoice))
    invalid();
  if (request.shorts !== null) assertShortExportOptions(request.shorts);
}

/** A file name only: no directory separators, control characters or drive. */
function fileName(value: unknown): void {
  if (
    typeof value !== "string" ||
    !value.length ||
    value.length > 255 ||
    /[\\/:\u0000-\u001f\u007f]/u.test(value) ||
    !/\.(mkv|mp4)$/iu.test(value)
  )
    invalid();
}

function assertQueue(queue: unknown, status: string): void {
  if (!Array.isArray(queue) || queue.length < 2 || queue.length > 65) invalid();
  let running = 0;
  queue.forEach((raw, index) => {
    const item = exact(raw, ["kind", "label", "state", "fraction", "fileName"]);
    if (
      item.kind !== (index === 0 ? "video" : "short") ||
      typeof item.label !== "string" ||
      !item.label.length ||
      item.label.length > 120 ||
      /[\u0000-\u001f\u007f]/u.test(item.label) ||
      !queueItemStates.includes(item.state as QueueItemState)
    )
      invalid();
    const active = item.state === "running";
    if (active) running++;
    if (
      active !== (item.fraction !== null) ||
      (item.fraction !== null &&
        (typeof item.fraction !== "number" ||
          !Number.isFinite(item.fraction) ||
          item.fraction < 0 ||
          item.fraction > 1))
    )
      invalid();
    if (item.fileName !== null) fileName(item.fileName);
    if ((item.state === "done") !== (item.fileName !== null)) invalid();
  });
  // An item runs only while the export runs, and one at a time.
  if (
    running > 1 ||
    (running === 1 && status !== "running" && status !== "cancelling")
  )
    invalid();
}

export function assertExportView(value: unknown): asserts value is ExportView {
  const view = exact(value, [
    "status",
    "projectId",
    "profile",
    "phase",
    "fraction",
    "result",
    "message",
    "queue",
  ]);
  if (
    !["idle", "running", "cancelling", "completed", "failed"].includes(
      view.status as string,
    )
  )
    invalid();
  if (
    view.projectId !== null &&
    (typeof view.projectId !== "string" || !idPattern.test(view.projectId))
  )
    invalid();
  if (view.profile !== null) profile(view.profile);
  if (
    view.phase !== null &&
    view.phase !== "rendering" &&
    view.phase !== "verifying"
  )
    invalid();
  if (
    view.fraction !== null &&
    (typeof view.fraction !== "number" ||
      !Number.isFinite(view.fraction) ||
      view.fraction < 0 ||
      view.fraction > 1)
  )
    invalid();
  if (view.message !== null && !messageSet.has(view.message as string))
    invalid();
  const running = view.status === "running" || view.status === "cancelling";
  if (
    running !== (view.fraction !== null) ||
    (view.status === "running") !== (view.phase !== null) ||
    (view.status === "completed") !== (view.result !== null) ||
    (view.status === "idle" &&
      (view.projectId !== null ||
        view.profile !== null ||
        view.message !== null ||
        view.queue !== null)) ||
    (view.status !== "idle" &&
      (view.projectId === null || view.profile === null)) ||
    (view.status === "failed" && view.message === null)
  )
    invalid();
  if (view.queue !== null) assertQueue(view.queue, view.status as string);
  if (view.result !== null) {
    const result = exact(view.result, [
      "fileName",
      "folderName",
      "profile",
      "durationUs",
      "frameCount",
      "outputBytes",
      "samplesEqual",
      "draftSequence",
      "captionsFileName",
      "captionsBurnedIn",
      "audioCleaned",
      "loudnessLufs",
    ]);
    if (
      typeof result.captionsBurnedIn !== "boolean" ||
      typeof result.audioCleaned !== "boolean" ||
      (result.loudnessLufs !== null &&
        result.loudnessLufs !== -16 &&
        result.loudnessLufs !== -14)
    )
      invalid();
    if (
      result.captionsFileName !== null &&
      (typeof result.captionsFileName !== "string" ||
        result.captionsFileName.length > 255 ||
        !/^[^\\/:\u0000-\u001f\u007f]+\.srt$/u.test(result.captionsFileName))
    )
      invalid();
    fileName(result.fileName);
    if (
      typeof result.folderName !== "string" ||
      result.folderName.length < 1 ||
      result.folderName.length > 255 ||
      /[\\/\u0000-\u001f\u007f]/u.test(result.folderName)
    )
      invalid();
    profile(result.profile);
    nonNegative(result.durationUs);
    nonNegative(result.frameCount);
    nonNegative(result.outputBytes);
    nonNegative(result.draftSequence);
    if (typeof result.samplesEqual !== "boolean") invalid();
    if (result.profile === "lossless_master" && result.samplesEqual !== true)
      invalid();
  }
}

export function idleExportView(): ExportView {
  return {
    status: "idle",
    projectId: null,
    profile: null,
    phase: null,
    fraction: null,
    result: null,
    message: null,
    queue: null,
  };
}
