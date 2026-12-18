import { assertZoomEffect, zoomLimits, type ZoomEffect } from "./zoom.ts";
import {
  assertTransitionEffect,
  transitionKinds,
  transitionLimits,
  type TransitionEffect,
  type TransitionKind,
} from "./transitions.ts";
import {
  assertLayoutChange,
  layoutLimits,
  type LayoutChange,
  type LayoutCorner,
  type LayoutKind,
  type LayoutShape,
} from "./layouts.ts";
import { isClipSpeed, speedLength } from "./speed.ts";
import { assertColdOpen, coldOpenLimits, type ColdOpen } from "./cold-open.ts";
import {
  assertGraphicEffect,
  graphicLimits,
  type GraphicEffect,
} from "./graphics.ts";
import {
  assertMediaFrame,
  assertMediaSummary,
  assertThumbnail,
  mediaIdPattern,
} from "./library.ts";
import type { MediaFrame, MediaSummary } from "./library.ts";
import {
  assertProjectMarkers,
  type ProjectMarker,
} from "./recording-markers.ts";
import { assertTranscriptTextOverrides } from "./transcription.ts";
import type { TranscriptTextOverride } from "./transcription.ts";

/**
 * The project's steps in order (ADR 0031): Import, Magic Edit, Review, Clips
 * and Export, then the Done screen shown after a video is exported. The old
 * old watch-through step is gone; a project saved there opens in Review.
 */
export const projectStages = [
  "record_import",
  "auto_edit",
  "edit",
  "clips",
  "export",
  "done",
] as const;
export type ProjectStage = (typeof projectStages)[number];
/** A stage name from an older project file, as the current stage it became. */
export function migrateProjectStage(value: unknown): unknown {
  return value === "review" ? "edit" : value;
}
export interface ProjectRequest {
  id: string;
}
/** Ordered, path-free references to two already imported library sources. */
export interface TwoSourceProjectRequest {
  firstId: string;
  secondId: string;
}
export interface ProjectNavigation extends ProjectRequest {
  stage: ProjectStage;
}
/** A new display name; the immutable baseline keeps the original one. */
export interface ProjectRename extends ProjectRequest {
  name: string;
}
/**
 * A project that cannot open because a video file it needs was moved,
 * renamed or changed. Home offers to find the file again; only names and
 * sizes are shown, never paths.
 */
export interface ProjectSourceIssue {
  id: string;
  name: string;
  sources: {
    id: string;
    name: string;
    state: "missing" | "changed";
    sizeBytes: number;
  }[];
}
/** Asks main to find (and, if needed, ask for) the file of one source. */
export interface ProjectRelinkRequest extends ProjectRequest {
  sourceId: string;
  /**
   * "folder": main asks for a folder in its own dialog and searches it (and
   * its subfolders, bounded) for a file whose hash matches. Absent: the
   * original place, then a file dialog.
   */
  search?: "folder";
}
/** What a relink attempt did; the file is chosen in a main-owned dialog. */
export type ProjectRelinkResult = "relinked" | "cancelled" | "not_found";
export interface ProjectFrameRequest {
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  timelineTimeUs: number;
}
export interface ProjectFrameView {
  status: "ready";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  draftSequence: number;
  timelineSha256: string;
  timelineTimeUs: number;
  frame: MediaFrame;
}
export type ProjectFrameResult =
  ProjectFrameView | { status: "stale"; draft: ProjectDraftView };
/**
 * Small pictures of the edit at output times, for the timeline filmstrip.
 * They are cosmetic: never review frames, and a time with no picture
 * (a source whose preview is not supported) comes back as null.
 */
export interface ProjectStripRequest {
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  /** Increasing output times, 1 to 32 of them. */
  timesUs: number[];
}
export interface ProjectStripView {
  status: "ready";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  draftSequence: number;
  timelineSha256: string;
  frames: { timelineTimeUs: number; frame: MediaFrame | null }[];
}
export type ProjectStripResult =
  ProjectStripView | { status: "stale"; draft: ProjectDraftView };
