import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  copyFile,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { mediaIdPattern } from "../../../packages/domain/src/library.ts";
import {
  assertRecordingMarkers,
  type ProjectMarker,
  type RecordingMarker,
} from "../../../packages/domain/src/recording-markers.ts";
import {
  parsePointerTrack,
  type PointerTrack,
} from "../../../packages/recorder/src/pointer-track.ts";
import type { CaptureExtras } from "./recording.ts";

/**
 * What a recording brings besides its picture, kept by the recording's
 * library id (so every project made from it has it): its markers and, when
 * the microphone and the computer sound were both recorded, those two sounds
 * as their own 48 kHz PCM files. This is the app's own note, like the camera
 * links; the recording itself is never changed. Schema:
 * `docs/schemas/recording_extras.schema.json`.
 *
 * Layout under the root: `<media id>.json` and, with separate sounds or a
 * pointer track, the folder `<media id>/` holding `microphone.mka` and
 * `computer-sound.mka` and/or `pointer.jsonl` (docs/36).
 */
export interface RecordingStems {
  /** Length of both files: exactly the recording's length. */
  durationUs: number;
  microphonePath: string;
  computerSoundPath: string;
}

interface StemRecord {
  file: "microphone.mka" | "computer-sound.mka";
  sha256: string;
  size_bytes: number;
}

interface PointerRecord {
  file: "pointer.jsonl";
  sha256: string;
  size_bytes: number;
  samples: number;
  width: number;
  height: number;
}

interface ExtrasRecord {
  schema_version: "1.0";
  media_id: string;
  markers: { time_us: number; note: string | null }[];
  stems: {
    sample_rate: 48000;
    duration_us: number;
    microphone: StemRecord;
    computer_sound: StemRecord;
  } | null;
  /** The pointer track of a screen take; absent when there is none. */
  pointer?: PointerRecord;
  /** Wall-clock start and end of the take (ISO 8601 UTC); absent for older takes. */
  started_at?: string;
  ended_at?: string;
}

const hash64 = /^[0-9a-f]{64}$/u;
const isoUtc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u;

function invalid(): never {
  throw new Error("Invalid recording extras.");
}

function assertRecord(value: unknown, mediaId: string): ExtrasRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record)
      .filter(
        (key) =>
          key !== "pointer" && key !== "started_at" && key !== "ended_at",
      )
      .sort()
      .join() !== "markers,media_id,schema_version,stems" ||
    record.schema_version !== "1.0" ||
    record.media_id !== mediaId ||
    !Array.isArray(record.markers)
  )
    invalid();
  assertRecordingMarkers(
    record.markers.map((marker: { time_us: number; note: string | null }) => ({
      timeUs: marker?.time_us,
      note: marker?.note,
    })),
  );
  for (const key of ["started_at", "ended_at"] as const)
    if (
      record[key] !== undefined &&
      (typeof record[key] !== "string" ||
        !isoUtc.test(record[key]) ||
        !Number.isFinite(Date.parse(record[key])))
    )
      invalid();
  if (record.pointer !== undefined) {
    const pointer = record.pointer as Record<string, unknown>;
    if (
      !pointer ||
      typeof pointer !== "object" ||
      Object.keys(pointer).sort().join() !==
        "file,height,samples,sha256,size_bytes,width" ||
      pointer.file !== "pointer.jsonl" ||
      typeof pointer.sha256 !== "string" ||
      !hash64.test(pointer.sha256) ||
      ![
        pointer.size_bytes,
        pointer.samples,
        pointer.width,
        pointer.height,
      ].every((value) => Number.isSafeInteger(value) && (value as number) > 0)
    )
      invalid();
  }
  if (record.stems !== null) {
    const stems = record.stems as Record<string, unknown>;
    if (
      !stems ||
      typeof stems !== "object" ||
      Object.keys(stems).sort().join() !==
        "computer_sound,duration_us,microphone,sample_rate" ||
      stems.sample_rate !== 48000 ||
      !Number.isSafeInteger(stems.duration_us) ||
      (stems.duration_us as number) <= 0
    )
      invalid();
    for (const [key, file] of [
      ["microphone", "microphone.mka"],
      ["computer_sound", "computer-sound.mka"],
    ] as const) {
      const item = stems[key] as Record<string, unknown>;
      if (
        !item ||
        typeof item !== "object" ||
        Object.keys(item).sort().join() !== "file,sha256,size_bytes" ||
        item.file !== file ||
        typeof item.sha256 !== "string" ||
        !hash64.test(item.sha256) ||
        !Number.isSafeInteger(item.size_bytes) ||
        (item.size_bytes as number) <= 0
      )
        invalid();
    }
  }
  return record as unknown as ExtrasRecord;
}

async function hashOf(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file, {
    highWaterMark: 4 * 1024 * 1024,
  }))
    hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** Moves a file, copying across drives, and removes the original. */
async function moveFile(from: string, to: string): Promise<void> {
  try {
    await rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    await copyFile(from, to);
    await rm(from, { force: true });
  }
}

export class RecordingExtras {
  private readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  private file(mediaId: string): string {
    if (!mediaIdPattern.test(mediaId)) throw new Error("Invalid recording.");
    return path.join(this.root, `${mediaId}.json`);
  }

