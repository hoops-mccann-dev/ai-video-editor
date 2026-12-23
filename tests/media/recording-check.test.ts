import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  DesktopRecorder,
  freeSpace,
} from "../../apps/desktop/src/recording.ts";
import {
  noHardwareEncoders,
  type HardwareEncoders,
} from "../../packages/recorder/src/encoders.ts";
import {
  assertRecordingCheckView,
  assertRecordingLevelsRequest,
  assertRecordingLevelsView,
  blockBelowMinutes,
  checkRecording,
  cameraBitsPerPixel,
  containerOverhead,
  estimateTakeBytesPerMinute,
  estimateForFacts,
  hardwarePlanningFrameRate,
  minutesThatFit,
  recordingCheckMessages,
  recordingReserveBytes,
  resolveRecordingFormat,
  screenBitsPerPixel,
  defaultPlannedMinutes,
  driveName,
  durationWords,
  perHourWords,
  type RecordingCheckFacts,
} from "../../packages/domain/src/recording-check.ts";
import {
  assertRecordingStartRequest,
  recordingIssues,
  type PlannedMinutes,
} from "../../packages/domain/src/recording-view.ts";

const GiB = 1024 ** 3;

const base: TakeBase = {
  width: 1920,
  height: 1080,
  frameRate: 30,
  format: { quality: "lossless" },
  camera: null,
  audioChannels: 2,
  sampleRate: 48_000,
};
type TakeBase = Parameters<typeof estimateTakeBytesPerMinute>[0];

test("a minute of a take is the screen, the camera and 16-bit sound", () => {
  const screenOnly = estimateTakeBytesPerMinute({ ...base, audioChannels: 0 });
  // 1080p, 30 fps, 5.05 bits per pixel (the owner's busy game footage),
  // plus container overhead.
  const raw = (1920 * 1080 * 30 * 60 * screenBitsPerPixel.lossless) / 8;
  assert.equal(screenOnly.screen, Math.ceil(raw * containerOverhead));
  assert.equal(screenOnly.camera, 0);
  assert.equal(screenOnly.audio, 0);
  assert.equal(screenOnly.total, screenOnly.screen);
  // About 2.4 GB a minute at 1080p30.
  assert.ok(screenOnly.total > 2.3e9 && screenOnly.total < 2.5e9);

  const withSound = estimateTakeBytesPerMinute(base);
  // Stereo, 2 bytes, 48 kHz, 60 s = 11.52 MB (plus overhead).
  assert.equal(
    withSound.audio,
    Math.ceil(2 * 2 * 48_000 * 60 * containerOverhead),
  );

  const withCamera = estimateTakeBytesPerMinute({
    ...base,
    camera: { width: 1280, height: 720 },
  });
  assert.equal(
    withCamera.camera,
    Math.ceil(
      ((1280 * 720 * 30 * 60 * cameraBitsPerPixel.lossless) / 8) *
        containerOverhead,
    ),
  );
  assert.equal(
    withCamera.total,
    withCamera.screen + withCamera.camera + withCamera.audio,
  );
  assert.ok(withCamera.total > withSound.total);

  // A bigger picture and a faster rate cost proportionally more.
  const fourK = estimateTakeBytesPerMinute({
    ...base,
    width: 3840,
    height: 2160,
    audioChannels: 0,
  });
  assert.ok(Math.abs(fourK.total / screenOnly.total - 4) < 0.001);
  assert.throws(() => estimateTakeBytesPerMinute({ ...base, width: -1 }));
  assert.throws(() =>
    estimateTakeBytesPerMinute({ ...base, frameRate: Number.NaN }),
  );
});

test("separate sound files are planned as two more 48 kHz stereo files", () => {
  const without = estimateTakeBytesPerMinute(base);
  const withStems = estimateTakeBytesPerMinute({ ...base, stemFiles: 2 });
  assert.equal(without.stems, 0);
  // Two files of two 16-bit channels at 48 kHz for a minute, with overhead.
  assert.equal(
    withStems.stems,
    Math.ceil(2 * 2 * 2 * 48_000 * 60 * containerOverhead),
  );
  assert.equal(withStems.screen, without.screen);
  assert.equal(withStems.audio, without.audio);
  assert.equal(withStems.total, without.total + withStems.stems);
  // They are aligned one more time at the busiest moment.
  assert.equal(withStems.peak, without.peak + withStems.stems * 2);
  assert.throws(() => estimateTakeBytesPerMinute({ ...base, stemFiles: -1 }));
  // Only a take with both the microphone and the computer sound keeps them.
  const both = checkRecording(
    facts({ microphone: "present", computerSound: "present" }),
  );
  const mic = checkRecording(
    facts({ microphone: "present", computerSound: "off" }),
  );
  const none = checkRecording(
    facts({ microphone: "none", computerSound: "present" }),
  );
  assert.ok(both.bytes_per_minute > mic.bytes_per_minute);
  assert.equal(both.bytes_per_minute - mic.bytes_per_minute, withStems.stems);
  assert.equal(none.bytes_per_minute, mic.bytes_per_minute);
});

