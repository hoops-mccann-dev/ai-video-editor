import path from "node:path";
import type { MediaSummary } from "../../../packages/domain/src/library.ts";
import type { OpenscreenImported } from "../../../packages/domain/src/openscreen.ts";
import type { OpenscreenFinishedRecording } from "../../../packages/recorder/src/openscreen.ts";

/**
 * Brings a finished OpenScreen take into the library through the same import
 * the OBS bridge uses: the library copies the file in and checks it; the
 * original stays where OpenScreen wrote it, untouched. OpenScreen's pointer
 * track (cursor.json) is not converted yet (next step: map its normalized
 * samples to the pointer track of docs/36).
 */
export interface OpenscreenImportParts {
  library: { importFile(file: string): Promise<MediaSummary> };
  retryDelaysMs?: readonly number[];
  wait?: (ms: number) => Promise<void>;
}

export function openscreenRecordingImporter(parts: OpenscreenImportParts) {
  const delays = parts.retryDelaysMs ?? [500, 1500, 3000];
  const wait =
    parts.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  return async (
    finished: OpenscreenFinishedRecording,
  ): Promise<OpenscreenImported> => {
    if (
      !path.isAbsolute(finished.path) ||
      !/\.(mp4|mov|mkv|webm)$/iu.test(finished.path)
    )
      throw new Error("OpenScreen reported a file that is not a video.");
    let failure: unknown;
    for (let attempt = 0; attempt <= delays.length; attempt += 1) {
      try {
        const media = await parts.library.importFile(finished.path);
        return {
          media_id: media.id,
          name: media.name,
          duration_us: media.durationUs,
        };
      } catch (error) {
        failure = error;
        const delay = delays[attempt];
        if (delay === undefined) break;
        await wait(delay);
      }
    }
    throw failure;
  };
}
