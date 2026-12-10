import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  reframeFilter,
  shortSize,
  stackLayout,
  usableFraming,
} from "../../packages/domain/src/short-clips.ts";
import { probePresentationTiming } from "../../packages/media-engine/src/presentation-timing.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import {
  exportDraft,
  planExport,
  type ExportSource,
} from "../../packages/media-engine/src/render.ts";
import {
  cropWindow,
  findSubject,
  pathExpression,
  planCrop,
  prepareStackedCamera,
  subjectTuning,
  type CameraClip,
  type SubjectSample,
} from "../../packages/media-engine/src/short-camera.ts";

const camera = { width: 480, height: 270 };
const rate = { numerator: 30, denominator: 1 };

async function ffmpeg(args: string[]): Promise<Buffer> {
  return (
    await runProcess({
      executable: "ffmpeg",
      args: ["-hide_banner", "-loglevel", "error", "-nostdin", ...args],
      timeoutMs: 120_000,
      maxOutputBytes: 64 * 1024 * 1024,
    })
  ).stdout;
}

/** A dark camera picture with a bright blob whose centre x follows `blobX(T)`. */
async function cameraFile(
  directory: string,
  name: string,
  blobX: string,
): Promise<string> {
  const path = join(directory, name);
  await ffmpeg([
    "-f",
    "lavfi",
    "-i",
    `color=c=black:s=${camera.width}x${camera.height}:r=10:d=6,` +
      `geq=lum='if(lt(hypot(X-(${blobX}),Y-135),30),235,20)':cb=128:cr=128,format=yuv420p`,
    "-c:v",
    "ffv1",
    "-level",
    "3",
    path,
  ]);
  return path;
}

async function screenSource(directory: string): Promise<ExportSource> {
  const path = join(directory, "screen.mkv");
  await ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "color=c=0x284060:s=640x360:r=30:d=5,drawbox=x=0:y=0:w=64:h=36:color=red:t=fill",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000:duration=5",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
    "-color_range",
    "tv",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-c:a",
    "aac",
    "-shortest",
    path,
  ]);
  const probe = JSON.parse(
    (
      await runProcess({
        executable: "ffprobe",
        args: [
          "-v",
          "error",
          "-show_streams",
          "-show_format",
          "-of",
          "json",
          path,
        ],
      })
    ).stdout.toString(),
  ) as Record<string, unknown>;
  const video = (probe.streams as Record<string, unknown>[]).find(
    (stream) => stream.codec_type === "video",
  )!;
  return {
    sourceId: "screen",
    path,
    sha256: createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
    probe,
    timing: await probePresentationTiming("ffprobe", path, video),
  };
}

/** Clip time of the short is recording time minus the clip's start. */
const clipOf = (startSeconds: number, seconds: number): CameraClip => ({
  recordingSeconds: startSeconds,
  sourceSeconds: seconds,
  outputFrames: seconds * 30,
  speed: 1,
  firstOutputFrame: 0,
});

function centreOfCrop(plan: ReturnType<typeof planCrop>, t: number): number {
  // The path as the filter evaluates it.
  const knots = plan.knots;
  let x = knots[0]!.x;
  for (let i = 0; i + 1 < knots.length; i++) {
    const a = knots[i]!;
    const b = knots[i + 1]!;
    if (t >= a.t && t < b.t) x = a.x + ((b.x - a.x) * (t - a.t)) / (b.t - a.t);
  }
  if (t >= knots[knots.length - 1]!.t) x = knots[knots.length - 1]!.x;
  return x + plan.width / 2;
}

