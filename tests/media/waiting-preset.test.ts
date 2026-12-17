import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  waitingBitsPerSecond,
  waitingFrameRate,
} from "../../packages/domain/src/recording-rates.ts";
import {
  assertRecordingCheckView,
  checkRecording,
  estimateTakeBytesPerMinute,
  resolveRecordingFormat,
  type RecordingCheckFacts,
} from "../../packages/domain/src/recording-check.ts";
import { assertPreferences } from "../../packages/domain/src/preferences.ts";
import { assertRecordingStartRequest } from "../../packages/domain/src/recording-view.ts";
import {
  segmentArguments,
  type CaptureFormat,
  type HardwareEncoder,
  testToneInput,
  type SegmentRequest,
} from "../../packages/recorder/src/capture.ts";
import { CaptureSession } from "../../packages/recorder/src/session.ts";
import { initialQuality } from "../../apps/desktop/renderer/record-format.ts";
import { RecordingExtras } from "../../apps/desktop/src/recording-extras.ts";
import { DesktopRecorder } from "../../apps/desktop/src/recording.ts";
import {
  noHardwareEncoders,
  type HardwareEncoders,
} from "../../packages/recorder/src/encoders.ts";

const GB = 1e9;
const GiB = 1024 ** 3;

const waiting = (encoder: HardwareEncoder): CaptureFormat => ({
  quality: "high_quality",
  encoder,
  rate: "waiting",
});

function request(over: Partial<SegmentRequest> = {}): SegmentRequest {
  return {
    platform: "win32",
    display: { id: "d", label: "D", x: 0, y: 0, width: 2560, height: 1440 },
    microphone: null,
    frameRate: waitingFrameRate,
    outputPath: "C:/take/segment-001.mkv",
    ...over,
  };
}

function after(args: string[], flag: string): string | undefined {
  const at = args.indexOf(flag);
  return at < 0 ? undefined : args[at + 1];
}

test("the Waiting rate is 5 fps and 1 Mbit/s in HEVC, 1.4 times that in H.264", () => {
  assert.equal(waitingFrameRate, 5);
  assert.equal(waitingBitsPerSecond("hevc"), 1_000_000);
  assert.equal(waitingBitsPerSecond("h264"), 1_400_000);
});

test("each encoder is told the Waiting rate, one keyframe a second at 5 fps", () => {
  for (const [encoder, rate] of [
    ["hevc_amf", "1000000"],
    ["hevc_nvenc", "1000000"],
    ["hevc_qsv", "1000000"],
    ["h264_amf", "1400000"],
    ["h264_nvenc", "1400000"],
    ["h264_qsv", "1400000"],
  ] as const) {
    const args = segmentArguments(request({ format: waiting(encoder) }));
    // The same rate whatever the picture size (2560x1440 here).
    assert.equal(after(args, "-maxrate"), rate, encoder);
    assert.equal(after(args, "-b:v"), rate, encoder);
    assert.equal(after(args, "-g"), "5", encoder);
    assert.equal(after(args, "-framerate"), "5", encoder);
    for (const quantiser of ["-qp", "-qp_i", "-global_quality"])
      assert.ok(!args.includes(quantiser), `${encoder} ${quantiser}`);
    assert.ok(!args.includes("ffv1"));
  }
  // The lean preset keeps its own, larger rate for the same picture.
  const lean = segmentArguments(
    request({
      frameRate: 30,
      format: { quality: "high_quality", encoder: "hevc_amf", rate: "lean" },
    }),
  );
  assert.ok(Number(after(lean, "-maxrate")) > 1_000_000);
});

function facts(over: Partial<RecordingCheckFacts> = {}): RecordingCheckFacts {
  return {
    unavailable: null,
    busy: false,
    screen: { width: 1920, height: 1080 },
    window: "none",
    frameRate: waitingFrameRate,
    format: { quality: "waiting", codec: "hevc" },
    formatProblem: null,
    folder: { path: "D:\\Recordings", isDefault: false, missing: false },
    microphone: "none",
    computerSound: "off",
    camera: { state: "none" },
    freeBytes: 160 * GB,
    ...over,
  };
}

