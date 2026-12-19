import { spawn } from "node:child_process";
import {
  encoderCodec,
  encoderPixelFormat,
  type HardwareEncoder,
  type VideoCodec,
} from "./capture.ts";

/**
 * Video encoder detection for the small recording formats. The hardware
 * encoders come first; OpenH264, the software H.264 encoder in the bundled
 * LGPL FFmpeg, is the last H.264 choice, so a computer without a working
 * hardware encoder still records the small format (it is not offered
 * lossless). It never falls back silently: the chosen encoder is the one the
 * probe below opened.
 *
 * `ffmpeg -encoders` only says what the build contains: this FFmpeg lists
 * NVENC and Quick Sync on a computer with neither GPU. So each candidate that
 * is listed is opened once on a tiny synthetic picture, in the preference
 * order AMD (AMF), NVIDIA (NVENC), Intel (Quick Sync), x264 (where the build
 * has it), OpenH264, and the
 * first that encodes is the one for that codec.
 */
export const hardwareEncoderOrder: Record<VideoCodec, HardwareEncoder[]> = {
  h264: ["h264_amf", "h264_nvenc", "h264_qsv", "libx264", "libopenh264"],
  hevc: ["hevc_amf", "hevc_nvenc", "hevc_qsv"],
};

/** What this computer can encode, per codec; null when it cannot. */
export type HardwareEncoders = Record<VideoCodec, HardwareEncoder | null>;

export const noHardwareEncoders: HardwareEncoders = Object.freeze({
  h264: null,
  hevc: null,
});

/** The encoder names an `ffmpeg -encoders` listing contains. */
export function parseEncoderList(text: string): Set<string> {
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/u)) {
    const match = /^\s*V[.A-Z]{5}\s+([a-z0-9_]+)\s/u.exec(line);
    if (match) names.add(match[1]!);
  }
  return names;
}

/**
 * Arguments that open an encoder once on a synthetic picture and discard the
 * result. The picture is 640 by 360 because some hardware encoders refuse
 * very small sizes. Synthetic only: no device is read.
 */
export function encoderProbeArguments(encoder: HardwareEncoder): string[] {
  return [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=640x360:r=30",
    "-frames:v",
    "3",
    "-pix_fmt",
    encoderPixelFormat(encoder),
    "-c:v",
    encoder,
    "-f",
    "null",
    "-",
  ];
}

export interface EncoderProbeRunner {
  /** Runs FFmpeg; `ok` is whether it exited 0, `text` stdout and stderr. */
  (executable: string, args: string[]): Promise<{ ok: boolean; text: string }>;
}

export const runEncoderProbe: EncoderProbeRunner = (executable, args) =>
  new Promise((resolve) => {
    let text = "";
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok, text });
    };
    const child = spawn(executable, args, {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timer = setTimeout(() => {
      child.kill();
      finish(false);
    }, 20_000);
    child.stdout.on("data", (chunk: Buffer) => {
      if (text.length < 256 * 1024) text += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (text.length < 256 * 1024) text += chunk.toString();
    });
    child.once("error", () => finish(false));
    child.once("close", (code) => finish(code === 0));
  });

/**
 * The first working hardware encoder per codec. Listed candidates are probed
 * in preference order; the answer is meant to be cached for the app's run.
 */
export async function detectHardwareEncoders(
  ffmpeg: string,
  run: EncoderProbeRunner = runEncoderProbe,
): Promise<HardwareEncoders> {
  const listed = await run(ffmpeg, [
    "-hide_banner",
    "-nostdin",
    "-encoders",
  ]).catch(() => ({ ok: false, text: "" }));
  if (!listed.ok) return noHardwareEncoders;
  const available = parseEncoderList(listed.text);
  const found: HardwareEncoders = { h264: null, hevc: null };
  for (const codec of ["h264", "hevc"] as const) {
    for (const encoder of hardwareEncoderOrder[codec]) {
      if (!available.has(encoder) || encoderCodec(encoder) !== codec) continue;
      const probe = await run(ffmpeg, encoderProbeArguments(encoder)).catch(
        () => ({ ok: false, text: "" }),
      );
      if (probe.ok) {
        found[codec] = encoder;
        break;
      }
    }
  }
  return found;
}