test("minutes that fit keep a reserve and room for the finishing copy", () => {
  // The figure is the peak: what the disk holds at the busiest moment.
  const perMinute = 2_000_000_000;
  assert.equal(minutesThatFit(0, perMinute), 0);
  assert.equal(minutesThatFit(recordingReserveBytes, perMinute), 0);
  assert.equal(minutesThatFit(recordingReserveBytes - 1, perMinute), 0);
  // 100 GB with a 4 GiB reserve and two copies at the end.
  const free = 100e9;
  assert.equal(
    minutesThatFit(free, perMinute),
    Math.floor((free - recordingReserveBytes) / perMinute),
  );
  assert.equal(minutesThatFit(free, perMinute), 47);
  assert.equal(minutesThatFit(Number.MAX_SAFE_INTEGER, 1), 99_999);
  assert.throws(() => minutesThatFit(1, 0));
  assert.throws(() => minutesThatFit(-1, 5));
});

function facts(
  overrides: Partial<RecordingCheckFacts> = {},
): RecordingCheckFacts {
  return {
    unavailable: null,
    busy: false,
    screen: { width: 1920, height: 1080 },
    window: "none",
    frameRate: 30,
    format: { quality: "lossless" },
    formatProblem: null,
    folder: {
      path: join(tmpdir(), "urushi-folder"),
      isDefault: true,
      missing: false,
    },
    microphone: "present",
    computerSound: "off",
    camera: { state: "none" },
    freeBytes: 2000 * GiB,
    ...overrides,
  };
}

test("the verdict is ok above an hour, warns under it and blocks under five minutes", () => {
  const ok = checkRecording(facts());
  assert.equal(ok.status, "ok");
  assert.deepEqual(ok.problems, []);
  assert.ok(ok.minutes! >= 60);
  assertRecordingCheckView(ok);

  const warnFolder = join(tmpdir(), "urushi-folder");
  const perMinute = estimateForFacts(facts(), facts().format).peak;
  // Free space that fits exactly N safe minutes.
  const forMinutes = (n: number) =>
    Math.ceil(recordingReserveBytes + n * perMinute);

  const edge = (n: number) =>
    checkRecording(facts({ freeBytes: forMinutes(n), plannedMinutes: 60 }));
  assert.equal(edge(60).status, "ok");
  assert.equal(edge(60).minutes, 60);
  const warn = edge(60 - 1);
  assert.equal(warn.status, "warn");
  assert.equal(warn.minutes, 60 - 1);
  assert.deepEqual(warn.problems, [
    {
      severity: "warn",
      source: "disk",
      message: recordingCheckMessages.diskWarn(
        driveName(warnFolder),
        60 - 1,
        60,
      ),
    },
  ]);
  assert.equal(edge(blockBelowMinutes).status, "warn");
  const block = edge(blockBelowMinutes - 1);
  assert.equal(block.status, "block");
  assert.equal(block.problems[0]!.severity, "block");
  assert.match(block.problems[0]!.message, /^Only about 4 minutes/u);
  assert.match(
    edge(1).problems[0]!.message,
    /^Only about 1 minute of recording fits/u,
  );
  // With no limit (the default) a short drive only blocks under five minutes.
  assert.equal(defaultPlannedMinutes, 0);
  assert.equal(
    checkRecording(facts({ freeBytes: forMinutes(59) })).status,
    "ok",
  );
  const none = checkRecording(facts({ freeBytes: 1 * GiB }));
  assert.equal(none.status, "block");
  assert.equal(none.minutes, 0);
  assert.equal(none.problems[0]!.message, recordingCheckMessages.diskNone);
  for (const view of [warn, block, none]) assertRecordingCheckView(view);

  // Unknown free space cannot block; it says so.
  const unknown = checkRecording(facts({ freeBytes: null }));
  assert.equal(unknown.status, "warn");
  assert.equal(unknown.minutes, null);
  assert.equal(unknown.free_bytes, null);
  assert.equal(
    unknown.problems[0]!.message,
    recordingCheckMessages.diskUnknown,
  );
  assertRecordingCheckView(unknown);
});