test("the size model: about 1 Mbit/s an hour, the camera never counted", () => {
  const hour = (
    codec: "hevc" | "h264",
    sound: boolean,
    camera: { width: number; height: number } | null = null,
  ) =>
    estimateTakeBytesPerMinute({
      width: 2560,
      height: 1440,
      frameRate: waitingFrameRate,
      format: { quality: "waiting", codec },
      camera,
      audioChannels: sound ? 2 : 0,
      sampleRate: 48_000,
    });
  const silent = hour("hevc", false);
  // 1 Mbit/s for an hour is 0.45 GB (+2 % container), whatever the size.
  assert.ok(Math.abs(silent.screen * 60 - 0.45 * GB * 1.02) < 1e5);
  assert.equal(silent.camera, 0);
  assert.ok(
    Math.abs(hour("h264", false).screen * 60 - 0.45 * GB * 1.4 * 1.02) < 1e5,
  );
  // A camera that is still chosen in the dialog costs nothing: it is not recorded.
  assert.deepEqual(hour("hevc", false, { width: 1920, height: 1080 }), silent);
  // With a microphone the PCM sound (0.69 GB an hour) dominates the picture.
  const withSound = hour("hevc", true);
  assert.ok(withSound.audio * 60 > withSound.screen * 60);
  assert.ok(withSound.total * 60 < 1.3 * GB);
  // Smaller than the Smaller files preset for the same screen.
  const lean = estimateTakeBytesPerMinute({
    width: 2560,
    height: 1440,
    frameRate: 30,
    format: { quality: "lean", codec: "hevc" },
    camera: null,
    audioChannels: 0,
    sampleRate: 48_000,
  });
  assert.ok(silent.total * 10 < lean.total);
});

test("Waiting resolves like Smaller files (HEVC first), is named by the check and validates", () => {
  assert.deepEqual(
    resolveRecordingFormat({ quality: "waiting" }, ["h264", "hevc"]),
    { format: { quality: "waiting", codec: "hevc" }, problem: null },
  );
  assert.deepEqual(resolveRecordingFormat({ quality: "waiting" }, ["h264"]), {
    format: { quality: "waiting", codec: "h264" },
    problem: null,
  });
  // No encoder: asking for Waiting is refused, never changed to lossless.
  assert.equal(
    resolveRecordingFormat({ quality: "waiting" }, []).problem,
    "no_encoder",
  );
  const view = checkRecording(
    facts({ leanCodec: "hevc", highQualityCodec: "h264" }),
  );
  assertRecordingCheckView(view);
  assert.deepEqual(view.format, { quality: "waiting", codec: "hevc" });
  assert.ok(view.per_hour_bytes.waiting! < view.per_hour_bytes.lean! / 10);
  // 160 GB hold days of it.
  assert.ok(view.minutes! > 24 * 60);
  const none = checkRecording(
    facts({ leanCodec: null, highQualityCodec: null }),
  );
  assert.equal(none.per_hour_bytes.waiting, null);
  assertRecordingCheckView(none);
});

test("Waiting is a stored choice and a start request the page may send", () => {
  assert.doesNotThrow(() =>
    assertPreferences({
      interfaceScale: 1,
      recordingFormat: { quality: "waiting", codec: "hevc", frameRate: 30 },
    }),
  );
  assert.doesNotThrow(() =>
    assertRecordingStartRequest({
      schema_version: "1.0",
      display_id: "d1",
      microphone_id: null,
      quality: "waiting",
    }),
  );
  const start = initialQuality(
    { quality: "waiting", codec: "hevc", frameRate: 30 },
    ["h264", "hevc"],
  );
  assert.equal(start.quality, "waiting");
  assert.equal(start.codec, "hevc");
  // Without a hardware encoder only lossless is offered.
  assert.equal(
    initialQuality({ quality: "waiting", codec: "hevc", frameRate: 30 }, [])
      .quality,
    "lossless",
  );
});

function encoders(h264: string | null, hevc: string | null): HardwareEncoders {
  return { h264: h264 as never, hevc: hevc as never };
}

