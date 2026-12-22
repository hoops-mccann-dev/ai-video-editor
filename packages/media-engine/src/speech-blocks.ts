/**
 * Long recordings go to the speech model in blocks shorter than its 30-second
 * window, cut where the sound is quietest. The model then never has to stitch
 * overlapping windows, which is where its word times go wrong, and one odd
 * word can only ever affect itself, never the whole transcript.
 */
import type { TimedWordChunk } from "./transcription.ts";

export const speechBlockSampleRate = 16_000;
const longestSeconds = 28;
const shortestSeconds = 16;
/** Sound quieter than this through a whole block is not sent to the model. */
const silentPeak = 0.002;
const frame = speechBlockSampleRate / 50;

export interface SpeechBlock {
  /** Sample range in the source audio. */
  start: number;
  end: number;
  silent: boolean;
}

function peakOf(audio: Float32Array, start: number, end: number): number {
  let peak = 0;
  for (let at = start; at < end; at++)
    peak = Math.max(peak, Math.abs(audio[at]!));
  return peak;
}

/** The middle of the quietest 0.3 s between two samples. */
function quietestCut(audio: Float32Array, from: number, to: number): number {
  const frames = Math.floor((to - from) / frame);
  const energy = new Float64Array(frames);
  for (let index = 0; index < frames; index++) {
    const start = from + index * frame;
    let sum = 0;
    for (let at = start; at < start + frame; at++) sum += audio[at]! ** 2;
    energy[index] = sum;
  }
  const span = Math.min(15, frames);
  let best = Number.POSITIVE_INFINITY;
  let cut = to;
  let sum = 0;
  for (let index = 0; index < frames; index++) {
    sum += energy[index]!;
    if (index >= span) sum -= energy[index - span]!;
    // Equal quiet prefers the later cut: fewer, longer blocks.
    if (index >= span - 1 && sum <= best + 1e-12) {
      best = Math.min(best, sum);
      cut = from + Math.round((index + 1 - span / 2) * frame);
    }
  }
  return cut;
}

export function splitSpeechBlocks(audio: Float32Array): SpeechBlock[] {
  const blocks: SpeechBlock[] = [];
  let start = 0;
  while (start < audio.length) {
    const remaining = audio.length - start;
    const end =
      remaining <= longestSeconds * speechBlockSampleRate
        ? audio.length
        : quietestCut(
            audio,
            start + shortestSeconds * speechBlockSampleRate,
            start + longestSeconds * speechBlockSampleRate,
          );
    blocks.push({ start, end, silent: peakOf(audio, start, end) < silentPeak });
    start = end;
  }
  return blocks;
}

/** Positions of the longest run of words whose starts never go backwards. */
function steadyWords(starts: readonly (number | null)[]): Set<number> {
  const tails: number[] = [];
  const previous = new Array<number>(starts.length).fill(-1);
  for (let index = 0; index < starts.length; index++) {
    const start = starts[index];
    if (start === null || start === undefined) continue;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (starts[tails[middle]!]! <= start) low = middle + 1;
      else high = middle;
    }
    previous[index] = low > 0 ? tails[low - 1]! : -1;
    tails[low] = index;
  }
  const steady = new Set<number>();
  for (let at = tails.at(-1) ?? -1; at >= 0; at = previous[at]!) steady.add(at);
  return steady;
}

/**
 * The words of one block with usable times on the source's clock. A word whose
 * time is missing, runs backwards or lies outside the block keeps its place in
 * the sentence: it is spread between its neighbours and marked uncertain.
 */
export function timedBlockWords(
  chunks: unknown,
  blockStartSeconds: number,
  blockSeconds: number,
): TimedWordChunk[] {
  if (!Array.isArray(chunks) || !(blockSeconds > 0)) return [];
  const words: { text: string; start: number | null; end: number | null }[] =
    [];
  for (const raw of chunks as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const { text, timestamp } = raw as { text?: unknown; timestamp?: unknown };
    if (typeof text !== "string" || !text.trim()) continue;
    const [start, end] = Array.isArray(timestamp)
      ? (timestamp as unknown[])
      : [];
    const startsInside =
      typeof start === "number" && start >= 0 && start < blockSeconds;
    words.push({
      text,
      start: startsInside ? start : null,
      end:
        startsInside && typeof end === "number" && end >= start
          ? Math.min(end, blockSeconds)
          : null,
    });
  }
  const steady = steadyWords(words.map((word) => word.start));
  const result: TimedWordChunk[] = [];
  let priorEnd = 0;
  for (let index = 0; index < words.length;) {
    const word = words[index]!;
    if (steady.has(index)) {
      const start = word.start!;
      const next = words[index + 1];
      const nextStart =
        next && steady.has(index + 1) ? next.start! : blockSeconds;
      const end = word.end ?? Math.max(start, Math.min(nextStart, start + 0.4));
      result.push({
        text: word.text,
        timestamp: [blockStartSeconds + start, blockStartSeconds + end],
        ...(word.end === null ? { flags: ["uncertain" as const] } : {}),
      });
      priorEnd = Math.max(start, end);
      index++;
      continue;
    }
    let stop = index;
    while (stop < words.length && !steady.has(stop)) stop++;
    const last = Math.max(0, blockSeconds - 0.02);
    const until = stop < words.length ? words[stop]!.start! : last;
    const from = Math.min(priorEnd, until);
    // Spoken words take about 0.4 s; never stretch a few over a long pause.
    const step = Math.min(0.4, (until - from) / (stop - index));
    for (; index < stop; index++) {
      const start = priorEnd > until ? until : priorEnd;
      const end = Math.min(until, start + step);
      result.push({
        text: words[index]!.text,
        timestamp: [blockStartSeconds + start, blockStartSeconds + end],
        flags: ["uncertain"],
      });
      priorEnd = end;
    }
  }
  // An overlapping end can put a repaired word a moment after its neighbour.
  let highest = 0;
  return result.map((word) => {
    const start = Math.max(highest, word.timestamp[0]);
    highest = start;
    return start === word.timestamp[0]
      ? word
      : { ...word, timestamp: [start, Math.max(start, word.timestamp[1])] };
  });
}

/**
 * Fits words to the source's own clock. Sound can begin a little before the
 * picture or run on after it; words there are kept at the edge or left out.
 */
export function wordsWithinSource(
  words: readonly TimedWordChunk[],
  sourceStartUs: number,
  durationUs: number,
): TimedWordChunk[] {
  const first = Math.max(0, -sourceStartUs / 1e6);
  const last = (durationUs - sourceStartUs) / 1e6;
  return words
    .filter(({ timestamp: [start, end] }) => start < last && end >= first)
    .map((word) => {
      const start = Math.max(first, word.timestamp[0]);
      return {
        ...word,
        timestamp: [start, Math.max(start, word.timestamp[1])],
      };
    });
}
