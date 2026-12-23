import assert from "node:assert/strict";
import test from "node:test";
import {
  cappedEncoderArguments,
  chooseCameraMode,
  segmentArguments,
  type CameraMode,
  type CaptureFormat,
  type HardwareEncoder,
  type SegmentRequest,
  type VideoInput,
} from "../../packages/recorder/src/capture.ts";
import {
  leanCameraBitsPerSecond,
  leanScreenBitsPerSecond,
} from "../../packages/domain/src/recording-rates.ts";
import {
  assertRecordingCheckView,
  checkRecording,
  estimateTakeBytesPerMinute,
  resolveRecordingFormat,
  type RecordingCheckFacts,
} from "../../packages/domain/src/recording-check.ts";
import { effectiveRecordingFormat } from "../../packages/domain/src/preferences.ts";
import { initialQuality } from "../../apps/desktop/renderer/record-format.ts";

const GB = 1e9;

test("the lean rates follow the owner's figures", () => {
  // Screen 1080p30 HEVC 12 Mbit/s; 60 fps x1.5; H.264 x1.4; pixels scale.
  assert.equal(leanScreenBitsPerSecond("hevc", 1920, 1080, 30), 12_000_000);
  assert.equal(leanScreenBitsPerSecond("hevc", 1920, 1080, 60), 18_000_000);
  assert.equal(leanScreenBitsPerSecond("h264", 1920, 1080, 30), 16_800_000);
  assert.equal(leanScreenBitsPerSecond("hevc", 2560, 1440, 30), 21_333_333);
  assert.equal(leanScreenBitsPerSecond("hevc", 960, 540, 30), 3_000_000);
  // Camera 1080p30 6 Mbit/s, smaller by pixels, never above the 1080p rate.
  assert.equal(leanCameraBitsPerSecond("hevc", 1920, 1080), 6_000_000);
  assert.equal(leanCameraBitsPerSecond("h264", 1920, 1080), 8_400_000);
  assert.equal(leanCameraBitsPerSecond("hevc", 1280, 720), 2_666_667);
  assert.equal(leanCameraBitsPerSecond("hevc", 3840, 2160), 6_000_000);
  assert.throws(() => leanScreenBitsPerSecond("hevc", 0, 1080, 30));
});

test("each hardware encoder gets a capped variable bitrate", () => {
  const args = (encoder: HardwareEncoder) =>
    cappedEncoderArguments(encoder, 12_000_000, 30);
  assert.deepEqual(args("hevc_amf"), [
    "-c:v",
    "hevc_amf",
    "-rc",
    "vbr_peak",
    "-b:v",
    "12000000",
    "-maxrate",
    "12000000",
    "-bufsize",
    "24000000",
    "-g",
    "30",
  ]);
  assert.deepEqual(args("h264_amf"), [
    "-c:v",
    "h264_amf",
    "-rc",
    "vbr_peak",
    "-b:v",
    "12000000",
    "-maxrate",
    "12000000",
    "-bufsize",
    "24000000",
    "-bf",
    "0",
    "-g",
    "30",
    "-profile:v",
    "high",
  ]);
  assert.deepEqual(args("hevc_nvenc"), [
    "-c:v",
    "hevc_nvenc",
    "-preset",
    "p5",
    "-tune",
    "hq",
    "-rc",
    "vbr",
    "-b:v",
    "12000000",
    "-maxrate",
    "12000000",
    "-bufsize",
    "24000000",
    "-bf",
    "0",
    "-g",
    "30",
    "-forced-idr",
    "1",
  ]);
  assert.deepEqual(args("h264_qsv"), [
    "-c:v",
    "h264_qsv",
    "-preset",
    "medium",
    "-b:v",
    "12000000",
    "-maxrate",
    "12000000",
    "-bufsize",
    "24000000",
    "-look_ahead",
    "0",
    "-bf",
    "0",
    "-g",
    "30",
    "-idr_interval",
    "0",
    "-profile:v",
    "high",
  ]);
  for (const encoder of [
    "h264_amf",
    "h264_nvenc",
    "h264_qsv",
    "hevc_amf",
    "hevc_nvenc",
    "hevc_qsv",
  ] as const) {
    const list = args(encoder);
    // A cap, never a quantiser.
    for (const quantiser of [
      "-qp",
      "-qp_i",
      "-global_quality",
      "cqp",
      "constqp",
    ])
      assert.ok(!list.includes(quantiser), `${encoder} ${quantiser}`);
    assert.equal(
      list[list.indexOf("-b:v") + 1],
      list[list.indexOf("-maxrate") + 1],
    );
  }
});

