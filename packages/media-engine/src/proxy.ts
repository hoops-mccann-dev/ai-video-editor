import { spawn } from "node:child_process";
import { rename, rm } from "node:fs/promises";
import { runProcess } from "./process.ts";

/**
 * Display-only playback copies for sources Chromium cannot decode (for
 * example lossless FFV1/PCM screen recordings). A proxy keeps the source's
 * frame timing so preview positions map one to one, but it is lossy and is
 * never used for still frames, analysis or export.
 */

const playableVideo = new Set(["h264", "vp8", "vp9", "av1"]);
const playableAudio = new Set(["aac", "opus", "vorbis", "mp3", "flac"]);

type Stream = Record<string, unknown>;

function streams(probe: unknown): Stream[] {
  const list = (probe as { streams?: unknown })?.streams;
  return Array.isArray(list)
    ? list.filter(
        (item): item is Stream => item !== null && typeof item === "object",
      )
    : [];
}

/** True when Chromium needs a proxy to play this source. */
export function needsPlaybackProxy(probe: unknown): boolean {
  const all = streams(probe);
  const video = all.find((stream) => stream.codec_type === "video");
  if (!video || !playableVideo.has(String(video.codec_name))) return true;
  return all.some(
    (stream) =>
      stream.codec_type === "audio" &&
      !playableAudio.has(String(stream.codec_name)),
  );
}

/**
 * A playback copy is for looking at the take, never for its pixels, so it is
 * kept small: at most this wide (a larger picture is scaled down, a smaller
 * one is left alone) and coarse. Measured 2026-12-17 on a 1440p60 screen
 * recording with VP9: the earlier full-size CRF 30 copy cost 2.75 GB an hour,
 * this one 0.71 GB an hour (a quarter), against 14 GB an hour for a Smaller
 * files take at that size (5 % instead of 19 %).
 */
export const playbackMaxWidth = 1280;

export type ProxyEncoder = "h264" | "vp9";

/** Picks H.264/AAC in MP4 when available, else VP9/Opus in WebM. */
export async function proxyEncoder(ffmpeg: string): Promise<ProxyEncoder> {
  const { stdout } = await runProcess({
    executable: ffmpeg,
    args: ["-hide_banner", "-encoders"],
  });
  const text = stdout.toString();
  if (/\slibx264\s/u.test(text)) return "h264";
  if (/\slibvpx-vp9\s/u.test(text) && /\slibopus\s/u.test(text)) return "vp9";
  throw new Error("No playback encoder is available.");
}

export function proxyMime(encoder: ProxyEncoder): string {
  return encoder === "h264" ? "video/mp4" : "video/webm";
}

const copyableProfiles = new Set([
  "baseline",
  "constrained baseline",
  "main",
  "high",
]);

/**
 * True when the picture can be copied into an MP4 as it is: 8-bit 4:2:0
 * H.264 of a profile every Chromium decodes, which is what a screen recorder
 * writes. Then only a sound Chromium cannot play (PCM) needs encoding, which
 * takes seconds. The result is then a different container around the same
 * encoded frames, so frame times and picture are the source's own. Anything
 * else (HEVC, 10-bit, 4:4:4, lossless) is decoded and re-encoded.
 */
export function canCopyVideo(probe: unknown): boolean {
  const video = streams(probe).find((stream) => stream.codec_type === "video");
  if (!video || video.codec_name !== "h264") return false;
  if (video.pix_fmt !== "yuv420p" && video.pix_fmt !== "yuvj420p") return false;
  if (!copyableProfiles.has(String(video.profile ?? "").toLowerCase()))
    return false;
  const field = String(video.field_order ?? "progressive");
  if (field !== "progressive" && field !== "unknown") return false;
  return (
    Number(video.width) <= 3840 &&
    Number(video.height) <= 2160 &&
    Number(video.width) > 0
  );
}

/** The copy's file extension: a copied picture is always MP4. */
export function proxyExtension(options: {
  encoder: ProxyEncoder;
  copyVideo?: boolean;
}): "mp4" | "webm" {
  return options.copyVideo || options.encoder === "h264" ? "mp4" : "webm";
}

/** The MIME type of the copy `proxyExtension` names. */
export function proxyMimeFor(options: {
  encoder: ProxyEncoder;
  copyVideo?: boolean;
}): string {
  return proxyExtension(options) === "mp4" ? "video/mp4" : "video/webm";
}

