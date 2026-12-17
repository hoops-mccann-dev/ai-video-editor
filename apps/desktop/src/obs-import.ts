import path from "node:path";
import type { ObsImported } from "../../../packages/domain/src/obs-bridge.ts";
import type { MediaSummary } from "../../../packages/domain/src/library.ts";
import type { ObsFinishedRecording } from "../../../packages/recorder/src/obs-bridge.ts";
import type { CaptureExtras } from "./recording.ts";

/**
 * What the OBS import needs from main: the library's own import (which copies
 * the file into the managed library and checks it; the OBS file stays as OBS
 * wrote it) and the recording-extras store that keeps markers by library id,
 * the same place a native take's markers go, so the timeline shows them the
 * same way.
 */
export interface ObsImportParts {
  library: {
    importFile(file: string): Promise<MediaSummary>;
  };
  extras: {
    keep(mediaId: string, capture: CaptureExtras): Promise<void>;
  };
  /** Maps a file's several audio tracks to microphone and computer sound. */
  tracks?: { adopt(mediaId: string): Promise<void> };
  /** Waits between tries while OBS is still closing the file. */
  retryDelaysMs?: readonly number[];
  wait?: (ms: number) => Promise<void>;
}

const videoFile = /\.(mkv|mp4|mov|webm|flv|ts|m4v)$/iu;

export function obsRecordingImporter(parts: ObsImportParts) {
  const delays = parts.retryDelaysMs ?? [500, 1500, 3000];
  const wait =
    parts.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  return async (finished: ObsFinishedRecording): Promise<ObsImported> => {
    // OBS tells the path; it must be an absolute video file name.
    if (!path.isAbsolute(finished.path) || !videoFile.test(finished.path))
      throw new Error("OBS reported a file that is not a video.");
    let media: MediaSummary | null = null;
    let failure: unknown;
    for (let attempt = 0; attempt <= delays.length; attempt += 1) {
      try {
        media = await parts.library.importFile(finished.path);
        break;
      } catch (error) {
        failure = error;
        const delay = delays[attempt];
        if (delay === undefined) break;
        await wait(delay);
      }
    }
    if (!media) throw failure;
    // An OBS file with track 1 mix, 2 microphone, 3 desktop sound gets its
    // separate sounds like a native take (never fails the import).
    await parts.tracks?.adopt(media.id);
    // A marker past the end (a clock that ran a little ahead) is dropped.
    const markers = finished.markers.filter(
      (marker) => marker.timeUs <= media.durationUs,
    );
    if (markers.length > 0)
      await parts.extras.keep(media.id, {
        markers,
        stems: null,
        durationUs: media.durationUs,
      });
    return {
      media_id: media.id,
      name: media.name,
      duration_us: media.durationUs,
      markers: markers.length,
    };
  };
}
