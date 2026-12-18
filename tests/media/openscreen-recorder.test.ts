import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertOpenscreenSourcesView,
  assertOpenscreenStartRequest,
  assertOpenscreenView,
} from "../../packages/domain/src/openscreen.ts";
import {
  OpenscreenError,
  OpenscreenRecorder,
  parseOpenscreenLine,
  type OpenscreenFinishedRecording,
} from "../../packages/recorder/src/openscreen.ts";
import { openscreenRecordingImporter } from "../../apps/desktop/src/openscreen-import.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";

const fake = fileURLToPath(new URL("./fake-openscreen.mjs", import.meta.url));
const mediaId = "3b241101-e2bb-4255-8caf-4136c566a962";
let scratch = "";
let sample = "";

async function tool(
  executable: string,
  args: string[],
  timeoutMs = 120_000,
): Promise<string> {
  return (await runProcess({ executable, args, timeoutMs })).stdout.toString();
}

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), "openscreen-test-"));
  sample = join(scratch, "sample.mp4");
  await tool("ffmpeg", [
    "-hide_banner",
    "-loglevel",
    "error",
    "-nostdin",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=320x240:rate=30:duration=2",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000:duration=2",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    "-shortest",
    sample,
  ]);
});
after(async () => {
  await rm(scratch, { recursive: true, force: true });
});

interface Rig {
  recorder: OpenscreenRecorder;
  finished: OpenscreenFinishedRecording[];
  out: string;
  work: string;
}

async function rig(
  mode = "ok",
  extra: Partial<ConstructorParameters<typeof OpenscreenRecorder>[0]> = {},
): Promise<Rig> {
  const dir = await mkdtemp(join(scratch, "rig-"));
  const out = join(dir, "recordings");
  const work = join(dir, "work");
  await mkdir(out);
  process.env.FAKE_OPENSCREEN_MODE = mode;
  process.env.FAKE_OPENSCREEN_VIDEO = sample;
  process.env.FAKE_OPENSCREEN_OUT = out;
  const finished: OpenscreenFinishedRecording[] = [];
  const recorder = new OpenscreenRecorder({
    executable: process.execPath,
    prefixArgs: [fake],
    workRoot: work,
    stopWaitMs: 3000,
    startTimeoutMs: 5000,
    importRecording: async (item) => {
      finished.push(item);
      return { media_id: mediaId, name: "recording-1.mp4", duration_us: 2e6 };
    },
    ...extra,
  });
  return { recorder, finished, out, work };
}

test("only JSON objects with an event field are events", () => {
  assert.equal(parseOpenscreenLine("loader noise"), null);
  assert.equal(parseOpenscreenLine("[1,2]"), null);
  assert.equal(parseOpenscreenLine('{"no":"event"}'), null);
  assert.deepEqual(parseOpenscreenLine('  {"event":"started"} '), {
    event: "started",
  });
});

test("sources are parsed, cleaned and carry no device ids or cameras", async () => {
  const { recorder } = await rig();
  const sources = await recorder.sources();
  assertOpenscreenSourcesView(sources);
  assert.deepEqual(sources, {
    displays: [{ index: 0, id: "screen:0:0", name: "Screen 1" }],
    windows: [{ id: "window:1:0", name: "Editor" }],
    microphones: [{ label: "Desk mic" }],
  });
});

test("a failed sources listing gives a plain message", async () => {
  const { recorder } = await rig("sources-fail");
  await assert.rejects(
    recorder.sources(),
    (error: Error) =>
      error instanceof OpenscreenError &&
      error.message ===
        "OpenScreen could not list its sources: no display found",
  );
});

