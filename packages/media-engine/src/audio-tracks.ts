import { runProcess } from "./process.ts";

/**
 * Several audio tracks in one imported file (an OBS recording with track 1 the
 * mix, track 2 the microphone, track 3 the game or desktop sound). They are
 * listed from the probe, mapped to the roles the app's own separate sounds
 * use (microphone, computer sound), and the two chosen tracks are decoded to
 * PCM files so the edit, preview mix and export treat them like a native
 * take's separate sound files. The imported file is never changed.
 */

export interface AudioTrack {
  /** 1-based number among the file's audio tracks, in file order. */
  track: number;
  /** The stream's index in the file. */
  streamIndex: number;
  codec: string;
  channels: number;
  sampleRate: number;
  /** The track's title or handler name, when the file carries one. */
  title: string | null;
}

export interface AudioTrackRoles {
  microphoneTrack: number | null;
  computerSoundTrack: number | null;
}

export const maxAudioTracks = 16;

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.replace(/[\u0000-\u001f\u007f]/gu, "").trim();
  return clean.length > 0 ? clean.slice(0, 80) : null;
}

/** The audio tracks of a probe (`ffprobe -show_streams` JSON), in file order. */
export function listAudioTracks(probe: unknown): AudioTrack[] {
  const streams = (probe as { streams?: unknown } | null)?.streams;
  if (!Array.isArray(streams)) return [];
  const found: AudioTrack[] = [];
  for (const stream of streams as Record<string, unknown>[]) {
    if (stream?.codec_type !== "audio") continue;
    const tags = (stream.tags ?? {}) as Record<string, unknown>;
    const lower = Object.fromEntries(
      Object.entries(tags).map(([key, value]) => [key.toLowerCase(), value]),
    );
    const channels = Number(stream.channels);
    const sampleRate = Number(stream.sample_rate);
    found.push({
      track: found.length + 1,
      streamIndex: Number.isSafeInteger(stream.index)
        ? (stream.index as number)
        : found.length,
      codec: text(stream.codec_name) ?? "unknown",
      channels: Number.isSafeInteger(channels) && channels > 0 ? channels : 1,
      sampleRate:
        Number.isSafeInteger(sampleRate) && sampleRate > 0 ? sampleRate : 48000,
      title: text(lower.title) ?? text(lower.handler_name),
    });
    if (found.length >= maxAudioTracks) break;
  }
  return found;
}

const microphoneWords =
  /\b(mic|microphone|mikrofon|voice|vocal|narrat|commentary|host)/iu;
const computerWords =
  /\b(desktop|game|gaming|computer|system|pc|music|browser|discord|app|speaker|capture|stream)/iu;

/**
 * The default mapping. Titles win when one track reads as a microphone and
 * another as computer sound; otherwise it follows the usual OBS layout: with
 * three or more tracks, 1 is the mix, 2 the microphone and 3 the computer
 * sound; with two, 1 is the microphone and 2 the computer sound. One track
 * has no separate sounds.
 */
export function defaultAudioTrackRoles(
  tracks: readonly AudioTrack[],
): AudioTrackRoles {
  const none = { microphoneTrack: null, computerSoundTrack: null };
  if (tracks.length < 2) return none;
  const microphone = tracks.find(
    (track) => track.title && microphoneWords.test(track.title),
  );
  const computer = tracks.find(
    (track) =>
      track.title &&
      computerWords.test(track.title) &&
      track.track !== microphone?.track,
  );
  if (microphone && computer)
    return {
      microphoneTrack: microphone.track,
      computerSoundTrack: computer.track,
    };
  if (tracks.length === 2) return { microphoneTrack: 1, computerSoundTrack: 2 };
  return { microphoneTrack: 2, computerSoundTrack: 3 };
}

/** A mapping is both roles on two different tracks of the file, or neither. */
export function assertAudioTrackRoles(
  tracks: readonly AudioTrack[],
  roles: AudioTrackRoles,
): void {
  const { microphoneTrack: mic, computerSoundTrack: computer } = roles;
  if (mic === null && computer === null) return;
  if (mic === null || computer === null)
    throw new Error("Choose both the microphone and the computer sound.");
  if (mic === computer)
    throw new Error("The microphone and the computer sound need two tracks.");
  for (const track of [mic, computer])
    if (!tracks.some((item) => item.track === track))
      throw new Error("That audio track is not in this recording.");
}

export const stemSampleRate = 48_000;

/** PCM that holds the decoded track as it is: the source's own precision. */
function pcmFor(track: AudioTrack): string {
  switch (track.codec) {
    case "pcm_s16le":
      return "pcm_s16le";
    case "pcm_s32le":
      return "pcm_s32le";
    case "pcm_f32le":
      return "pcm_f32le";
    // Decoded AAC, Opus and the rest are floating point; 24 bits holds them
    // finer than any of these codecs resolves.
    default:
      return "pcm_s24le";
  }
}

/**
 * Decodes one track to a 48 kHz PCM Matroska audio file of exactly
 * `durationUs` (padded with silence or trimmed), which is how the app's own
 * separate sound files are laid out. The decode is not a second lossy step;
 * a source that is not 48 kHz is resampled and that is the only change.
 */
export async function extractAudioTrack(options: {
  ffmpeg: string;
  input: string;
  track: AudioTrack;
  outputPath: string;
  durationUs: number;
  signal?: AbortSignal;
}): Promise<void> {
  const samples = Math.round((options.durationUs * stemSampleRate) / 1_000_000);
  if (!Number.isSafeInteger(samples) || samples <= 0)
    throw new Error("Invalid recording length.");
  await runProcess({
    executable: options.ffmpeg,
    args: [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-y",
      "-i",
      options.input,
      "-map",
      `0:${options.track.streamIndex}`,
      "-vn",
      "-af",
      `aresample=${stemSampleRate}:async=1:first_pts=0,apad=whole_len=${samples},atrim=end_sample=${samples}`,
      "-c:a",
      pcmFor(options.track),
      "-ar",
      String(stemSampleRate),
      "-f",
      "matroska",
      options.outputPath,
    ],
    timeoutMs: 30 * 60_000,
    ...(options.signal ? { signal: options.signal } : {}),
  });
}