test("the crop follows a moving blob within the dead zone and speed limit", async () => {
  const directory = await mkdtemp(join(tmpdir(), "short-camera-"));
  try {
    // The blob crosses the picture at 70 px/s, centred at 100 + 70 T.
    const path = await cameraFile(directory, "walk.mkv", "100+70*T");
    const samples = await findSubject({
      ffmpeg: "ffmpeg",
      camera: { path, ...camera, offsetUs: 0 },
      clips: [clipOf(0.5, 3)],
      frameRate: rate,
    });
    assert.ok(samples.length >= 11, `samples ${samples.length}`);
    for (const sample of samples) {
      assert.notEqual(sample.x, null, `no sighting at ${sample.t}`);
      const expected = (100 + 70 * (0.5 + sample.t)) / camera.width;
      assert.ok(
        Math.abs(sample.x! - expected) < 0.04,
        `sighting ${sample.x} vs ${expected} at ${sample.t}`,
      );
    }
    const plan = planCrop(samples, camera);
    assert.deepEqual(
      [plan.width, plan.height],
      [cropWindow(camera).width, cropWindow(camera).height],
    );
    assert.equal(plan.coverage, 1);
    // Dead zone, plus the lag of the steadying median at the end of the clip
    // (about two samples of the blob's travel at 70 px/s).
    const tolerance = subjectTuning.deadZone * camera.width + 40;
    for (const sample of samples) {
      const blob = 100 + 70 * (0.5 + sample.t);
      const centre = centreOfCrop(plan, sample.t);
      assert.ok(
        Math.abs(blob - centre) <= tolerance,
        `blob ${blob} crop centre ${centre} at ${sample.t}`,
      );
      // The window always stays inside the camera picture.
      const x = centre - plan.width / 2;
      assert.ok(x >= 0 && x + plan.width <= camera.width);
    }
    // And it really moved with the blob.
    assert.ok(
      centreOfCrop(plan, samples.at(-1)!.t) - centreOfCrop(plan, 0) > 100,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a speaker who sways inside the dead zone leaves the crop still", async () => {
  const directory = await mkdtemp(join(tmpdir(), "short-camera-"));
  try {
    const path = await cameraFile(
      directory,
      "sway.mkv",
      "240+22*sin(6.2832*T)",
    );
    const samples = await findSubject({
      ffmpeg: "ffmpeg",
      camera: { path, ...camera, offsetUs: 0 },
      clips: [clipOf(0, 4)],
      frameRate: rate,
    });
    const plan = planCrop(samples, camera);
    const xs = new Set(plan.knots.map((knot) => knot.x));
    assert.ok(xs.size <= 2, `crop positions ${[...xs].join(",")}`);
    const spread = Math.max(...xs) - Math.min(...xs);
    assert.ok(spread <= 4, `spread ${spread}`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("single-sample jumps and gaps do not move the crop", () => {
  const steady: SubjectSample[] = Array.from({ length: 24 }, (_, i) => ({
    t: i / 4,
    x: i === 8 ? 0.9 : i >= 12 && i < 16 ? null : 0.5,
    y: 0.5,
  }));
  const plan = planCrop(steady, camera);
  assert.equal(new Set(plan.knots.map((knot) => knot.x)).size, 1);
  assert.ok(plan.coverage < 1);
  // Nothing found at all: centred.
  const none = planCrop(
    steady.map((s) => ({ ...s, x: null, y: null })),
    camera,
  );
  assert.equal(none.coverage, 0);
  assert.equal(none.knots[0]!.x, Math.round((camera.width - none.width) / 2));
});

test("the path expression is piecewise linear through its knots", () => {
  assert.equal(pathExpression([], "x", 7), "7");
  assert.equal(pathExpression([{ t: 0, x: 5, y: 0 }], "x"), "5");
  const expression = pathExpression(
    [
      { t: 1, x: 10, y: 0 },
      { t: 3, x: 30, y: 0 },
    ],
    "x",
  );
  // Evaluate it the way FFmpeg would.
  const at = (t: number) =>
    Function(
      "t",
      "lt",
      "gte",
      `return ${expression};`,
    )(
      t,
      (a: number, b: number) => (a < b ? 1 : 0),
      (a: number, b: number) => (a >= b ? 1 : 0),
    ) as number;
  assert.equal(at(0), 10);
  assert.equal(at(2), 20);
  assert.equal(at(3), 30);
  assert.equal(at(9), 30);
});

test("stack is only used for a vertical short with a camera; otherwise framing is unchanged", () => {
  assert.equal(usableFraming("stack", "vertical", true), "stack");
  assert.equal(usableFraming("stack", "vertical", false), "fit");
  assert.equal(usableFraming("stack", "square", true), "fit");
  assert.equal(usableFraming("fit", "vertical", true), "fit");
  assert.equal(usableFraming("fill", "vertical", false), "fill");
  // Without a camera the stacked request produces exactly today's fit filter.
  assert.equal(
    reframeFilter("vertical", usableFraming("stack", "vertical", false), 0.5),
    reframeFilter("vertical", "fit", 0.5),
  );
  assert.equal(
    reframeFilter("square", "stack", 0.5),
    reframeFilter("square", "fit", 0.5),
  );
  assert.notEqual(
    reframeFilter("vertical", "stack", 0.5),
    reframeFilter("vertical", "fit", 0.5),
  );
});

/** RGB frame `index` of a video, as raw bytes. */
async function rgbFrame(
  path: string,
  index: number,
  width: number,
  height: number,
) {
  const raw = await ffmpeg([
    "-i",
    path,
    "-vf",
    `select=eq(n\\,${index})`,
    "-fps_mode",
    "passthrough",
    "-frames:v",
    "1",
    "-pix_fmt",
    "rgb24",
    "-f",
    "rawvideo",
    "pipe:1",
  ]);
  assert.equal(raw.length, width * height * 3);
  return raw;
}

test("a stacked 1080x1920 short has the screen above and the following camera below", async () => {
  const directory = await mkdtemp(join(tmpdir(), "short-camera-"));
  try {
    const path = await cameraFile(directory, "walk.mkv", "100+70*T");
    const screen = await screenSource(directory);
    // Screen frames 15..105 (0.5 s to 3.5 s): camera time equals screen time.
    const plan = planExport(
      [
        {
          sourceId: screen.sourceId,
          sourceStartUs: 500_000,
          sourceEndUs: 3_500_000,
        },
      ],
      [screen],
    );
    const first = plan.clips[0]!;
    const clips: CameraClip[] = [
      {
        recordingSeconds: first.firstFrame / 30,
        sourceSeconds: first.frameCount / 30,
        outputFrames: first.outputFrames,
        speed: first.speed,
        firstOutputFrame: 0,
      },
    ];
    const prepared = await prepareStackedCamera({
      ffmpeg: "ffmpeg",
      directory,
      camera: { path, ...camera, offsetUs: 0 },
      clips,
      frameRate: rate,
      frameCount: plan.frameCount,
    });
    assert.equal(prepared.frameCount, plan.frameCount);
    const { width, height } = shortSize("vertical");
    const output = join(directory, "stack.mp4");
    await exportDraft({
      plan,
      profile: "smaller_mp4",
      outputPath: output,
      replace: true,
      compose: {
        filter: "",
        after: reframeFilter("vertical", "stack", 0.5),
        panel: {
          path: prepared.path,
          x: stackLayout.camera.x,
          y: stackLayout.camera.y,
        },
        width,
        height,
        pixelFormat: "yuv420p",
        color: {
          range: "tv",
          space: "bt709",
          primaries: "bt709",
          transfer: "bt709",
        },
      },
    });
    const probe = JSON.parse(
      (
        await runProcess({
          executable: "ffprobe",
          args: [
            "-v",
            "error",
            "-count_packets",
            "-select_streams",
            "v:0",
            "-show_streams",
            "-of",
            "json",
            output,
          ],
        })
      ).stdout.toString(),
    ) as { streams: Record<string, unknown>[] };
    const stream = probe.streams[0]!;
    assert.equal(stream.width, 1080);
    assert.equal(stream.height, 1920);
    assert.equal(Number(stream.nb_read_packets), plan.frameCount);

    // The screen's red corner box lands in the top panel, the screen is
    // centred there, and the camera panel's bright blob is found where the
    // plan put the crop (and near the middle once the crop has caught up).
    const brightBlobX = (frame: Buffer): number | null => {
      let count = 0;
      let sum = 0;
      for (let y = stackLayout.camera.y; y < height; y++)
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 3;
          if (frame[i]! > 200 && frame[i + 1]! > 200 && frame[i + 2]! > 200) {
            count++;
            sum += x;
          }
        }
      return count > 2000 ? sum / count : null;
    };
    for (const index of [0, 45, 89]) {
      const frame = await rgbFrame(output, index, width, height);
      const at = (x: number, y: number) => {
        const i = (y * width + x) * 3;
        return [frame[i]!, frame[i + 1]!, frame[i + 2]!];
      };
      // Screen scaled to 1080x608, centred in the 1152-high top panel
      // (top edge 272): its red box is the corner at (0..108, 272..333).
      const red = at(40, 300);
      assert.ok(red[0]! > 180 && red[1]! < 80 && red[2]! < 80, `red ${red}`);
      // Above the screen is the dark blurred fill, not the screen's blue.
      const above = at(540, 100);
      assert.ok(above[0]! < 60 && above[2]! < 100, `above ${above}`);
      const middle = at(540, 700);
      assert.ok(
        Math.abs(middle[2]! - 0x60) < 30 && Math.abs(middle[0]! - 0x28) < 30,
        `screen ${middle}`,
      );
      // The camera panel is below: the blob is there, not in the top panel.
      const blob = brightBlobX(frame);
      assert.notEqual(blob, null, `no blob in the camera panel at ${index}`);
      const t = index / 30;
      const worldX = 100 + 70 * (0.5 + t);
      const cropX =
        centreOfCrop(planOf(prepared.plan), t) - prepared.plan.width / 2;
      const expected = ((worldX - cropX) / prepared.plan.width) * width;
      assert.ok(
        Math.abs(blob! - expected) < 40,
        `blob at ${blob}, planned ${expected}, frame ${index}`,
      );
      if (index === 45) {
        // Mid-clip the crop has the speaker near the middle.
        assert.ok(Math.abs(blob! - width / 2) < 0.16 * width, `blob ${blob}`);
      }
      for (let y = 0; y < stackLayout.screen.height; y += 8)
        for (let x = 0; x < width; x += 8) {
          const i = (y * width + x) * 3;
          assert.ok(
            !(frame[i]! > 200 && frame[i + 1]! > 200 && frame[i + 2]! > 200),
            "the blob appears in the screen panel",
          );
        }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

function planOf(plan: ReturnType<typeof planCrop>) {
  return plan;
}
