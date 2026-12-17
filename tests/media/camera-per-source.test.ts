import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  cameraAt,
  nextCameraAfter,
  plannedWithCameras,
  stackedCameraSource,
  type CameraOfSource,
} from "../../packages/domain/src/camera-sources.ts";
import {
  assertCameraView,
  idleCameraView,
} from "../../packages/domain/src/camera-view.ts";
import {
  layoutIntervals,
  type LayoutClip,
} from "../../packages/domain/src/layouts.ts";
import { renderCameraTrack } from "../../packages/media-engine/src/camera-layer.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";

const canvas = { width: 320, height: 180 };
const frameRate = { numerator: 10, denominator: 1 };

async function ffmpeg(args: string[]): Promise<Buffer> {
  return (
    await runProcess({
      executable: "ffmpeg",
      args: ["-hide_banner", "-loglevel", "error", "-nostdin", ...args],
      timeoutMs: 120_000,
      maxOutputBytes: 256 * 1024 * 1024,
    })
  ).stdout;
}

async function centre(path: string, index: number) {
  const frame = await ffmpeg([
    "-i",
    path,
    "-vf",
    `select=eq(n\\,${index})`,
    "-vsync",
    "0",
    "-frames:v",
    "1",
    "-pix_fmt",
    "rgba",
    "-f",
    "rawvideo",
    "pipe:1",
  ]);
  const offset = (90 * canvas.width + 160) * 4;
  return [...frame.subarray(offset, offset + 4)];
}

const cameras: CameraOfSource[] = [
  { sourceId: "source-a", offsetUs: 0, width: 640, height: 360 },
  { sourceId: "source-b", offsetUs: 1_000_000, width: 640, height: 360 },
];
const clips = [
  {
    sourceId: "source-a",
    timelineStartUs: 0,
    timelineEndUs: 2_000_000,
    sourceStartUs: 0,
    sourceEndUs: 2_000_000,
  },
  {
    sourceId: "source-b",
    timelineStartUs: 2_000_000,
    timelineEndUs: 4_000_000,
    sourceStartUs: 1_000_000,
    sourceEndUs: 3_000_000,
  },
  {
    sourceId: "source-c",
    timelineStartUs: 4_000_000,
    timelineEndUs: 6_000_000,
    sourceStartUs: 0,
    sourceEndUs: 2_000_000,
    speed: 2,
  },
];

test("the preview picks the camera of the clip under the playhead, with its own offset", () => {
  const a = cameraAt(clips, cameras, 500_000)!;
  assert.equal(a.camera.sourceId, "source-a");
  assert.equal(a.targetSeconds, 0.5);
  // Source B's clip starts at recording 1 s; its camera runs 1 s ahead.
  const b = cameraAt(clips, cameras, 2_500_000)!;
  assert.equal(b.camera.sourceId, "source-b");
  assert.equal(b.targetSeconds, 2.5);
  // The join itself already belongs to the next clip.
  assert.equal(
    cameraAt(clips, cameras, 2_000_000)!.camera.sourceId,
    "source-b",
  );
  // A recording without a camera, or no clip at all, shows no camera.
  assert.equal(cameraAt(clips, cameras, 4_500_000), null);
  assert.equal(cameraAt(clips, cameras, 9_000_000), null);
});

test("the next recording's camera is found ahead of a join, skipping stretches without one", () => {
  assert.equal(
    nextCameraAfter(clips, cameras, 1_000_000)!.camera.sourceId,
    "source-b",
  );
  assert.equal(nextCameraAfter(clips, cameras, 1_000_000)!.targetSeconds, 2);
  assert.equal(nextCameraAfter(clips, cameras, 3_000_000), null);
});

test("planned camera arrangements stay only where the recording has a camera", () => {
  const summary = clips.map((clip) => ({
    source_id: clip.sourceId,
    timeline_start_us: clip.timelineStartUs,
    timeline_end_us: clip.timelineEndUs,
  }));
  const kept = plannedWithCameras(
    [
      { at_us: 0, kind: "camera" as const },
      { at_us: 2_500_000, kind: "pip" as const },
      { at_us: 4_500_000, kind: "pip" as const },
      { at_us: 4_800_000, kind: "screen" as const },
    ],
    summary,
    new Set(["source-a", "source-b"]),
  );
  assert.deepEqual(
    kept.map((item) => item.at_us),
    [0, 2_500_000, 4_800_000],
  );
});

