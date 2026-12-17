import { stat } from "node:fs/promises";
import {
  alignByAudio,
  alignByFileTimes,
  type CameraAlignment,
} from "../../../packages/media-engine/src/camera-align.ts";

export interface AlignableRecording {
  /** The library's verified copy, which is what the audio is read from. */
  managedPath: string;
  /** Where the file came from; its times say when it was finished. */
  originalPath: string;
  durationUs: number;
}

/**
 * Camera offset for an OBS (or any) pair of files: the shared sound first,
 * the files' own times when either has no usable audio, otherwise nothing.
 */
export async function alignCameraFiles(options: {
  ffmpeg: string;
  screen: AlignableRecording;
  camera: AlignableRecording;
  signal?: AbortSignal;
}): Promise<CameraAlignment> {
  const byAudio = await alignByAudio({
    ffmpeg: options.ffmpeg,
    screenPath: options.screen.managedPath,
    cameraPath: options.camera.managedPath,
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (byAudio) return byAudio;
  try {
    const times = (recording: AlignableRecording) =>
      stat(recording.originalPath).then((info) => ({
        finishedAtMs: info.mtimeMs,
        durationUs: recording.durationUs,
      }));
    const byTimes = alignByFileTimes(
      await times(options.screen),
      await times(options.camera),
    );
    if (byTimes) return byTimes;
  } catch {
    // An original that has moved or gone has no times to read.
  }
  return { method: "none", offsetUs: 0, confidence: null };
}
