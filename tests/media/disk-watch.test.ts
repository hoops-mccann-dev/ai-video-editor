import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  DiskWatch,
  diskGrowthWindowMs,
  diskNearlyFullWords,
  diskStopMinutes,
  diskWarnMinutes,
  minutesLeft,
} from "../../packages/domain/src/disk-watch.ts";
import { recordingReserveBytes } from "../../packages/domain/src/recording-check.ts";
import {
  assertRecordingView,
  recordingIssues,
} from "../../packages/domain/src/recording-view.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import { MediaLibrary } from "../../packages/media-engine/src/library.ts";
import {
  DesktopRecorder,
  folderBytes,
} from "../../apps/desktop/src/recording.ts";
import { noHardwareEncoders } from "../../packages/recorder/src/encoders.ts";
import { CaptureSession } from "../../packages/recorder/src/session.ts";
import { testToneInput } from "../../packages/recorder/src/capture.ts";

const MiB = 1024 ** 2;
const model = { bytesPerMinute: 100 * MiB, finishingFactor: 2 };

test("minutes left allow for the finished file and the reserve", () => {
  // Free 5 GiB more than the reserve; the take holds 1 GiB and Stop needs
  // another 1 GiB (factor 2), so 4 GiB can still be written at 2 GiB per
  // finished GiB: (5 - 1) / (100 MiB * 2) minutes.
  const minutes = minutesLeft({
    freeBytes: recordingReserveBytes + 5 * 1024 * MiB,
    takeBytes: 1024 * MiB,
    bytesPerMinute: 100 * MiB,
    finishingFactor: 2,
  });
  assert.equal(Math.round(minutes * 100) / 100, 20.48);
  // Less room than finishing needs: none, never negative.
  assert.equal(
    minutesLeft({
      freeBytes: recordingReserveBytes + 100 * MiB,
      takeBytes: 1024 * MiB,
      bytesPerMinute: 100 * MiB,
      finishingFactor: 2,
    }),
    0,
  );
  // A lossless camera is finished three times over: less time for the same room.
  const same = {
    freeBytes: recordingReserveBytes + 10_000 * MiB,
    takeBytes: 0,
    bytesPerMinute: 100 * MiB,
  };
  assert.ok(
    minutesLeft({ ...same, finishingFactor: 3 }) <
      minutesLeft({ ...same, finishingFactor: 2 }),
  );
});

/** Free space for exactly `minutes` left at the model rate with an empty take. */
function freeFor(minutes: number): number {
  return (
    recordingReserveBytes +
    minutes * model.bytesPerMinute * model.finishingFactor
  );
}

test("the warning starts under 15 minutes and the stop under 3", () => {
  const verdict = (minutes: number) =>
    new DiskWatch(model).add({
      atMs: 0,
      freeBytes: freeFor(minutes),
      takeBytes: 0,
    });
  assert.equal(verdict(60).action, "none");
  assert.equal(verdict(diskWarnMinutes + 0.01).action, "none");
  assert.equal(verdict(diskWarnMinutes - 0.01).action, "warn");
  assert.equal(verdict(diskStopMinutes + 0.01).action, "warn");
  assert.equal(verdict(diskStopMinutes - 0.01).action, "stop");
  assert.equal(verdict(0).action, "stop");
  // No drive room at all (below the reserve) is a stop, not a negative number.
  const none = new DiskWatch(model).add({
    atMs: 0,
    freeBytes: 1,
    takeBytes: 0,
  });
  assert.equal(none.minutes, 0);
  assert.equal(none.action, "stop");
});

