import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AudioTrackMaps } from "../../apps/desktop/src/audio-track-maps.ts";
import { alignCameraFiles } from "../../apps/desktop/src/camera-alignment.ts";
import { CameraLinks } from "../../apps/desktop/src/camera-links.ts";
import { RecordingExtras } from "../../apps/desktop/src/recording-extras.ts";
import {
  alignByAudio,
  correlateLag,
} from "../../packages/media-engine/src/camera-align.ts";
import {
  defaultAudioTrackRoles,
  listAudioTracks,
  type AudioTrack,
} from "../../packages/media-engine/src/audio-tracks.ts";
import { probePresentationTiming } from "../../packages/media-engine/src/presentation-timing.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import {
  exportDraft,
  planExport,
} from "../../packages/media-engine/src/render.ts";
import { stemDuckDb } from "../../packages/media-engine/src/stem-mix.ts";

const rate = 48_000;
const mediaId = "3b241101-e2bb-4255-8caf-4136c566a962";
const seconds = 8;
const oneFrameUs = 1_000_000 / 30;

async function ffmpeg(args: string[]): Promise<Buffer> {
  return (
    await runProcess({
      executable: "ffmpeg",
      args: ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args],
      timeoutMs: 120_000,
      maxOutputBytes: 512 * 1024 * 1024,
    })
  ).stdout;
}

async function probeOf(path: string): Promise<Record<string, unknown>> {
  return JSON.parse(
    (
      await runProcess({
        executable: "ffprobe",
        args: [
          "-v",
          "error",
          "-show_streams",
          "-show_format",
          "-of",
          "json",
          path,
        ],
      })
    ).stdout.toString(),
  ) as Record<string, unknown>;
}

/** Amplitude of `frequency` between two times (Goertzel) in 16-bit mono. */
function level(audio: Buffer, frequency: number, from: number, to: number) {
  let real = 0;
  let imaginary = 0;
  for (let index = Math.round(from * rate); index < to * rate; index++) {
    const value = audio.readInt16LE(index * 2) / 32768;
    const phase = (2 * Math.PI * frequency * index) / rate;
    real += value * Math.cos(phase);
    imaginary -= value * Math.sin(phase);
  }
  return (2 * Math.hypot(real, imaginary)) / ((to - from) * rate);
}

const within = (actual: number, expected: number, share: number) =>
  assert.ok(
    Math.abs(actual - expected) <= expected * share,
    `${actual} is not within ${share * 100}% of ${expected}`,
  );

/** One audio stream of a file as 16-bit mono samples at 48 kHz. */
const decode = (file: string, map = "0:a:0") =>
  ffmpeg([
    "-i",
    file,
    "-map",
    map,
    "-ac",
    "1",
    "-ar",
    "48000",
    "-f",
    "s16le",
    "-",
  ]);

const ffv1 = [
  "-c:v",
  "ffv1",
  "-pix_fmt",
  "bgra",
  "-color_range",
  "pc",
  "-colorspace",
  "rgb",
  "-color_primaries",
  "bt709",
  "-color_trc",
  "bt709",
];
const voice = "0.3*sin(2*PI*440*t)*lt(t\\,3)";
const game = "0.3*sin(2*PI*880*t)";

/**
 * An OBS-like file: track 1 the mix (noise, microphone and game sound), track 2
 * the microphone (mono, a voice for the first 3 s), track 3 the game sound.
 */
async function obsFile(directory: string, titles: string[]): Promise<string> {
  const path = join(directory, "obs.mkv");
  await ffmpeg([
    "-f",
    "lavfi",
    "-i",
    `testsrc2=size=160x90:rate=30:duration=${seconds}`,
    "-f",
    "lavfi",
    "-i",
    `anoisesrc=d=${seconds}:r=48000:a=0.08:seed=7:c=white`,
    "-f",
    "lavfi",
    "-i",
    `aevalsrc=${voice}:s=48000:d=${seconds}`,
    "-f",
    "lavfi",
    "-i",
    `aevalsrc=${game}|${game}:s=48000:d=${seconds}`,
    "-filter_complex",
    "[1]aformat=channel_layouts=stereo[n];[2]aformat=channel_layouts=stereo[m];" +
      "[3]aformat=channel_layouts=stereo[g];[n][m][g]amix=inputs=3:normalize=0[mix]",
    "-map",
    "0:v",
    "-map",
    "[mix]",
    "-map",
    "2:a",
    "-map",
    "3:a",
    ...ffv1,
    "-c:a",
    "pcm_s16le",
    ...titles.flatMap((title, index) => [
      "-metadata:s:a:" + index,
      `title=${title}`,
    ]),
    path,
  ]);
  return path;
}