export function proxyArguments(options: {
  input: string;
  output: string;
  encoder: ProxyEncoder;
  hasAudio: boolean;
  /** Copy the encoded H.264 picture; only the sound is encoded (MP4). */
  copyVideo?: boolean;
  /** Let FFmpeg decode on the graphics hardware when it can. */
  hardwareDecode?: boolean;
}): string[] {
  if (options.copyVideo) return remuxArguments(options);
  const video =
    options.encoder === "h264"
      ? [
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "26",
          // No reordered frames: presentation equals decode order, so every
          // frame keeps the source timestamp with no edit-list offset.
          "-bf",
          "0",
          "-tune",
          "fastdecode",
          // A key frame every second keeps seeking quick.
          "-g",
          "30",
          "-keyint_min",
          "1",
        ]
      : [
          "-c:v",
          "libvpx-vp9",
          "-deadline",
          "realtime",
          "-cpu-used",
          "8",
          "-crf",
          "38",
          "-b:v",
          "0",
          "-g",
          "30",
        ];
  const audio = options.hasAudio
    ? options.encoder === "h264"
      ? ["-map", "0:a:0", "-c:a", "aac", "-b:a", "96k"]
      : ["-map", "0:a:0", "-c:a", "libopus", "-b:a", "96k"]
    : [];
  return [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    "-progress",
    "pipe:1",
    // The picture is decoded on the graphics hardware when that works (the
    // decoder, not the scaler, is the slow part for HEVC); FFmpeg falls back
    // to software for anything the hardware cannot decode, and the scaler
    // then sees the same frames either way. Windows asks for Direct3D 11
    // (measured about 1.3 times faster than "auto", which picks DXVA2).
    ...(options.hardwareDecode
      ? ["-hwaccel", process.platform === "win32" ? "d3d11va" : "auto"]
      : []),
    "-i",
    options.input,
    "-map",
    "0:v:0",
    ...audio,
    // Same frames at the same times: no frame-rate conversion.
    "-fps_mode",
    "passthrough",
    "-vf",
    `scale='min(${playbackMaxWidth},iw)':-2:out_color_matrix=bt709:out_range=tv:flags=bicubic+accurate_rnd,format=yuv420p`,
    "-color_range",
    "tv",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    ...video,
    ...(options.encoder === "h264" ? ["-movflags", "+faststart"] : []),
    "-f",
    options.encoder === "h264" ? "mp4" : "webm",
    options.output,
  ];
}

function remuxArguments(options: {
  input: string;
  output: string;
  hasAudio: boolean;
}): string[] {
  return [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    "-progress",
    "pipe:1",
    "-i",
    options.input,
    "-map",
    "0:v:0",
    ...(options.hasAudio
      ? ["-map", "0:a:0", "-c:a", "aac", "-b:a", "128k"]
      : []),
    "-c:v",
    "copy",
    "-f",
    "mp4",
    "-movflags",
    "+faststart",
    options.output,
  ];
}

/**
 * Writes the proxy beside `output` and renames it into place when complete,
 * so a partial file is never served.
 */
export async function createPlaybackProxy(options: {
  ffmpeg: string;
  input: string;
  output: string;
  encoder: ProxyEncoder;
  hasAudio: boolean;
  durationUs: number;
  copyVideo?: boolean;
  /** Try graphics-hardware decoding first (default), then software. */
  hardwareDecode?: boolean;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}): Promise<void> {
  const partial = `${options.output}.partial`;
  const useHardware = options.hardwareDecode ?? !options.copyVideo;
  try {
    await runProxy(options, partial, useHardware && !options.copyVideo);
  } catch (error) {
    if (!useHardware || options.copyVideo || options.signal?.aborted)
      throw error;
    // A driver that cannot decode this picture: do it in software.
    await runProxy(options, partial, false);
  }
  await rename(partial, options.output);
  options.onProgress?.(1);
}

async function runProxy(
  options: Parameters<typeof createPlaybackProxy>[0],
  partial: string,
  hardwareDecode: boolean,
): Promise<void> {
  const args = proxyArguments({ ...options, output: partial, hardwareDecode });
  await new Promise<void>((resolve, reject) => {
    const child = spawn(options.ffmpeg, args, {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const abort = () => child.kill("SIGKILL");
    options.signal?.addEventListener("abort", abort, { once: true });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      const match = /out_time_us=(\d+)/u.exec(chunk);
      if (match && options.durationUs > 0)
        options.onProgress?.(
          Math.min(1, Number(match[1]) / options.durationUs),
        );
    });
    child.stderr.resume();
    child.once("error", reject);
    child.once("close", (code) => {
      options.signal?.removeEventListener("abort", abort);
      if (options.signal?.aborted) reject(new Error("Cancelled"));
      else if (code === 0) resolve();
      else reject(new Error("The playback copy could not be made."));
    });
  }).catch(async (error: unknown) => {
    await rm(partial, { force: true }).catch(() => undefined);
    throw error;
  });
}
