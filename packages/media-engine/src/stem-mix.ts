import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { MediaError, runProcess } from "./process.ts";
import type { WorkingAudioFormat } from "./render.ts";
import {
  duckingEnvelope,
  duckStepMs,
  keep24Bits,
  speechThresholdDb,
  stepLevelsDb,
  writeControlTrack,
} from "./sound-mix.ts";

/**
 * Mixes a recording's separate microphone and computer sound files into the
 * edit's audio at export (docs/15). The voice (microphone) keeps its level;
 * the computer sound (game or app sound) is lowered by `stemDuckDb` under
 * speech, with the same smooth envelope the music layers use (quick to duck,
 * slow to come back), and by the person's chosen level the rest of the time.
 *
 * Both inputs are the same raw working audio as the plan's canonical audio:
 * each already assembled clip by clip, with the same cuts, speed changes and
 * join fades, and exactly the planned number of samples. The mix is the same
 * format and length, so it simply becomes the canonical audio.
 */

/** How far the computer sound is lowered while the voice speaks, in dB. */
export const stemDuckDb = 11;

/** The separate sound files of one recording (already verified). */
export interface StemSource {
  microphonePath: string;
  computerSoundPath: string;
}

/** The separate sound files to use for an export, by the plan's source id. */
export interface StemMixRequest {
  sources: Readonly<Record<string, StemSource>>;
  /** Computer sound level against the voice, in dB; 0 is as recorded. */
  computerSoundDb: number;
}

const quiet = ["-hide_banner", "-loglevel", "error", "-nostdin"];
const sampleBytes: Record<WorkingAudioFormat["raw"], number> = {
  s16le: 2,
  s32le: 4,
  f32le: 4,
  f64le: 8,
};
const sampleFormat: Record<WorkingAudioFormat["raw"], string> = {
  s16le: "s16",
  s32le: "s32",
  f32le: "flt",
  f64le: "dbl",
};

/**
 * Which steps of the microphone hold speech. A microphone has a noise floor
 * of its own (a fan, a room), so the threshold sits a little above the floor
 * the recording itself shows (its quietest tenth of steps), never below the
 * fixed music threshold and never so high that quiet speech is missed.
 */
export function microphoneSpeechSteps(levels: Float32Array): Uint8Array {
  if (levels.length === 0) return new Uint8Array(0);
  const sorted = Float32Array.from(levels).sort();
  const floor = sorted[Math.floor(sorted.length * 0.1)]!;
  const threshold = Math.min(-38, Math.max(speechThresholdDb, floor + 12));
  return Uint8Array.from(levels, (db) => (db > threshold ? 1 : 0));
}

export async function mixStems(options: {
  ffmpeg: string;
  audio: WorkingAudioFormat;
  /** The assembled microphone, in the working format. */
  voicePath: string;
  /** The assembled computer sound, in the working format. */
  computerPath: string;
  /** Where the mix is written. */
  outputPath: string;
  staging: string;
  sampleCount: number;
  computerSoundDb: number;
  signal?: AbortSignal;
}): Promise<string> {
  const { audio } = options;
  const control = join(options.staging, "stem-duck.raw");
  try {
    const stepFrames = Math.max(
      1,
      Math.round((audio.sampleRate * duckStepMs) / 1000),
    );
    const envelope = duckingEnvelope(
      microphoneSpeechSteps(
        await stepLevelsDb(options.voicePath, audio, stepFrames),
      ),
    );
    await writeControlTrack(
      control,
      envelope,
      stepFrames,
      options.sampleCount,
      stemDuckDb,
    );
    const format = `aformat=sample_fmts=fltp:channel_layouts=${audio.channelLayout}`;
    const spread = `pan=${audio.channelLayout}|${Array.from(
      { length: audio.channels },
      (_, channel) => `c${channel}=c0`,
    ).join("|")}`;
    const rawInput = (path: string) => [
      "-f",
      audio.raw,
      "-ar",
      String(audio.sampleRate),
      "-ch_layout",
      audio.channelLayout,
      "-i",
      path,
    ];
    const level =
      options.computerSoundDb !== 0
        ? `,volume=${options.computerSoundDb}dB`
        : "";
    const graph = [
      `[0:a]${format}[voice]`,
      `[1:a]${format}${level}[computer]`,
      `[2:a]${spread},${format}[duck]`,
      "[computer][duck]amultiply[quieter]",
      // No automatic levelling and no delay: a voice with no computer sound
      // under it passes through at exactly its own samples.
      `[voice][quieter]amix=inputs=2:duration=first:normalize=0:dropout_transition=0,alimiter=limit=0.98:level=0:latency=1,aresample=${audio.sampleRate},aformat=sample_fmts=${sampleFormat[audio.raw]},apad,atrim=end_sample=${options.sampleCount}[out]`,
    ];
    await runProcess({
      executable: options.ffmpeg,
      timeoutMs: 30 * 60_000,
      maxOutputBytes: 1 << 20,
      args: [
        ...quiet,
        ...rawInput(options.voicePath),
        ...rawInput(options.computerPath),
        "-f",
        "f32le",
        "-ar",
        String(audio.sampleRate),
        "-ac",
        "1",
        "-i",
        control,
        "-filter_complex",
        graph.join(";"),
        "-map",
        "[out]",
        "-c:a",
        `pcm_${audio.raw}`,
        "-f",
        audio.raw,
        options.outputPath,
      ],
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const expected =
      options.sampleCount * sampleBytes[audio.raw] * audio.channels;
    if ((await stat(options.outputPath)).size !== expected)
      throw new MediaError(
        "FIDELITY_MISMATCH",
        "Mixed audio does not match the draft length.",
      );
    if (audio.raw === "s32le" && audio.bits === 24)
      await keep24Bits(options.outputPath);
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(options.outputPath))
      hash.update(chunk as Buffer);
    return hash.digest("hex");
  } finally {
    await rm(control, { force: true });
  }
}
