import { runProcess } from "./process.ts";

/**
 * Finds how far a separate camera file is shifted against the screen file
 * (OBS "Source Record" starts the files at about, not exactly, the same
 * time). The two files' audio over their first minute is cross-correlated;
 * the peak's lag is the offset, camera time minus screen time at the same
 * moment (the sign `CameraLink.offsetUs` uses). Without usable audio the
 * files' own timestamps are the fallback, and the answer says so.
 */

export const alignRate = 8000;
export const alignWindowSeconds = 60;
/** The camera may have started up to this long before or after the screen. */
export const alignSearchSeconds = 30;

export type CameraAlignment =
  | { method: "audio"; offsetUs: number; confidence: number }
  | { method: "file_times"; offsetUs: number; confidence: null }
  | { method: "none"; offsetUs: 0; confidence: null };

/** In-place radix-2 complex FFT; `inverse` scales by 1/n. */
export function fft(
  real: Float64Array,
  imaginary: Float64Array,
  inverse = false,
): void {
  const n = real.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j]!, real[i]!];
      [imaginary[i], imaginary[j]] = [imaginary[j]!, imaginary[i]!];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / size;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let start = 0; start < n; start += size) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < size / 2; k++) {
        const a = start + k;
        const b = a + size / 2;
        const tr = real[b]! * cr - imaginary[b]! * ci;
        const ti = real[b]! * ci + imaginary[b]! * cr;
        real[b] = real[a]! - tr;
        imaginary[b] = imaginary[a]! - ti;
        real[a] = real[a]! + tr;
        imaginary[a] = imaginary[a]! + ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
  if (inverse)
    for (let i = 0; i < n; i++) {
      real[i] = real[i]! / n;
      imaginary[i] = imaginary[i]! / n;
    }
}

/**
 * The lag, in samples, at which `camera` best matches `screen` (positive when
 * the camera's sound comes later). This is generalised cross-correlation with
 * phase transform: every frequency counts equally, so steady tones and hum,
 * which match at every lag, do not hide the speech and noise that identify
 * the offset. `strength` is the height of the peak (about the share of the
 * sound the two files have in common) and `prominence` how many times higher
 * it is than the best unrelated lag.
 */
export function correlateLag(
  screen: Float32Array,
  camera: Float32Array,
  maxLag: number,
): { lag: number; strength: number; prominence: number } | null {
  let size = 1;
  while (size < screen.length + camera.length) size <<= 1;
  const xr = new Float64Array(size);
  const xi = new Float64Array(size);
  const yr = new Float64Array(size);
  const yi = new Float64Array(size);
  let screenEnergy = 0;
  let cameraEnergy = 0;
  for (let i = 0; i < screen.length; i++) {
    xr[i] = screen[i]!;
    screenEnergy += screen[i]! * screen[i]!;
  }
  for (let i = 0; i < camera.length; i++) {
    yr[i] = camera[i]!;
    cameraEnergy += camera[i]! * camera[i]!;
  }
  if (screenEnergy < 1e-9 || cameraEnergy < 1e-9) return null;
  fft(xr, xi);
  fft(yr, yi);
  // conj(X) * Y, whitened to unit magnitude: r[k] = sum of screen[n] * camera[n + k].
  // A small floor keeps empty bins from turning into noise.
  let meanMagnitude = 0;
  for (let i = 0; i < size; i++)
    meanMagnitude += Math.hypot(xr[i]!, xi[i]!) * Math.hypot(yr[i]!, yi[i]!);
  const floor = (meanMagnitude / size) * 1e-3;
  for (let i = 0; i < size; i++) {
    const re = xr[i]! * yr[i]! + xi[i]! * yi[i]!;
    const im = xr[i]! * yi[i]! - xi[i]! * yr[i]!;
    const magnitude = Math.hypot(re, im) + floor;
    xr[i] = re / magnitude;
    xi[i] = im / magnitude;
  }
  fft(xr, xi, true);
  const at = (lag: number) => xr[lag >= 0 ? lag : size + lag]!;
  // Only lags where the two overlap (the rest would wrap around).
  const lowest = Math.max(-maxLag, -(screen.length - 1));
  const highest = Math.min(maxLag, camera.length - 1);
  let best = -Infinity;
  let bestLag = 0;
  for (let lag = lowest; lag <= highest; lag++) {
    const value = at(lag);
    if (value > best) {
      best = value;
      bestLag = lag;
    }
  }
  // The strongest lag that is not next to the peak (50 ms).
  const guard = Math.round(alignRate * 0.05);
  let other = 0;
  for (let lag = lowest; lag <= highest; lag++)
    if (Math.abs(lag - bestLag) > guard) other = Math.max(other, at(lag));
  return {
    lag: bestLag,
    strength: best,
    prominence: other > 0 ? best / other : Infinity,
  };
}

