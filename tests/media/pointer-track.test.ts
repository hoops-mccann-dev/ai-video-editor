import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { RecordingExtras } from "../../apps/desktop/src/recording-extras.ts";
import { DesktopRecorder } from "../../apps/desktop/src/recording.ts";
import { MediaLibrary } from "../../packages/media-engine/src/library.ts";
import { noHardwareEncoders } from "../../packages/recorder/src/encoders.ts";
import {
  PointerFileWriter,
  PointerSampler,
  mapToPicture,
  parsePointerTrack,
  physicalFromDip,
  pointerAt,
  pointerHeaderLine,
  pointerSampleLine,
  summarizePointerFile,
  type PointerSample,
  type Point,
} from "../../packages/recorder/src/pointer-track.ts";
import { killProcessTree } from "../../packages/recorder/src/process-tree.ts";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A sampler with a fake pointer and a fake take clock (microseconds). */
function fake(area = { x: 0, y: 0, width: 1920, height: 1080 }) {
  const state: { point: Point; time: number | null } = {
    point: { x: 10, y: 10 },
    time: 0,
  };
  const written: PointerSample[] = [];
  const sampler = new PointerSampler({
    cursor: () => state.point,
    mediaTimeUs: () => state.time,
    area,
    write: (sample) => written.push(sample),
  });
  /** One 60 Hz step. */
  const step = (point?: Point) => {
    if (point) state.point = point;
    sampler.tick();
    if (state.time !== null) state.time += Math.round(1_000_000 / 60);
  };
  return { state, written, sampler, step };
}

test("the sampler writes on change, and a keepalive every 500 ms when still", () => {
  const f = fake();
  f.step(); // first: written
  f.step(); // same position, no sample
  f.step();
  assert.equal(f.written.length, 1);
  f.step({ x: 11, y: 10 });
  assert.equal(f.written.length, 2);
  // 60 still ticks (1 s of the take): keepalives at 500 ms, not more.
  for (let i = 0; i < 60; i += 1) f.step();
  const keepalives = f.written.slice(2);
  assert.equal(keepalives.length, 2);
  for (const [index, sample] of keepalives.entries()) {
    const before = index === 0 ? f.written[1]! : keepalives[index - 1]!;
    assert.ok(sample.timeUs - before.timeUs >= 500_000);
    assert.ok(sample.timeUs - before.timeUs < 520_000);
  }
});

test("a pause leaves a gap in take time and the first tick after it writes", () => {
  const f = fake();
  f.step();
  f.step({ x: 20, y: 20 });
  const before = f.written.length;
  f.state.time = null; // paused: the take clock stands still
  for (let i = 0; i < 120; i += 1) f.step({ x: 30 + i, y: 5 });
  assert.equal(f.written.length, before, "nothing is written while paused");
  const lastTime = f.written.at(-1)!.timeUs;
  f.state.time = lastTime + 16_667; // resumed right after the pause point
  f.step({ x: 20, y: 20 }); // the same place as before the pause
  assert.equal(f.written.length, before + 1, "the resume writes at once");
  assert.equal(f.written.at(-1)!.timeUs, lastTime + 16_667);
});

test("the take clock never runs backwards", () => {
  const f = fake();
  f.state.time = 1_000_000;
  f.step({ x: 1, y: 1 });
  f.state.time = 900_000;
  f.step({ x: 2, y: 2 });
  assert.deepEqual(
    f.written.map((sample) => sample.timeUs),
    [1_000_000, 1_000_000],
  );
});

