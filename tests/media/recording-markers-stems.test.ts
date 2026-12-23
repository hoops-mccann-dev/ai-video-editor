import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import {
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  segmentArguments,
  testDesktopInput,
  testToneInput,
  type DisplayTarget,
} from "../../packages/recorder/src/capture.ts";
import { CaptureSession } from "../../packages/recorder/src/session.ts";
import { killProcessTree } from "../../packages/recorder/src/process-tree.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";

const display: DisplayTarget = {
  id: "1",
  label: "Display 1",
  x: 0,
  y: 0,
  width: 160,
  height: 90,
};

const loopback = {
  executable: process.execPath,
  args: [fileURLToPath(new URL("fake-loopback.mjs", import.meta.url))],
};

const computerSound = {
  id: "desktop-audio",
  label: "Computer sound",
  format: "loopback" as const,
  device: "",
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Raw 16-bit samples of the first audio stream, with its channel count. */
async function decode(path: string): Promise<{
  samples: Int16Array;
  channels: number;
  perChannel: number;
}> {
  const probe = JSON.parse(
    (
      await runProcess({
        executable: "ffprobe",
        args: [
          "-v",
          "error",
          "-select_streams",
          "a:0",
          "-show_entries",
          "stream=channels,sample_rate,codec_name",
          "-of",
          "json",
          path,
        ],
      })
    ).stdout.toString(),
  ) as {
    streams: { channels: number; sample_rate: string; codec_name: string }[];
  };
  const stream = probe.streams[0]!;
  assert.equal(stream.sample_rate, "48000");
  assert.equal(stream.codec_name, "pcm_s16le");
  const raw = (
    await runProcess({
      executable: "ffmpeg",
      args: [
        "-v",
        "error",
        "-i",
        path,
        "-map",
        "0:a:0",
        "-f",
        "s16le",
        "pipe:1",
      ],
      maxOutputBytes: 128 * 1024 * 1024,
    })
  ).stdout;
  const samples = new Int16Array(
    raw.buffer.slice(
      raw.byteOffset,
      raw.byteOffset + raw.length - (raw.length % 2),
    ),
  );
  return {
    samples,
    channels: stream.channels,
    perChannel: samples.length / stream.channels,
  };
}

/** Power of one frequency in a file's audio (first channel), by Goertzel. */
async function tonePower(path: string, frequency: number): Promise<number> {
  const { samples, channels, perChannel } = await decode(path);
  const w = (2 * Math.PI * frequency) / 48_000;
  const coefficient = 2 * Math.cos(w);
  // The mean over tenths of a second: a tone that starts again after a pause
  // has another phase, and over the whole file the two parts could cancel out.
  const block = 4_800;
  const blocks = Math.floor(perChannel / block);
  let total = 0;
  for (let index = 0; index < blocks; index++) {
    let previous = 0;
    let before = 0;
    for (let at = index * block; at < (index + 1) * block; at++) {
      const next =
        samples[at * channels]! / 32768 + coefficient * previous - before;
      before = previous;
      previous = next;
    }
    total +=
      (previous * previous +
        before * before -
        coefficient * previous * before) /
      (block * block);
  }
  return total / blocks;
}

/** How many dB stronger `wanted` is than `other` in a file. */
async function separation(
  path: string,
  wanted: number,
  other: number,
): Promise<number> {
  return (
    10 *
    Math.log10((await tonePower(path, wanted)) / (await tonePower(path, other)))
  );
}

test("separate sound files are extra outputs of the same capture, only with both sounds", () => {
  const base = {
    platform: "test" as const,
    display,
    frameRate: 30 as const,
    outputPath: "/t/segment-001.mkv",
  };
  const both = segmentArguments({
    ...base,
    microphone: testToneInput,
    desktopAudio: testDesktopInput,
    stemOutputPaths: {
      microphone: "/t/microphone-001.mka",
      computerSound: "/t/computer-001.mka",
    },
  });
  // One process: one -progress, three audio outputs (mix and two stems).
  assert.equal(both.filter((arg) => arg === "-progress").length, 1);
  const output = (input: number, path: string) => [
    "-map",
    `${input}:a:0`,
    "-vn",
    "-c:a",
    "pcm_s16le",
    "-ar",
    "48000",
    "-cluster_time_limit",
    "500",
    "-cluster_size_limit",
    "65536",
    "-flush_packets",
    "1",
    "-f",
    "matroska",
    path,
  ];
  const stemsAt = both.indexOf("/t/microphone-001.mka") - 15;
  assert.deepEqual(both.slice(stemsAt, stemsAt + 32), [
    ...output(0, "/t/microphone-001.mka"),
    ...output(1, "/t/computer-001.mka"),
  ]);
  // The mixed track is unchanged: the same graph and the same output.
  const mixOnly = segmentArguments({
    ...base,
    microphone: testToneInput,
    desktopAudio: testDesktopInput,
  });
  assert.deepEqual(
    [...both.slice(0, stemsAt), ...both.slice(stemsAt + 32)],
    mixOnly,
  );
  // One sound, or none: nothing is added, even when paths are given.
  for (const single of [
    { microphone: testToneInput },
    { microphone: null, desktopAudio: testDesktopInput },
    { microphone: null },
  ])
    assert.deepEqual(
      segmentArguments({
        ...base,
        ...single,
        stemOutputPaths: { microphone: "/t/a.mka", computerSound: "/t/b.mka" },
      }),
      segmentArguments({ ...base, ...single }),
    );
});

test(
  "a paused and resumed take keeps the microphone and the computer sound apart, aligned with the mix and sample-exact",
  { timeout: 180_000 },
  async () => {
    const directory = await realpath(
      await mkdtemp(join(tmpdir(), "recorder-stems-")),
    );
    try {
      const session = new CaptureSession({
        ffmpeg: "ffmpeg",
        ffprobe: "ffprobe",
        directory,
        loopback,
        request: {
          platform: "test",
          display,
          microphone: testToneInput,
          desktopAudio: computerSound,
          frameRate: 30,
        },
      });
      await session.record();
      await wait(1800);
      await session.pause();
      await wait(400);
      await session.record();
      await wait(1500);
      const finished = await session.stop();
      assert.ok(finished.stems, "stems were kept");
      assert.equal(finished.stemsFailed, false);
      assert.ok(finished.frames >= 60, `frames ${finished.frames}`);
      const expected = finished.frames * 1600;
      const mix = await decode(finished.path);
      const microphone = await decode(finished.stems.microphone.path);
      const computer = await decode(finished.stems.computerSound.path);
      // All three are exactly one video duration long, sample for sample.
      assert.equal(mix.perChannel, expected);
      assert.equal(mix.channels, 1, "the mix keeps its mono layout");
      assert.equal(microphone.perChannel, expected);
      assert.equal(computer.perChannel, expected);
      assert.equal(microphone.channels, 1, "the microphone tone is mono");
      assert.equal(computer.channels, 2, "computer sound is stereo");
      // Each stem holds only its own tone; the mix holds both.
      assert.ok(
        (await separation(finished.stems.microphone.path, 440, 880)) > 40,
        "no computer sound in the microphone file",
      );
      assert.ok(
        (await separation(finished.stems.computerSound.path, 880, 440)) > 40,
        "no microphone in the computer sound file",
      );
      assert.ok((await tonePower(finished.path, 440)) > 1e-4);
      assert.ok((await tonePower(finished.path, 880)) > 1e-4);
      // The same alignment as the mix: the mix is the microphone plus the
      // computer sound folded to mono, and it lags the files by the
      // limiter's 5 ms look-ahead (239 samples, an existing property of the
      // mixed track, not of the files). Find that lag and the fold's gain
      // from the data; with them the residual must be tiny, so any further
      // offset between the files and the mix would show here.
      const folded = (at: number) => computer.samples[at * 2]!;
      // Each segment's mix starts with the limiter's look-ahead of silence,
      // so the samples around a join differ by that shift; compare the rest.
      const segmentStarts = (
        JSON.parse(await readFile(finished.record, "utf8")) as {
          segments: { frames: number }[];
        }
      ).segments.reduce<number[]>(
        (starts, segment) => [
          ...starts,
          starts.at(-1)! + segment.frames * 1600,
        ],
        [0],
      );
      const settled = (at: number) =>
        segmentStarts.every((start) => at < start - 300 || at >= start + 400);
      // mix[at + lag] = a * microphone[at] + b * computer[at], by least squares.
      const fit = (lag: number) => {
        let mm = 0;
        let cc = 0;
        let mc = 0;
        let xm = 0;
        let xc = 0;
        let xx = 0;
        for (let at = 0; at + lag < expected; at += 5) {
          if (!settled(at)) continue;
          const m = microphone.samples[at]!;
          const c = folded(at);
          const x = mix.samples[at + lag]!;
          mm += m * m;
          cc += c * c;
          mc += m * c;
          xm += x * m;
          xc += x * c;
          xx += x * x;
        }
        const det = mm * cc - mc * mc;
        const a = (xm * cc - xc * mc) / det;
        const b = (xc * mm - xm * mc) / det;
        const error = xx - a * xm - b * xc;
        return { a, b, error, power: xx };
      };
      let lag = 0;
      for (let candidate = 0; candidate <= 400; candidate++)
        if (fit(candidate).error < fit(lag).error) lag = candidate;
      assert.ok(lag >= 200 && lag <= 300, `the mix lags the files by ${lag}`);
      const best = fit(lag);
      // Both files are in the mix at near-unit strength (the limiter levels
      // the sum a little), and what is left is under 0.1 % of its power.
      assert.ok(best.a > 0.8 && best.a < 1.6, `microphone gain ${best.a}`);
      assert.ok(best.b > 0.8 && best.b < 1.8, `computer sound gain ${best.b}`);
      assert.ok(
        best.error / best.power < 0.001,
        `the mix is not the sum of the files: ${best.error / best.power}`,
      );
      // Recorded in the session record, hashed, and in the take folder.
      const record = JSON.parse(await readFile(finished.record, "utf8")) as {
        stems: {
          microphone: { file: string; sha256: string; size_bytes: number };
          computer_sound: { file: string };
          duration_us: number;
        };
        segments: unknown[];
      };
      assert.equal(record.segments.length, 2);
      assert.equal(record.stems.microphone.file, "microphone.mka");
      assert.equal(
        record.stems.microphone.sha256,
        finished.stems.microphone.sha256,
      );
      assert.equal(record.stems.duration_us, finished.durationUs);
      assert.equal(
        finished.stems.microphone.sizeBytes,
        (await stat(finished.stems.microphone.path)).size,
      );
      // No working leftovers beside them.
      const names = await readdir(directory);
      assert.ok(!names.some((name) => name.startsWith("aligned-microphone")));
      assert.ok(
        !names.some((name) => /^(microphone|computer)-\d{3}\.mka$/u.test(name)),
      );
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

test(
  "a take with the microphone only keeps no separate files and the same mixed audio",
  { timeout: 120_000 },
  async () => {
    const directory = await realpath(
      await mkdtemp(join(tmpdir(), "recorder-stems-none-")),
    );
    try {
      const session = new CaptureSession({
        ffmpeg: "ffmpeg",
        ffprobe: "ffprobe",
        directory,
        request: {
          platform: "test",
          display,
          microphone: testToneInput,
          frameRate: 30,
        },
      });
      await session.record();
      await wait(1200);
      const finished = await session.stop();
      assert.equal(finished.stems, null);
      assert.equal(finished.stemsFailed, false);
      assert.deepEqual(finished.markers, []);
      const names = await readdir(directory);
      assert.ok(!names.some((name) => name.endsWith(".mka")));
      assert.equal(
        (await decode(finished.path)).perChannel,
        finished.frames * 1600,
      );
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

test(
  "markers are media time: right across a pause, kept at the pause point, saved at once and limited",
  { timeout: 180_000 },
  async () => {
    const directory = await realpath(
      await mkdtemp(join(tmpdir(), "recorder-markers-")),
    );
    let session: CaptureSession | undefined;
    try {
      session = new CaptureSession({
        ffmpeg: "ffmpeg",
        ffprobe: "ffprobe",
        directory,
        request: {
          platform: "test",
          display,
          microphone: testToneInput,
          frameRate: 30,
        },
      });
      // Nothing to mark before the first frame.
      assert.equal(session.mark("too early"), null);
      await session.record();
      await wait(1100);
      // The take's media clock (frames written) is what a marker follows:
      // right now, plus at most the 0.2 s that progress reports lag by.
      const near = (marker: { timeUs: number }, now: number) =>
        // One microsecond of rounding between the two clocks.
        marker.timeUs >= now - 1 && marker.timeUs <= now + 250_000;
      let now = session.state().elapsedUs;
      const first = session.mark("  first point  ");
      assert.ok(first);
      assert.equal(first.count, 1);
      assert.ok(near(first, now), `first ${first.timeUs} at ${now}`);
      await wait(700);
      await session.pause();
      const segmentOneUs = Math.round((session.state().frames * 1e6) / 30);
      await wait(900);
      const paused = session.mark(null);
      assert.ok(paused);
      assert.equal(
        paused.timeUs,
        segmentOneUs,
        "a paused marker sits at the pause point",
      );
      await session.record();
      await wait(800);
      now = session.state().elapsedUs;
      const third = session.mark("after the pause");
      assert.ok(third);
      assert.ok(near(third, now), `third ${third.timeUs} at ${now}`);
      // The pause is not in the take: the clock continues from segment one.
      assert.ok(third.timeUs > segmentOneUs);
      assert.equal(session.state().markers, 3);
      // Saved at once, so a crash keeps it.
      const readSaved = async () =>
        JSON.parse(await readFile(join(directory, "take.json"), "utf8")) as {
          markers: {
            segment: string;
            offset_us: number;
            note: string | null;
          }[];
        };
      // The take still runs; a busy disk may need a moment for the write.
      let saved = await readSaved();
      for (let tries = 0; saved.markers.length < 3 && tries < 60; tries++) {
        await wait(50);
        saved = await readSaved();
      }
      assert.equal(session.state().status, "recording");
      assert.equal(saved.markers.length, 3);
      assert.equal(saved.markers[0]!.note, "first point");
      assert.equal(saved.markers[2]!.segment, "segment-002.mkv");
      await wait(400);
      const finished = await session.stop();
      assert.equal(finished.markers.length, 3);
      const times = finished.markers.map((marker) => marker.timeUs);
      assert.deepEqual(
        times,
        [...times].sort((a, b) => a - b),
      );
      const [one, two, three] = finished.markers as [
        { timeUs: number; note: string | null },
        { timeUs: number; note: string | null },
        { timeUs: number; note: string | null },
      ];
      assert.equal(one.note, "first point");
      assert.equal(two.note, null);
      assert.equal(three.note, "after the pause");
      // Stop resolves them to the same times (the frame counts are exact).
      assert.ok(Math.abs(one.timeUs - first.timeUs) < 40_000);
      assert.equal(two.timeUs, segmentOneUs);
      assert.ok(Math.abs(three.timeUs - third.timeUs) < 40_000);
      assert.ok(three.timeUs <= finished.durationUs);
      const record = JSON.parse(await readFile(finished.record, "utf8")) as {
        markers: { time_us: number; note: string | null }[];
      };
      assert.deepEqual(
        record.markers,
        finished.markers.map((marker) => ({
          time_us: marker.timeUs,
          note: marker.note,
        })),
      );
    } finally {
      // A failed assertion must not leave FFmpeg running: it hangs the job.
      await session?.cancel().catch(() => undefined);
      await rm(directory, {
        recursive: true,
        force: true,
        maxRetries: 8,
        retryDelay: 250,
      });
    }
  },
);

test(
  "a crash-cut take is recovered with its markers and its separate sounds, sample-exact",
  { timeout: 180_000 },
  async () => {
    const directory = await realpath(
      await mkdtemp(join(tmpdir(), "recorder-markers-recover-")),
    );
    try {
      const session = new CaptureSession({
        ffmpeg: "ffmpeg",
        ffprobe: "ffprobe",
        directory,
        loopback,
        request: {
          platform: "test",
          display,
          microphone: testToneInput,
          desktopAudio: computerSound,
          frameRate: 30,
        },
      });
      await session.record();
      await wait(1500);
      session.mark("before the pause");
      await session.pause();
      await session.record();
      await wait(1500);
      session.mark("in the second part");
      await wait(300);
      // What a crash does: the capture dies without being asked to finish.
      const running = (
        session as unknown as { current: { child: ChildProcess } }
      ).current;
      killProcessTree(running.child);
      await wait(1500);
      const take = JSON.parse(
        await readFile(join(directory, "take.json"), "utf8"),
      ) as { markers: { note: string }[] };
      assert.deepEqual(
        take.markers.map((marker) => marker.note),
        ["before the pause", "in the second part"],
      );
      assert.ok((await readdir(directory)).includes("microphone-001.mka"));
      // A new process reads the take record and finishes the take.
      const recovered = await CaptureSession.recover({
        ffmpeg: "ffmpeg",
        ffprobe: "ffprobe",
        directory,
      });
      const finished = await recovered.stop();
      assert.equal(finished.markers.length, 2);
      assert.equal(finished.markers[0]!.note, "before the pause");
      assert.equal(finished.markers[1]!.note, "in the second part");
      assert.ok(finished.markers[1]!.timeUs > finished.markers[0]!.timeUs);
      assert.ok(finished.markers[1]!.timeUs <= finished.durationUs);
      assert.ok(finished.stems, "the separate sounds were recovered");
      const expected = finished.frames * 1600;
      assert.equal((await decode(finished.path)).perChannel, expected);
      assert.equal(
        (await decode(finished.stems.microphone.path)).perChannel,
        expected,
      );
      assert.equal(
        (await decode(finished.stems.computerSound.path)).perChannel,
        expected,
      );
      assert.ok(
        (await separation(finished.stems.computerSound.path, 880, 440)) > 40,
      );
      assert.ok(
        (await separation(finished.stems.microphone.path, 440, 880)) > 40,
      );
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
