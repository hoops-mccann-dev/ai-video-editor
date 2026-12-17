import { createHash } from "node:crypto";
import { open, readFile, type FileHandle } from "node:fs/promises";

/**
 * The pointer track of a screen take (docs/36): where the mouse pointer was,
 * as its own file beside the take. The picture keeps the pointer drawn into
 * it exactly as before; this track lets later editing aim zooms and
 * emphasise the pointer. Positions only: no clicks, no keys (Electron has no
 * global click events and the app adds no native hook).
 *
 * Format `pointer.jsonl` (schema `docs/schemas/pointer_track.schema.json`):
 * one JSON object per line, append-only. The first line is the header
 * `{schema_version, width, height, rate, origin}`; every other line is a
 * sample `{t, x, y}` (`t` in microseconds of the take's media time, `x`/`y`
 * in pixels of the captured picture) plus `outside: true` when the pointer
 * was outside the captured area (the position is kept, not clamped).
 */
export const pointerTrackName = "pointer.jsonl";
export const pointerSampleRate = 60;
/** A sample is written at least this often even when nothing moved. */
export const pointerKeepaliveUs = 500_000;
/** The writer flushes what it holds at least this often. */
export const pointerFlushMs = 1000;
/** A take longer than this stops adding samples (a bound, not a goal). */
export const pointerMaxSamples = 4_000_000;
export const pointerOrigin = "take_media_time_us";

export interface PointerHeader {
  schema_version: "1.0";
  width: number;
  height: number;
  rate: number;
  origin: typeof pointerOrigin;
}

/** A sample in the take's media time (microseconds). */
export interface PointerSample {
  timeUs: number;
  x: number;
  y: number;
  outside: boolean;
}

export interface PointerTrack {
  width: number;
  height: number;
  rate: number;
  samples: PointerSample[];
}

export interface Point {
  x: number;
  y: number;
}

/** The captured picture inside the virtual desktop, in physical pixels. */
export interface CaptureArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A display as Electron reports it (DIP bounds and scale factor). */
export interface DipDisplay {
  bounds: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
}

/**
 * Physical screen pixels of a DIP point where the platform has no point
 * conversion of its own (Windows uses `screen.dipToScreenPoint`): the point
 * scaled by the scale factor of the display it is on, the convention the
 * recorder's display list uses (`bounds * scaleFactor`). A point on no
 * display uses the nearest one.
 */
export function physicalFromDip(
  point: Point,
  displays: readonly DipDisplay[],
): Point {
  if (displays.length === 0) return { x: point.x, y: point.y };
  let best = displays[0]!;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const display of displays) {
    const { x, y, width, height } = display.bounds;
    const dx = Math.max(x - point.x, 0, point.x - (x + width - 1));
    const dy = Math.max(y - point.y, 0, point.y - (y + height - 1));
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      best = display;
      bestDistance = distance;
    }
  }
  const scale = best.scaleFactor > 0 ? best.scaleFactor : 1;
  return { x: point.x * scale, y: point.y * scale };
}

/**
 * A physical screen point in pixels of the captured picture. The position is
 * kept even outside the picture, flagged `outside`.
 */
export function mapToPicture(
  physical: Point,
  area: CaptureArea,
): { x: number; y: number; outside: boolean } {
  const x = Math.round(physical.x - area.x);
  const y = Math.round(physical.y - area.y);
  return {
    x,
    y,
    outside: x < 0 || y < 0 || x >= area.width || y >= area.height,
  };
}

export function pointerHeaderLine(area: CaptureArea): string {
  const header: PointerHeader = {
    schema_version: "1.0",
    width: area.width,
    height: area.height,
    rate: pointerSampleRate,
    origin: pointerOrigin,
  };
  return JSON.stringify(header);
}

export function pointerSampleLine(sample: PointerSample): string {
  return JSON.stringify({
    t: sample.timeUs,
    x: sample.x,
    y: sample.y,
    ...(sample.outside ? { outside: true } : {}),
  });
}