test("the pointer maps from a 1.5x screen and from a second display's offset", () => {
  // A 1.5x laptop panel (1280x720 DIP -> 1920x1080 px) left of a 1x monitor.
  const displays = [
    { bounds: { x: 0, y: 0, width: 1280, height: 720 }, scaleFactor: 1.5 },
    { bounds: { x: 1280, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
  ];
  const first = physicalFromDip({ x: 640, y: 360 }, displays);
  assert.deepEqual(first, { x: 960, y: 540 });
  assert.deepEqual(
    mapToPicture(first, { x: 0, y: 0, width: 1920, height: 1080 }),
    { x: 960, y: 540, outside: false },
  );
  // The second display holds the picture at physical x 1280: offsets apply.
  const second = physicalFromDip({ x: 1280 + 100, y: 50 }, displays);
  assert.deepEqual(second, { x: 1380, y: 50 });
  assert.deepEqual(
    mapToPicture(second, { x: 1280, y: 0, width: 1920, height: 1080 }),
    { x: 100, y: 50, outside: false },
  );
  // A point past every display uses the nearest display's scale.
  assert.deepEqual(physicalFromDip({ x: 5000, y: 10 }, displays), {
    x: 5000,
    y: 10,
  });
  assert.deepEqual(physicalFromDip({ x: 3, y: 4 }, []), { x: 3, y: 4 });
});

test("a recorded region maps relative to the region and flags outside", () => {
  const area = { x: 1000, y: 200, width: 800, height: 600 };
  assert.deepEqual(mapToPicture({ x: 1000, y: 200 }, area), {
    x: 0,
    y: 0,
    outside: false,
  });
  assert.deepEqual(mapToPicture({ x: 1799.4, y: 799 }, area), {
    x: 799,
    y: 599,
    outside: false,
  });
  for (const point of [
    { x: 999, y: 300 },
    { x: 1800, y: 300 },
    { x: 1200, y: 199 },
    { x: 1200, y: 800 },
  ])
    assert.equal(
      mapToPicture(point, area).outside,
      true,
      JSON.stringify(point),
    );
  const f = fake(area);
  f.step({ x: 400, y: 300 });
  assert.deepEqual(f.written[0], { timeUs: 0, x: -600, y: 100, outside: true });
  assert.equal(
    pointerSampleLine(f.written[0]!),
    '{"t":0,"x":-600,"y":100,"outside":true}',
  );
});

test("the file is append-only, flushed within a second and survives a torn end", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "pointer-file-")));
  try {
    const path = join(root, "pointer.jsonl");
    const area = { x: 0, y: 0, width: 1920, height: 1080 };
    const writer = await PointerFileWriter.create(path, area);
    writer.append({ timeUs: 0, x: 1, y: 2, outside: false });
    writer.append({ timeUs: 16_667, x: 3, y: 4, outside: false });
    // Not closed: the interval flushes within a second (an interrupted take).
    await wait(1300);
    const early = await readFile(path, "utf8");
    assert.equal(early.trim().split("\n").length, 3);
    writer.append({ timeUs: 50_000, x: 9, y: 9, outside: true });
    await writer.close();
    const text = await readFile(path, "utf8");
    assert.equal(text.split("\n")[0], pointerHeaderLine(area));
    const track = parsePointerTrack(text)!;
    assert.deepEqual(
      track.samples.map((sample) => [sample.timeUs, sample.x, sample.outside]),
      [
        [0, 1, false],
        [16_667, 3, false],
        [50_000, 9, true],
      ],
    );
    // A crash mid-line and a corrupt line cost only that line.
    const torn = `${text}{"t":60000,"x":1\n{"t":10,"x":1,"y":1}\n{"t":70000,"x":5,"y":5}\n{"t":80000,"x":`;
    assert.deepEqual(
      parsePointerTrack(torn)!.samples.map((sample) => sample.timeUs),
      [0, 16_667, 50_000, 70_000],
    );
    assert.equal(parsePointerTrack("not json"), null);
    assert.equal(parsePointerTrack('{"schema_version":"2.0"}\n'), null);
    const summary = await summarizePointerFile(path);
    assert.equal(summary?.samples, 3);
    assert.equal(summary?.width, 1920);
    assert.equal(await summarizePointerFile(join(root, "missing")), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("pointerAt holds at the ends and interpolates between samples", () => {
  const samples: PointerSample[] = [
    { timeUs: 1_000_000, x: 100, y: 100, outside: false },
    { timeUs: 2_000_000, x: 200, y: 300, outside: false },
    { timeUs: 2_000_000, x: 220, y: 300, outside: false },
    { timeUs: 3_000_000, x: 1000, y: 0, outside: true },
  ];
  assert.equal(pointerAt([], 5), null);
  assert.deepEqual(pointerAt(samples, 0), {
    timeUs: 0,
    x: 100,
    y: 100,
    outside: false,
  });
  assert.deepEqual(pointerAt(samples, 1_500_000), {
    timeUs: 1_500_000,
    x: 150,
    y: 200,
    outside: false,
  });
  assert.equal(pointerAt(samples, 2_000_000)!.x, 220);
  assert.equal(pointerAt(samples, 2_500_000)!.x, 610);
  assert.equal(pointerAt(samples, 9_000_000)!.x, 1000);
  assert.equal(pointerAt(samples, 9_000_000)!.outside, true);
});

test("the example file matches the format", async () => {
  const text = await readFile(
    new URL("../../docs/examples/pointer_track.example.jsonl", import.meta.url),
    "utf8",
  );
  const track = parsePointerTrack(text)!;
  assert.equal(track.samples.length, 5);
  assert.equal(track.samples.at(-1)!.outside, true);
  assert.equal(
    text.split("\n")[0],
    pointerHeaderLine({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
    }),
  );
});

const env = { AI_VIDEO_EDITOR_TEST_CAPTURE: "1" };

async function service(
  root: string,
  library: MediaLibrary,
  extras: RecordingExtras,
) {
  let step = 0;
  return new DesktopRecorder({
    root: join(root, "recordings"),
    freeBytes: async () => 1e12,
    platform: "linux",
    env,
    importFile: (file, adopt) =>
      library.importFile(file, undefined, adopt ? { adopt } : {}),
    displays: () => [],
    encoders: async () => noHardwareEncoders,
    onCapture: (mediaId, capture) => extras.keep(mediaId, capture),
    cursorPoint: () => ({ x: 50 + (step += 3), y: 40 }),
  });
}

test(
  "a synthetic screen take keeps a verified pointer track through pause and Stop",
  { timeout: 120_000 },
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "pointer-take-")));
    try {
      const library = new MediaLibrary(join(root, "library"));
      const extras = new RecordingExtras(join(root, "extras"));
      const recorder = await service(root, library, extras);
      const devices = await recorder.devices();
      await recorder.start({
        schema_version: "1.0",
        display_id: devices.displays[0]!.id,
        microphone_id: null,
      });
      await wait(900);
      await recorder.pause();
      await wait(500);
      await recorder.resume();
      await wait(900);
      const finished = await recorder.stop();
      assert.equal(finished.status, "finished");
      assert.equal(finished.message, null);
      const mediaId = finished.media!.id;
      const summary = await extras.pointerSummary(mediaId);
      assert.equal(summary.hasPointerTrack, true);
      assert.ok(summary.samples > 20, `samples ${summary.samples}`);
      const track = (await extras.readPointerTrack(mediaId))!;
      assert.equal(track.samples.length, summary.samples);
      const times = track.samples.map((sample) => sample.timeUs);
      assert.deepEqual(
        times,
        [...times].sort((a, b) => a - b),
      );
      // The 0.5 s pause is not in take time: no gap as long as the pause.
      const gaps = times.slice(1).map((time, i) => time - times[i]!);
      assert.ok(
        Math.max(...gaps) < 450_000,
        `largest gap ${Math.max(...gaps)}`,
      );
      assert.ok(times.at(-1)! <= finished.media!.durationUs + 300_000);
      // The take folder holds only its record; session.json says so.
      const takes = await readdir(join(root, "recordings"));
      assert.deepEqual(await readdir(join(root, "recordings", takes[0]!)), [
        "session.json",
      ]);
      const record = JSON.parse(
        await readFile(
          join(root, "recordings", takes[0]!, "session.json"),
          "utf8",
        ),
      );
      assert.equal(record.cursor_telemetry, true);
      assert.equal(record.pointer_track, "pointer.jsonl");
      // Removing the recording removes its track.
      await extras.remove(mediaId);
      assert.equal(await extras.readPointerTrack(mediaId), null);
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);