test("a camera and a larger screen shorten the time that fits", () => {
  const free = 500 * GiB;
  const screen = checkRecording(facts({ freeBytes: free }));
  const withCamera = checkRecording(
    facts({
      freeBytes: free,
      camera: { state: "present", width: 1280, height: 720 },
    }),
  );
  const fourK = checkRecording(
    facts({ freeBytes: free, screen: { width: 3840, height: 2160 } }),
  );
  assert.ok(withCamera.bytes_per_minute > screen.bytes_per_minute);
  assert.ok(withCamera.minutes! < screen.minutes!);
  assert.ok(fourK.minutes! < screen.minutes! / 3);
});

test("missing devices and a running take are named in plain words", () => {
  const view = checkRecording(
    facts({
      unavailable: recordingIssues.wayland,
      busy: true,
      screen: null,
      microphone: "missing",
      computerSound: "missing",
      camera: { state: "missing" },
    }),
  );
  assert.equal(view.status, "block");
  assert.deepEqual(
    view.problems.map((problem) => [problem.severity, problem.source]),
    [
      ["block", "recording"],
      ["block", "recording"],
      ["block", "screen"],
      ["block", "microphone"],
      ["block", "camera"],
      ["warn", "computer_sound"],
    ],
  );
  assert.equal(view.problems[0]!.message, recordingIssues.wayland);
  assert.equal(view.problems[1]!.message, recordingIssues.busy);
  assert.equal(view.problems[2]!.message, recordingIssues.device);
  assertRecordingCheckView(view);

  // Computer sound that cannot be recorded only warns; the microphone is kept.
  const soundOnly = checkRecording(facts({ computerSound: "missing" }));
  assert.equal(soundOnly.status, "warn");
  assert.equal(soundOnly.problems[0]!.source, "computer_sound");

  // Nothing to record sound from.
  const silent = checkRecording(facts({ microphone: "none" }));
  assert.equal(silent.status, "warn");
  assert.equal(silent.problems[0]!.message, recordingCheckMessages.noSound);
  // Computer sound alone is sound enough.
  assert.equal(
    checkRecording(facts({ microphone: "none", computerSound: "present" }))
      .status,
    "ok",
  );
});

test("a check view must agree with its problems", () => {
  const ok = checkRecording(facts());
  assertRecordingCheckView(ok);
  assert.throws(() => assertRecordingCheckView({ ...ok, status: "block" }));
  assert.throws(() => assertRecordingCheckView({ ...ok, extra: 1 }));
  assert.throws(() => assertRecordingCheckView({ ...ok, minutes: -1 }));
  assert.throws(() => assertRecordingCheckView({ ...ok, free_bytes: 1.5 }));
  const warn = checkRecording(facts({ freeBytes: null }));
  assert.throws(() =>
    assertRecordingCheckView({
      ...warn,
      problems: [{ ...warn.problems[0]!, source: "network" }],
    }),
  );
  assert.throws(() =>
    assertRecordingCheckView({
      ...warn,
      problems: [{ ...warn.problems[0]!, message: "line\nbreak" }],
    }),
  );
});

test("level requests and views are checked", () => {
  assertRecordingLevelsRequest({
    schema_version: "1.0",
    microphone_id: "pulse-1",
    desktop_audio: true,
  });
  assertRecordingLevelsRequest({
    schema_version: "1.0",
    microphone_id: null,
    desktop_audio: false,
  });
  for (const wrong of [
    { schema_version: "1.0", microphone_id: "../x", desktop_audio: false },
    { schema_version: "1.0", microphone_id: null, desktop_audio: "yes" },
    { schema_version: "1.0", microphone_id: null },
    { schema_version: "1.0", microphone_id: null, desktop_audio: false, x: 1 },
  ])
    assert.throws(() => assertRecordingLevelsRequest(wrong));
  const live = {
    status: "live",
    peak_db: -18.06,
    rms_db: -21.07,
    clipping: false,
  };
  assertRecordingLevelsView({
    microphone: live,
    desktop_audio: null,
    message: null,
  });
  assertRecordingLevelsView({
    microphone: {
      status: "starting",
      peak_db: null,
      rms_db: null,
      clipping: false,
    },
    desktop_audio: { ...live, peak_db: 0, clipping: true },
    message: recordingIssues.microphone,
  });
  for (const wrong of [
    {
      microphone: { ...live, peak_db: -121 },
      desktop_audio: null,
      message: null,
    },
    {
      microphone: { ...live, peak_db: null },
      desktop_audio: null,
      message: null,
    },
    {
      microphone: { ...live, status: "ok" },
      desktop_audio: null,
      message: null,
    },
    {
      microphone: { ...live, device: "Mic" },
      desktop_audio: null,
      message: null,
    },
    { microphone: live, desktop_audio: null },
  ])
    assert.throws(() => assertRecordingLevelsView(wrong));
});

