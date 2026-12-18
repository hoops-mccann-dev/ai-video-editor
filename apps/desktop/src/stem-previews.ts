import { createHash } from "node:crypto";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { GainSpan } from "../../../packages/media-engine/src/gain-ranges.ts";
import { createStemPreview } from "../../../packages/media-engine/src/preview-mix.ts";

export interface StemPreviewFiles {
  microphonePath: string;
  computerSoundPath: string;
}

export interface ResolvedPlayback {
  path: string;
  mime: string;
}

/**
 * How long a play request waits for a mix still being made; after that the
 * player starts at once with the original sound and the mix is used next time.
 */
const waitMs = 1_500;

/**
 * Main-owned preview copies of recordings that have separate microphone and
 * computer sound files: the video untouched, the audio mixed like the export
 * mixes it at the project's computer sound level (docs/15). Preview only: the
 * copies are lossy and never feed analysis or export. A copy is made on the
 * first request after the level (or a file) changes, one at a time; while it
 * is not ready the player gets the original audio rather than waiting.
 */
export class DesktopStemPreviews {
  private readonly root: string;
  private readonly ffmpeg: string;
  private readonly stems: (
    sourceId: string,
  ) => Promise<StemPreviewFiles | null>;
  /** The latest copy requested for each source. */
  private readonly entries = new Map<
    string,
    { key: string; copy: Promise<string | null> }
  >();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly controller = new AbortController();

  constructor(options: {
    root: string;
    ffmpeg?: string;
    /** The verified separate sound files of a source, or null. */
    stems: (sourceId: string) => Promise<StemPreviewFiles | null>;
  }) {
    this.root = options.root;
    this.ffmpeg = options.ffmpeg ?? "ffmpeg";
    this.stems = options.stems;
  }

  /**
   * `base` is what the player would play without a mix. Returns the mixed
   * copy when it is ready (or quick to make), else `base` itself.
   */
  async resolve(
    sourceId: string,
    base: ResolvedPlayback,
    computerSoundDb: number,
    gains: readonly GainSpan[] = [],
  ): Promise<ResolvedPlayback> {
    const info = await stat(base.path).catch(() => null);
    if (!info?.isFile()) return base;
    const key = [
      sourceId,
      base.path,
      info.size,
      info.mtimeMs,
      computerSoundDb,
      JSON.stringify(gains),
    ]
      .map(String)
      .join("|");
    let entry = this.entries.get(sourceId);
    if (entry?.key !== key) {
      entry = {
        key,
        copy: this.queued(() =>
          this.make(sourceId, base, info, computerSoundDb, gains),
        ).catch(() => null),
      };
      this.entries.set(sourceId, entry);
    }
    const timeout = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), waitMs).unref(),
    );
    const mixed = await Promise.race([entry.copy, timeout]);
    return mixed ? { path: mixed, mime: "video/mp4" } : base;
  }

  private queued<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async make(
    sourceId: string,
    base: ResolvedPlayback,
    info: { size: number; mtimeMs: number },
    computerSoundDb: number,
    gains: readonly GainSpan[],
  ): Promise<string | null> {
    if (this.controller.signal.aborted) return null;
    const files = await this.stems(sourceId);
    if (!files) return null;
    const name = `${sourceId}-${createHash("sha256")
      .update(
        JSON.stringify([
          3,
          base.path,
          info.size,
          info.mtimeMs,
          files.microphonePath,
          files.computerSoundPath,
          computerSoundDb,
          gains,
        ]),
      )
      .digest("hex")
      .slice(0, 24)}.mp4`;
    const output = join(this.root, name);
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    if (!(await stat(output).catch(() => null))) {
      const staging = join(this.root, `${name}.work`);
      await rm(staging, { recursive: true, force: true });
      await mkdir(staging, { recursive: true, mode: 0o700 });
      try {
        await createStemPreview({
          ffmpeg: this.ffmpeg,
          videoPath: base.path,
          microphonePath: files.microphonePath,
          computerSoundPath: files.computerSoundPath,
          computerSoundDb,
          gains,
          outputPath: output,
          staging,
          signal: this.controller.signal,
        });
      } finally {
        await rm(staging, { recursive: true, force: true });
      }
    }
    // Older copies of this source (another level) are no longer wanted.
    for (const other of await readdir(this.root).catch(() => [])) {
      if (
        other !== name &&
        other.length === name.length &&
        other.startsWith(`${sourceId}-`) &&
        other.endsWith(".mp4")
      )
        await rm(join(this.root, other), { recursive: true, force: true });
    }
    return output;
  }

  close(): void {
    this.controller.abort();
  }
}
