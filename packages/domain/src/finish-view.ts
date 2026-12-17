/**
 * "Finish and publish" (decision U-013, docs/urushi/FINISH-AND-PUBLISH.md):
 * one explicit request exports the finished video, writes its publishing
 * text, draws a thumbnail, optionally renders the proposed Shorts and gets a
 * PRIVATE YouTube upload ready. The upload itself waits for a separate
 * approval. These are the renderer-visible shapes and the pure rules; the
 * view carries no path, token or log.
 */
import type { PublishKit } from "./publish.ts";
import {
  publishProposalFields,
  type PublishProposal,
  type PublishProposalField,
} from "./publish-proposal.ts";
import {
  youtubeUploadStates,
  type YoutubeUploadState,
} from "./youtube-upload.ts";

/** The YouTube delivery presets a finish run may export. */
export const finishPresets = [
  "youtube_1080p",
  "youtube_1440p",
  "youtube_4k",
] as const;
export type FinishPreset = (typeof finishPresets)[number];

export const finishStageIds = [
  "export",
  "text",
  "thumbnail",
  "shorts",
  "upload",
] as const;
export type FinishStageId = (typeof finishStageIds)[number];

export const finishStageStatuses = [
  "pending",
  "running",
  "done",
  "skipped",
  "failed",
] as const;
export type FinishStageStatus = (typeof finishStageStatuses)[number];

export const finishStates = [
  "running",
  "awaiting_approval",
  "uploading",
  "done",
  "ready_without_upload",
  "failed",
  "cancelled",
  "interrupted",
] as const;
export type FinishState = (typeof finishStates)[number];

/** True while the run works by itself and the button means "cancel". */
export function finishActive(state: FinishState): boolean {
  return state === "running" || state === "uploading";
}

/** The only privacy a finish run ever asks YouTube for. */
export const finishUploadChoices = Object.freeze({
  privacy: "private" as const,
  publish_at: null,
  allow_duplicate: false,
  thumbnail: true,
});

export const finishLimits = Object.freeze({
  message: 300,
  note: 160,
  /** Runs kept in app data (the newest of each project, oldest dropped). */
  kept: 20,
});

export const finishMessages = Object.freeze({
  interrupted:
    "The app closed while this was running. Start it again to retry; nothing was uploaded.",
  uploadInterrupted:
    "The app closed during the upload. The video may be on YouTube as private; check Publish for its receipt before uploading again.",
  uploadBusy:
    "Another upload is still running. Wait for it to finish, then approve again.",
  noUploadClient:
    "Ready. To upload from here, add your own Google client (see the YouTube upload guide) and connect your account in Publish.",
  notConnected:
    "Ready. Connect your Google account in Publish, then upload the private video from there.",
  awaiting:
    "Everything is ready. Approve to upload the video to YouTube as private.",
  cancelled: "Cancelled. Nothing was uploaded.",
  busy: "Another finish run is still working.",
  notAwaiting: "This run is not waiting for approval.",
  unknownRun: "That run is no longer there.",
});

export interface FinishStageView {
  id: FinishStageId;
  status: FinishStageStatus;
  /** One short plain sentence, or null. */
  note: string | null;
}

export interface FinishUploadView {
  state: YoutubeUploadState;
  /** 0..1 while the file is being sent, otherwise null. */
  progress: number | null;
  /** The video's address once uploaded, otherwise null. */
  url: string | null;
}

export interface FinishView {
  run_id: string;
  project_id: string;
  state: FinishState;
  /** The stage in progress, or null when none is. */
  stage: FinishStageId | null;
  /** Overall progress, 0..1. */
  progress: number;
  stages: FinishStageView[];
  presets: FinishPreset[];
  include_shorts: boolean;
  /** The privacy the upload is (or was) sent with: always "private". */
  privacy: "private";
  upload: FinishUploadView | null;
  message: string | null;
}

export interface FinishStartRequest {
  schema_version: "1.0";
  project_id: string;
  presets: FinishPreset[];
  include_shorts: boolean;
}

export interface FinishProjectRequest {
  schema_version: "1.0";
  project_id: string;
}

export interface FinishRunRequest extends FinishProjectRequest {
  run_id: string;
}

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/u;