export const maxStripFrames = 32;
export interface ProjectDraftView {
  projectId: string;
  draft: {
    id: string;
    baseRevisionId: string;
    sequence: number;
    timelineSha256: string;
    undoTransactionId: string | null;
    redoTransactionId: string | null;
  };
  timeline: {
    id: string;
    durationUs: number;
    frameRate: { numerator: number; denominator: number };
  };
  /** Current committed, half-open fragment map. Older exchange fixtures may omit it. */
  clips?: ProjectClipView[];
  /** Text-only corrections committed through the same reversible draft journal. */
  transcriptEdits?: TranscriptTextOverride[];
  /** Zoom effects anchored to source time. */
  zooms?: ZoomEffect[];
  graphics?: GraphicEffect[];
  /** Transitions anchored to cuts. */
  transitions?: TransitionEffect[];
  /** Camera and screen arrangements anchored to moments. */
  layouts?: LayoutChange[];
  /**
   * The stretch that also plays first (ADR 0033); its repeated clips lead
   * `clips`, flagged `coldOpen`, and the other clips and the duration
   * include their length. Absent means none.
   */
  coldOpen?: ColdOpen;
}
export interface ProjectDraftIntegrityView {
  draft: ProjectDraftView;
  /** True only when main recorded an evidence-backed checkpoint for the current manual group. */
  structuralCheckpointRecorded: boolean;
}
export interface ProjectClipView {
  id: string;
  sourceId: string;
  timelineStartUs: number;
  timelineEndUs: number;
  sourceStartUs: number;
  sourceEndUs: number;
  /** Whole-number speed-up; absent means normal speed. */
  speed?: number;
  /** A repeat of the cold open (ADR 0033), not a clip of the draft itself. */
  coldOpen?: true;
}
/** Path-free view of a committed project, never a renderer-owned persistence model. */
export interface ProjectView extends Omit<ProjectDraftView, "projectId"> {
  id: string;
  name: string;
  stage: ProjectStage;
  revisionId: string;
  source: MediaSummary;
  /** Present only for an ordered two-source project; source aliases sources[0]. */
  sources?: MediaSummary[];
  /**
   * Markers dropped while the source recordings were made (docs/06), in
   * source time, per recording; absent when there are none. The timeline
   * places them with `markersOnTimeline` (a marker whose moment was cut away
   * has no place there).
   */
  markers?: ProjectMarker[];
  /**
   * Present (true) only when a source recording has separate microphone and
   * computer sound files (docs/15): the Audio card then offers the computer
   * sound level.
   */
  separateSounds?: true;
}
export interface ManualTrimRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  clipId: string;
  edge: "start" | "end";
  timelinePositionUs: number;
}
export interface ManualSplitRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  clipId: string;
  timelinePositionUs: number;
}
/** Half-open output-timeline interval to remove from the active draft. */
export interface ManualRangeCutRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  startUs: number;
  endUs: number;
}
/**
 * Adds a zoom over output interval [startUs, endUs), which main maps to
 * source time from the draft. With `zoomId`, the existing zoom keeps its
 * source range (including parts hidden by cuts) and only its target and
 * strength change; the interval is then one of its visible pieces.
 */
export interface ManualZoomRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  zoomId: string | null;
  startUs: number;
  endUs: number;
  centerX: number;
  centerY: number;
  scale: number;
}
/**
 * Adds a graphic at output time `startUs`, or replaces graphic `graphicId`.
 * Main anchors it to the source moment shown at `startUs`.
 */
export interface ManualGraphicRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  graphicId: string | null;
  name: string;
  startUs: number;
  durationUs: number;
  layer: number;
  html: string;
  css: string;
}
export interface ManualGraphicRemoveRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  graphicId: string;
}
/**
 * Adds a transition at the cut at output time `atUs` (the first frame of the
 * incoming clip), or replaces transition `transitionId`. Main anchors it to
 * the source moment where the incoming clip starts.
 */
export interface ManualTransitionRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  transitionId: string | null;
  atUs: number;
  kind: TransitionKind;
  durationUs: number;
  color: string;
}
/**
 * Changes how the camera and screen share the picture from output time
 * `atUs` (or replaces layout change `layoutId`). Main anchors it to the
 * recording's moment there.
 */
export interface ManualLayoutRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  layoutId: string | null;
  atUs: number;
  kind: LayoutKind;
  corner: LayoutCorner;
  size: number;
  shape: LayoutShape;
  faceZoom: number;
  focusX: number;
  focusY: number;
  moveUs: number;
}
export interface ManualLayoutRemoveRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  layoutId: string;
}
export interface ManualTransitionRemoveRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  transitionId: string;
}
/** Plays output interval [startUs, endUs) at `speed` (1 is normal speed). */
export interface ManualSpeedRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  startUs: number;
  endUs: number;
  speed: number;
}
export interface ManualZoomRemoveRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  zoomId: string;
}
/**
 * Plays output range `range` first as well (the cold open, ADR 0033), or
 * removes the cold open when `range` is null. The range is in the output
 * time of the played video, within the edit itself (not the cold open).
 */
