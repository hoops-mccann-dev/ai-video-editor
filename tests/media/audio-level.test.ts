import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AudioMeterSource } from "../../apps/desktop/src/audio-meter.ts";
import { DesktopRecorder } from "../../apps/desktop/src/recording.ts";
import {
  clippingPeakDb,
  LevelParser,
  LevelWindow,
  levelMeterArguments,
  meterFloorDb,
  type LevelReading,
} from "../../packages/recorder/src/audio-level.ts";
import {
  testDesktopInput,
  testToneInput,
} from "../../packages/recorder/src/capture.ts";

// What FFmpeg n8.1 logs (stderr, `-loglevel info`) for `sine=frequency=440`
// (amplitude 1/8) and for digital silence, through the filter chain
// `levelMeterArguments` builds: the filter's own lines, here without the log
// prefix `[Parsed_ametadata_3 @ 0x...] ` that real output carries.
const toneOutput = [
  "frame:0    pts:0       pts_time:0",
  "lavfi.astats.Overall.Peak_level=-18.063656",
  "lavfi.astats.Overall.RMS_level=-21.073778",
  "frame:1    pts:4800    pts_time:0.1",
  "lavfi.astats.Overall.Peak_level=-18.063656",
  "lavfi.astats.Overall.RMS_level=-21.073778",
  "",
].join("\n");
const silenceOutput = [
  "frame:0    pts:0       pts_time:0",
  "lavfi.astats.Overall.Peak_level=-inf",
  "lavfi.astats.Overall.RMS_level=-inf",
  "",
].join("\n");

test("the parser reads peak and RMS windows from FFmpeg's print output", () => {
  const parser = new LevelParser();
  assert.deepEqual(parser.push(toneOutput), [
    { peakDb: -18.063656, rmsDb: -21.073778 },
    { peakDb: -18.063656, rmsDb: -21.073778 },
  ]);
  // Digital silence is "-inf": reported as the floor, never as -Infinity.
  assert.deepEqual(new LevelParser().push(silenceOutput), [
    { peakDb: meterFloorDb, rmsDb: meterFloorDb },
  ]);
});

test("the parser reads the log lines FFmpeg really prints, banner and all", () => {
  const prefix = "[Parsed_ametadata_3 @ 000002498c918280] ";
  const log = [
    "Input #0, lavfi, from 'sine=frequency=440:sample_rate=48000,arealtime':",
    "  Duration: N/A, start: 0.000000, bitrate: 768 kb/s",
    "  Stream #0:0: Audio: pcm_s16le, 48000 Hz, mono, s16, 768 kb/s",
    "Stream mapping:",
    "  Stream #0:0 -> #0:0 (pcm_s16le (native) -> pcm_s16le (native))",
    `${prefix}frame:0    pts:0       pts_time:0`,
    `${prefix}lavfi.astats.Overall.Peak_level=-18.063656`,
    `${prefix}lavfi.astats.Overall.RMS_level=-21.073778`,
    "Output #0, null, to 'pipe:':",
    `${prefix}frame:1    pts:4800    pts_time:0.1`,
    `${prefix}lavfi.astats.Overall.Peak_level=-inf`,
    `${prefix}lavfi.astats.Overall.RMS_level=-inf`,
    "",
  ].join("\r\n");
  // The prefix and its line may arrive in separate chunks.
  const parser = new LevelParser();
  const got = [
    ...parser.push(log.slice(0, log.indexOf("frame:0") + 3)),
    ...parser.push(log.slice(log.indexOf("frame:0") + 3)),
  ];
  assert.deepEqual(got, [
    { peakDb: -18.063656, rmsDb: -21.073778 },
    { peakDb: meterFloorDb, rmsDb: meterFloorDb },
  ]);
});

test("the parser copes with split chunks, CRLF, noise and missing figures", () => {
  const whole = new LevelParser().push(toneOutput);
  // Every possible split point gives the same windows.
  for (let at = 0; at <= toneOutput.length; at += 1) {
    const parser = new LevelParser();
    const got = [
      ...parser.push(toneOutput.slice(0, at)),
      ...parser.push(toneOutput.slice(at)),
    ];
    assert.deepEqual(got, whole, `split at ${at}`);
  }
  assert.deepEqual(
    new LevelParser().push(toneOutput.replaceAll("\n", "\r\n")),
    whole,
  );
  const messy = [
    "some banner line",
    "frame:0    pts:0       pts_time:0",
    "lavfi.astats.Overall.Peak_level=nan",
    "lavfi.astats.Overall.RMS_level=-30.5",
    // The first window lost its peak, so it is dropped, not guessed.
    "frame:1    pts:4800    pts_time:0.1",
    "lavfi.astats.Overall.RMS_level=-12",
    "lavfi.astats.Overall.Peak_level=-3.25",
    "lavfi.astats.Overall.Peak_level=garbage",
    "lavfi.astats.Channel.Peak_level=-1",
    "frame:2    pts:9600    pts_time:0.2",
    "lavfi.astats.Overall.Peak_level=+0.5",
    "",
  ].join("\n");
  const parser = new LevelParser();
  assert.deepEqual(parser.push(messy), [{ peakDb: -3.25, rmsDb: -12 }]);
  // A window split across two reads is reported when its second half arrives.
  assert.deepEqual(parser.push("lavfi.astats.Overall.RMS_level=-9\n"), [
    { peakDb: 0.5, rmsDb: -9 },
  ]);
  // A runaway line without an end is dropped, not kept forever.
  const flood = new LevelParser();
  assert.deepEqual(flood.push("x".repeat(10_000)), []);
  assert.deepEqual(flood.push(silenceOutput), [
    { peakDb: meterFloorDb, rmsDb: meterFloorDb },
  ]);
});