const lean = (encoder: HardwareEncoder): CaptureFormat => ({
  quality: "high_quality",
  encoder,
  rate: "lean",
});

function request(over: Partial<SegmentRequest> = {}): SegmentRequest {
  return {
    platform: "win32",
    display: { id: "d", label: "D", x: 0, y: 0, width: 1920, height: 1080 },
    microphone: null,
    frameRate: 30,
    outputPath: "C:/take/segment-001.mkv",
    ...over,
  };
}

function after(args: string[], flag: string, from = 0): string | undefined {
  const at = args.indexOf(flag, from);
  return at < 0 ? undefined : args[at + 1];
}

test("a lean take's screen and camera files carry their own rate caps", () => {
  const camera = (mode: CameraMode): VideoInput => ({
    id: "c",
    label: "Camera",
    format: "dshow",
    device: "Cam",
    mode,
  });
  const args = segmentArguments(
    request({
      format: lean("hevc_amf"),
      camera: camera({ width: 1920, height: 1080, frameRate: 30 }),
      cameraOutputPath: "C:/take/camera-001.mkv",
    }),
  );
  // The screen (1080p30): 12 Mbit/s; the camera (1080p30): 6 Mbit/s.
  const first = args.indexOf("-maxrate");
  assert.equal(args[first + 1], "12000000");
  assert.equal(after(args, "-maxrate", first + 1), "6000000");
  assert.ok(!args.includes("-qp_i"));
  assert.ok(!args.includes("ffv1"));
  // 60 fps and a 720p camera, in H.264.
  const other = segmentArguments(
    request({
      frameRate: 60,
      format: lean("h264_nvenc"),
      camera: camera({ width: 1280, height: 720, frameRate: 30 }),
      cameraOutputPath: "C:/take/camera-001.mkv",
    }),
  );
  const o = other.indexOf("-maxrate");
  assert.equal(other[o + 1], String(Math.round(18_000_000 * 1.4)));
  assert.equal(
    after(other, "-maxrate", o + 1),
    String(leanCameraBitsPerSecond("h264", 1280, 720)),
  );
  // A take at the constant quantiser keeps its arguments.
  const quantiser = segmentArguments(
    request({ format: { quality: "high_quality", encoder: "hevc_amf" } }),
  );
  assert.ok(!quantiser.includes("-maxrate") && quantiser.includes("-qp_i"));
});

test("the lean camera asks for 1080p when it can, else the closest below", () => {
  const modes: CameraMode[] = [
    { width: 1280, height: 720, frameRate: 30 },
    { width: 1920, height: 1080, frameRate: 30, codec: "mjpeg" },
    { width: 3840, height: 2160, frameRate: 30 },
  ];
  assert.equal(chooseCameraMode(modes)?.height, 720);
  assert.equal(chooseCameraMode(modes, 1080)?.height, 1080);
  assert.equal(chooseCameraMode(modes.slice(0, 1), 1080)?.height, 720);
  assert.equal(
    chooseCameraMode(
      [modes[2]!, { width: 1600, height: 900, frameRate: 30 }],
      1080,
    )?.height,
    900,
  );
});

function facts(over: Partial<RecordingCheckFacts> = {}): RecordingCheckFacts {
  return {
    unavailable: null,
    busy: false,
    screen: { width: 1920, height: 1080 },
    window: "none",
    frameRate: 30,
    format: { quality: "lean", codec: "hevc" },
    formatProblem: null,
    folder: { path: "D:\\Recordings", isDefault: false, missing: false },
    microphone: "present",
    computerSound: "off",
    camera: { state: "none" },
    freeBytes: 33 * GB,
    ...over,
  };
}

