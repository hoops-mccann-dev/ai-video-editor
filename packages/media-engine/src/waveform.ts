import { spawn } from "node:child_process";
import { MediaError } from "./process.ts";

/**
 * A low-resolution peak summary of audio for a timeline lane: for every
 * 1/`peaksPerSecond` second, the lowest and highest sample as signed bytes.
 * It is decoded from the files read-only at a low rate (8 kHz mono), so it
 * is for display only: it never feeds analysis, export or any master.
 * Several inputs (a recording's microphone and computer sound files) are
 * summed like the export's mix before their peaks are taken.
 */

export const waveformRate = 8_000;
export const defaultPeaksPerSecond = 100;

export interface PeakSummary {
  peaksPerSecond: number;
  count: number;
  /** [min, max] byte pairs, `count` of them. */
  data: Int8Array;
}

const toByte = (value: number): number =>
  Math.max(-128, Math.min(127, Math.round(value / 256)));

export async function computePeaks(options: {
  ffmpeg: string;
  /** One audio file, or the microphone and computer sound files to sum. */
  inputs: readonly string[];
  peaksPerSecond?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<PeakSummary> {
  const perSecond = options.peaksPerSecond ?? defaultPeaksPerSecond;
  if (
    options.inputs.length < 1 ||
    options.inputs.length > 2 ||
    !Number.isInteger(perSecond) ||
    perSecond < 1 ||
    waveformRate % perSecond !== 0
  )
    throw new MediaError("INVALID_INPUT", "Invalid waveform request.");
  if (options.signal?.aborted)
    throw new MediaError("CANCELLED", "Media operation cancelled.");
  const binSamples = waveformRate / perSecond;
  const mono = `aformat=sample_fmts=s16:sample_rates=${waveformRate}:channel_layouts=mono`;
  const args = ["-hide_banner", "-loglevel", "error", "-nostdin"];
  for (const input of options.inputs) args.push("-i", input);
  if (options.inputs.length === 1) args.push("-map", "0:a:0", "-af", mono);
  else
    args.push(
      "-filter_complex",
      `[0:a:0]${mono}[a];[1:a:0]${mono}[b];` +
        `[a][b]amix=inputs=2:duration=longest:normalize=0,${mono}[m]`,
      "-map",
      "[m]",
    );
  args.push("-f", "s16le", "-");
  return new Promise<PeakSummary>((resolve, reject) => {
    const child = spawn(options.ffmpeg, args, {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const peaks: number[] = [];
    let failure: MediaError | undefined;
    let low = 32767;
    let high = -32768;
    let inBin = 0;
    let carry: Buffer | null = null;
    let errorBytes = 0;
    const stop = (code: ConstructorParameters<typeof MediaError>[0]) => {
      failure ??= new MediaError(code, "Media operation failed.");
      child.kill("SIGKILL");
    };
    const cancel = () => stop("CANCELLED");
    const timer = setTimeout(
      () => stop("TIMEOUT"),
      options.timeoutMs ?? 600_000,
    );
    options.signal?.addEventListener("abort", cancel, { once: true });
    const closeBin = () => {
      peaks.push(toByte(low), toByte(high));
      low = 32767;
      high = -32768;
      inBin = 0;
    };
    child.stdout.on("data", (chunk: Buffer) => {
      const data = carry ? Buffer.concat([carry, chunk]) : chunk;
      const whole = data.length - (data.length % 2);
      for (let at = 0; at < whole; at += 2) {
        const sample = data.readInt16LE(at);
        if (sample < low) low = sample;
        if (sample > high) high = sample;
        if (++inBin === binSamples) closeBin();
      }
      carry = whole < data.length ? Buffer.from(data.subarray(whole)) : null;
    });
    child.stderr.on("data", (chunk: Buffer) => {
      errorBytes += chunk.length;
      if (errorBytes > 1 << 20) stop("PROCESS_FAILED");
    });
    child.on("error", () => {
      clearTimeout(timer);
      reject(new MediaError("PROCESS_FAILED", "Media tool could not start."));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", cancel);
      if (failure) return reject(failure);
      if (code !== 0)
        return reject(new MediaError("PROCESS_FAILED", "Media tool failed."));
      if (inBin > 0) closeBin();
      resolve({
        peaksPerSecond: perSecond,
        count: peaks.length / 2,
        data: Int8Array.from(peaks),
      });
    });
  });
}