test("a stacked short uses the camera of the one recording it is cut from", () => {
  assert.equal(
    stackedCameraSource([{ sourceId: "source-b" }, { sourceId: "source-b" }]),
    "source-b",
  );
  assert.equal(
    stackedCameraSource([{ sourceId: "source-a" }, { sourceId: "source-b" }]),
    null,
  );
  assert.equal(stackedCameraSource([]), null);
});

test("the camera view carries every recording's camera and is checked", () => {
  const idle = idleCameraView("project-1");
  assertCameraView(idle);
  assertCameraView({
    ...idle,
    cameras: [{ source_id: "source-b", offset_us: 5, width: 640, height: 360 }],
  });
  assert.throws(() =>
    assertCameraView({
      ...idle,
      cameras: [{ source_id: "../x", offset_us: 0, width: 1, height: 1 }],
    }),
  );
  assert.throws(() => {
    const rest: Record<string, unknown> = { ...idle };
    delete rest.cameras;
    assertCameraView(rest);
  });
});

test("an export draws each recording's own camera and none where it has none", async () => {
  const folder = await mkdtemp(join(tmpdir(), "camera-per-source-"));
  try {
    const red = join(folder, "a.mkv");
    const second = join(folder, "b.mkv");
    await ffmpeg([
      "-f",
      "lavfi",
      "-i",
      "color=c=0xff0000:s=640x360:r=25:d=8",
      "-c:v",
      "ffv1",
      red,
    ]);
    // Green for the first 2 s, then blue.
    await ffmpeg([
      "-f",
      "lavfi",
      "-i",
      "color=c=0x00ff00:s=640x360:r=25:d=2",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x0000ff:s=640x360:r=25:d=6",
      "-filter_complex",
      "[0:v][1:v]concat=n=2:v=1:a=0[v]",
      "-map",
      "[v]",
      "-c:v",
      "ffv1",
      second,
    ]);
    const layoutClips: LayoutClip[] = clips.map((clip) => ({
      ...clip,
      sourceEndUs: clip.sourceEndUs,
    }));
    const intervals = layoutIntervals(
      [
        {
          layout_id: "layout-1",
          source_id: "source-a",
          source_us: 0,
          kind: "camera",
          move_us: 0,
        },
      ],
      layoutClips,
    );
    const plan = [
      { sourceId: "source-a", firstFrame: 0, outputFrames: 20, speed: 1 },
      // Recording time 1 s; the camera is 1 s ahead, so it shows 2 s: blue.
      { sourceId: "source-b", firstFrame: 25, outputFrames: 20, speed: 1 },
      { sourceId: "source-c", firstFrame: 0, outputFrames: 20, speed: 1 },
    ];
    const track = await renderCameraTrack({
      ffmpeg: "ffmpeg",
      directory: folder,
      cameras: {
        "source-a": {
          path: red,
          width: 640,
          height: 360,
          offsetUs: 0,
        },
        "source-b": {
          path: second,
          width: 640,
          height: 360,
          offsetUs: 1_000_000,
        },
      },
      canvas,
      frameRate,
      clips: plan,
      frameCount: 60,
      intervals,
    });
    assert.equal(track.segments.length, 1);
    assert.deepEqual(
      [track.segments[0]!.startFrame, track.segments[0]!.frameCount],
      [0, 60],
    );
    const path = track.segments[0]!.path;
    const near = (pixel: number[], rgb: number[]) =>
      rgb.every((value, i) => Math.abs(pixel[i]! - value) < 40);
    const a = await centre(path, 5);
    assert.ok(near(a, [255, 0, 0]) && a[3] === 255, `first: ${a}`);
    const b = await centre(path, 25);
    assert.ok(near(b, [0, 0, 255]) && b[3] === 255, `second: ${b}`);
    // The recording without a camera: nothing drawn, the screen shows alone.
    for (const index of [41, 50, 59])
      assert.equal((await centre(path, index))[3], 0, `frame ${index}`);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("a stretch made only of recordings without a camera renders nothing", async () => {
  const folder = await mkdtemp(join(tmpdir(), "camera-per-source-"));
  try {
    const intervals = layoutIntervals(
      [
        {
          layout_id: "layout-1",
          source_id: "source-c",
          source_us: 0,
          kind: "camera",
          move_us: 0,
        },
      ],
      [clips[2]!].map((clip) => ({ ...clip, timelineStartUs: 0 })),
    );
    const track = await renderCameraTrack({
      ffmpeg: "ffmpeg",
      directory: folder,
      cameras: {},
      canvas,
      frameRate,
      clips: [
        { sourceId: "source-c", firstFrame: 0, outputFrames: 20, speed: 1 },
      ],
      frameCount: 20,
      intervals,
    });
    assert.deepEqual(track.segments, []);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