/** The first minute of a file's first audio stream as mono 8 kHz floats. */
async function decodeWindow(
  ffmpeg: string,
  file: string,
  signal?: AbortSignal,
): Promise<Float32Array | null> {
  let bytes: Buffer;
  try {
    bytes = (
      await runProcess({
        executable: ffmpeg,
        args: [
          "-hide_banner",
          "-loglevel",
          "error",
          "-nostdin",
          "-t",
          String(alignWindowSeconds),
          "-i",
          file,
          "-map",
          "0:a:0",
          "-vn",
          "-ac",
          "1",
          "-ar",
          String(alignRate),
          "-f",
          "f32le",
          "-",
        ],
        timeoutMs: 120_000,
        maxOutputBytes: alignRate * alignWindowSeconds * 4 + 4096,
        ...(signal ? { signal } : {}),
      })
    ).stdout;
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
  const count = Math.floor(bytes.length / 4);
  if (count < alignRate * 2) return null;
  // First difference: whitens the sound so steady hum and tones, which match
  // at every lag, do not drown the speech and noise that identify the offset.
  const samples = new Float32Array(count);
  let previous = bytes.readFloatLE(0);
  for (let i = 1; i < count; i++) {
    const value = bytes.readFloatLE(i * 4);
    samples[i] = value - previous;
    previous = value;
  }
  return samples;
}

/** Camera and screen offset from their audio; null when it cannot say. */
export async function alignByAudio(options: {
  ffmpeg: string;
  screenPath: string;
  cameraPath: string;
  signal?: AbortSignal;
}): Promise<Extract<CameraAlignment, { method: "audio" }> | null> {
  const screen = await decodeWindow(
    options.ffmpeg,
    options.screenPath,
    options.signal,
  );
  const camera = await decodeWindow(
    options.ffmpeg,
    options.cameraPath,
    options.signal,
  );
  if (!screen || !camera) return null;
  const found = correlateLag(screen, camera, alignSearchSeconds * alignRate);
  // Unrelated sound gives a low, flat correlation; a real match is a clear peak.
  if (!found || found.strength < 0.02 || found.prominence < 3) return null;
  return {
    method: "audio",
    offsetUs: Math.round((found.lag / alignRate) * 1_000_000),
    confidence: Math.min(1, found.strength),
  };
}

/** When a recording started, from when its file was finished and its length. */
export interface RecordingTimes {
  /** The file's last-written time, in ms since the epoch. */
  finishedAtMs: number;
  durationUs: number;
}

/**
 * Offset from the files' own times: each recording started at its finish
 * time minus its length, and the camera's time minus the screen's at one
 * moment is the screen's start minus the camera's start. Only as exact as the
 * two files' clocks and closing times (a second or so).
 */
export function alignByFileTimes(
  screen: RecordingTimes,
  camera: RecordingTimes,
  limitUs = 600_000_000,
): Extract<CameraAlignment, { method: "file_times" }> | null {
  const screenStart = screen.finishedAtMs * 1000 - screen.durationUs;
  const cameraStart = camera.finishedAtMs * 1000 - camera.durationUs;
  const offsetUs = Math.round(screenStart - cameraStart);
  if (!Number.isSafeInteger(offsetUs) || Math.abs(offsetUs) > limitUs)
    return null;
  return { method: "file_times", offsetUs, confidence: null };
}
