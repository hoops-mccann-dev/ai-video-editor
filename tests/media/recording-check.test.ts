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
  assertRecordingCheckView,
  assertRecordingLevelsRequest,
  assertRecordingLevelsView,
  blockBelowMinutes,
  checkRecording,
  containerOverhead,
  estimateTakeBytesPerMinute,
  finishingFactor,
  minutesThatFit,
  recordingCheckMessages,
  recordingReserveBytes,
  screenBitsPerPixel,
  warnBelowMinutes,
  type RecordingCheckFacts,
} from "../../packages/domain/src/recording-check.ts";
import { recordingIssues } from "../../packages/domain/src/recording-view.ts";

const GiB = 1024 ** 3;

const base: TakeBase = {
  width: 1920,
  height: 1080,
  frameRate: 30,
  camera: null,
  audioChannels: 2,
  sampleRate: 48_000,
};
type TakeBase = Parameters<typeof estimateTakeBytesPerMinute>[0];

test("a minute of a take is the screen, the camera and 16-bit sound", () => {
  const screenOnly = estimateTakeBytesPerMinute({ ...base, audioChannels: 0 });
  // 1080p, 30 fps, 4 bits per pixel, plus container overhead.
  const raw = (1920 * 1080 * 30 * 60 * screenBitsPerPixel) / 8;
  assert.equal(screenOnly.screen, Math.ceil(raw * containerOverhead));
  assert.equal(screenOnly.camera, 0);
  assert.equal(screenOnly.audio, 0);
  assert.equal(screenOnly.total, screenOnly.screen);
  // About 1.9 GB a minute at 1080p30.
  assert.ok(screenOnly.total > 1.8e9 && screenOnly.total < 2.0e9);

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
    Math.ceil(((1280 * 720 * 30 * 60 * 6) / 8) * containerOverhead),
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

test("minutes that fit keep a reserve and room for the finishing copy", () => {
  const perMinute = 1_000_000_000;
  assert.equal(minutesThatFit(0, perMinute), 0);
  assert.equal(minutesThatFit(recordingReserveBytes, perMinute), 0);
  assert.equal(minutesThatFit(recordingReserveBytes - 1, perMinute), 0);
  // 100 GB with a 4 GiB reserve and two copies at the end.
  const free = 100e9;
  assert.equal(
    minutesThatFit(free, perMinute),
    Math.floor((free - recordingReserveBytes) / (perMinute * finishingFactor)),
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
    frameRate: 30,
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
  assert.ok(ok.minutes! >= warnBelowMinutes);
  assertRecordingCheckView(ok);

  const perMinute = ok.bytes_per_minute;
  // Free space that fits exactly N safe minutes.
  const forMinutes = (n: number) =>
    Math.ceil(recordingReserveBytes + n * perMinute * finishingFactor);

  const edge = (n: number) =>
    checkRecording(facts({ freeBytes: forMinutes(n) }));
  assert.equal(edge(warnBelowMinutes).status, "ok");
  assert.equal(edge(warnBelowMinutes).minutes, warnBelowMinutes);
  const warn = edge(warnBelowMinutes - 1);
  assert.equal(warn.status, "warn");
  assert.equal(warn.minutes, warnBelowMinutes - 1);
  assert.deepEqual(warn.problems, [
    {
      severity: "warn",
      source: "disk",
      message: recordingCheckMessages.diskWarn(warnBelowMinutes - 1),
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
  // The synthetic 320 x 180 screen at 30 fps (52 MB a minute at 4 bits a
  // pixel) plus stereo sound (12 MB).
  assert.ok(ok.bytes_per_minute > 60e6 && ok.bytes_per_minute < 70e6);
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
    });
    assert.ok(view.free_bytes !== null && view.free_bytes > 0);
    assertRecordingCheckView(view);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