test("the model serves for the first minute, then the measured growth", () => {
  const watch = new DiskWatch(model);
  // The take really grows at 200 MiB a minute, twice the model.
  const perSecond = (200 * MiB) / 60;
  let free = freeFor(30);
  let first;
  for (let second = 0; second <= 50; second += 10) {
    const verdict = watch.add({
      atMs: second * 1000,
      freeBytes: free - perSecond * second,
      takeBytes: perSecond * second,
    });
    assert.equal(verdict.basis, "model");
    first ??= verdict;
  }
  assert.ok(first!.minutes > 29 && first!.minutes <= 30);
  const sixty = watch.add({
    atMs: diskGrowthWindowMs,
    freeBytes: free - perSecond * 60,
    takeBytes: perSecond * 60,
  });
  assert.equal(sixty.basis, "measured");
  // 30 minutes at the model rate; at twice the rate (and the take already
  // 200 MiB) about 15 minutes remain, so the bar warns.
  free -= perSecond * 60;
  const expected = minutesLeft({
    freeBytes: free,
    takeBytes: 200 * MiB,
    bytesPerMinute: 200 * MiB,
    finishingFactor: 2,
  });
  assert.ok(Math.abs(sixty.minutes - expected) < 0.01);
  assert.ok(expected < 15 && expected > 13.9, String(expected));
  // The window moves: a quiet minute (20 MiB) is read as quiet, down to the
  // floor of a tenth of the model.
  let at = 60;
  let taken = perSecond * 60;
  let last = sixty;
  for (let step = 0; step < 12; step += 1) {
    at += 10;
    taken += (5 * MiB) / 6; // 5 MiB a minute
    last = watch.add({ atMs: at * 1000, freeBytes: free, takeBytes: taken });
  }
  assert.equal(last.basis, "measured");
  const floor = minutesLeft({
    freeBytes: free,
    takeBytes: taken,
    bytesPerMinute: model.bytesPerMinute * 0.1,
    finishingFactor: 2,
  });
  assert.ok(Math.abs(last.minutes - floor) < 0.01, "never below a tenth");
});

test("a measured minute that grows faster than the model brings the stop sooner", () => {
  const watch = new DiskWatch(model);
  // 600 MiB a minute (six times the model) on a drive with 40 minutes of the
  // model's room: the real time left is about 40 / 6.
  const perSecond = (600 * MiB) / 60;
  const free = freeFor(40);
  let verdict = watch.add({ atMs: 0, freeBytes: free, takeBytes: 0 });
  assert.equal(verdict.action, "none");
  verdict = watch.add({
    atMs: 60_000,
    freeBytes: free - perSecond * 60,
    takeBytes: perSecond * 60,
  });
  assert.equal(verdict.basis, "measured");
  assert.equal(verdict.action, "warn");
  assert.ok(
    verdict.minutes > 5 && verdict.minutes < 7,
    String(verdict.minutes),
  );
});

test("a pause starts the measuring afresh", () => {
  const watch = new DiskWatch(model);
  watch.add({ atMs: 0, freeBytes: freeFor(60), takeBytes: 0 });
  assert.equal(
    watch.add({ atMs: 60_000, freeBytes: freeFor(60), takeBytes: 1 }).basis,
    "measured",
  );
  watch.pause();
  assert.equal(
    watch.add({ atMs: 70_000, freeBytes: freeFor(60), takeBytes: 1 }).basis,
    "model",
  );
});

test("the bar's words are exact and pass the page's validator", () => {
  assert.equal(
    diskNearlyFullWords(12.9),
    "Disk nearly full: about 12 minutes left",
  );
  assert.equal(
    diskNearlyFullWords(0.4),
    "Disk nearly full: about 1 minute left",
  );
  const view = (message: string | null) => ({
    status: "recording",
    elapsedUs: 0,
    missedFrames: 0,
    media: null,
    message,
    markers: 0,
  });
  assertRecordingView(view(diskNearlyFullWords(12)));
  assertRecordingView(view(recordingIssues.diskFull));
  assert.throws(() => assertRecordingView(view("Disk nearly full: now")));
  assert.throws(() =>
    assertRecordingView(view("Disk nearly full: about 5 minutes left\nx")),
  );
  assert.equal(
    recordingIssues.diskFull,
    "Recording stopped: the disk is full. The take is saved.",
  );
});

