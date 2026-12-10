/**
 * Renderer-visible state of the render queue (docs/18). Several exports wait
 * in main, run one at a time, and survive a restart as a small list. Paths
 * stay in main; the renderer sees file names, folder names and fixed messages.
 */

import {
  assertExportStartRequest,
  exportIssues,
  exportLoudness,
  exportProfiles,
  exportUnsupported,
  type ExportLoudnessChoice,
  type ExportProfileChoice,
  type ExportStartRequest,
} from "./export-view.ts";

export const renderQueueStates = [
  "queued",
  "running",
  "done",
  "failed",
  "cancelled",
  "interrupted",
] as const;
export type RenderQueueState = (typeof renderQueueStates)[number];

/** The most exports that can be added to the queue in one request. */
export const renderQueueMaxEnqueue = 16;
/** The most waiting or running exports at once. */
export const renderQueueMaxActive = 32;

export const renderQueueIssues = Object.freeze({
  interrupted:
    "The app closed before this export finished. Add it to the queue again to retry.",
  noProject: "This project could not be found.",
  full: "The queue is full. Wait for some exports to finish or cancel them.",
} as const);

export interface RenderQueueJobView {
  id: string;
  projectId: string;
  /** The project's name when the export was queued. */
  label: string;
  profile: ExportProfileChoice;
  loudness: ExportLoudnessChoice;
  /** The project's clips are rendered after the video. */
  withClips: boolean;
  state: RenderQueueState;
  phase: "rendering" | "verifying" | null;
  /** Between 0 and 1 while running, otherwise null. */
  fraction: number | null;
  /** The finished video's file name, never a path. */
  fileName: string | null;
  /** The name of the folder the export is written to, never a path. */
  folderName: string;
  message: string | null;
}

export interface RenderQueueView {
  /** Oldest first: the order the exports run in. */
  jobs: RenderQueueJobView[];
}

export interface RenderQueueRequest {
  schema_version: "1.0";
}

export interface RenderQueueEnqueueRequest extends RenderQueueRequest {
  /** Several presets of one project, or several projects. */
  jobs: ExportStartRequest[];
}

export interface RenderQueueJobRequest extends RenderQueueRequest {
  job_id: string;
}

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/u;
const messageSet = new Set<string>([
  ...Object.values(renderQueueIssues),
  ...Object.values(exportIssues),
  ...exportUnsupported,
]);

/** True for the fixed messages a queue entry may carry. */
export function isRenderQueueMessage(value: string): boolean {
  return messageSet.has(value);
}

function invalid(): never {
  throw new Error("Invalid render queue exchange.");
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

export function assertRenderQueueRequest(
  value: unknown,
): asserts value is RenderQueueRequest {
  if (exact(value, ["schema_version"]).schema_version !== "1.0") invalid();
}

export function assertRenderQueueJobRequest(
  value: unknown,
): asserts value is RenderQueueJobRequest {
  const request = exact(value, ["schema_version", "job_id"]);
  if (
    request.schema_version !== "1.0" ||
    typeof request.job_id !== "string" ||
    !idPattern.test(request.job_id)
  )
    invalid();
}

export function assertRenderQueueEnqueueRequest(
  value: unknown,
): asserts value is RenderQueueEnqueueRequest {
  const request = exact(value, ["schema_version", "jobs"]);
  if (
    request.schema_version !== "1.0" ||
    !Array.isArray(request.jobs) ||
    request.jobs.length < 1 ||
    request.jobs.length > renderQueueMaxEnqueue
  )
    invalid();
  for (const job of request.jobs) assertExportStartRequest(job);
}

function plainName(value: unknown, max: number): void {
  if (
    typeof value !== "string" ||
    !value.length ||
    value.length > max ||
    /[\\/\u0000-\u001f\u007f]/u.test(value)
  )
    invalid();
}

export function assertRenderQueueView(
  value: unknown,
): asserts value is RenderQueueView {
  const view = exact(value, ["jobs"]);
  if (!Array.isArray(view.jobs) || view.jobs.length > 200) invalid();
  const ids = new Set<string>();
  let running = 0;
  for (const raw of view.jobs) {
    const job = exact(raw, [
      "id",
      "projectId",
      "label",
      "profile",
      "loudness",
      "withClips",
      "state",
      "phase",
      "fraction",
      "fileName",
      "folderName",
      "message",
    ]);
    if (
      typeof job.id !== "string" ||
      !idPattern.test(job.id) ||
      ids.has(job.id) ||
      typeof job.projectId !== "string" ||
      !idPattern.test(job.projectId) ||
      !exportProfiles.includes(job.profile as ExportProfileChoice) ||
      !exportLoudness.includes(job.loudness as ExportLoudnessChoice) ||
      typeof job.withClips !== "boolean" ||
      !renderQueueStates.includes(job.state as RenderQueueState)
    )
      invalid();
    ids.add(job.id);
    plainName(job.label, 120);
    plainName(job.folderName, 255);
    const active = job.state === "running";
    if (active) running++;
    if (
      active !== (job.fraction !== null) ||
      (job.phase !== null && !active) ||
      (job.phase !== null &&
        job.phase !== "rendering" &&
        job.phase !== "verifying") ||
      (job.fraction !== null &&
        (typeof job.fraction !== "number" ||
          !Number.isFinite(job.fraction) ||
          job.fraction < 0 ||
          job.fraction > 1))
    )
      invalid();
    if (job.fileName !== null) {
      plainName(job.fileName, 255);
      if (!/\.(mkv|mp4)$/iu.test(job.fileName as string)) invalid();
    }
    if ((job.state === "done") !== (job.fileName !== null)) invalid();
    if (job.message !== null && !messageSet.has(job.message as string))
      invalid();
    if (job.state === "failed" && job.message === null) invalid();
  }
  if (running > 1) invalid();
}

export function emptyRenderQueueView(): RenderQueueView {
  return { jobs: [] };
}