test("a missing executable is reported plainly", async () => {
  const recorder = new OpenscreenRecorder({
    executable: join(scratch, "nope", "Openscreen.exe"),
    workRoot: join(scratch, "w"),
    importRecording: async () => assert.fail("not called"),
  });
  const view = await recorder.status();
  assertOpenscreenView(view);
  assert.equal(view.state, "missing");
  assert.equal(view.installed, false);
  await assert.rejects(
    recorder.sources(),
    new OpenscreenError("OpenScreen is not installed"),
  );
  await assert.rejects(
    recorder.start({ schema_version: "1.0", display: 0 }),
    new OpenscreenError("OpenScreen is not installed"),
  );
});

test("start and stop through stdin import the finished take", async () => {
  const { recorder, finished, out, work } = await rig();
  const started = await recorder.start({
    schema_version: "1.0",
    display: 0,
    system_audio: true,
    mic_device: "Desk",
  });
  assertOpenscreenView(started);
  assert.equal(started.state, "recording");
  await assert.rejects(
    recorder.start({ schema_version: "1.0", display: 0 }),
    /already running/u,
  );
  const stopped = await recorder.stop();
  assertOpenscreenView(stopped);
  assert.equal(stopped.state, "ready");
  assert.equal(stopped.imported?.media_id, mediaId);
  assert.equal(finished.length, 1);
  assert.equal(finished[0]!.path, join(out, "recording-1.mp4"));
  assert.equal(
    finished[0]!.cursorPath,
    `${join(out, "recording-1.mp4")}.cursor.json`,
  );
  assert.equal(finished[0]!.durationMs, 2000);
  // The project file is in Urushi's folder; the arguments are exactly ours.
  const files = (await readdir(work)).filter((f) => f.endsWith(".args.json"));
  assert.equal(files.length, 1);
  const args = JSON.parse(
    await readFile(join(work, files[0]!), "utf8"),
  ) as string[];
  assert.deepEqual(args.slice(0, 6), [
    "--display",
    "0",
    "--mic-device",
    "Desk",
    "--system-audio",
    "--project",
  ]);
  assert.ok(args.includes("--json"));
  assert.ok(!args.includes("--camera") && !args.includes("--camera-device"));
  // The original take is untouched.
  assert.ok((await stat(join(out, "recording-1.mp4"))).size > 0);
});

test("a process that ignores stop is terminated with a plain message", async () => {
  const { recorder } = await rig("ignore-stop", { stopWaitMs: 300 });
  await recorder.start({ schema_version: "1.0", window: "Editor" });
  await assert.rejects(
    recorder.stop(),
    (error: Error) =>
      error instanceof OpenscreenError &&
      /could not finish the recording/u.test(error.message),
  );
  const view = await recorder.status();
  assert.equal(view.state, "ready");
  assert.match(view.message ?? "", /could not finish/u);
});

test("a start error and a failed finish give plain messages", async () => {
  const bad = await rig("start-error");
  await assert.rejects(
    bad.recorder.start({ schema_version: "1.0", display: 0 }),
    new OpenscreenError(
      "OpenScreen could not start recording: screen capture permission denied",
    ),
  );
  assert.equal((await bad.recorder.status()).state, "ready");
  const failing = await rig("fail-done");
  await failing.recorder.start({ schema_version: "1.0", display: 0 });
  await assert.rejects(
    failing.recorder.stop(),
    /could not finish the recording/u,
  );
  assert.equal(failing.finished.length, 0);
});

test("requests: exactly one target, no camera, no extra fields", () => {
  assertOpenscreenStartRequest({ schema_version: "1.0", display: 1 });
  assertOpenscreenStartRequest({ schema_version: "1.0", window: "Editor" });
  for (const wrong of [
    { schema_version: "1.0" },
    { schema_version: "1.0", display: 0, window: "x" },
    { schema_version: "1.0", display: 0, camera: true },
    { schema_version: "1.0", display: 0, camera_device: "c" },
    { schema_version: "1.0", display: 0, project: "C:/x" },
    { schema_version: "1.0", display: 99 },
    { schema_version: "1.0", window: "a\u0000b" },
  ])
    assert.throws(() => assertOpenscreenStartRequest(wrong));
});

