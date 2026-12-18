import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { DesktopRecorder } from "../../apps/desktop/src/recording.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import { MediaLibrary } from "../../packages/media-engine/src/library.ts";
import { noHardwareEncoders } from "../../packages/recorder/src/encoders.ts";
import { measureFileLevel } from "../../packages/recorder/src/take-test.ts";
import { recordingIssues } from "../../packages/domain/src/recording-view.ts";
import type { RecordingStartRequest } from "../../packages/domain/src/recording-view.ts";
import { assertRecordingTestView } from "../../packages/domain/src/recording-test.ts";

/** Synthetic devices only: a test pattern, a test tone, a sine and a pattern camera. */
const env = { AI_VIDEO_EDITOR_TEST_CAPTURE: "1" };

interface Harness {
  root: string;
  service: DesktopRecorder;
  imported: string[];
}

async function harness(
  options: { freeBytes?: number; testTakeMs?: number } = {},
): Promise<Harness> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "recording-test-")));
  const library = new MediaLibrary(join(root, "library"));
  const imported: string[] = [];
  const service = new DesktopRecorder({
    root: join(root, "recordings"),
    // The host's free disk space must never decide these tests.
    freeBytes: async () => options.freeBytes ?? 1e12,
    testTakeMs: options.testTakeMs ?? 1200,
    platform: "linux",
    env,
    importFile: (file, adopt) => {
      imported.push(file);
      return library.importFile(file, undefined, adopt ? { adopt } : {});
    },
    displays: () => [],
    encoders: async () => noHardwareEncoders,
  });
  return { root, service, imported };
}

async function request(
  service: DesktopRecorder,
  change: Partial<RecordingStartRequest> = {},
): Promise<RecordingStartRequest> {
  const devices = await service.devices();
  return {
    schema_version: "1.0",
    display_id: devices.displays[0]!.id,
    microphone_id: devices.microphones[0]!.id,
    desktop_audio: true,
    ...change,
  };
}

const takes = (root: string) =>
  readdir(join(root, "recordings")).catch(() => [] as string[]);

