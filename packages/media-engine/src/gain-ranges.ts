import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { gainFactor, gainLimits } from "../../domain/src/gain.ts";
import { openWriter } from "./sound-mix.ts";
import type { WorkingAudioFormat } from "./render.ts";

/**
 * Part gain on assembled raw audio (docs/15). Samples outside every range
 * are copied byte for byte; inside a range each sample is multiplied by the
 * range's gain, which is reached by a short linear ramp from 1 at a real
 * edge so the level change does not click. Integer formats are rounded and
 * kept inside their range. The result has the same format and sample count
 * and replaces the input.
 */

export interface GainSpan {
  startUs: number;
  endUs: number;
  gainDb: number;
  /** Ramp in from unity at the start / out to unity at the end. */
  rampIn: boolean;
  rampOut: boolean;
}

interface Resolved {
  start: number;
  end: number;
  factor: number;
  ramp: number;
  rampIn: boolean;
  rampOut: boolean;
}

const bytesPer: Record<WorkingAudioFormat["raw"], number> = {
  s16le: 2,
  s32le: 4,
  f32le: 4,
  f64le: 8,
};

/** The amplitude factor of a span at sample `n` (1 outside the span). */
function factorAt(span: Resolved, n: number): number {
  let t = 1;
  if (span.rampIn) t = Math.min(t, (n - span.start + 0.5) / span.ramp);
  if (span.rampOut) t = Math.min(t, (span.end - n - 0.5) / span.ramp);
  return 1 + (span.factor - 1) * Math.max(0, Math.min(1, t));
}

/** Spans in samples of the working rate; disjoint ones, in order. */
export function resolveGainSpans(
  spans: readonly GainSpan[],
  sampleRate: number,
  sampleCount: number,
): Resolved[] {
  const result: Resolved[] = [];
  for (const span of [...spans].sort((a, b) => a.startUs - b.startUs)) {
    const start = Math.max(0, Math.round((span.startUs * sampleRate) / 1e6));
    const end = Math.min(
      sampleCount,
      Math.round((span.endUs * sampleRate) / 1e6),
    );
    if (end <= start || span.gainDb === 0) continue;
    const previous = result[result.length - 1];
    if (previous && start < previous.end) continue;
    result.push({
      start,
      end,
      factor: gainFactor(span.gainDb),
      ramp: Math.max(
        1,
        Math.min(
          Math.round((gainLimits.rampUs * sampleRate) / 1e6),
          Math.floor((end - start) / 3),
        ),
      ),
      rampIn: span.rampIn,
      rampOut: span.rampOut,
    });
  }
  return result;
}

/** Applies the spans to the raw audio file in place; returns its SHA-256. */
export async function applyGainSpans(options: {
  audio: WorkingAudioFormat;
  audioPath: string;
  sampleCount: number;
  spans: readonly GainSpan[];
}): Promise<string> {
  const { audio } = options;
  const resolved = resolveGainSpans(
    options.spans,
    audio.sampleRate,
    options.sampleCount,
  );
  const bytes = bytesPer[audio.raw];
  const frameBytes = bytes * audio.channels;
  const output = `${options.audioPath}.gain`;
  const writer = openWriter(output);
  const hash = createHash("sha256");
  let frame = 0;
  let spanIndex = 0;
  let pending = Buffer.alloc(0);
  try {
    for await (const chunk of createReadStream(options.audioPath)) {
      const data = pending.length
        ? Buffer.concat([pending, chunk as Buffer])
        : (chunk as Buffer);
      const whole = data.length - (data.length % frameBytes);
      const out = Buffer.from(data.subarray(0, whole));
      const frames = whole / frameBytes;
      for (let index = 0; index < frames; index++) {
        const n = frame + index;
        while (spanIndex < resolved.length && n >= resolved[spanIndex]!.end)
          spanIndex++;
        const span = resolved[spanIndex];
        if (!span || n < span.start) continue;
        const factor = factorAt(span, n);
        for (let channel = 0; channel < audio.channels; channel++) {
          const at = index * frameBytes + channel * bytes;
          switch (audio.raw) {
            case "s16le":
              out.writeInt16LE(
                Math.max(
                  -32768,
                  Math.min(32767, Math.round(out.readInt16LE(at) * factor)),
                ),
                at,
              );
              break;
            case "s32le":
              out.writeInt32LE(
                Math.max(
                  -2147483648,
                  Math.min(
                    2147483647,
                    Math.round(out.readInt32LE(at) * factor),
                  ),
                ),
                at,
              );
              break;
            case "f32le":
              out.writeFloatLE(out.readFloatLE(at) * factor, at);
              break;
            default:
              out.writeDoubleLE(out.readDoubleLE(at) * factor, at);
          }
        }
      }
      frame += frames;
      hash.update(out);
      await writer.write(out);
      pending = Buffer.from(data.subarray(whole));
    }
    await writer.end();
  } catch (error) {
    await rm(output, { force: true });
    throw error;
  }
  await rename(output, options.audioPath);
  return hash.digest("hex");
}