export interface PointerSamplerOptions {
  /** The pointer in physical screen pixels; null when it cannot be read. */
  cursor(): Point | null;
  /** The take's media time now; null while nothing is being recorded. */
  mediaTimeUs(): number | null;
  area: CaptureArea;
  write(sample: PointerSample): void;
}

/**
 * Decides what to write at each tick: a sample only when the position
 * changed or 500 ms of media time passed since the last one. Time only comes
 * from the take (frames recorded, so a pause adds no time); the first tick
 * after a pause always writes.
 */
export class PointerSampler {
  private readonly options: PointerSamplerOptions;
  private last: PointerSample | null = null;
  private wasRecording = false;
  written = 0;

  constructor(options: PointerSamplerOptions) {
    this.options = options;
  }

  tick(): void {
    const time = this.options.mediaTimeUs();
    if (time === null || !Number.isFinite(time)) {
      this.wasRecording = false;
      return;
    }
    if (this.written >= pointerMaxSamples) return;
    const point = this.options.cursor();
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y))
      return;
    // The take's time never runs backwards, whatever the estimate does.
    const timeUs = Math.max(
      0,
      Math.round(this.last ? Math.max(time, this.last.timeUs) : time),
    );
    const mapped = mapToPicture(point, this.options.area);
    const last = this.last;
    const changed = !last || last.x !== mapped.x || last.y !== mapped.y;
    const resumed = !this.wasRecording;
    this.wasRecording = true;
    if (
      !changed &&
      !resumed &&
      last &&
      timeUs - last.timeUs < pointerKeepaliveUs
    )
      return;
    const sample: PointerSample = { timeUs, ...mapped };
    this.last = sample;
    this.written += 1;
    this.options.write(sample);
  }
}

/** Appends lines to the track file and flushes at least once a second. */
export class PointerFileWriter {
  private handle: FileHandle | null = null;
  private pending: string[] = [];
  private timer: NodeJS.Timeout | null = null;
  private chain: Promise<void> = Promise.resolve();
  failed = false;

  static async create(
    path: string,
    area: CaptureArea,
  ): Promise<PointerFileWriter> {
    const writer = new PointerFileWriter();
    writer.handle = await open(path, "w", 0o600);
    await writer.handle.write(`${pointerHeaderLine(area)}\n`);
    writer.timer = setInterval(() => writer.flush(), pointerFlushMs);
    writer.timer.unref?.();
    return writer;
  }

  append(sample: PointerSample): void {
    this.pending.push(`${pointerSampleLine(sample)}\n`);
  }

  /** Writes what is held now (not waiting for the interval). */
  flush(): Promise<void> {
    const handle = this.handle;
    if (!handle || this.pending.length === 0) return this.chain;
    const text = this.pending.join("");
    this.pending = [];
    this.chain = this.chain
      .then(() => handle.write(text))
      .then(
        () => undefined,
        () => {
          this.failed = true;
        },
      );
    return this.chain;
  }

  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.flush();
    const handle = this.handle;
    this.handle = null;
    await handle?.close().catch(() => undefined);
  }
}

/**
 * Samples the pointer at 60 Hz into the take folder for as long as it runs.
 * Best effort: a failure to write never stops or fails the recording.
 */
export class PointerRecorder {
  private sampler: PointerSampler | null = null;
  private writer: PointerFileWriter | null = null;
  private timer: NodeJS.Timeout | null = null;

  async start(options: {
    path: string;
    area: CaptureArea;
    cursor(): Point | null;
    mediaTimeUs(): number | null;
  }): Promise<void> {
    const writer = await PointerFileWriter.create(options.path, options.area);
    this.writer = writer;
    this.sampler = new PointerSampler({
      cursor: options.cursor,
      mediaTimeUs: options.mediaTimeUs,
      area: options.area,
      write: (sample) => writer.append(sample),
    });
    const sampler = this.sampler;
    this.timer = setInterval(
      () => {
        try {
          sampler.tick();
        } catch {
          // A pointer that cannot be read costs a sample, never the take.
        }
      },
      Math.floor(1000 / pointerSampleRate),
    );
    this.timer.unref?.();
  }