test("readings fold the windows between two polls and flag clipping", () => {
  const window = new LevelWindow();
  assert.equal(window.take(), null);
  window.add({ peakDb: -20, rmsDb: -30 });
  window.add({ peakDb: -6, rmsDb: -30 });
  assert.deepEqual(window.take(), { peakDb: -6, rmsDb: -30, clipping: false });
  assert.equal(window.take(), null);
  // Mean power, not mean decibels: 0 dB and -inf average to -3 dB.
  window.add({ peakDb: 0, rmsDb: 0 });
  window.add({ peakDb: meterFloorDb, rmsDb: meterFloorDb });
  const clipped = window.take()!;
  assert.equal(clipped.clipping, true);
  assert.ok(Math.abs(clipped.rmsDb + 3.01) < 0.01);
  // The threshold is half a dB below full scale.
  window.add({ peakDb: clippingPeakDb - 0.01, rmsDb: -20 });
  assert.equal(window.take()!.clipping, false);
  window.add({ peakDb: clippingPeakDb, rmsDb: -20 });
  assert.equal(window.take()!.clipping, true);
});

test("the meter command reads the device and writes nothing", () => {
  const dshow = levelMeterArguments({
    id: "m",
    label: "USB microphone",
    format: "dshow",
    device: "USB microphone",
  });
  assert.ok(dshow.includes("audio=USB microphone"));
  assert.ok(dshow.includes("-nostdin"));
  assert.ok(dshow.includes("-vn"));
  assert.ok(dshow.includes("-nostats"));
  assert.deepEqual(dshow.slice(-3), ["-f", "null", "-"]);
  const filter = dshow[dshow.indexOf("-af") + 1]!;
  assert.match(filter, /^aresample=48000,asetnsamples=n=4800:p=0,astats=/u);
  assert.ok(filter.includes("reset=1"));
  assert.ok(filter.endsWith("ametadata=mode=print"));
  // Same input arguments as a take uses for the loopback helper.
  const loopback = levelMeterArguments({
    id: "desktop-audio",
    label: "Computer sound",
    format: "loopback",
    device: "4242",
  });
  assert.ok(loopback.includes("tcp://127.0.0.1:4242"));
  assert.throws(() =>
    levelMeterArguments({
      id: "d",
      label: "d",
      format: "loopback",
      device: "x; rm",
    }),
  );
  assert.throws(() => levelMeterArguments(testToneInput, { prefilter: "a;b" }));
  const hot = levelMeterArguments(testToneInput, { prefilter: "volume=8" });
  assert.ok(hot[hot.indexOf("-af") + 1]!.startsWith("volume=8,aresample="));
});

async function untilLive(
  source: AudioMeterSource,
  windows: number,
): Promise<LevelReading> {
  const deadline = Date.now() + 30_000;
  let reading: LevelReading | null = null;
  let seen = 0;
  while (Date.now() < deadline && seen < windows) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const next = source.take();
    if (next) {
      reading = reading
        ? {
            peakDb: Math.max(reading.peakDb, next.peakDb),
            rmsDb: next.rmsDb,
            clipping: reading.clipping || next.clipping,
          }
        : next;
      seen += 1;
    }
    assert.notEqual(source.status, "failed", "the meter process ended early");
  }
  assert.ok(reading, "the meter produced no levels");
  return reading;
}

test(
  "the live meter reads a known tone: -18 dBFS peak, -21 dBFS RMS, not clipping",
  { timeout: 60_000 },
  async () => {
    const source = new AudioMeterSource({
      ffmpeg: "ffmpeg",
      input: testToneInput,
    });
    try {
      assert.equal(source.status, "starting");
      const reading = await untilLive(source, 4);
      assert.equal(source.status, "live");
      // The 440 Hz test tone has amplitude 0.125.
      assert.ok(
        Math.abs(reading.peakDb - -18.06) < 0.5,
        String(reading.peakDb),
      );
      assert.ok(Math.abs(reading.rmsDb - -21.07) < 0.5, String(reading.rmsDb));
      assert.equal(reading.clipping, false);
    } finally {
      await source.stop();
    }
    assert.equal(source.running, false);
  },
);