test("the audio tracks of a file are listed and mapped to roles", async () => {
  const directory = await mkdtemp(join(tmpdir(), "obs-tracks-"));
  try {
    const file = await obsFile(directory, ["Mix", "Microphone", "Desktop"]);
    const tracks = listAudioTracks(await probeOf(file));
    assert.deepEqual(
      tracks.map((track) => [track.track, track.channels, track.title]),
      [
        [1, 2, "Mix"],
        [2, 1, "Microphone"],
        [3, 2, "Desktop"],
      ],
    );
    assert.deepEqual(defaultAudioTrackRoles(tracks), {
      microphoneTrack: 2,
      computerSoundTrack: 3,
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }

  const make = (titles: (string | null)[]): AudioTrack[] =>
    titles.map((title, index) => ({
      track: index + 1,
      streamIndex: index + 1,
      codec: "aac",
      channels: 2,
      sampleRate: 48000,
      title,
    }));
  // Titles win over position.
  assert.deepEqual(defaultAudioTrackRoles(make(["Mix", "Game audio", "Mic"])), {
    microphoneTrack: 3,
    computerSoundTrack: 2,
  });
  // Without titles: 3 tracks are mix, microphone, computer sound; 2 are microphone, computer sound.
  assert.deepEqual(defaultAudioTrackRoles(make([null, null, null])), {
    microphoneTrack: 2,
    computerSoundTrack: 3,
  });
  assert.deepEqual(defaultAudioTrackRoles(make([null, null])), {
    microphoneTrack: 1,
    computerSoundTrack: 2,
  });
  assert.deepEqual(defaultAudioTrackRoles(make([null])), {
    microphoneTrack: null,
    computerSoundTrack: null,
  });
});

test(
  "an OBS file with three tracks gets separate sounds that the export uses with the level",
  { timeout: 240_000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "obs-tracks-"));
    try {
      const file = await obsFile(directory, []);
      const before = createHash("sha256")
        .update(await readFile(file))
        .digest("hex");
      const probe = await probeOf(file);
      const durationUs = Math.round(
        Number((probe.format as { duration: string }).duration) * 1e6,
      );
      const video = (probe.streams as Record<string, unknown>[]).find(
        (stream) => stream.codec_type === "video",
      )!;
      const extras = new RecordingExtras(join(directory, "extras"));
      const maps = new AudioTrackMaps({
        root: join(directory, "maps"),
        ffmpeg: "ffmpeg",
        staging: join(directory, "staging"),
        extras,
        library: {
          verifiedSource: async () => ({
            summary: {
              id: mediaId,
              name: "obs.mkv",
              width: 160,
              height: 90,
              durationUs,
              frameRate: 30,
              previewAvailable: true,
            },
            managedPath: file,
            probe,
          }),
        },
      });

      await maps.adopt(mediaId);
      const view = await maps.view(mediaId);
      assert.equal(view.tracks.length, 3);
      assert.equal(view.microphone_track, 2);
      assert.equal(view.computer_sound_track, 3);
      assert.equal(view.roles_from, "default");
      assert.equal(view.separate_sound, true);

      // The stems are the two tracks, kept exactly as a native take's are.
      const stems = (await extras.verifiedStems(mediaId))!;
      assert.ok(stems);
      assert.equal(stems.durationUs, durationUs);
      const microphone = await decode(stems.microphonePath);
      const computer = await decode(stems.computerSoundPath);
      assert.equal(
        microphone.length,
        Math.round((durationUs * rate) / 1e6) * 2,
      );
      within(level(microphone, 440, 0.3, 2.7), 0.3, 0.05);
      assert.ok(level(microphone, 880, 0.3, 2.7) < 0.01);
      within(level(computer, 880, 0.3, 7), 0.3, 0.05);
      assert.ok(level(computer, 440, 0.3, 2.7) < 0.01);
      assert.equal(
        createHash("sha256")
          .update(await readFile(file))
          .digest("hex"),
        before,
        "the imported file is not changed",
      );

      // Export: voice on top, computer sound lowered under it and by the level.
      const source = {
        sourceId: mediaId,
        path: file,
        sha256: before,
        probe,
        timing: await probePresentationTiming("ffprobe", file, video),
      };
      const plan = planExport(
        [{ sourceId: mediaId, sourceStartUs: 0, sourceEndUs: 6_000_000 }],
        [source],
      );
      const duck = 10 ** (-stemDuckDb / 20);
      // A mono microphone is placed in both channels at -3 dB, as in a native take.
      const placed = 0.3 * Math.SQRT1_2;
      const renderWith = async (computerSoundDb: number) => {
        const master = join(directory, `master${computerSoundDb}.mkv`);
        const evidence = await exportDraft({
          plan,
          profile: "lossless_master",
          outputPath: master,
          replace: false,
          stems: {
            sources: {
              [mediaId]: {
                microphonePath: stems.microphonePath,
                computerSoundPath: stems.computerSoundPath,
              },
            },
            computerSoundDb,
          },
        });
        assert.equal(evidence.samplesEqual, true);
        return decode(master);
      };
      const plain = await renderWith(0);
      within(level(plain, 440, 1.2, 2.5), placed, 0.1);
      within(level(plain, 880, 1.2, 2.5), 0.3 * duck, 0.3);
      within(level(plain, 880, 4.2, 5.8), 0.3, 0.1);
      const lowered = await renderWith(-6);
      within(level(lowered, 880, 4.2, 5.8), 0.3 * 10 ** (-6 / 20), 0.1);
      within(level(lowered, 440, 1.2, 2.5), placed, 0.1);

      // The person can change the mapping (swap) and clear it.
      await assert.rejects(
        maps.set({
          schema_version: "1.0",
          media_id: mediaId,
          microphone_track: 2,
          computer_sound_track: null,
        }),
        /both/u,
      );
      await assert.rejects(
        maps.set({
          schema_version: "1.0",
          media_id: mediaId,
          microphone_track: 2,
          computer_sound_track: 2,
        }),
        /two tracks/u,
      );
      await assert.rejects(
        maps.set({
          schema_version: "1.0",
          media_id: mediaId,
          microphone_track: 2,
          computer_sound_track: 9,
        }),
        /not in this recording/u,
      );
      const swapped = await maps.set({
        schema_version: "1.0",
        media_id: mediaId,
        microphone_track: 3,
        computer_sound_track: 2,
      });
      assert.equal(swapped.roles_from, "chosen");
      const after = (await extras.verifiedStems(mediaId))!;
      within(level(await decode(after.microphonePath), 880, 0.3, 7), 0.3, 0.05);
      within(
        level(await decode(after.computerSoundPath), 440, 0.3, 2.7),
        0.3,
        0.05,
      );
      // A chosen mapping is not replaced by a later default adoption.
      await maps.adopt(mediaId);
      assert.equal((await maps.view(mediaId)).microphone_track, 3);
      const cleared = await maps.set({
        schema_version: "1.0",
        media_id: mediaId,
        microphone_track: null,
        computer_sound_track: null,
      });
      assert.equal(cleared.separate_sound, false);
      assert.equal(await extras.verifiedStems(mediaId), null);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

/** A camera file: picture plus the shared mix, shifted by `shift` (ffmpeg audio filter). */
async function cameraFile(
  directory: string,
  name: string,
  audioInput: string[],
  filter: string | null,
): Promise<string> {
  const path = join(directory, name);
  await ffmpeg([
    "-f",
    "lavfi",
    "-i",
    `testsrc2=size=160x90:rate=30:duration=${seconds}`,
    ...audioInput,
    ...(filter ? ["-af", filter] : []),
    "-map",
    "0:v",
    "-map",
    "1:a",
    ...ffv1,
    "-c:a",
    "pcm_s16le",
    "-t",
    String(seconds),
    path,
  ]);
  return path;
}

test(
  "a separate camera file is lined up with the screen file from the shared sound",
  { timeout: 240_000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "obs-camera-"));
    try {
      const screen = await obsFile(directory, []);
      // The camera started 1.3 s before the screen recording: an event at screen
      // time t is at camera time t + 1.3. The same sound, its own picture.
      const early = await cameraFile(
        directory,
        "early.mkv",
        ["-i", screen],
        "adelay=1300|1300",
      );
      const found = await alignByAudio({
        ffmpeg: "ffmpeg",
        screenPath: screen,
        cameraPath: early,
      });
      assert.ok(found, "an offset was found");
      assert.equal(found.method, "audio");
      assert.ok(
        Math.abs(found.offsetUs - 1_300_000) <= oneFrameUs,
        `offset ${found.offsetUs} is not 1.3 s within a frame`,
      );
      assert.ok(found.confidence > 0.1);
      // Started 1.3 s after the screen: the other sign.
      const late = await cameraFile(
        directory,
        "late.mkv",
        ["-i", screen],
        "atrim=start=1.3,asetpts=PTS-STARTPTS",
      );
      const later = await alignByAudio({
        ffmpeg: "ffmpeg",
        screenPath: screen,
        cameraPath: late,
      });
      assert.ok(later);
      assert.ok(Math.abs(later.offsetUs + 1_300_000) <= oneFrameUs);
      // Sound that has nothing to do with the screen's does not give an offset.
      const unrelated = await cameraFile(
        directory,
        "unrelated.mkv",
        [
          "-f",
          "lavfi",
          "-i",
          `anoisesrc=d=${seconds}:r=48000:a=0.08:seed=99:c=white`,
        ],
        null,
      );
      assert.equal(
        await alignByAudio({
          ffmpeg: "ffmpeg",
          screenPath: screen,
          cameraPath: unrelated,
        }),
        null,
      );
      assert.equal(
        correlateLag(new Float32Array(100), new Float32Array(100), 10),
        null,
      );

      // The offset is stored in the same link a manual choice uses.
      const links = new CameraLinks(join(directory, "links"));
      await links.set("9d2c4f6a-1b3e-4a5c-8d7e-0f1a2b3c4d5e", {
        sourceId: mediaId,
        mediaId: "6a1f3c2e-8b4d-4e5a-9c7b-1d2e3f4a5b6c",
        offsetUs: found.offsetUs,
      });
      assert.equal(
        (await links.forSource("9d2c4f6a-1b3e-4a5c-8d7e-0f1a2b3c4d5e", mediaId))
          ?.offsetUs,
        found.offsetUs,
      );

      // A camera file with no sound falls back to the files' own times.
      const silent = join(directory, "silent.mkv");
      await ffmpeg([
        "-f",
        "lavfi",
        "-i",
        `testsrc2=size=160x90:rate=30:duration=${seconds}`,
        ...ffv1,
        silent,
      ]);
      const finished = Date.now() / 1000;
      await utimes(screen, finished, finished);
      // Same length, finished 1.3 s earlier, so it started 1.3 s earlier.
      await utimes(silent, finished - 1.3, finished - 1.3);
      const byTimes = await alignCameraFiles({
        ffmpeg: "ffmpeg",
        screen: {
          managedPath: screen,
          originalPath: screen,
          durationUs: seconds * 1e6,
        },
        camera: {
          managedPath: silent,
          originalPath: silent,
          durationUs: seconds * 1e6,
        },
      });
      assert.equal(byTimes.method, "file_times");
      assert.ok(Math.abs(byTimes.offsetUs - 1_300_000) <= 5_000);
      // With sound, the sound wins.
      const bySound = await alignCameraFiles({
        ffmpeg: "ffmpeg",
        screen: {
          managedPath: screen,
          originalPath: screen,
          durationUs: seconds * 1e6,
        },
        camera: {
          managedPath: early,
          originalPath: early,
          durationUs: seconds * 1e6,
        },
      });
      assert.equal(bySound.method, "audio");
      // A missing original and no sound: nothing is guessed.
      const none = await alignCameraFiles({
        ffmpeg: "ffmpeg",
        screen: {
          managedPath: screen,
          originalPath: join(directory, "gone.mkv"),
          durationUs: seconds * 1e6,
        },
        camera: {
          managedPath: silent,
          originalPath: silent,
          durationUs: seconds * 1e6,
        },
      });
      assert.deepEqual(none, { method: "none", offsetUs: 0, confidence: null });
      assert.ok((await stat(screen)).size > 0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
