import { createHash } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import {
  computePeaks,
  defaultPeaksPerSecond,
  type PeakSummary,
} from "../../../packages/media-engine/src/waveform.ts";

/**
 * Main-owned, cached peak summaries of recordings for the timeline's audio
 * lane. Computed read-only from the source (or from its separate microphone
 * and computer sound files when it has them) and stored under the app's
 * data beside the playback proxies. The cache is named by what it was made
 * from (inputs' size and modification time), so a changed file makes a new
 * summary and the old one is removed. Sources are never written.
 */

const magic = 0x4b414550; // "PEAK"
const version = 1;
const headerBytes = 16;

export interface WaveformInput {
  /** What identifies the audio: the source hash, or the stem files. */
  paths: readonly string[];
  /** Stable text naming the source, e.g. its SHA-256 (optional extra key). */
  identity?: string;
}

export function encodePeaks(summary: PeakSummary): Buffer {
  const out = Buffer.alloc(headerBytes + summary.data.length);
  out.writeUInt32LE(magic, 0);
  out.writeUInt32LE(version, 4);
  out.writeUInt32LE(summary.peaksPerSecond, 8);
  out.writeUInt32LE(summary.count, 12);
  Buffer.from(
    summary.data.buffer,
    summary.data.byteOffset,
    summary.data.byteLength,
  ).copy(out, headerBytes);
  return out;
}

/** Null when the bytes are not a complete summary of this format. */
export function decodePeaks(bytes: Buffer): PeakSummary | null {
  if (
    bytes.length < headerBytes ||
    bytes.readUInt32LE(0) !== magic ||
    bytes.readUInt32LE(4) !== version
  )
    return null;
  const count = bytes.readUInt32LE(12);
  if (bytes.length !== headerBytes + count * 2) return null;
  const data = new Int8Array(count * 2);
  for (let index = 0; index < data.length; index++)
    data[index] = bytes.readInt8(headerBytes + index);
  return { peaksPerSecond: bytes.readUInt32LE(8), count, data };
}

export class DesktopWaveforms {
  private readonly root: string;
  private readonly ffmpeg: string;
  private readonly pending = new Map<string, Promise<PeakSummary>>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly controller = new AbortController();
  /** How many summaries were computed (not read from the cache). */
  computed = 0;

  constructor(options: { root: string; ffmpeg?: string }) {
    this.root = options.root;
    this.ffmpeg = options.ffmpeg ?? "ffmpeg";
  }

  async get(sourceId: string, input: WaveformInput): Promise<PeakSummary> {
    const parts: string[] = [String(version), input.identity ?? ""];
    for (const path of input.paths) {
      const info = await stat(path);
      if (!info.isFile()) throw new Error("The audio file is missing.");
      parts.push(path, String(info.size), String(info.mtimeMs));
    }
    const name = `${sourceId}-${createHash("sha256")
      .update(JSON.stringify(parts))
      .digest("hex")
      .slice(0, 24)}.peaks`;
    const existing = this.pending.get(name);
    if (existing) return existing;
    const work = this.queued(() => this.load(sourceId, name, input)).finally(
      () => this.pending.delete(name),
    );
    this.pending.set(name, work);
    return work;
  }

  private queued<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async load(
    sourceId: string,
    name: string,
    input: WaveformInput,
  ): Promise<PeakSummary> {
    const file = join(this.root, name);
    const cached = await readFile(file)
      .then(decodePeaks)
      .catch(() => null);
    if (cached) return cached;
    const summary = await computePeaks({
      ffmpeg: this.ffmpeg,
      inputs: input.paths,
      peaksPerSecond: defaultPeaksPerSecond,
      signal: this.controller.signal,
    });
    this.computed++;
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const partial = `${file}.partial`;
    await writeFile(partial, encodePeaks(summary), { mode: 0o600 });
    await rename(partial, file);
    // Summaries of this source made from other file states are stale.
    for (const other of await readdir(this.root).catch(() => [])) {
      if (
        other !== name &&
        other.startsWith(`${sourceId}-`) &&
        other.endsWith(".peaks") &&
        other.length === name.length
      )
        await rm(join(this.root, other), { force: true });
    }
    return summary;
  }

  close(): void {
    this.controller.abort();
  }
}
