/**
 * Keeps recorded sound on the picture's clock. The picture is written by wall
 * clock; a microphone or sound card runs on its own clock (tens of parts per
 * million off, a third of a second in two hours) and under load a device can
 * lose sound altogether. Laying samples end to end would add all of that up.
 * Every recorded packet carries the wall-clock time at which it was read, so
 * at Stop the true time of each sample is worked out from those times and the
 * sound is stretched by that small amount, or given silence where some is
 * missing.
 */
import { spawn } from "node:child_process";
import { captureSampleRate, type AudioInput } from "./capture.ts";

/** Packets are read late, never early: the earliest in a window is true. */
const windowSamples = 20 * captureSampleRate;
/** A lasting jump this large is lost sound, not clock drift (seconds). */
const gapSeconds = 0.06;
/** Differences below this stay as they are (seconds). */
const toleranceSeconds = 0.004;

export interface AudioPackets {
  /** Wall-clock time of each packet, relative to the file's origin (s). */
  times: number[];
  /** Samples (per channel) in each packet. */
  samples: number[];
}

export interface ClockKnot {
  /** Sample index in the file. */
  sample: number;
  /** Wall-clock time of that sample minus `sample / rate`, in seconds. */
  lag: number;
}

/** Keeps only the knots a line needs to stay within the tolerance. */
function simplify(knots: ClockKnot[]): ClockKnot[] {
  if (knots.length <= 2) return knots;
  const first = knots[0]!;
  const last = knots.at(-1)!;
  let worst = 0;
  let at = 0;
  for (let index = 1; index < knots.length - 1; index++) {
    const knot = knots[index]!;
    const part = (knot.sample - first.sample) / (last.sample - first.sample);
    const off = Math.abs(knot.lag - first.lag - part * (last.lag - first.lag));
    if (off > worst) [worst, at] = [off, index];
  }
  if (worst <= toleranceSeconds) return [first, last];
  return [
    ...simplify(knots.slice(0, at + 1)).slice(0, -1),
    ...simplify(knots.slice(at)),
  ];
}

/**
 * The file's clock as straight pieces. `stampedAtEnd` says that a packet's
 * time is when its last sample had arrived (a device hands over a filled
 * buffer), not when its first one began.
 */
export function audioClock(
  packets: AudioPackets,
  stampedAtEnd: boolean,
): ClockKnot[] {
  const count = Math.min(packets.times.length, packets.samples.length);
  const lag = new Float64Array(count);
  const start = new Float64Array(count);
  let total = 0;
  for (let index = 0; index < count; index++) {
    const samples = packets.samples[index]!;
    start[index] = total;
    total += samples;
    lag[index] =
      packets.times[index]! -
      (stampedAtEnd ? total : start[index]!) / captureSampleRate;
  }
  // The earliest packet of each window.
  const lows: number[] = [];
  for (let index = 0, window = -1; index < count; index++) {
    const mine = Math.floor(start[index]! / windowSamples);
    if (mine !== window) {
      lows.push(index);
      window = mine;
    } else if (lag[index]! < lag[lows.at(-1)!]!) lows[lows.length - 1] = index;
  }
  // A short last window may hold only late packets.
  if (lows.length > 1 && total % windowSamples < windowSamples / 4) lows.pop();
  if (lows.length === 0) return [];
  // Pieces between lost sounds, each from its first to its last sample.
  const pieces: { knots: ClockKnot[]; from: number; to: number }[] = [
    { knots: [], from: 0, to: total },
  ];
  for (const [position, index] of lows.entries()) {
    const before = lows[position - 1];
    if (before !== undefined && lag[index]! - lag[before]! > gapSeconds) {
      const middle = (lag[index]! + lag[before]!) / 2;
      let cut = index;
      while (cut > before + 1 && lag[cut - 1]! >= middle) cut--;
      pieces.at(-1)!.to = start[cut]! - 1;
      pieces.push({ knots: [], from: start[cut]!, to: total });
    }
    pieces.at(-1)!.knots.push({ sample: start[index]!, lag: lag[index]! });
  }
  // A window's earliest packet lies somewhere inside it: the line goes on at
  // the piece's own speed to both of its ends. The device keeps one speed, so
  // a piece too short to show it takes that of the longest.
  const span = (knots: readonly ClockKnot[]): number =>
    knots.at(-1)!.sample - knots[0]!.sample;
  const speed = (knots: readonly ClockKnot[]): number =>
    span(knots) > windowSamples / 2
      ? (knots.at(-1)!.lag - knots[0]!.lag) / span(knots)
      : 0;
  const longest = pieces.reduce((best, piece) =>
    span(piece.knots) > span(best.knots) ? piece : best,
  );
  return pieces.flatMap(({ knots, from, to }) => {
    const first = knots[0]!;
    const last = knots.at(-1)!;
    const slope = speed(knots) || speed(longest.knots);
    const reach = (knot: ClockKnot, sample: number): ClockKnot => ({
      sample,
      lag: knot.lag + (sample - knot.sample) * slope,
    });
    return simplify([
      ...(first.sample > from ? [reach(first, from)] : []),
      ...knots,
      ...(last.sample < to ? [reach(last, to)] : []),
    ]);
  });
}