function checker(freeBytes: number | null, root = join(tmpdir(), "check-x")) {
  return new DesktopRecorder({
    root,
    platform: "linux",
    env: { AI_VIDEO_EDITOR_TEST_CAPTURE: "1" },
    importFile: () => Promise.reject(new Error("not used")),
    displays: () => [],
    freeBytes: async () => freeBytes,
  });
}

test("the recorder checks the chosen devices and the drive before a take", async () => {
  const request = {
    schema_version: "1.0" as const,
    display_id: "test-pattern",
    microphone_id: "test-tone",
    quality: "lossless" as const,
  };
  const service = checker(2000 * GiB);
  // Nothing is known until the dialog has listed the devices.
  const early = await service.check(request);
  assert.equal(early.status, "block");
  assert.equal(early.problems[0]!.source, "screen");
  await service.devices();
  const ok = await service.check(request);
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.status, "ok");
  assert.equal(ok.free_bytes, 2000 * GiB);
  // The synthetic 320 x 180 screen at 30 fps (65 MB a minute at 5 bits a
  // pixel) plus stereo sound (12 MB).
  assert.ok(ok.bytes_per_minute > 70e6 && ok.bytes_per_minute < 90e6);
  assert.deepEqual(ok.format, { quality: "lossless", codec: null });
  const withAll = await service.check({
    ...request,
    camera_id: "test-pattern-camera",
    desktop_audio: true,
  });
  assert.equal(withAll.status, "ok");
  assert.ok(withAll.bytes_per_minute > ok.bytes_per_minute);
  // An area is measured, not the whole screen.
  const area = await service.check({
    ...request,
    region: { x: 0, y: 0, width: 160, height: 90 },
  });
  assert.ok(area.bytes_per_minute < ok.bytes_per_minute);
  // Gone devices and a region outside the screen are named.
  for (const wrong of [
    { ...request, display_id: "display-9" },
    { ...request, microphone_id: "pulse-9" },
    { ...request, camera_id: "video-9" },
    { ...request, region: { x: 200, y: 0, width: 160, height: 90 } },
  ]) {
    const view = await service.check(wrong);
    assert.equal(view.status, "block", JSON.stringify(wrong));
  }
  // A drive that is almost full blocks; one that cannot be read only warns.
  assert.equal((await checker(1 * GiB).check(request)).status, "block");
  const unreadable = checker(null);
  await unreadable.devices();
  const unknown = await unreadable.check(request);
  assert.equal(unknown.status, "warn");
  assert.equal(unknown.minutes, null);
  // A device list that no longer has the microphone.
  const noMicrophone = await service.check({ ...request, microphone_id: null });
  assert.equal(noMicrophone.status, "warn");
});