test("the importer copies in through the library and leaves the take alone", async () => {
  const calls: string[] = [];
  const importer = openscreenRecordingImporter({
    library: {
      importFile: async (file: string) => {
        calls.push(file);
        return {
          id: mediaId,
          name: "recording-1.mp4",
          durationUs: 2_000_000,
        } as never;
      },
    },
    retryDelaysMs: [],
  });
  const file = join(scratch, "recording-9.mp4");
  await writeFile(file, "x");
  assert.deepEqual(
    await importer({ path: file, cursorPath: null, durationMs: 1 }),
    { media_id: mediaId, name: "recording-1.mp4", duration_us: 2_000_000 },
  );
  assert.deepEqual(calls, [file]);
  await assert.rejects(
    importer({ path: "relative.mp4", cursorPath: null, durationMs: 1 }),
    /not a video/u,
  );
});

const realExe = process.env.OPENSCREEN_EXE;
test(
  "real OpenScreen: 15 s of display 0 with system audio only",
  { skip: realExe ? false : "set OPENSCREEN_EXE to run", timeout: 180_000 },
  async () => {
    const work = await mkdtemp(join(tmpdir(), "openscreen-real-"));
    let take: OpenscreenFinishedRecording | null = null;
    const recorder = new OpenscreenRecorder({
      executable: realExe!,
      workRoot: work,
      importRecording: async (item) => {
        take = item;
        return { media_id: mediaId, name: "real.mp4", duration_us: 0 };
      },
    });
    try {
      const sources = await recorder.sources();
      assert.ok(sources.displays.length > 0, "a display is listed");
      await recorder.start({
        schema_version: "1.0",
        display: 0,
        system_audio: true,
      });
      await new Promise((resolve) => setTimeout(resolve, 15_000));
      await recorder.stop();
      const finished = take as OpenscreenFinishedRecording | null;
      assert.ok(finished, "OpenScreen reported a take");
      const probe = JSON.parse(
        await tool("ffprobe", [
          "-v",
          "error",
          "-count_frames",
          "-show_streams",
          "-show_format",
          "-of",
          "json",
          finished.path,
        ]),
      ) as {
        streams: Record<string, string>[];
        format: { duration: string };
      };
      const video = probe.streams.find((s) => s.codec_type === "video")!;
      const audio = probe.streams.find((s) => s.codec_type === "audio");
      assert.ok(audio, "an audio stream exists");
      const [num, den] = video.avg_frame_rate!.split("/").map(Number);
      const fps = num! / den!;
      const duration = Number(video.duration);
      const frames = Number(video.nb_read_frames);
      const audioDuration = Number(audio.duration);
      console.log(
        `real take: ${video.codec_name} ${video.width}x${video.height} ${fps.toFixed(2)} fps, ` +
          `${frames} frames in ${duration.toFixed(3)} s (expected ${(duration * fps).toFixed(1)}), ` +
          `audio ${audio.codec_name} ${audio.sample_rate} Hz ${audioDuration.toFixed(3)} s, ` +
          `offset ${((audioDuration - duration) * 1000).toFixed(1)} ms, wall ${finished.durationMs} ms`,
      );
      assert.ok(duration >= 14 && duration <= 20, "about 15 s");
      assert.ok(Math.abs(frames - duration * fps) <= duration * fps * 0.02);
      assert.ok(Math.abs(audioDuration - duration) <= 0.1);
      // A full decode of both streams must be clean.
      const decode = await runProcess({
        executable: "ffmpeg",
        args: [
          "-v",
          "error",
          "-nostdin",
          "-i",
          finished.path,
          "-f",
          "null",
          "-",
        ],
        timeoutMs: 120_000,
      });
      assert.equal(decode.stderr.toString().trim(), "");
      // Clean up exactly what this run produced.
      await rm(finished.path, { force: true });
      await rm(finished.path.replace(/\.mp4$/u, ".session.json"), {
        force: true,
      });
      if (finished.cursorPath) await rm(finished.cursorPath, { force: true });
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  },
);