test("the size model uses the bit rates: per-hour totals for 1080p30", () => {
  const hour = (camera: { width: number; height: number } | null, stems = 0) =>
    estimateTakeBytesPerMinute({
      width: 1920,
      height: 1080,
      frameRate: 30,
      format: { quality: "lean", codec: "hevc" },
      camera,
      audioChannels: 2,
      sampleRate: 48_000,
      stemFiles: stems,
    });
  const screenOnly = hour(null);
  // 12 Mbit/s for an hour is 5.4 GB (+2 % container); sound is 0.69 GB.
  assert.ok(Math.abs(screenOnly.screen * 60 - 5.4 * GB * 1.02) < 1e6);
  const cam1080 = hour({ width: 1920, height: 1080 });
  const cam720 = hour({ width: 1280, height: 720 });
  assert.ok(Math.abs(cam1080.camera * 60 - 2.7 * GB * 1.02) < 1e6);
  assert.ok(Math.abs(cam720.camera * 60 - 1.2 * GB * 1.02) < 1e6);
  // The totals the dialog and the planner use (GB per hour, decimal).
  assert.equal(Math.round((cam1080.total * 60) / 1e7) / 100, 8.97);
  assert.equal(Math.round((cam720.total * 60) / 1e7) / 100, 7.44);
  assert.equal(
    Math.round((hour({ width: 1920, height: 1080 }, 2).total * 60) / 1e7) / 100,
    10.38,
  );
  // Nothing like the constant-quantiser preset's figures for the same take.
  const quantiser = estimateTakeBytesPerMinute({
    width: 1920,
    height: 1080,
    frameRate: 30,
    format: { quality: "high_quality", codec: "hevc" },
    camera: { width: 1920, height: 1080 },
    audioChannels: 2,
    sampleRate: 48_000,
  });
  assert.ok(quantiser.total > cam1080.total * 1.5);
  // Finishing copies the screen and the sound once more, not the camera.
  assert.equal(
    cam1080.peak,
    cam1080.total + cam1080.screen + 2 * cam1080.audio,
  );
});

test("the check names the lean size and passes the page's validator", () => {
  const view = checkRecording(
    facts({
      camera: { state: "present", width: 1920, height: 1080 },
      leanCodec: "hevc",
      highQualityCodec: "h264",
    }),
  );
  assertRecordingCheckView(view);
  assert.equal(view.format.quality, "lean");
  assert.ok(view.per_hour_bytes.lean! < view.per_hour_bytes.high_quality!);
  assert.ok(view.per_hour_bytes.high_quality! < view.per_hour_bytes.lossless!);
  // 33 GB free: about an hour and a half fits with the finishing copy allowed for.
  assert.ok(view.minutes! >= 60 && view.minutes! < 120, String(view.minutes));
  const none = checkRecording(
    facts({ leanCodec: null, highQualityCodec: null }),
  );
  assert.equal(none.per_hour_bytes.lean, null);
  assert.doesNotThrow(() => assertRecordingCheckView(none));
});

test("lean is the default format and prefers HEVC, then H.264", () => {
  assert.deepEqual(resolveRecordingFormat({}, ["h264", "hevc"]), {
    format: { quality: "lean", codec: "hevc" },
    problem: null,
  });
  assert.deepEqual(resolveRecordingFormat({}, ["h264"]), {
    format: { quality: "lean", codec: "h264" },
    problem: null,
  });
  assert.deepEqual(resolveRecordingFormat({}, []), {
    format: { quality: "lossless" },
    problem: "fallback",
  });
  assert.equal(
    resolveRecordingFormat({ quality: "lean" }, []).problem,
    "no_encoder",
  );
  assert.equal(
    resolveRecordingFormat({ quality: "lean", codec: "hevc" }, ["h264"])
      .problem,
    "codec_unavailable",
  );
  // The existing choices keep their meaning.
  assert.deepEqual(
    resolveRecordingFormat({ quality: "high_quality" }, ["h264", "hevc"])
      .format,
    {
      quality: "high_quality",
      codec: "h264",
    },
  );
  assert.deepEqual(effectiveRecordingFormat({} as never), {
    quality: "lean",
    codec: "hevc",
    frameRate: 30,
  });
  // The dialog starts on lean with HEVC when the computer has it.
  const start = initialQuality(effectiveRecordingFormat({} as never), [
    "h264",
    "hevc",
  ]);
  assert.equal(start.quality, "lean");
  assert.equal(start.codec, "hevc");
  assert.equal(
    initialQuality({ quality: "lean", codec: "hevc", frameRate: 30 }, ["h264"])
      .codec,
    "h264",
  );
  assert.equal(
    initialQuality({ quality: "high_quality", codec: "h264", frameRate: 30 }, [
      "h264",
      "hevc",
    ]).codec,
    "h264",
  );
});
