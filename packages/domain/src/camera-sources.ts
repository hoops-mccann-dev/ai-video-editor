import { clipSpeed, viewSourceAt } from "./speed.ts";

/**
 * Which camera shows with which stretch of a project (ADR 0029 addendum).
 * Every screen recording has at most one linked camera; a stretch of the
 * timeline shows the camera linked to the recording it is cut from, with that
 * link's own offset, and no camera when its recording has none.
 */
export interface CameraOfSource {
  sourceId: string;
  /** Camera time = recording time + offset. */
  offsetUs: number;
  width: number;
  height: number;
}

export interface CameraClipView {
  sourceId: string;
  timelineStartUs: number;
  timelineEndUs: number;
  sourceStartUs: number;
  speed?: number;
}

export interface CameraAt<Clip extends CameraClipView = CameraClipView> {
  camera: CameraOfSource;
  clip: Clip;
  clipIndex: number;
  /** Camera time at the moment, in seconds. */
  targetSeconds: number;
  speed: number;
}

export function cameraTarget(
  clip: CameraClipView,
  camera: CameraOfSource,
  us: number,
): number {
  return (viewSourceAt(clip, us) + camera.offsetUs) / 1_000_000;
}

function find<Clip extends CameraClipView>(
  clips: readonly Clip[],
  cameras: readonly CameraOfSource[],
  index: number,
  us: number,
): CameraAt<Clip> | null {
  const clip = clips[index];
  const camera =
    clip && cameras.find((item) => item.sourceId === clip.sourceId);
  if (!clip || !camera) return null;
  return {
    camera,
    clip,
    clipIndex: index,
    targetSeconds: cameraTarget(clip, camera, us),
    speed: clipSpeed(clip),
  };
}

/** The camera of the clip under `us`; null when that recording has none. */
export function cameraAt<Clip extends CameraClipView>(
  clips: readonly Clip[],
  cameras: readonly CameraOfSource[],
  us: number,
): CameraAt<Clip> | null {
  const index = clips.findIndex(
    (clip) => us >= clip.timelineStartUs && us < clip.timelineEndUs,
  );
  return index < 0 ? null : find(clips, cameras, index, us);
}

/**
 * The next camera that starts after `us` with a different recording than the
 * clip now playing, positioned at the start of its clip, so the preview can
 * load it before the join. Null when none follows.
 */
export function nextCameraAfter<Clip extends CameraClipView>(
  clips: readonly Clip[],
  cameras: readonly CameraOfSource[],
  us: number,
): CameraAt<Clip> | null {
  const sorted = clips
    .map((clip, index) => ({ clip, index }))
    .filter((item) => item.clip.timelineStartUs > us)
    .sort((a, b) => a.clip.timelineStartUs - b.clip.timelineStartUs);
  for (const item of sorted) {
    const found = find(clips, cameras, item.index, item.clip.timelineStartUs);
    if (found) return found;
  }
  return null;
}

/**
 * Keeps the proposed camera arrangements that fall on a stretch whose
 * recording has a camera (a layout change there would be rejected anyway);
 * a plain screen change always stays.
 */
export function plannedWithCameras<
  Change extends { at_us: number; kind: "screen" | "camera" | "pip" },
>(
  changes: readonly Change[],
  clips: readonly {
    source_id: string;
    timeline_start_us: number;
    timeline_end_us: number;
  }[],
  withCamera: ReadonlySet<string>,
): Change[] {
  return changes.filter((change) => {
    if (change.kind === "screen") return true;
    const clip = clips.find(
      (item) =>
        change.at_us >= item.timeline_start_us &&
        change.at_us < item.timeline_end_us,
    );
    return !!clip && withCamera.has(clip.source_id);
  });
}

/**
 * The recording whose camera a stacked vertical short shows: the one every
 * part of the clip is cut from. Null when the parts come from several
 * recordings (the short is then framed without a camera panel).
 */
export function stackedCameraSource(
  clips: readonly { sourceId: string }[],
): string | null {
  const first = clips[0]?.sourceId;
  if (first === undefined) return null;
  return clips.every((clip) => clip.sourceId === first) ? first : null;
}