test(
  "a hot input reads at full scale and is flagged as clipping",
  { timeout: 60_000 },
  async () => {
    const source = new AudioMeterSource({
      ffmpeg: "ffmpeg",
      input: testDesktopInput,
      // 0.125 times 8 is a full-scale sine.
      prefilter: "volume=8",
    });
    try {
      const reading = await untilLive(source, 3);
      assert.ok(reading.peakDb >= clippingPeakDb, String(reading.peakDb));
      assert.ok(reading.peakDb <= 0.5, String(reading.peakDb));
      assert.ok(Math.abs(reading.rmsDb - -3.01) < 0.5, String(reading.rmsDb));
      assert.equal(reading.clipping, true);
    } finally {
      await source.stop();
    }
    assert.equal(source.running, false);
  },
);

test("stopping a meter that has not started yet leaves nothing running", async () => {
  const source = new AudioMeterSource({
    ffmpeg: "ffmpeg",
    input: testToneInput,
  });
  await source.stop();
  assert.equal(source.running, false);
  const missing = new AudioMeterSource({
    ffmpeg: join(tmpdir(), "no-such-ffmpeg"),
    input: testToneInput,
  });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(missing.status, "failed");
  await missing.stop();
  // Computer sound with no helper cannot be measured.
  const noHelper = new AudioMeterSource({
    ffmpeg: "ffmpeg",
    input: { ...testDesktopInput, format: "loopback", device: "" },
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(noHelper.status, "failed");
  await noHelper.stop();
});

test(
  "the recorder meters the test tone and computer sound, then stops them all",
  { timeout: 90_000 },
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "level-meter-")));
    const service = new DesktopRecorder({
      root: join(root, "recordings"),
      platform: "linux",
      env: { AI_VIDEO_EDITOR_TEST_CAPTURE: "1" },
      importFile: () => Promise.reject(new Error("not used")),
      displays: () => [],
    });
    try {
      const devices = await service.devices();
      assert.ok(devices.desktop_audio);
      const request = {
        microphone_id: devices.microphones[0]!.id,
        desktop_audio: true,
      };
      // Asking with neither source is "off".
      assert.deepEqual(
        await service.levels({ microphone_id: null, desktop_audio: false }),
        { microphone: null, desktop_audio: null, message: null },
      );
      let view = await service.levels(request);
      assert.equal(view.microphone?.status, "starting");
      const deadline = Date.now() + 30_000;
      let mic = view.microphone;
      let computer = view.desktop_audio;
      while (
        Date.now() < deadline &&
        !(
          mic?.status === "live" &&
          mic.peak_db !== null &&
          computer?.peak_db !== null
        )
      ) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        view = await service.levels(request);
        if (view.microphone?.peak_db != null) mic = view.microphone;
        if (view.desktop_audio?.peak_db != null) computer = view.desktop_audio;
        assert.equal(view.message, null);
      }
      assert.equal(mic?.status, "live");
      assert.ok(Math.abs(mic!.peak_db! - -18.06) < 0.5, String(mic!.peak_db));
      assert.ok(Math.abs(mic!.rms_db! - -21.07) < 0.5);
      assert.equal(mic!.clipping, false);
      assert.ok(Math.abs(computer!.peak_db! - -18.06) < 0.5);
      // A device that is not on the list is named, not opened.
      const unknown = await service.levels({
        microphone_id: "pulse-9",
        desktop_audio: false,
      });
      assert.equal(unknown.microphone?.status, "failed");
      assert.equal(unknown.desktop_audio, null);
      assert.equal(
        unknown.message,
        "The selected screen or microphone is no longer available.",
      );
      // Asking again with the real device restarts only what is needed.
      view = await service.levels({ ...request, desktop_audio: false });
      assert.equal(view.desktop_audio, null);
      assert.equal(service.meterActive(), true);
      // Asking for neither stops the meters at once.
      await service.levels({ microphone_id: null, desktop_audio: false });
      assert.equal(service.meterActive(), false);
      await service.levels(request);
      assert.equal(service.meterActive(), true);
      // The dialog still asks while the app quits; that starts nothing new.
      await service.close();
      await service.levels(request);
      assert.equal(service.meterActive(), false);
    } finally {
      await service.close();
      await rm(root, { recursive: true, force: true });
    }
    // Closing leaves no capture process behind.
    assert.equal(service.meterActive(), false);
  },
);