test("folderBytes sums the take's files", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "disk-bytes-")));
  try {
    await writeFile(join(root, "a"), Buffer.alloc(1000));
    await writeFile(join(root, "b"), Buffer.alloc(234));
    assert.equal(await folderBytes(root), 1234);
    assert.equal(await folderBytes(join(root, "missing")), 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test(
  "a running take warns, keeps pausing and resuming, and is stopped and saved when the drive runs full",
  { timeout: 180_000 },
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "disk-watch-")));
    try {
      const library = new MediaLibrary(join(root, "library"));
      let free = 1e12;
      const service = new DesktopRecorder({
        freeBytes: async () => free,
        // The timer never fires here; the test looks at the drive itself.
        diskWatchMs: 3_600_000,
        root: join(root, "recordings"),
        platform: "linux",
        env: { AI_VIDEO_EDITOR_TEST_CAPTURE: "1" },
        importFile: (file, adopt) =>
          library.importFile(file, undefined, adopt ? { adopt } : {}),
        displays: () => [],
        encoders: async () => noHardwareEncoders,
        listOutput: async () => "",
      });
      const devices = await service.devices();
      const request = {
        schema_version: "1.0" as const,
        display_id: devices.displays[0]!.id,
        microphone_id: devices.microphones[0]!.id,
        quality: "lossless" as const,
      };
      const check = await service.check(request);
      // No camera, one mixed track: the finished file is planned twice over.
      const peak = check.bytes_per_minute * 2;
      const started = await service.start(request);
      assert.equal(started.status, "recording");
      await new Promise((resolve) => setTimeout(resolve, 700));

      // Plenty of room: nothing to say.
      await service.watchDisk();
      assert.equal(service.get().message, null);

      // About eight minutes: the bar names it.
      free = recordingReserveBytes + 8 * peak;
      await service.watchDisk();
      const warned = service.get().message ?? "";
      assert.match(warned, /^Disk nearly full: about [5-8] minutes left$/u);
      assertRecordingView(service.get());

      // Pause and resume keep working while the warning stands.
      assert.equal((await service.pause()).status, "paused");
      await service.watchDisk();
      assert.equal(service.get().status, "paused");
      assert.match(service.get().message ?? "", /^Disk nearly full/u);
      assert.equal((await service.resume()).status, "recording");
      await new Promise((resolve) => setTimeout(resolve, 600));

      // Room comes back (something was deleted): the warning goes.
      free = 1e12;
      await service.watchDisk();
      assert.equal(service.get().message, null);

      // Less than the floor: Stop runs, the take is finished and kept.
      free = recordingReserveBytes + 1 * peak;
      await service.watchDisk();
      const done = service.get();
      assert.equal(done.status, "finished");
      assert.equal(done.message, recordingIssues.diskFull);
      assert.ok(done.media && done.media.durationUs > 0);
      assertRecordingView(done);
      // A finished take is no longer watched.
      free = 0;
      await service.watchDisk();
      assert.equal(service.get().status, "finished");
    } finally {
      await rm(root, {
        recursive: true,
        force: true,
        maxRetries: 8,
        retryDelay: 250,
      });
    }
  },
);

/** Frames and timestamps of the first video stream of a file. */
async function videoPackets(
  path: string,
): Promise<{ count: number; lastPts: number }> {
  const out = (
    await runProcess({
      executable: "ffprobe",
      args: [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "packet=pts_time",
        "-of",
        "csv=p=0",
        path,
      ],
      maxOutputBytes: 64 * 1024 * 1024,
    })
  ).stdout
    .toString()
    .trim()
    .split(/\r?\n/u)
    .filter((line) => line !== "");
  return { count: out.length, lastPts: Math.max(...out.map(Number)) };
}