export interface ManualColdOpenRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  range: { startUs: number; endUs: number } | null;
}
/** Exact source-time interval confirmed missing from the active draft. */
export interface ManualRestoreRangeRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  sourceId: string;
  sourceStartUs: number;
  sourceEndUs: number;
}
export interface ManualTranscriptCorrectionRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  sourceId: string;
  transcriptId: string;
  wordId: string;
  expectedText: string;
  replacementText: string;
}
export interface ManualTranscriptCutRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  sourceId: string;
  transcriptId: string;
  startWordId: string;
  endWordId: string;
}
export interface ManualUndoRequest {
  schema_version: "1.0";
  projectId: string;
  draftId: string;
  baseRevisionId: string;
  expectedSequence: number;
  expectedTimelineSha256: string;
  targetTransactionId: string;
}
export type ManualRedoRequest = ManualUndoRequest;
function invalid(): never {
  throw new Error("Invalid project exchange.");
}
function exact(
  value: unknown,
  keys: string[],
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    invalid();
}
function id(value: unknown): asserts value is string {
  if (typeof value !== "string" || !mediaIdPattern.test(value)) invalid();
}
function opaqueId(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/u.test(value)
  )
    invalid();
}
function hash(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) invalid();
}
function integer(value: unknown): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    invalid();
}
function positive(value: unknown): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)
    invalid();
}
export function assertProjectRequest(
  value: unknown,
): asserts value is ProjectRequest {
  exact(value, ["id"]);
  id(value.id);
}
export function assertTwoSourceProjectRequest(
  value: unknown,
): asserts value is TwoSourceProjectRequest {
  exact(value, ["firstId", "secondId"]);
  id(value.firstId);
  id(value.secondId);
  if (value.firstId === value.secondId) invalid();
}
export function assertProjectRelinkRequest(
  value: unknown,
): asserts value is ProjectRelinkRequest {
  if (value && typeof value === "object" && Object.hasOwn(value, "search")) {
    exact(value, ["id", "sourceId", "search"]);
    if (value.search !== "folder") invalid();
  } else exact(value, ["id", "sourceId"]);
  id(value.id);
  id(value.sourceId);
}
export function assertProjectRelinkResult(
  value: unknown,
): asserts value is ProjectRelinkResult {
  if (value !== "relinked" && value !== "cancelled" && value !== "not_found")
    invalid();
}
export function assertProjectSourceIssues(
  value: unknown,
): asserts value is ProjectSourceIssue[] {
  if (!Array.isArray(value) || value.length > 1000) invalid();
  for (const item of value) {
    exact(item, ["id", "name", "sources"]);
    id(item.id);
    assertProjectName(item.name);
    if (
      !Array.isArray(item.sources) ||
      item.sources.length < 1 ||
      item.sources.length > 2
    )
      invalid();
    for (const source of item.sources) {
      exact(source, ["id", "name", "state", "sizeBytes"]);
      id(source.id);
      if (
        typeof source.name !== "string" ||
        !source.name.length ||
        source.name.length > 255 ||
        /[\x00-\x1f/\\]/u.test(source.name) ||
        (source.state !== "missing" && source.state !== "changed")
      )
        invalid();
      positive(source.sizeBytes);
    }
  }
  if (new Set(value.map((item) => item.id)).size !== value.length) invalid();
}
/** Names are one line of at most 160 characters, without path separators. */
export function assertProjectName(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    !value.length ||
    value.length > 160 ||
    value.trim() !== value ||
    /[\x00-\x1f\x7f/\\]/u.test(value)
  )
    invalid();
}
export function assertProjectRename(
  value: unknown,
): asserts value is ProjectRename {
  exact(value, ["id", "name"]);
  id(value.id);
  assertProjectName(value.name);
}
export function assertProjectNavigation(
  value: unknown,
): asserts value is ProjectNavigation {
  exact(value, ["id", "stage"]);
  id(value.id);
  if (!projectStages.includes(value.stage as ProjectStage)) invalid();
}
export function assertProjectFrameRequest(
  value: unknown,
): asserts value is ProjectFrameRequest {
  exact(value, [
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "timelineTimeUs",
  ]);
  id(value.projectId);
  opaqueId(value.draftId);
  id(value.baseRevisionId);
  integer(value.expectedSequence);
  hash(value.expectedTimelineSha256);
  integer(value.timelineTimeUs);
  if (
    new Set([value.projectId, value.baseRevisionId, value.draftId]).size !== 3
  )
    invalid();
}
export function assertProjectStripRequest(
  value: unknown,
): asserts value is ProjectStripRequest {
  exact(value, [
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "timesUs",
  ]);
  id(value.projectId);
  opaqueId(value.draftId);
  id(value.baseRevisionId);
  integer(value.expectedSequence);
  hash(value.expectedTimelineSha256);
  const times = value.timesUs;
  if (
    !Array.isArray(times) ||
    times.length < 1 ||
    times.length > maxStripFrames
  )
    invalid();
  let previous = -1;
  for (const time of times) {
    integer(time);
    if ((time as number) <= previous) invalid();
    previous = time as number;
  }
  if (
    new Set([value.projectId, value.baseRevisionId, value.draftId]).size !== 3
  )
    invalid();
}
export function assertProjectStripResult(
  value: unknown,
): asserts value is ProjectStripResult {
  const record = value as Record<string, unknown> | null;
  if (record && typeof record === "object" && record.status === "stale") {
    exact(record, ["status", "draft"]);
    assertProjectDraftView(record.draft);
    return;
  }
  exact(value, [
    "status",
    "projectId",
    "draftId",
    "baseRevisionId",
    "draftSequence",
    "timelineSha256",
    "frames",
  ]);
  if (value.status !== "ready") invalid();
  id(value.projectId);
  opaqueId(value.draftId);
  id(value.baseRevisionId);
  integer(value.draftSequence);
  hash(value.timelineSha256);
  if (!Array.isArray(value.frames) || value.frames.length > maxStripFrames)
    invalid();
  for (const entry of value.frames) {
    exact(entry, ["timelineTimeUs", "frame"]);
    integer(entry.timelineTimeUs);
    if (entry.frame !== null) assertThumbnail(entry.frame);
  }
}
function assertManualHead(value: Record<string, unknown>): void {
  if (value.schema_version !== "1.0") invalid();
  id(value.projectId);
  opaqueId(value.draftId);
  id(value.baseRevisionId);
  integer(value.expectedSequence);
  hash(value.expectedTimelineSha256);
  if (
    new Set([value.projectId, value.draftId, value.baseRevisionId]).size !== 3
  )
    invalid();
}
export function assertManualTrimRequest(
  value: unknown,
): asserts value is ManualTrimRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "clipId",
    "edge",
    "timelinePositionUs",
  ]);
  assertManualHead(value);
  opaqueId(value.clipId);
  if (value.edge !== "start" && value.edge !== "end") invalid();
  positive(value.timelinePositionUs);
}
export function assertManualSplitRequest(
  value: unknown,
): asserts value is ManualSplitRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "clipId",
    "timelinePositionUs",
  ]);
  assertManualHead(value);
  opaqueId(value.clipId);
  positive(value.timelinePositionUs);
}
export function assertManualRangeCutRequest(
  value: unknown,
): asserts value is ManualRangeCutRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "startUs",
    "endUs",
  ]);
  assertManualHead(value);
  integer(value.startUs);
  positive(value.endUs);
  if (value.startUs >= value.endUs) invalid();
}
export function assertManualZoomRequest(
  value: unknown,
): asserts value is ManualZoomRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "zoomId",
    "startUs",
    "endUs",
    "centerX",
    "centerY",
    "scale",
  ]);
  assertManualHead(value);
  if (value.zoomId !== null) opaqueId(value.zoomId);
  integer(value.startUs);
  positive(value.endUs);
  if (value.endUs - value.startUs < zoomLimits.minDurationUs) invalid();
  for (const key of ["centerX", "centerY"] as const)
    if (
      typeof value[key] !== "number" ||
      !Number.isFinite(value[key]) ||
      value[key] < 0 ||
      value[key] > 1
    )
      invalid();
  if (
    typeof value.scale !== "number" ||
    !(value.scale >= zoomLimits.minScale && value.scale <= zoomLimits.maxScale)
  )
    invalid();
}
export function assertManualTransitionRequest(
  value: unknown,
): asserts value is ManualTransitionRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "transitionId",
    "atUs",
    "kind",
    "durationUs",
    "color",
  ]);
  assertManualHead(value);
  if (value.transitionId !== null) opaqueId(value.transitionId);
  positive(value.atUs);
  if (
    !transitionKinds.includes(value.kind as TransitionKind) ||
    !Number.isSafeInteger(value.durationUs) ||
    (value.durationUs as number) < transitionLimits.minDurationUs ||
    (value.durationUs as number) > transitionLimits.maxDurationUs ||
    typeof value.color !== "string" ||
    !/^#[0-9a-fA-F]{6}$/u.test(value.color)
  )
    invalid();
}
export function assertManualLayoutRequest(
  value: unknown,
): asserts value is ManualLayoutRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "layoutId",
    "atUs",
    "kind",
    "corner",
    "size",
    "shape",
    "faceZoom",
    "focusX",
    "focusY",
    "moveUs",
  ]);
  assertManualHead(value);
  if (value.layoutId !== null) opaqueId(value.layoutId);
  integer(value.atUs);
  // Checked as the change it becomes (its recording is filled in by main).
  const change: Record<string, unknown> = {
    layout_id: "layout-check",
    source_id: "source-check",
    source_us: 0,
    kind: value.kind,
    move_us: value.moveUs,
  };
  if (value.kind === "pip") {
    change.corner = value.corner;
    change.size = value.size;
    change.shape = value.shape;
  }
  if (value.kind !== "screen") {
    change.face_zoom = value.faceZoom;
    change.focus_x = value.focusX;
    change.focus_y = value.focusY;
  }
  assertLayoutChange(change);
}
export function assertManualLayoutRemoveRequest(
  value: unknown,
): asserts value is ManualLayoutRemoveRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "layoutId",
  ]);
  assertManualHead(value);
  opaqueId(value.layoutId);
}
export function assertManualTransitionRemoveRequest(
  value: unknown,
): asserts value is ManualTransitionRemoveRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "transitionId",
  ]);
  assertManualHead(value);
  opaqueId(value.transitionId);
}
export function assertManualGraphicRequest(
  value: unknown,
): asserts value is ManualGraphicRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "graphicId",
    "name",
    "startUs",
    "durationUs",
    "layer",
    "html",
    "css",
  ]);
  assertManualHead(value);
  if (value.graphicId !== null) opaqueId(value.graphicId);
  integer(value.startUs);
  // The rest is checked as a graphic, with a placeholder anchor.
  assertGraphicEffect({
    graphic_id:
      typeof value.graphicId === "string" ? value.graphicId : "graphic-new",
    name: value.name,
    source_id: "source-check",
    source_us: 0,
    duration_us: value.durationUs,
    layer: value.layer,
    html: value.html,
    css: value.css,
  });
}
export function assertManualGraphicRemoveRequest(
  value: unknown,
): asserts value is ManualGraphicRemoveRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "graphicId",
  ]);
  assertManualHead(value);
  opaqueId(value.graphicId);
}
export function assertManualSpeedRequest(
  value: unknown,
): asserts value is ManualSpeedRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "startUs",
    "endUs",
    "speed",
  ]);
  assertManualHead(value);
  integer(value.startUs);
  positive(value.endUs);
  if (value.startUs >= value.endUs || !isClipSpeed(value.speed)) invalid();
}
export function assertManualZoomRemoveRequest(
  value: unknown,
): asserts value is ManualZoomRemoveRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "zoomId",
  ]);
  assertManualHead(value);
  opaqueId(value.zoomId);
}
export function assertManualColdOpenRequest(
  value: unknown,
): asserts value is ManualColdOpenRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "range",
  ]);
  assertManualHead(value);
  if (value.range === null) return;
  exact(value.range, ["startUs", "endUs"]);
  integer(value.range.startUs);
  positive(value.range.endUs);
  const length = value.range.endUs - value.range.startUs;
  if (length < coldOpenLimits.minUs || length > coldOpenLimits.maxUs) invalid();
}
export function assertManualRestoreRangeRequest(
  value: unknown,
): asserts value is ManualRestoreRangeRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "sourceId",
    "sourceStartUs",
    "sourceEndUs",
  ]);
  assertManualHead(value);
  id(value.sourceId);
  integer(value.sourceStartUs);
  positive(value.sourceEndUs);
  if (value.sourceStartUs >= value.sourceEndUs) invalid();
}
export function assertManualTranscriptCorrectionRequest(
  value: unknown,
): asserts value is ManualTranscriptCorrectionRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "sourceId",
    "transcriptId",
    "wordId",
    "expectedText",
    "replacementText",
  ]);
  assertManualHead(value);
  id(value.sourceId);
  opaqueId(value.transcriptId);
  opaqueId(value.wordId);
  const text = (candidate: unknown): candidate is string =>
    typeof candidate === "string" &&
    candidate.length > 0 &&
    candidate.length <= 200 &&
    candidate.trim().length > 0 &&
    !/[\x00-\x1f\x7f]/u.test(candidate);
  if (
    !text(value.expectedText) ||
    !text(value.replacementText) ||
    value.expectedText === value.replacementText
  )
    invalid();
}
export function assertManualTranscriptCutRequest(
  value: unknown,
): asserts value is ManualTranscriptCutRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "sourceId",
    "transcriptId",
    "startWordId",
    "endWordId",
  ]);
  assertManualHead(value);
  id(value.sourceId);
  opaqueId(value.transcriptId);
  opaqueId(value.startWordId);
  opaqueId(value.endWordId);
}
export function assertManualUndoRequest(
  value: unknown,
): asserts value is ManualUndoRequest {
  exact(value, [
    "schema_version",
    "projectId",
    "draftId",
    "baseRevisionId",
    "expectedSequence",
    "expectedTimelineSha256",
    "targetTransactionId",
  ]);
  assertManualHead(value);
  opaqueId(value.targetTransactionId);
}
export function assertManualRedoRequest(
  value: unknown,
): asserts value is ManualRedoRequest {
  assertManualUndoRequest(value);
}
export function assertProjectFrameView(
  value: unknown,
): asserts value is ProjectFrameView {
  exact(value, [
    "status",
    "projectId",
    "draftId",
    "baseRevisionId",
    "draftSequence",
    "timelineSha256",
    "timelineTimeUs",
    "frame",
  ]);
  if (value.status !== "ready") invalid();
  assertProjectFrameRequest({
    projectId: value.projectId,
    draftId: value.draftId,
    baseRevisionId: value.baseRevisionId,
    expectedSequence: value.draftSequence,
    expectedTimelineSha256: value.timelineSha256,
    timelineTimeUs: value.timelineTimeUs,
  });
  assertMediaFrame(value.frame);
}
export function assertProjectFrameResult(
  value: unknown,
): asserts value is ProjectFrameResult {
  if (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    "status" in value &&
    value.status === "stale"
  ) {
    const stale = value as Record<string, unknown>;
    exact(stale, ["status", "draft"]);
    assertProjectDraftView(stale.draft);
    return;
  }
  assertProjectFrameView(value);
}
export function assertProjectDraftView(
  value: unknown,
): asserts value is ProjectDraftView {
  const hasClips =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "clips");
  const hasTranscriptEdits =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "transcriptEdits");
  const hasZooms =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "zooms");
  const hasGraphics =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "graphics");
  const hasTransitions =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "transitions");
  const hasLayouts =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "layouts");
  const hasColdOpen =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "coldOpen");
  exact(value, [
    "projectId",
    "draft",
    "timeline",
    ...(hasColdOpen ? ["coldOpen"] : []),
    ...(hasClips ? ["clips"] : []),
    ...(hasTranscriptEdits ? ["transcriptEdits"] : []),
    ...(hasZooms ? ["zooms"] : []),
    ...(hasGraphics ? ["graphics"] : []),
    ...(hasTransitions ? ["transitions"] : []),
    ...(hasLayouts ? ["layouts"] : []),
  ]);
  id(value.projectId);
  exact(value.draft, [
    "id",
    "baseRevisionId",
    "sequence",
    "timelineSha256",
    "undoTransactionId",
    "redoTransactionId",
  ]);
  opaqueId(value.draft.id);
  id(value.draft.baseRevisionId);
  integer(value.draft.sequence);
  hash(value.draft.timelineSha256);
  if (value.draft.undoTransactionId !== null)
    opaqueId(value.draft.undoTransactionId);
  if (value.draft.redoTransactionId !== null)
    opaqueId(value.draft.redoTransactionId);
  exact(value.timeline, ["id", "durationUs", "frameRate"]);
  id(value.timeline.id);
  positive(value.timeline.durationUs);
  exact(value.timeline.frameRate, ["numerator", "denominator"]);
  positive(value.timeline.frameRate.numerator);
  positive(value.timeline.frameRate.denominator);
  if (
    new Set([
      value.projectId,
      value.draft.baseRevisionId,
      value.draft.id,
      value.timeline.id,
    ]).size !== 4
  )
    invalid();
  if (hasClips) {
    if (
      !Array.isArray(value.clips) ||
      value.clips.length < 1 ||
      value.clips.length > 4096
    )
      invalid();
    let position = 0;
    const clipIds = new Set<string>();
    const completedSources = new Set<string>();
    let activeSource: string | undefined;
    let priorSourceEnd = 0;
    let bodyStarted = false;
    for (const clip of value.clips) {
      const sped =
        clip !== null &&
        typeof clip === "object" &&
        Object.hasOwn(clip, "speed");
      const repeat =
        clip !== null &&
        typeof clip === "object" &&
        Object.hasOwn(clip, "coldOpen");
      exact(clip, [
        "id",
        "sourceId",
        "timelineStartUs",
        "timelineEndUs",
        "sourceStartUs",
        "sourceEndUs",
        ...(sped ? ["speed"] : []),
        ...(repeat ? ["coldOpen"] : []),
      ]);
      if (sped && (!isClipSpeed(clip.speed) || clip.speed === 1)) invalid();
      if (repeat) {
        // Repeats of the cold open lead the clips: contiguous, each one a
        // clip of its own, in no source order of their own.
        if (
          clip.coldOpen !== true ||
          !hasColdOpen ||
          bodyStarted ||
          (value.coldOpen as { source_id?: unknown }).source_id !==
            clip.sourceId
        )
          invalid();
        opaqueId(clip.id);
        integer(clip.timelineStartUs);
        positive(clip.timelineEndUs);
        integer(clip.sourceStartUs);
        positive(clip.sourceEndUs);
        if (
          clipIds.has(clip.id) ||
          clip.timelineStartUs !== position ||
          clip.sourceStartUs >= clip.sourceEndUs ||
          clip.timelineEndUs - clip.timelineStartUs !==
            speedLength(
              (clip.sourceEndUs as number) - (clip.sourceStartUs as number),
              sped ? (clip.speed as number) : 1,
            )
        )
          invalid();
        clipIds.add(clip.id);
        position = clip.timelineEndUs;
        continue;
      }
      bodyStarted = true;
      opaqueId(clip.id);
      id(clip.sourceId);
      integer(clip.timelineStartUs);
      positive(clip.timelineEndUs);
      integer(clip.sourceStartUs);
      positive(clip.sourceEndUs);
      if (
        clipIds.has(clip.id) ||
        clip.timelineStartUs !== position ||
        clip.sourceStartUs >= clip.sourceEndUs ||
        (activeSource === clip.sourceId &&
          clip.sourceStartUs < priorSourceEnd) ||
        (activeSource !== clip.sourceId &&
          completedSources.has(clip.sourceId)) ||
        clip.timelineEndUs - clip.timelineStartUs !==
          speedLength(
            (clip.sourceEndUs as number) - (clip.sourceStartUs as number),
            sped ? (clip.speed as number) : 1,
          )
      )
        invalid();
      clipIds.add(clip.id);
      if (activeSource !== clip.sourceId) {
        if (activeSource !== undefined) completedSources.add(activeSource);
        activeSource = clip.sourceId;
      }
      priorSourceEnd = clip.sourceEndUs;
      position = clip.timelineEndUs;
    }
    if (completedSources.size + (activeSource === undefined ? 0 : 1) > 2)
      invalid();
    if (position !== value.timeline.durationUs) invalid();
  }
  if (hasColdOpen) assertColdOpen(value.coldOpen);
  if (hasTranscriptEdits) assertTranscriptTextOverrides(value.transcriptEdits);
  if (hasZooms) assertViewZooms(value.zooms);
  if (hasGraphics) assertViewGraphics(value.graphics);
  if (hasTransitions) assertViewTransitions(value.transitions);
  if (hasLayouts) assertViewLayouts(value.layouts);
}
function assertViewLayouts(value: unknown): void {
  if (!Array.isArray(value) || value.length > layoutLimits.maxLayouts)
    invalid();
  for (const layout of value) assertLayoutChange(layout);
  const layouts = value as LayoutChange[];
  if (
    new Set(layouts.map((layout) => layout.layout_id)).size !== layouts.length
  )
    invalid();
}
function assertViewTransitions(value: unknown): void {
  if (!Array.isArray(value) || value.length > transitionLimits.maxTransitions)
    invalid();
  for (const transition of value) assertTransitionEffect(transition);
  const transitions = value as TransitionEffect[];
  if (
    new Set(transitions.map((transition) => transition.transition_id)).size !==
    transitions.length
  )
    invalid();
}
function assertViewGraphics(value: unknown): void {
  if (!Array.isArray(value) || value.length > graphicLimits.maxGraphics)
    invalid();
  for (const graphic of value) assertGraphicEffect(graphic);
  const graphics = value as GraphicEffect[];
  if (
    new Set(graphics.map((graphic) => graphic.graphic_id)).size !==
    graphics.length
  )
    invalid();
}
function assertViewZooms(value: unknown): void {
  if (!Array.isArray(value) || value.length > zoomLimits.maxZooms) invalid();
  for (const zoom of value) assertZoomEffect(zoom);
  const zooms = value as ZoomEffect[];
  if (new Set(zooms.map((zoom) => zoom.zoom_id)).size !== zooms.length)
    invalid();
  for (const [index, zoom] of zooms.entries())
    for (const other of zooms.slice(index + 1))
      if (
        other.source_id === zoom.source_id &&
        zoom.source_start_us < other.source_end_us &&
        other.source_start_us < zoom.source_end_us
      )
        invalid();
}
export function assertProjectDraftIntegrityView(
  value: unknown,
): asserts value is ProjectDraftIntegrityView {
  exact(value, ["draft", "structuralCheckpointRecorded"]);
  assertProjectDraftView(value.draft);
  if (typeof value.structuralCheckpointRecorded !== "boolean") invalid();
}
export function assertProjectView(
  value: unknown,
): asserts value is ProjectView {
  const keys = [
    "id",
    "name",
    "stage",
    "revisionId",
    "draft",
    "source",
    "timeline",
  ];
  const hasSources =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "sources");
  const hasClips =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "clips");
  const hasTranscriptEdits =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "transcriptEdits");
  const hasZooms =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "zooms");
  const hasGraphics =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "graphics");
  const hasTransitions =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "transitions");
  const hasLayouts =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "layouts");
  const hasSeparateSounds =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "separateSounds");
  const hasMarkers =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "markers");
  const hasColdOpen =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "coldOpen");
  exact(value, [
    ...keys,
    ...(hasColdOpen ? ["coldOpen"] : []),
    ...(hasMarkers ? ["markers"] : []),
    ...(hasSeparateSounds ? ["separateSounds"] : []),
    ...(hasSources ? ["sources"] : []),
    ...(hasClips ? ["clips"] : []),
    ...(hasTranscriptEdits ? ["transcriptEdits"] : []),
    ...(hasZooms ? ["zooms"] : []),
    ...(hasGraphics ? ["graphics"] : []),
    ...(hasTransitions ? ["transitions"] : []),
    ...(hasLayouts ? ["layouts"] : []),
  ]);
  id(value.id);
  id(value.revisionId);
  // Earlier names (from file names) may have surrounding spaces.
  if (
    typeof value.name !== "string" ||
    !value.name.length ||
    value.name.length > 160 ||
    /[\x00-\x1f/\\]/u.test(value.name)
  )
    invalid();
  if (!projectStages.includes(value.stage as ProjectStage)) invalid();
  assertMediaSummary(value.source);
  let secondSourceId: string | undefined;
  if (hasSources) {
    if (!Array.isArray(value.sources) || value.sources.length !== 2) invalid();
    value.sources.forEach(assertMediaSummary);
    if (value.sources[0].id === value.sources[1].id) invalid();
    secondSourceId = value.sources[1].id;
    for (const key of [
      "id",
      "name",
      "width",
      "height",
      "durationUs",
      "frameRate",
      "previewAvailable",
    ] as const)
      if (value.sources[0][key] !== value.source[key]) invalid();
  }
  if (hasSeparateSounds && value.separateSounds !== true) invalid();
  if (hasMarkers) {
    assertProjectMarkers(value.markers);
    const known = new Set([
      (value.source as MediaSummary).id,
      ...(hasSources ? (value.sources as MediaSummary[]).map((s) => s.id) : []),
    ]);
    // A marker belongs to one of the project's own recordings.
    if (!(value.markers as ProjectMarker[]).every((m) => known.has(m.sourceId)))
      invalid();
  }
  const draftView = {
    projectId: value.id,
    draft: value.draft,
    timeline: value.timeline,
    ...(hasClips ? { clips: value.clips } : {}),
    ...(hasTranscriptEdits ? { transcriptEdits: value.transcriptEdits } : {}),
    ...(hasZooms ? { zooms: value.zooms } : {}),
    ...(hasGraphics ? { graphics: value.graphics } : {}),
    ...(hasTransitions ? { transitions: value.transitions } : {}),
    ...(hasLayouts ? { layouts: value.layouts } : {}),
    ...(hasColdOpen ? { coldOpen: value.coldOpen } : {}),
  };
  assertProjectDraftView(draftView);
  if (hasTranscriptEdits)
    assertTranscriptTextOverrides(
      value.transcriptEdits,
      hasSources
        ? (value.sources as MediaSummary[]).map((source) => source.id)
        : [value.source.id as string],
    );
  if (hasClips) {
    const clips = draftView.clips;
    if (!clips) invalid();
    const sourceIds = hasSources
      ? (value.sources as MediaSummary[]).map((source) => source.id)
      : [value.source.id];
    let sourceIndex = -1;
    for (const clip of clips) {
      const clipSourceIndex = sourceIds.indexOf(clip.sourceId);
      // A repeat of the cold open leads the clips in no source order.
      if (clip.coldOpen) {
        if (clipSourceIndex === -1) invalid();
        continue;
      }
      if (
        clipSourceIndex < sourceIndex ||
        clipSourceIndex === -1 ||
        clip.sourceEndUs >
          (hasSources
            ? (value.sources as MediaSummary[])[clipSourceIndex]!
            : (value.source as MediaSummary)
          ).durationUs
      )
        invalid();
      sourceIndex = clipSourceIndex;
    }
  }
  if (draftView.draft.baseRevisionId !== value.revisionId) invalid();
  if (
    [
      value.id,
      value.revisionId,
      draftView.draft.id,
      draftView.timeline.id,
    ].includes(value.source.id)
  )
    invalid();
  if (
    secondSourceId !== undefined &&
    [
      value.id,
      value.revisionId,
      draftView.draft.id,
      draftView.timeline.id,
    ].includes(secondSourceId)
  )
    invalid();
}
export function assertProjectList(
  value: unknown,
): asserts value is ProjectView[] {
  if (!Array.isArray(value) || value.length > 1000) invalid();
  value.forEach(assertProjectView);
  if (new Set(value.map((item) => item.id)).size !== value.length) invalid();
}