test("the recorder plans Waiting at 5 fps without the camera it was shown", async () => {
  const recorder = (found: HardwareEncoders) =>
    new DesktopRecorder({
      root: join(tmpdir(), "check-waiting"),
      platform: "linux",
      env: { AI_VIDEO_EDITOR_TEST_CAPTURE: "1" },
      importFile: () => Promise.reject(new Error("not used")),
      displays: () => [],
      freeBytes: async () => 160 * GiB,
      encoders: async () => found,
    });
  const both = recorder(encoders("h264_amf", "hevc_amf"));
  await both.devices();
  const base = {
    schema_version: "1.0" as const,
    display_id: "test-pattern",
    microphone_id: null,
    quality: "waiting" as const,
  };
  const plain = await both.check({ ...base, frame_rate: 60 });
  assert.equal(plain.status === "block", false, JSON.stringify(plain.problems));
  assert.deepEqual(plain.format, { quality: "waiting", codec: "hevc" });
  // The camera and the 60 fps the page still holds change nothing.
  const withCamera = await both.check({
    ...base,
    frame_rate: 30,
    camera_id: "test-pattern-camera",
  });
  assert.equal(withCamera.bytes_per_minute, plain.bytes_per_minute);
  assert.equal(withCamera.status === "block", false);
  // A test capture has no encoder and records Waiting as a synthetic
  // lossless take (still 5 fps, screen only); a real computer is refused by
  // the format rules above.
  const none = recorder(noHardwareEncoders);
  await none.devices();
  assert.equal((await none.check(base)).status === "block", false);
});

test(
  "a 5 fps take keeps exact sound and its wall-clock start and end",
  { timeout: 60_000 },
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "waiting-take-")));
    try {
      const before = Date.now();
      const session = new CaptureSession({
        ffmpeg: "ffmpeg",
        ffprobe: "ffprobe",
        directory: root,
        request: {
          platform: "test",
          display: { id: "t", label: "t", x: 0, y: 0, width: 128, height: 72 },
          microphone: testToneInput,
          frameRate: waitingFrameRate,
        },
      });
      await session.record();
      await new Promise((resolve) => setTimeout(resolve, 2500));
      const finished = await session.stop();
      const ended = Date.now();
      assert.ok(finished.frames >= 5);
      // Every frame has exactly 48000 / 5 samples of sound.
      assert.equal(finished.durationUs, (finished.frames * 1_000_000) / 5);
      // Wall-clock start and end, in order, inside the test's own window.
      assert.ok(Date.parse(finished.startedAt) >= before - 1000);
      assert.ok(Date.parse(finished.endedAt) <= ended + 1000);
      assert.ok(Date.parse(finished.endedAt) >= Date.parse(finished.startedAt));
      const saved = JSON.parse(await readFile(finished.record, "utf8")) as {
        started_at: string;
        ended_at: string;
        frame_rate: number;
      };
      assert.equal(saved.started_at, finished.startedAt);
      assert.equal(saved.ended_at, finished.endedAt);
      assert.equal(saved.frame_rate, 5);
      assert.ok((await stat(finished.path)).size > 0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test("a kept take's start and end are read back; an older note has none", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "waiting-extras-")));
  try {
    const extras = new RecordingExtras(root);
    const id = "3f2b8c1e-5d4a-4b6f-8a7c-9e0d1f2a3b4c";
    await extras.keep(id, {
      markers: [],
      stems: null,
      durationUs: 1_000_000,
      startedAt: "2026-12-28T08:00:00.000Z",
      endedAt: "2026-12-28T09:00:03.000Z",
    });
    assert.deepEqual(await extras.timing(id), {
      startedAt: "2026-12-28T08:00:00.000Z",
      endedAt: "2026-12-28T09:00:03.000Z",
    });
    // A value that is not a UTC time is not kept.
    const other = "4f2b8c1e-5d4a-4b6f-8a7c-9e0d1f2a3b4c";
    await extras.keep(other, {
      markers: [],
      stems: null,
      durationUs: 1_000_000,
      startedAt: "yesterday",
    });
    assert.deepEqual(await extras.timing(other), {
      startedAt: null,
      endedAt: null,
    });
    assert.deepEqual(
      await extras.timing("5f2b8c1e-5d4a-4b6f-8a7c-9e0d1f2a3b4c"),
      { startedAt: null, endedAt: null },
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