function invalid(): never {
  throw new Error("Invalid finish exchange.");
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

function id(value: unknown): void {
  if (typeof value !== "string" || !idPattern.test(value)) invalid();
}

export function assertFinishStartRequest(
  value: unknown,
): asserts value is FinishStartRequest {
  const request = exact(value, [
    "schema_version",
    "project_id",
    "presets",
    "include_shorts",
  ]);
  if (request.schema_version !== "1.0") invalid();
  id(request.project_id);
  const presets = request.presets;
  if (
    !Array.isArray(presets) ||
    presets.length < 1 ||
    presets.length > finishPresets.length ||
    new Set(presets).size !== presets.length ||
    presets.some((preset) => !finishPresets.includes(preset as FinishPreset))
  )
    invalid();
  if (typeof request.include_shorts !== "boolean") invalid();
}

export function assertFinishProjectRequest(
  value: unknown,
): asserts value is FinishProjectRequest {
  const request = exact(value, ["schema_version", "project_id"]);
  if (request.schema_version !== "1.0") invalid();
  id(request.project_id);
}

export function assertFinishRunRequest(
  value: unknown,
): asserts value is FinishRunRequest {
  const request = exact(value, ["schema_version", "project_id", "run_id"]);
  if (request.schema_version !== "1.0") invalid();
  id(request.project_id);
  id(request.run_id);
}

function text(value: unknown, max: number): void {
  if (
    typeof value !== "string" ||
    value.length > max ||
    // Control characters and path-like text never reach the window.
    /[\u0000-\u001f\u007f]/u.test(value) ||
    /(?:(?:^|[\s"'(])[A-Za-z]:[\\/]|\\\\|(?:^|\s)\/(?:home|Users|tmp|var|mnt)\/)/u.test(
      value,
    )
  )
    invalid();
}

export function assertFinishView(value: unknown): asserts value is FinishView {
  const view = exact(value, [
    "run_id",
    "project_id",
    "state",
    "stage",
    "progress",
    "stages",
    "presets",
    "include_shorts",
    "privacy",
    "upload",
    "message",
  ]);
  id(view.run_id);
  id(view.project_id);
  if (!finishStates.includes(view.state as FinishState)) invalid();
  if (view.stage !== null && !finishStageIds.includes(view.stage as never))
    invalid();
  if (
    typeof view.progress !== "number" ||
    !(view.progress >= 0 && view.progress <= 1)
  )
    invalid();
  if (
    !Array.isArray(view.stages) ||
    view.stages.length !== finishStageIds.length
  )
    invalid();
  for (const [index, entry] of (view.stages as unknown[]).entries()) {
    const stage = exact(entry, ["id", "status", "note"]);
    if (
      stage.id !== finishStageIds[index] ||
      !finishStageStatuses.includes(stage.status as FinishStageStatus)
    )
      invalid();
    if (stage.note !== null) text(stage.note, finishLimits.note);
  }
  const presets = view.presets;
  if (
    !Array.isArray(presets) ||
    presets.length < 1 ||
    presets.some((preset) => !finishPresets.includes(preset as never))
  )
    invalid();
  if (typeof view.include_shorts !== "boolean") invalid();
  if (view.privacy !== "private") invalid();
  if (view.upload !== null) {
    const upload = exact(view.upload, ["state", "progress", "url"]);
    if (!youtubeUploadStates.includes(upload.state as YoutubeUploadState))
      invalid();
    if (
      upload.progress !== null &&
      !(
        typeof upload.progress === "number" &&
        upload.progress >= 0 &&
        upload.progress <= 1
      )
    )
      invalid();
    if (
      upload.url !== null &&
      !(
        typeof upload.url === "string" &&
        /^https:\/\/youtu\.be\/[A-Za-z0-9_-]{6,32}$/u.test(upload.url)
      )
    )
      invalid();
  }
  if (view.message !== null) text(view.message, finishLimits.message);
}

export function assertFinishViewOrNull(
  value: unknown,
): asserts value is FinishView | null {
  if (value !== null) assertFinishView(value);
}

/**
 * Which proposal fields a finish run may take into the saved publish text:
 * only those the proposal carries and the person has not changed. A field
 * counts as unchanged when no text is saved yet or when it still equals the
 * plain draft written from the transcript; anything else may be the person's
 * own words (or an earlier model's that they kept), and is never replaced.
 */
export function untouchedProposalFields(
  kit: PublishKit | null,
  baseline: PublishKit,
  proposal: PublishProposal,
): PublishProposalField[] {
  const same = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);
  const fresh = (pick: (value: PublishKit) => unknown) =>
    kit === null || same(pick(kit), pick(baseline));
  const fields: PublishProposalField[] = [];
  for (const field of publishProposalFields) {
    switch (field) {
      case "title":
        // Claude's title also replaces the title ideas, so both must be
        // the plain draft's before it may be taken.
        if (
          proposal.titles.length > 0 &&
          fresh((k) => [k.youtube.title, k.youtube.titleIdeas])
        )
          fields.push(field);
        break;
      case "description":
        if (fresh((k) => k.youtube.intro)) fields.push(field);
        break;
      case "chapters":
        if (proposal.chapters.length > 0 && fresh((k) => k.youtube.chapters))
          fields.push(field);
        break;
      case "tags":
        if (fresh((k) => k.youtube.tags)) fields.push(field);
        break;
      case "post_x":
        if (proposal.posts.x !== undefined && fresh((k) => k.posts.x))
          fields.push(field);
        break;
      case "post_reddit":
        if (
          proposal.posts.reddit_title !== undefined &&
          proposal.posts.reddit_body !== undefined &&
          fresh((k) => [k.posts.redditTitle, k.posts.redditBody])
        )
          fields.push(field);
        break;
      case "post_linkedin":
        if (
          proposal.posts.linkedin !== undefined &&
          fresh((k) => k.posts.linkedin)
        )
          fields.push(field);
        break;
      case "post_discord":
        if (
          proposal.posts.discord !== undefined &&
          fresh((k) => k.posts.discord)
        )
          fields.push(field);
        break;
      case "thumbnails":
        // Concepts change no text; they are only drawn.
        fields.push(field);
        break;
    }
  }
  return fields;
}