/** FFmpeg filter that puts the sound on that clock; null when it already is. */
export function audioClockFilter(knots: readonly ClockKnot[]): string | null {
  const lags = knots.map((knot) => knot.lag);
  if (
    knots.length < 2 ||
    Math.max(...lags) - Math.min(...lags) <= toleranceSeconds
  )
    return null;
  const base = lags[0]!;
  // Halving keeps the expression shallow however many pieces there are.
  const piece = (from: number, to: number): string => {
    if (to - from === 1) {
      const a = knots[from]!;
      const b = knots[to]!;
      const slope = (b.lag - a.lag) / (b.sample - a.sample);
      return `(${(a.lag - base).toFixed(6)}+(N-${a.sample})*${slope.toExponential(9)})`;
    }
    const middle = (from + to) >> 1;
    return `if(lt(N,${knots[middle]!.sample}),${piece(from, middle)},${piece(middle, to)})`;
  };
  const last = knots.at(-1)!;
  const expression = `if(lt(N,${knots[0]!.sample}),0,if(gte(N,${last.sample}),${(last.lag - base).toFixed(6)},${piece(0, knots.length - 1)}))`;
  return `asetpts='(N/SR+${expression})/TB',aresample=${captureSampleRate}:async=480:min_comp=0.001:min_hard_comp=0.05`;
}

/** Whether a source stamps a packet when its last sample has arrived. */
export function stampedAtEnd(source: AudioInput): boolean {
  return !source.format.startsWith("test_");
}

/** Reads each packet's time and length; the sound itself is not decoded. */
export async function readAudioPackets(
  ffprobe: string,
  file: string,
): Promise<AudioPackets> {
  const channels = Number(
    (
      await probe(ffprobe, [
        "-show_entries",
        "stream=channels",
        "-of",
        "csv=p=0",
        file,
      ])
    )[0],
  );
  if (!(channels > 0)) throw new Error("There is no sound in this file.");
  const packets: AudioPackets = { times: [], samples: [] };
  await probe(
    ffprobe,
    ["-show_entries", "packet=pts_time,size", "-of", "csv=p=0", file],
    (line) => {
      const [time, size] = line.split(",");
      const samples = Number(size) / (2 * channels);
      if (Number.isFinite(Number(time)) && samples > 0) {
        packets.times.push(Number(time));
        packets.samples.push(samples);
      }
    },
  );
  return packets;
}

function probe(
  ffprobe: string,
  args: string[],
  onLine?: (line: string) => void,
): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const lines: string[] = [];
    const take = onLine ?? ((line: string) => void lines.push(line));
    let rest = "";
    const child = spawn(
      ffprobe,
      ["-v", "error", "-select_streams", "a:0", ...args],
      { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
    );
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      const parts = (rest + chunk).split(/\r?\n/u);
      rest = parts.pop() ?? "";
      for (const line of parts) if (line) take(line);
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (rest) take(rest);
      if (code === 0) resolve(lines);
      else reject(new Error("The sound's times could not be read."));
    });
  });
}