test(
  "an interrupted take keeps its pointer track through recovery",
  { timeout: 120_000 },
  async () => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), "pointer-crash-")),
    );
    try {
      const library = new MediaLibrary(join(root, "library"));
      const extras = new RecordingExtras(join(root, "extras"));
      const crashed = await service(root, library, extras);
      const devices = await crashed.devices();
      await crashed.start({
        schema_version: "1.0",
        display_id: devices.displays[0]!.id,
        microphone_id: null,
      });
      await wait(800);
      await crashed.pause();
      await crashed.resume();
      await wait(1200);
      // The "crash": the capture dies, the app never reaches Stop; what the
      // track flushed so far is on disk (here: the sampler closes its file).
      const running = (
        (crashed as unknown as { session: unknown }).session as {
          current: { child: ChildProcess; done: Promise<void> };
        }
      ).current;
      killProcessTree(running.child);
      await running.done;
      await (
        crashed as unknown as { stopPointer(): Promise<void> }
      ).stopPointer();

      const restarted = await service(root, library, extras);
      const { takes } = await restarted.interrupted();
      assert.equal(takes.length, 1);
      const recovered = await restarted.recover(takes[0]!.id);
      assert.equal(recovered.status, "finished");
      assert.equal(recovered.message, null);
      const mediaId = recovered.media!.id;
      const summary = await extras.pointerSummary(mediaId);
      assert.equal(summary.hasPointerTrack, true);
      assert.ok(summary.samples > 10);
      assert.equal(
        (await extras.readPointerTrack(mediaId))!.samples.length,
        summary.samples,
      );
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);

test("a recording without a pointer track says so", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "pointer-none-")));
  try {
    const extras = new RecordingExtras(join(root, "extras"));
    const id = "3f0c1d2e-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
    await extras.keep(id, { durationUs: 1, markers: [], stems: null });
    assert.deepEqual(await extras.pointerSummary(id), {
      hasPointerTrack: false,
      samples: 0,
    });
    assert.equal(await extras.readPointerTrack(id), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