  /** Takes the last sample, flushes and closes the file. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    try {
      this.sampler?.tick();
    } catch {
      // See above.
    }
    this.sampler = null;
    await this.writer?.close();
    this.writer = null;
  }
}

function isHeader(value: unknown): value is PointerHeader {
  if (!value || typeof value !== "object") return false;
  const header = value as Record<string, unknown>;
  return (
    header.schema_version === "1.0" &&
    Number.isInteger(header.width) &&
    (header.width as number) > 0 &&
    Number.isInteger(header.height) &&
    (header.height as number) > 0 &&
    Number.isInteger(header.rate) &&
    (header.rate as number) > 0 &&
    header.origin === pointerOrigin
  );
}

/**
 * Reads a track. Lines that do not parse (the torn last line of an
 * interrupted take) or are out of order are skipped; null without a valid
 * header.
 */
export function parsePointerTrack(text: string): PointerTrack | null {
  const lines = text.split("\n");
  let header: PointerHeader | null = null;
  try {
    const first: unknown = JSON.parse(lines[0] ?? "");
    if (isHeader(first)) header = first;
  } catch {
    return null;
  }
  if (!header) return null;
  const samples: PointerSample[] = [];
  let previous = 0;
  for (const line of lines.slice(1)) {
    if (!line) continue;
    try {
      const value = JSON.parse(line) as Record<string, unknown>;
      if (
        !Number.isSafeInteger(value.t) ||
        (value.t as number) < previous ||
        typeof value.x !== "number" ||
        typeof value.y !== "number" ||
        !Number.isFinite(value.x) ||
        !Number.isFinite(value.y) ||
        (value.outside !== undefined && value.outside !== true)
      )
        continue;
      previous = value.t as number;
      samples.push({
        timeUs: value.t as number,
        x: value.x,
        y: value.y,
        outside: value.outside === true,
      });
    } catch {
      continue;
    }
  }
  return {
    width: header.width,
    height: header.height,
    rate: header.rate,
    samples,
  };
}

/** A pointer file in the take folder: what the project needs to know of it. */
export interface PointerFileSummary {
  path: string;
  sha256: string;
  sizeBytes: number;
  samples: number;
  width: number;
  height: number;
}

/** Null when the file is missing, unreadable or holds no sample. */
export async function summarizePointerFile(
  path: string,
): Promise<PointerFileSummary | null> {
  try {
    const bytes = await readFile(path);
    const track = parsePointerTrack(bytes.toString("utf8"));
    if (!track || track.samples.length === 0) return null;
    return {
      path,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      sizeBytes: bytes.length,
      samples: track.samples.length,
      width: track.width,
      height: track.height,
    };
  } catch {
    return null;
  }
}

/**
 * Where the pointer was at `timeUs` (source microseconds): linear between
 * the samples around it, held before the first and after the last. A sample
 * pair that crosses the picture edge keeps the earlier one's `outside`
 * flag until the later sample is reached. Null without samples.
 */
export function pointerAt(
  samples: readonly PointerSample[],
  timeUs: number,
): PointerSample | null {
  if (samples.length === 0 || !Number.isFinite(timeUs)) return null;
  const first = samples[0]!;
  const last = samples[samples.length - 1]!;
  if (timeUs <= first.timeUs) return { ...first, timeUs };
  if (timeUs >= last.timeUs) return { ...last, timeUs };
  // The last sample at or before the time.
  let low = 0;
  let high = samples.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (samples[middle]!.timeUs <= timeUs) low = middle;
    else high = middle - 1;
  }
  const before = samples[low]!;
  const after = samples[low + 1]!;
  const span = after.timeUs - before.timeUs;
  if (span <= 0) return { ...before, timeUs };
  const fraction = (timeUs - before.timeUs) / span;
  return {
    timeUs,
    x: before.x + (after.x - before.x) * fraction,
    y: before.y + (after.y - before.y) * fraction,
    outside: before.outside,
  };
}
