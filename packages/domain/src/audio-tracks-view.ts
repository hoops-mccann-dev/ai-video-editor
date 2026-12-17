import { mediaIdPattern } from "./library.ts";

/**
 * The audio tracks of one imported recording and which of them are its
 * microphone and computer sound (the same roles a native take's separate
 * sound files have). No path crosses this boundary.
 */

export interface AudioTrackItem {
  track: number;
  stream_index: number;
  codec: string;
  channels: number;
  sample_rate: number;
  title: string | null;
}

export interface AudioTracksView {
  schema_version: "1.0";
  media_id: string;
  tracks: AudioTrackItem[];
  /** 1-based track numbers; both null when the sounds are not separated. */
  microphone_track: number | null;
  computer_sound_track: number | null;
  /** Where the roles came from: the default guess, the person, or nothing. */
  roles_from: "default" | "chosen" | "none";
  /** The edit, preview mix and export use separate sound files for it. */
  separate_sound: boolean;
}

export interface AudioTracksRequest {
  schema_version: "1.0";
  media_id: string;
}

export interface AudioTracksSetRequest extends AudioTracksRequest {
  microphone_track: number | null;
  computer_sound_track: number | null;
}

function invalid(): never {
  throw new Error("Invalid audio tracks exchange.");
}

function exact(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    invalid();
  return value as Record<string, unknown>;
}

const trackNumber = (value: unknown, allowNull: boolean): boolean =>
  (allowNull && value === null) ||
  (Number.isSafeInteger(value) &&
    (value as number) >= 1 &&
    (value as number) <= 16);

export function assertAudioTracksRequest(
  value: unknown,
): asserts value is AudioTracksRequest {
  const record = exact(value, ["schema_version", "media_id"]);
  if (
    record.schema_version !== "1.0" ||
    typeof record.media_id !== "string" ||
    !mediaIdPattern.test(record.media_id)
  )
    invalid();
}

export function assertAudioTracksSetRequest(
  value: unknown,
): asserts value is AudioTracksSetRequest {
  const record = exact(value, [
    "schema_version",
    "media_id",
    "microphone_track",
    "computer_sound_track",
  ]);
  if (
    record.schema_version !== "1.0" ||
    typeof record.media_id !== "string" ||
    !mediaIdPattern.test(record.media_id) ||
    !trackNumber(record.microphone_track, true) ||
    !trackNumber(record.computer_sound_track, true)
  )
    invalid();
}

export function assertAudioTracksView(
  value: unknown,
): asserts value is AudioTracksView {
  const record = exact(value, [
    "schema_version",
    "media_id",
    "tracks",
    "microphone_track",
    "computer_sound_track",
    "roles_from",
    "separate_sound",
  ]);
  if (
    record.schema_version !== "1.0" ||
    typeof record.media_id !== "string" ||
    !mediaIdPattern.test(record.media_id) ||
    !Array.isArray(record.tracks) ||
    record.tracks.length > 16 ||
    !trackNumber(record.microphone_track, true) ||
    !trackNumber(record.computer_sound_track, true) ||
    !["default", "chosen", "none"].includes(record.roles_from as string) ||
    typeof record.separate_sound !== "boolean"
  )
    invalid();
  for (const item of record.tracks as unknown[]) {
    const track = exact(item, [
      "track",
      "stream_index",
      "codec",
      "channels",
      "sample_rate",
      "title",
    ]);
    if (
      !trackNumber(track.track, false) ||
      !Number.isSafeInteger(track.stream_index) ||
      (track.stream_index as number) < 0 ||
      typeof track.codec !== "string" ||
      track.codec.length < 1 ||
      track.codec.length > 80 ||
      !Number.isSafeInteger(track.channels) ||
      (track.channels as number) < 1 ||
      (track.channels as number) > 64 ||
      !Number.isSafeInteger(track.sample_rate) ||
      (track.sample_rate as number) < 1 ||
      !(
        track.title === null ||
        (typeof track.title === "string" &&
          track.title.length >= 1 &&
          track.title.length <= 80)
      )
    )
      invalid();
  }
}