test("a file's loudest sample is measured, silence reads as silence", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "level-file-")));
  try {
    const tone = join(root, "tone.mkv");
    const silent = join(root, "silent.mkv");
    const picture = join(root, "picture.mkv");
    for (const [file, source] of [
      [tone, "sine=frequency=440:sample_rate=48000:duration=1"],
      [silent, "anullsrc=r=48000:cl=mono:d=1"],
    ] as const)
      await runProcess({
        executable: "ffmpeg",
        args: [
          "-hide_banner",
          "-loglevel",
          "error",
          "-f",
          "lavfi",
          "-i",
          source,
          "-c:a",
          "pcm_s16le",
          file,
        ],
      });
    await runProcess({
      executable: "ffmpeg",
      args: [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=64x64:d=1",
        picture,
      ],
    });
    // FFmpeg's sine is an eighth of full scale: about -18 dBFS.
    const level = await measureFileLevel("ffmpeg", tone);
    assert.ok(
      level && level.peakDb > -19 && level.peakDb < -17,
      `${level?.peakDb}`,
    );
    const quiet = await measureFileLevel("ffmpeg", silent);
    assert.ok(quiet && quiet.peakDb <= -70, `${quiet?.peakDb}`);
    // No audio stream, a missing file or a missing program say nothing.
    assert.equal(await measureFileLevel("ffmpeg", picture), null);
    assert.equal(
      await measureFileLevel("ffmpeg", join(root, "none.mkv")),
      null,
    );
    assert.equal(await measureFileLevel(join(root, "no-ffmpeg"), tone), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test(
  "a test take records with the dialog's settings, is measured, played from a copy and never imported",
  { timeout: 180_000 },
  async () => {
    const { root, service, imported } = await harness();
    try {
      const devices = await service.devices();
      const ask = await request(service, {
        camera_id: devices.cameras[0]!.id,
        quality: "lossless",
        frame_rate: 30,
        planned_minutes: 60,
      });
      const view = await service.testTake(ask);
      assertRecordingTestView(view);
      assert.equal(view.status, "finished");
      // The synthetic tone and sine are about -18 dBFS each.
      assert.equal(
        view.message,
        "Picture, both sounds and camera recorded. Microphone peak -18 dB.",
      );
      assert.ok(
        view.microphone_peak_db! > -19 && view.microphone_peak_db! < -17,
      );
      assert.ok(
        view.computer_sound_peak_db! > -19 &&
          view.computer_sound_peak_db! < -17,
      );
      assert.equal(service.busy(), false);
      // The shown take: one folder in the recordings folder, a playable copy in it.
      const playback = service.testPlayback(view.take_id!);
      assert.ok(playback);
      assert.equal(playback.mime, "video/mp4");
      assert.ok((await stat(playback.path)).size > 1000);
      // The camera shows in the corner of the test, as in a take: the
      // playback is made from the screen with the camera laid over it.
      assert.ok(
        (await stat(join(dirname(playback.path), "with-camera.mkv"))).size >
          1000,
      );
      assert.equal(service.testPlayback(randomUUID()), null);
      const folder = `test-take-${view.take_id}`;
      assert.deepEqual(await takes(root), [folder]);
      // It is not a real take: nothing imported, no interrupted take offered.
      assert.deepEqual(imported, []);
      assert.deepEqual((await service.interrupted()).takes, []);

      // A new test deletes the one before it.
      const second = await service.testTake(
        await request(service, { microphone_id: null, desktop_audio: false }),
      );
      assert.equal(second.message, "Picture recorded.");
      assert.equal(second.microphone_peak_db, null);
      assert.deepEqual(await takes(root), [`test-take-${second.take_id}`]);
      assert.equal(service.testPlayback(view.take_id!), null);

      // Clearing deletes the files and is safe to repeat.
      await service.clearTest();
      await service.clearTest();
      assert.deepEqual(await takes(root), []);
      assert.equal(service.testPlayback(second.take_id!), null);
      assert.deepEqual(imported, []);
    } finally {
      await service.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);

test(
  "while a test runs nothing else records, Cancel stops it and the files go",
  { timeout: 180_000 },
  async () => {
    const { root, service } = await harness({ testTakeMs: 20_000 });
    try {
      const ask = await request(service);
      const running = service.testTake(ask);
      // The test opens the sound devices and camera itself: refused, not shared.
      await new Promise((resolve) => setTimeout(resolve, 800));
      assert.equal(service.busy(), true);
      await assert.rejects(service.start(ask), {
        message: recordingIssues.busy,
      });
      await assert.rejects(service.testTake(ask), {
        message: recordingIssues.busy,
      });
      assert.equal(
        (
          await service.levels({
            microphone_id: ask.microphone_id,
            desktop_audio: true,
          })
        ).microphone,
        null,
      );
      assert.equal((await service.cameraPreview("test-camera")).status, "off");
      await assert.rejects(service.chooseFolder(), {
        message: recordingIssues.busy,
      });
      const startedAt = Date.now();
      await service.clearTest();
      const view = await running;
      // It stopped at once, not after twenty seconds.
      assert.ok(Date.now() - startedAt < 10_000);
      assert.equal(view.status, "cancelled");
      assert.equal(view.take_id, null);
      assert.equal(service.busy(), false);
      assert.deepEqual(await takes(root), []);
    } finally {
      await service.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);

test(
  "a test is refused like a take: no room on the drive, nothing is recorded",
  { timeout: 120_000 },
  async () => {
    const { root, service } = await harness({ freeBytes: 50 * 1024 ** 2 });
    try {
      const ask = await request(service);
      const check = await service.check(ask);
      const block = check.problems.find(
        (problem) => problem.severity === "block",
      );
      assert.ok(block, "the check blocks a drive with no room");
      await assert.rejects(service.testTake(ask), { message: block.message });
      await assert.rejects(service.start(ask), { message: block.message });
      assert.equal(service.busy(), false);
      assert.deepEqual(await takes(root), []);
      // An unknown screen is refused too.
      const roomy = await harness();
      try {
        await roomy.service.devices();
        await assert.rejects(
          roomy.service.testTake({ ...ask, display_id: "display-9" }),
          { message: recordingIssues.device },
        );
        assert.equal(roomy.service.busy(), false);
      } finally {
        await roomy.service.close();
        await rm(roomy.root, { recursive: true, force: true });
      }
    } finally {
      await service.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);

test(
  "starting a take deletes the shown test; old test folders are swept, real takes are not",
  { timeout: 180_000 },
  async () => {
    const { root, service } = await harness();
    try {
      const ask = await request(service, {
        microphone_id: null,
        desktop_audio: false,
      });
      // A test folder a crash left behind, and a folder that is a take's own.
      const stale = join(root, "recordings", `test-take-${randomUUID()}`);
      const real = join(root, "recordings", randomUUID());
      await mkdir(stale, { recursive: true });
      await writeFile(join(stale, "segment-001.mkv"), "x");
      await mkdir(real, { recursive: true });
      await writeFile(join(real, "note.txt"), "keep");
      const view = await service.testTake(ask);
      const shown = `test-take-${view.take_id}`;
      const names = await takes(root);
      assert.ok(names.includes(shown));
      assert.ok(
        !names.includes(stale.split(/[\\/]/u).at(-1)!),
        "the stale test folder is swept",
      );
      assert.ok(
        names.includes(real.split(/[\\/]/u).at(-1)!),
        "a take's folder is never swept",
      );

      // Start recording: the test take's files go before the real take opens.
      const started = await service.start(ask);
      assert.equal(started.status, "recording");
      assert.ok(!(await takes(root)).includes(shown));
      assert.equal(service.testPlayback(view.take_id!), null);
      await new Promise((resolve) => setTimeout(resolve, 800));
      assert.equal((await service.stop()).status, "finished");
    } finally {
      await service.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);