test(
  "a take of six segments spread over four hours of timestamps is recovered exactly",
  { timeout: 240_000 },
  async () => {
    const directory = await realpath(
      await mkdtemp(join(tmpdir(), "recorder-long-")),
    );
    const request = {
      platform: "test" as const,
      display: {
        id: "1",
        label: "Display 1",
        x: 0,
        y: 0,
        width: 160,
        height: 90,
      },
      microphone: testToneInput,
      frameRate: 30 as const,
    };
    try {
      // One small real segment (picture and sound); the take of four hours is
      // its numbered copies, whose own timestamps start 40 minutes apart (a
      // long file's late frames), with wall-clock starts to match.
      const session = new CaptureSession({
        ffmpeg: "ffmpeg",
        ffprobe: "ffprobe",
        directory,
        request,
      });
      await session.record();
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await session.pause();
      const take = JSON.parse(
        await readFile(join(directory, "take.json"), "utf8"),
      ) as {
        segments: {
          file: string;
          frames: number;
          videoStartSeconds: number;
          audioStartSeconds: number;
        }[];
        pauses: { afterFrames: number }[];
        markers: { segment: string | null; offset_us: number; note: null }[];
      };
      const first = take.segments[0]!;
      // The record's own count may lag the file's: the file is the truth.
      const each = (await videoPackets(first.file)).count;
      assert.ok(each > 10);
      const copies = 6;
      const segments = [];
      for (let index = 0; index < copies; index += 1) {
        const name = `segment-${String(index + 1).padStart(3, "0")}.mkv`;
        const shift = index * 2400;
        if (index > 0)
          await runProcess({
            executable: "ffmpeg",
            args: [
              "-v",
              "error",
              "-i",
              first.file,
              "-c",
              "copy",
              "-output_ts_offset",
              String(shift),
              join(directory, name),
            ],
          });
        segments.push({
          ...first,
          file: join(directory, name),
          videoStartSeconds: first.videoStartSeconds + shift,
          audioStartSeconds: first.audioStartSeconds + shift,
        });
      }
      take.segments = segments;
      take.pauses = segments
        .slice(1)
        .map((_, index) => ({ afterFrames: (index + 1) * each }));
      // A marker at three hours fifty into the last segment is clamped to
      // what was written, never lost or placed beyond the take.
      take.markers = [
        {
          segment: "segment-002.mkv",
          offset_us: 100_000,
          note: null,
        },
        { segment: "segment-006.mkv", offset_us: 13_800_000_000, note: null },
      ];
      await writeFile(join(directory, "take.json"), JSON.stringify(take));

      const recovered = await CaptureSession.recover({
        ffmpeg: "ffmpeg",
        ffprobe: "ffprobe",
        directory,
      });
      const finished = await recovered.stop();
      assert.equal(finished.frames, copies * each);
      assert.equal(
        finished.durationUs,
        Math.round((copies * each * 1_000_000) / 30),
      );
      // The joined file runs from zero for its own length, not for four hours.
      const video = await videoPackets(finished.path);
      assert.equal(video.count, copies * each);
      assert.ok(
        Math.abs(video.lastPts - (copies * each - 1) / 30) < 0.05,
        `last frame at ${video.lastPts}`,
      );
      // Sound: exactly 1600 samples a frame over the whole take.
      const audio = (
        await runProcess({
          executable: "ffmpeg",
          args: [
            "-v",
            "error",
            "-i",
            finished.path,
            "-map",
            "0:a:0",
            "-f",
            "s16le",
            "pipe:1",
          ],
          maxOutputBytes: 256 * 1024 * 1024,
        })
      ).stdout;
      const channels = Number(
        (
          await runProcess({
            executable: "ffprobe",
            args: [
              "-v",
              "error",
              "-select_streams",
              "a:0",
              "-show_entries",
              "stream=channels",
              "-of",
              "csv=p=0",
              finished.path,
            ],
          })
        ).stdout
          .toString()
          .trim(),
      );
      assert.equal(audio.length / 2 / channels, finished.frames * 1600);
      assert.equal(finished.markers.length, 2);
      assert.ok(finished.markers[0]!.timeUs < finished.markers[1]!.timeUs);
      assert.ok(finished.markers[1]!.timeUs <= finished.durationUs);
    } finally {
      await rm(directory, {
        recursive: true,
        force: true,
        maxRetries: 8,
        retryDelay: 250,
      });
    }
  },
);