test("free space is read for the nearest folder that exists", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "free-space-")));
  try {
    const here = await freeSpace(root);
    assert.ok(here !== null && Number.isInteger(here) && here > 0);
    // A recordings folder that is not made yet lives on its parent's drive.
    const later = await freeSpace(join(root, "recordings", "deeper"));
    assert.ok(later !== null && later > 0);
    // The real recorder reports it in the check.
    const service = new DesktopRecorder({
      root: join(root, "recordings"),
      platform: "linux",
      env: { AI_VIDEO_EDITOR_TEST_CAPTURE: "1" },
      importFile: () => Promise.reject(new Error("not used")),
      displays: () => [],
    });
    await service.devices();
    const view = await service.check({
      schema_version: "1.0",
      display_id: "test-pattern",
      microphone_id: "test-tone",
      quality: "lossless",
    });
    assert.ok(view.free_bytes !== null && view.free_bytes > 0);
    assertRecordingCheckView(view);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const encoders = (
  h264: string | null,
  hevc: string | null,
): HardwareEncoders => ({
  h264: h264 as HardwareEncoders["h264"],
  hevc: hevc as HardwareEncoders["hevc"],
});

test("the lean preset is the default, the small preset and lossless are choices", () => {
  const both = ["h264", "hevc"] as const;
  // Nothing asked for: the lean preset, in HEVC when there is one.
  assert.deepEqual(resolveRecordingFormat({}, both), {
    format: { quality: "lean", codec: "hevc" },
    problem: null,
  });
  assert.deepEqual(
    resolveRecordingFormat({ quality: "high_quality" }, both).format,
    {
      quality: "high_quality",
      codec: "h264",
    },
  );
  assert.deepEqual(
    resolveRecordingFormat({ quality: "high_quality", codec: "hevc" }, both)
      .format,
    {
      quality: "high_quality",
      codec: "hevc",
    },
  );
  // Lossless is only ever the person's choice, whatever the computer has.
  assert.deepEqual(resolveRecordingFormat({ quality: "lossless" }, []), {
    format: { quality: "lossless" },
    problem: null,
  });
  // HEVC missing: H.264 alone is offered, and asking for HEVC is a block.
  assert.deepEqual(resolveRecordingFormat({}, ["h264"]).problem, null);
  assert.equal(resolveRecordingFormat({}, ["h264"]).format.quality, "lean");
  assert.equal(
    resolveRecordingFormat({ codec: "hevc" }, ["h264"]).problem,
    "codec_unavailable",
  );
  // No encoder at all: the default becomes lossless and says so; asking for
  // the small preset (or a codec) is refused rather than changed.
  assert.deepEqual(resolveRecordingFormat({}, []), {
    format: { quality: "lossless" },
    problem: "fallback",
  });
  assert.equal(
    resolveRecordingFormat({ quality: "high_quality" }, []).problem,
    "no_encoder",
  );
  assert.equal(
    resolveRecordingFormat({ codec: "h264" }, []).problem,
    "no_encoder",
  );
  // A computer with only HEVC picks it when no codec was asked for.
  assert.deepEqual(resolveRecordingFormat({}, ["hevc"]).format, {
    quality: "lean",
    codec: "hevc",
  });
});

test("the small preset is planned from the owner's measurements", () => {
  const game = {
    ...base,
    width: 2560,
    height: 1440,
    frameRate: 60,
    audioChannels: 0,
  } as const;
  const gib = (bytes: number) => bytes / GiB;
  // Busy 3D footage at 1440p60: 0.31 GB a minute as H.264, 0.16 as HEVC, and
  // 3.9 GB a minute lossless at 1440p30 (7.8 at 60 fps, as FFV1 is intra only).
  const h264 = estimateTakeBytesPerMinute({
    ...game,
    format: { quality: "high_quality", codec: "h264" },
  });
  const hevc = estimateTakeBytesPerMinute({
    ...game,
    format: { quality: "high_quality", codec: "hevc" },
  });
  const lossless30 = estimateTakeBytesPerMinute({ ...game, frameRate: 30 });
  const lossless60 = estimateTakeBytesPerMinute(game);
  assert.ok(Math.abs(gib(h264.total) - 0.31 * containerOverhead) < 0.005);
  assert.ok(Math.abs(gib(hevc.total) - 0.16 * containerOverhead) < 0.005);
  assert.ok(Math.abs(gib(lossless30.total) - 3.9 * containerOverhead) < 0.02);
  assert.ok(Math.abs(lossless60.total / lossless30.total - 2) < 0.001);
  assert.ok(hevc.total < h264.total && h264.total * 10 < lossless30.total);
  // The preset is planned at its measured rate, so 30 fps is not halved.
  assert.equal(hardwarePlanningFrameRate, 60);
  const h264at30 = estimateTakeBytesPerMinute({
    ...game,
    frameRate: 30,
    format: { quality: "high_quality", codec: "h264" },
  });
  assert.equal(h264at30.total, h264.total);

  // The camera: small preset against lossless, and the finishing copies.
  const withCamera = (format: TakeBase["format"]) =>
    estimateTakeBytesPerMinute({
      ...base,
      format,
      audioChannels: 0,
      camera: { width: 1280, height: 720 },
    });
  const small = withCamera({ quality: "high_quality", codec: "h264" });
  const lossless = withCamera({ quality: "lossless" });
  assert.ok(small.camera * 5 < lossless.camera);
  // The screen is copied once more; the larger lossless camera is finished
  // before that and its raw file goes, so only one of the two counts.
  assert.equal(small.peak, small.total + Math.max(small.camera, small.screen));
  assert.equal(
    lossless.peak,
    lossless.total + Math.max(lossless.camera, lossless.screen),
  );
});

test("the recorder resolves the format and says when it has to fall back", async () => {
  const request = {
    schema_version: "1.0" as const,
    display_id: "test-pattern",
    microphone_id: "test-tone",
  };
  const recorder = (found: HardwareEncoders) =>
    new DesktopRecorder({
      root: join(tmpdir(), "check-format"),
      platform: "linux",
      env: { AI_VIDEO_EDITOR_TEST_CAPTURE: "1" },
      importFile: () => Promise.reject(new Error("not used")),
      displays: () => [],
      freeBytes: async () => 2000 * GiB,
      encoders: async () => found,
    });
  const both = recorder(encoders("h264_amf", "hevc_amf"));
  const devices = await both.devices();
  assert.deepEqual(devices.hardware_codecs, ["h264", "hevc"]);
  // The default is the lean preset, in HEVC when the computer has it.
  const lean = await both.check(request);
  assert.equal(lean.status, "ok");
  assert.deepEqual(lean.format, { quality: "lean", codec: "hevc" });
  const small = await both.check({ ...request, quality: "high_quality" });
  assert.equal(small.status, "ok");
  assert.deepEqual(small.format, { quality: "high_quality", codec: "h264" });
  assert.ok(lean.bytes_per_minute < small.bytes_per_minute);
  const hevc = await both.check({
    ...request,
    quality: "high_quality",
    codec: "hevc",
  });
  assert.deepEqual(hevc.format, { quality: "high_quality", codec: "hevc" });
  assert.ok(hevc.bytes_per_minute < small.bytes_per_minute);
  const lossless = await both.check({ ...request, quality: "lossless" });
  assert.deepEqual(lossless.format, { quality: "lossless", codec: null });
  assert.ok(lossless.bytes_per_minute > small.bytes_per_minute);

  const h264Only = recorder(encoders("h264_nvenc", null));
  assert.deepEqual((await h264Only.devices()).hardware_codecs, ["h264"]);
  const leanH264 = await h264Only.check(request);
  assert.equal(leanH264.status, "ok");
  assert.deepEqual(leanH264.format, { quality: "lean", codec: "h264" });
  const noHevc = await h264Only.check({ ...request, codec: "hevc" });
  assert.equal(noHevc.status, "block");
  assert.deepEqual(
    noHevc.problems.map((problem) => [problem.source, problem.message]),
    [["format", recordingCheckMessages.codecUnavailable]],
  );

  const none = recorder(noHardwareEncoders);
  assert.deepEqual((await none.devices()).hardware_codecs, []);
  const fallback = await none.check(request);
  assert.equal(fallback.status, "warn");
  assert.deepEqual(fallback.format, { quality: "lossless", codec: null });
  assert.deepEqual(fallback.problems, [
    {
      severity: "warn",
      source: "format",
      message: recordingCheckMessages.formatFallback,
    },
  ]);
  const refused = await none.check({ ...request, quality: "high_quality" });
  assert.equal(refused.status, "block");
  assert.equal(refused.problems[0]!.message, recordingCheckMessages.noEncoder);
  // Lossless chosen on purpose is never a problem.
  assert.deepEqual(
    (await none.check({ ...request, quality: "lossless" })).problems,
    [],
  );
});

test("the verdict warns when the drive holds less than the planned length", () => {
  const perMinute = estimateForFacts(facts(), facts().format).peak;
  const freeFor = (minutes: number) =>
    Math.ceil(recordingReserveBytes + minutes * perMinute);
  const folder = {
    path: String.raw`C:\Recordings`,
    isDefault: true,
    missing: false,
  };
  const check = (minutes: number, plannedMinutes: PlannedMinutes) =>
    checkRecording(
      facts({ folder, freeBytes: freeFor(minutes), plannedMinutes }),
    );

  // Room for 40 minutes: fine for 30, a named warning for an hour.
  assert.equal(check(40, 30).status, "ok");
  const warn = check(40, 60);
  assert.equal(warn.status, "warn");
  assert.equal(
    warn.problems[0]!.message,
    "C: holds about 40 min of this format; you planned 1 h. Choose a smaller format or another folder.",
  );
  assert.match(check(100, 180).problems[0]!.message, /you planned 3 h\./u);
  // The planned length itself is enough; a minute less is not.
  assert.equal(check(120, 120).status, "ok");
  assert.equal(check(119, 120).status, "warn");
  // Longer plans no longer warn on a short plan's account.
  assert.equal(check(20, 15).status, "ok");
  // Under five minutes still blocks, whatever was planned.
  assert.equal(check(4, 15).status, "block");
  assert.match(check(4, 15).problems[0]!.message, /^Only about 4 minutes/u);
  // Omitted means no limit: no planned-length warning.
  assert.equal(
    checkRecording(facts({ folder, freeBytes: freeFor(59) })).status,
    "ok",
  );
  assert.equal(check(59, 0).status, "ok");
  assertRecordingCheckView(warn);
  // A drive without a letter is still named in the sentence.
  assert.equal(driveName("/home/someone/recordings"), "This drive");
  assert.equal(driveName(String.raw`d:\Takes`), "D:");
  assert.equal(
    driveName(String.raw`\\nas\share\Takes`),
    String.raw`\\nas\share`,
  );
  assert.equal(durationWords(40), "40 min");
});

test("the check reports an hour of each format, null where it cannot be recorded", () => {
  const lossless = checkRecording(facts());
  const small = checkRecording(
    facts({ format: { quality: "high_quality", codec: "h264" } }),
  );
  // The same pair whichever format is chosen; the chosen one is the minute's size.
  assert.deepEqual(lossless.per_hour_bytes, small.per_hour_bytes);
  assert.equal(
    lossless.per_hour_bytes.lossless,
    lossless.bytes_per_minute * 60,
  );
  assert.equal(small.per_hour_bytes.high_quality, small.bytes_per_minute * 60);
  assert.ok(
    lossless.per_hour_bytes.high_quality! < lossless.per_hour_bytes.lossless!,
  );
  // No hardware encoder: the small format is not offered.
  const none = checkRecording(facts({ highQualityCodec: null }));
  assert.equal(none.per_hour_bytes.high_quality, null);
  assert.ok(none.per_hour_bytes.lossless! > 0);
  assertRecordingCheckView(none);
  // Frame rate, camera and sound change the lossless figure.
  const sixty = checkRecording(facts({ frameRate: 60 }));
  assert.ok(sixty.per_hour_bytes.lossless! > lossless.per_hour_bytes.lossless!);
  const withCamera = checkRecording(
    facts({ camera: { state: "present", width: 1280, height: 720 } }),
  );
  assert.ok(
    withCamera.per_hour_bytes.high_quality! >
      lossless.per_hour_bytes.high_quality!,
  );
  assert.throws(() =>
    assertRecordingCheckView({ ...lossless, per_hour_bytes: { lossless: 1 } }),
  );
  assert.throws(() =>
    assertRecordingCheckView({
      ...lossless,
      per_hour_bytes: { lossless: -1, high_quality: null },
    }),
  );
});

test("sizes read in whole gigabytes, one decimal under ten", () => {
  assert.equal(perHourWords(18.4e9), "about 18 GB per hour");
  assert.equal(perHourWords(190.5e9), "about 191 GB per hour");
  assert.equal(perHourWords(9.94e9), "about 9.9 GB per hour");
  assert.equal(perHourWords(9.96e9), "about 10 GB per hour");
  assert.equal(perHourWords(10e9), "about 10 GB per hour");
  assert.equal(perHourWords(0.3e9), "about 0.3 GB per hour");
  assert.equal(perHourWords(1), "about 0.1 GB per hour");
  assert.throws(() => perHourWords(-1));
});

test("a check request names its planned length from the offered choices only", () => {
  const request = {
    schema_version: "1.0",
    display_id: "display-1",
    microphone_id: null,
  };
  assertRecordingStartRequest(request);
  for (const minutes of [0, 15, 30, 60, 120, 180])
    assertRecordingStartRequest({ ...request, planned_minutes: minutes });
  for (const wrong of [-1, 45, 240, "60", null, 60.5])
    assert.throws(() =>
      assertRecordingStartRequest({ ...request, planned_minutes: wrong }),
    );
});
