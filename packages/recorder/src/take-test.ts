import { spawn } from "node:child_process";
import { fileLevelArguments, LevelParser, LevelWindow } from "./audio-level.ts";

/**
 * Measuring a finished test take (the recording dialog's "Test 5 seconds"):
 * the loudest sample of an audio file, and the streams a take holds. Both
 * run short FFmpeg/FFprobe processes on a file main wrote and read nothing
 * from the page.
 */

function collect(
  executable: string,
  args: string[],
  stream: "stdout" | "stderr",
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(executable, args, {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let text = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child[stream].on("data", (chunk: string) => {
      // A level line is short; a runaway process cannot fill memory.
      if (text.length < 8 * 1024 * 1024) text += chunk;
    });
    (stream === "stdout" ? child.stderr : child.stdout).resume();
    const done = () => {
      clearTimeout(timer);
      resolve(text);
    };
    child.once("error", done);
    child.once("close", done);
  });
}

export interface FileLevel {
  /** Loudest sample over the whole file, dBFS (-120 is digital silence). */
  peakDb: number;
  rmsDb: number;
}

/**
 * The peak and mean level of a file's first audio stream, or null when it
 * has none or FFmpeg could not read it.
 */
export async function measureFileLevel(
  ffmpeg: string,
  file: string,
  timeoutMs = 30_000,
): Promise<FileLevel | null> {
  const text = await collect(
    ffmpeg,
    fileLevelArguments(file),
    "stderr",
    timeoutMs,
  );
  const parser = new LevelParser();
  const window = new LevelWindow();
  for (const sample of parser.push(`${text}\n`)) window.add(sample);
  const reading = window.take();
  return reading ? { peakDb: reading.peakDb, rmsDb: reading.rmsDb } : null;
}

export interface TakeStreams {
  /** The probe, as FFprobe printed it (for the playback copy's decision). */
  probe: unknown;
  hasVideo: boolean;
  hasAudio: boolean;
  durationUs: number;
}

/** What a finished take holds; null when FFprobe could not read it. */
export async function probeTake(
  ffprobe: string,
  file: string,
  timeoutMs = 30_000,
): Promise<TakeStreams | null> {
  const text = await collect(
    ffprobe,
    [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      file,
    ],
    "stdout",
    timeoutMs,
  );
  try {
    const probe = JSON.parse(text) as {
      streams?: { codec_type?: unknown }[];
      format?: { duration?: unknown };
    };
    const streams = Array.isArray(probe.streams) ? probe.streams : [];
    const seconds = Number(probe.format?.duration);
    return {
      probe,
      hasVideo: streams.some((stream) => stream.codec_type === "video"),
      hasAudio: streams.some((stream) => stream.codec_type === "audio"),
      durationUs:
        Number.isFinite(seconds) && seconds > 0
          ? Math.round(seconds * 1_000_000)
          : 0,
    };
  } catch {
    return null;
  }
}
