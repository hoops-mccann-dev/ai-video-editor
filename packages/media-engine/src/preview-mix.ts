import { rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { runProcess } from "./process.ts";
import type { WorkingAudioFormat } from "./render.ts";
import { mixStems } from "./stem-mix.ts";
import { applyGainSpans, type GainSpan } from "./gain-ranges.ts";

/**
 * A preview-only copy of a recording whose audio is the separate microphone
 * and computer sound files mixed like the export mixes them (docs/15): the
 * computer sound lowered under speech and set by its level. The video stream
 * is copied untouched; the audio is a lossy AAC track at preview quality and
 * is never used for analysis or export, which mix the stems themselves.
 *
 * Part gains (docs/15) are applied to the mix in source time, like the
 * export applies them after its mix.
 *
 * The stems are time-aligned with the source from its first sample, so the
 * copy keeps the source's timing and preview positions map one to one.
 */

/** Preview quality working format: half the size of the export's. */
export const previewAudio: WorkingAudioFormat = {
  sampleRate: 44_100,
  channels: 2,
  channelLayout: "stereo",
  raw: "s16le",
  bits: 16,
};

const quiet = ["-hide_banner", "-loglevel", "error", "-nostdin"];

export async function createStemPreview(options: {
  ffmpeg: string;
  /** The file the player would otherwise play (the source or its copy). */
  videoPath: string;
  microphonePath: string;
  computerSoundPath: string;
  computerSoundDb: number;
  /** Part gains of this source, in source time. */
  gains?: readonly GainSpan[];
  outputPath: string;
  /** A private folder for the temporary raw audio; files are removed. */
  staging: string;
  signal?: AbortSignal;
}): Promise<void> {
  const audio = previewAudio;
  const voice = join(options.staging, "preview-voice.raw");
  const computer = join(options.staging, "preview-computer.raw");
  const mixed = join(options.staging, "preview-mix.raw");
  const partial = `${options.outputPath}.partial.mp4`;
  const signal = options.signal ? { signal: options.signal } : {};
  const decode = (input: string, output: string) =>
    runProcess({
      executable: options.ffmpeg,
      timeoutMs: 30 * 60_000,
      maxOutputBytes: 1 << 20,
      args: [
        ...quiet,
        "-i",
        input,
        "-map",
        "0:a:0",
        "-ar",
        String(audio.sampleRate),
        "-ac",
        String(audio.channels),
        "-c:a",
        `pcm_${audio.raw}`,
        "-f",
        audio.raw,
        output,
      ],
      ...signal,
    });
  try {
    await decode(options.microphonePath, voice);
    await decode(options.computerSoundPath, computer);
    const sampleCount = Math.floor(
      (await stat(voice)).size / (2 * audio.channels),
    );
    await mixStems({
      ffmpeg: options.ffmpeg,
      audio,
      voicePath: voice,
      computerPath: computer,
      outputPath: mixed,
      staging: options.staging,
      sampleCount,
      computerSoundDb: options.computerSoundDb,
      ...signal,
    });
    if (options.gains?.length)
      await applyGainSpans({
        audio,
        audioPath: mixed,
        sampleCount,
        spans: options.gains,
      });
    await runProcess({
      executable: options.ffmpeg,
      timeoutMs: 30 * 60_000,
      maxOutputBytes: 1 << 20,
      args: [
        ...quiet,
        "-i",
        options.videoPath,
        "-f",
        audio.raw,
        "-ar",
        String(audio.sampleRate),
        "-ac",
        String(audio.channels),
        "-i",
        mixed,
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
        partial,
      ],
      ...signal,
    });
    await rename(partial, options.outputPath);
  } finally {
    await Promise.all(
      [voice, computer, mixed, partial].map((file) =>
        rm(file, { force: true }),
      ),
    );
  }
}