  /**
   * Keeps a finished take's markers and separate sounds for its library id.
   * The sound files are moved in (they were just written and hashed by the
   * recorder; the hash is recorded and checked on every later use).
   */
  async keep(mediaId: string, capture: CaptureExtras): Promise<void> {
    const target = this.file(mediaId);
    assertRecordingMarkers(capture.markers);
    let stems: ExtrasRecord["stems"] = null;
    const folder = path.join(this.root, mediaId);
    // Keeping no separate sounds drops any kept earlier (a changed mapping).
    if (!capture.stems) await rm(folder, { recursive: true, force: true });
    if (capture.stems) {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const place = async (
        source: { path: string; sha256: string; sizeBytes: number },
        file: StemRecord["file"],
      ): Promise<StemRecord> => {
        if (!hash64.test(source.sha256) || source.sizeBytes <= 0) invalid();
        await moveFile(source.path, path.join(folder, file));
        return { file, sha256: source.sha256, size_bytes: source.sizeBytes };
      };
      stems = {
        sample_rate: 48000,
        duration_us: capture.durationUs,
        microphone: await place(capture.stems.microphone, "microphone.mka"),
        computer_sound: await place(
          capture.stems.computerSound,
          "computer-sound.mka",
        ),
      };
    }
    let pointer: PointerRecord | undefined;
    if (capture.pointer) {
      const folder = path.join(this.root, mediaId);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await moveFile(capture.pointer.path, path.join(folder, "pointer.jsonl"));
      pointer = {
        file: "pointer.jsonl",
        sha256: capture.pointer.sha256,
        size_bytes: capture.pointer.sizeBytes,
        samples: capture.pointer.samples,
        width: capture.pointer.width,
        height: capture.pointer.height,
      };
    }
    const record: ExtrasRecord = {
      schema_version: "1.0",
      media_id: mediaId,
      markers: capture.markers.map((marker) => ({
        time_us: marker.timeUs,
        note: marker.note,
      })),
      stems,
      ...(pointer ? { pointer } : {}),
      ...(capture.startedAt && isoUtc.test(capture.startedAt)
        ? { started_at: capture.startedAt }
        : {}),
      ...(capture.endedAt && isoUtc.test(capture.endedAt)
        ? { ended_at: capture.endedAt }
        : {}),
    };
    assertRecord(record, mediaId);
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const temporary = `${target}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, {
      mode: 0o600,
    });
    await rename(temporary, target);
  }

  private async read(mediaId: string): Promise<ExtrasRecord | null> {
    try {
      return assertRecord(
        JSON.parse(await readFile(this.file(mediaId), "utf8")),
        mediaId,
      );
    } catch {
      return null;
    }
  }

  /**
   * When the recording was made, wall clock: its start and end (null for an
   * older take or an import). Read-only; a label such as "14:05 to 14:42"
   * can be worked out from it later.
   */
  async timing(
    mediaId: string,
  ): Promise<{ startedAt: string | null; endedAt: string | null }> {
    const record = await this.read(mediaId);
    return {
      startedAt: record?.started_at ?? null,
      endedAt: record?.ended_at ?? null,
    };
  }

  /** The markers of one recording, in time order; empty when it has none. */
  async markers(mediaId: string): Promise<RecordingMarker[]> {
    return (
      (await this.read(mediaId))?.markers.map((marker) => ({
        timeUs: marker.time_us,
        note: marker.note,
      })) ?? []
    );
  }

  /** The markers of several recordings (a project's sources), each named. */
  async markersFor(sourceIds: readonly string[]): Promise<ProjectMarker[]> {
    const found: ProjectMarker[] = [];
    for (const sourceId of sourceIds)
      for (const marker of await this.markers(sourceId))
        found.push({ sourceId, ...marker });
    return found;
  }

  /** Whether the recording has separate sound files (a cheap check). */
  async hasStems(mediaId: string): Promise<boolean> {
    return (await this.read(mediaId))?.stems != null;
  }

  /**
   * The separate sound files of a recording once their size and hash match
   * what was recorded; null when it has none or a file is missing or changed.
   */
  async verifiedStems(mediaId: string): Promise<RecordingStems | null> {
    const stems = (await this.read(mediaId))?.stems;
    if (!stems) return null;
    const folder = path.join(this.root, mediaId);
    const paths: string[] = [];
    for (const item of [stems.microphone, stems.computer_sound]) {
      const file = path.join(folder, item.file);
      try {
        if ((await stat(file)).size !== item.size_bytes) return null;
        if ((await hashOf(file)) !== item.sha256) return null;
      } catch {
        return null;
      }
      paths.push(file);
    }
    return {
      durationUs: stems.duration_us,
      microphonePath: paths[0]!,
      computerSoundPath: paths[1]!,
    };
  }

  /**
   * Whether the recording has a pointer track, and how many samples (a
   * cheap check; the views get only this, never the file's path).
   */
  async pointerSummary(
    mediaId: string,
  ): Promise<{ hasPointerTrack: boolean; samples: number }> {
    const pointer = (await this.read(mediaId))?.pointer;
    return {
      hasPointerTrack: pointer !== undefined,
      samples: pointer?.samples ?? 0,
    };
  }

  /**
   * The pointer track of a recording in source microseconds, once its size
   * and hash match what was recorded; null when it has none or the file is
   * missing or changed. Positions are pixels of the captured picture
   * (`width` by `height`); `pointerAt` interpolates between samples.
   */
  async readPointerTrack(sourceId: string): Promise<PointerTrack | null> {
    const pointer = (await this.read(sourceId))?.pointer;
    if (!pointer) return null;
    const file = path.join(this.root, sourceId, pointer.file);
    try {
      if ((await stat(file)).size !== pointer.size_bytes) return null;
      if ((await hashOf(file)) !== pointer.sha256) return null;
      return parsePointerTrack(await readFile(file, "utf8"));
    } catch {
      return null;
    }
  }

  /** Forgets a recording's markers and sound files (the recording was removed). */
  async remove(mediaId: string): Promise<void> {
    await rm(this.file(mediaId), { force: true });
    await rm(path.join(this.root, mediaId), { recursive: true, force: true });
  }
}
