import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  mediaIdPattern,
  type MediaSummary,
} from "../../../packages/domain/src/library.ts";
import type {
  AudioTracksSetRequest,
  AudioTracksView,
} from "../../../packages/domain/src/audio-tracks-view.ts";
import {
  assertAudioTrackRoles,
  defaultAudioTrackRoles,
  extractAudioTrack,
  listAudioTracks,
  type AudioTrack,
  type AudioTrackRoles,
} from "../../../packages/media-engine/src/audio-tracks.ts";
import type { RecordingExtras } from "./recording-extras.ts";

/**
 * Which audio tracks of an imported recording are its microphone and its
 * computer sound. The roles are the app's own note (`<media id>.json`); the
 * two tracks are decoded to PCM files kept by `RecordingExtras` exactly where
 * a native take's separate sound files live, so the waveform, the preview
 * mix, the per-part levels and the export need no other path. The imported
 * file is never changed.
 */

interface MapRecord {
  schema_version: "1.0";
  media_id: string;
  microphone_track: number | null;
  computer_sound_track: number | null;
  roles_from: "default" | "chosen";
}

export interface AudioTrackMapsParts {
  root: string;
  ffmpeg: string;
  /** Where a track is decoded before it is moved into place. */
  staging: string;
  extras: Pick<RecordingExtras, "keep" | "markers" | "hasStems">;
  library: {
    verifiedSource(id: string): Promise<{
      summary: MediaSummary;
      managedPath: string;
      probe: Record<string, unknown>;
    }>;
  };
}

async function hashOf(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file, {
    highWaterMark: 4 * 1024 * 1024,
  }))
    hash.update(chunk as Buffer);
  return hash.digest("hex");
}

export class AudioTrackMaps {
  private readonly parts: AudioTrackMapsParts;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(parts: AudioTrackMapsParts) {
    this.parts = parts;
  }

  private file(mediaId: string): string {
    if (!mediaIdPattern.test(mediaId)) throw new Error("Invalid recording.");
    return path.join(this.parts.root, `${mediaId}.json`);
  }

  private async read(mediaId: string): Promise<MapRecord | null> {
    try {
      const value = JSON.parse(await readFile(this.file(mediaId), "utf8"));
      if (
        value?.schema_version !== "1.0" ||
        value.media_id !== mediaId ||
        !["default", "chosen"].includes(value.roles_from)
      )
        return null;
      return value as MapRecord;
    } catch {
      return null;
    }
  }

  private async write(record: MapRecord): Promise<void> {
    await mkdir(this.parts.root, { recursive: true, mode: 0o700 });
    const target = this.file(record.media_id);
    const temporary = `${target}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, {
      mode: 0o600,
    });
    await rename(temporary, target);
  }

  private serialised<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** The tracks and roles of a recording as the page may see them. */
  async view(mediaId: string): Promise<AudioTracksView> {
    const source = await this.parts.library.verifiedSource(mediaId);
    const tracks = listAudioTracks(source.probe);
    const record = await this.read(mediaId);
    const separate = await this.parts.extras.hasStems(mediaId);
    const roles: AudioTrackRoles = record
      ? {
          microphoneTrack: record.microphone_track,
          computerSoundTrack: record.computer_sound_track,
        }
      : { microphoneTrack: null, computerSoundTrack: null };
    return {
      schema_version: "1.0",
      media_id: mediaId,
      tracks: tracks.map((track) => ({
        track: track.track,
        stream_index: track.streamIndex,
        codec: track.codec,
        channels: track.channels,
        sample_rate: track.sampleRate,
        title: track.title,
      })),
      microphone_track: roles.microphoneTrack,
      computer_sound_track: roles.computerSoundTrack,
      roles_from: record ? record.roles_from : "none",
      separate_sound: separate && record !== null,
    };
  }

  /**
   * After an import: a file with two or more audio tracks gets the default
   * mapping and its separate sounds. A file that already has separate sounds
   * (the app's own take) or a mapping is left alone. Never fails the import.
   */
  async adopt(mediaId: string): Promise<void> {
    try {
      await this.serialised(async () => {
        if (await this.read(mediaId)) return;
        if (await this.parts.extras.hasStems(mediaId)) return;
        const source = await this.parts.library.verifiedSource(mediaId);
        const tracks = listAudioTracks(source.probe);
        if (tracks.length < 2) return;
        await this.apply(
          mediaId,
          source,
          tracks,
          defaultAudioTrackRoles(tracks),
          "default",
        );
      });
    } catch {
      // The recording keeps its own audio; the person can map it later.
    }
  }

  /** Changes the roles (both tracks, or neither to use the file's own audio). */
  async set(request: AudioTracksSetRequest): Promise<AudioTracksView> {
    await this.serialised(async () => {
      const source = await this.parts.library.verifiedSource(request.media_id);
      const tracks = listAudioTracks(source.probe);
      const roles = {
        microphoneTrack: request.microphone_track,
        computerSoundTrack: request.computer_sound_track,
      };
      assertAudioTrackRoles(tracks, roles);
      await this.apply(request.media_id, source, tracks, roles, "chosen");
    });
    return this.view(request.media_id);
  }

  private async apply(
    mediaId: string,
    source: { summary: MediaSummary; managedPath: string },
    tracks: readonly AudioTrack[],
    roles: AudioTrackRoles,
    from: "default" | "chosen",
  ): Promise<void> {
    const markers = await this.parts.extras.markers(mediaId);
    const durationUs = source.summary.durationUs;
    let stems: {
      microphone: { path: string; sha256: string; sizeBytes: number };
      computerSound: { path: string; sha256: string; sizeBytes: number };
    } | null = null;
    const temporary: string[] = [];
    try {
      if (roles.microphoneTrack !== null && roles.computerSoundTrack !== null) {
        await mkdir(this.parts.staging, { recursive: true, mode: 0o700 });
        const decode = async (number: number) => {
          const output = path.join(this.parts.staging, `${randomUUID()}.mka`);
          temporary.push(output);
          await extractAudioTrack({
            ffmpeg: this.parts.ffmpeg,
            input: source.managedPath,
            track: tracks.find((track) => track.track === number)!,
            outputPath: output,
            durationUs,
          });
          return {
            path: output,
            sha256: await hashOf(output),
            sizeBytes: (await stat(output)).size,
          };
        };
        stems = {
          microphone: await decode(roles.microphoneTrack),
          computerSound: await decode(roles.computerSoundTrack),
        };
      }
      await this.parts.extras.keep(mediaId, { markers, stems, durationUs });
    } finally {
      for (const file of temporary) await rm(file, { force: true });
    }
    await this.write({
      schema_version: "1.0",
      media_id: mediaId,
      microphone_track: roles.microphoneTrack,
      computer_sound_track: roles.computerSoundTrack,
      roles_from: from,
    });
  }

  /** Forgets a removed recording's mapping. */
  async remove(mediaId: string): Promise<void> {
    await rm(this.file(mediaId), { force: true });
  }
}
