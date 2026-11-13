import assert from "node:assert/strict";
import test from "node:test";
import {
  cameraPreviewArguments,
  splitJpegStream,
  testPatternCamera,
} from "../../packages/recorder/src/capture.ts";
import {
  assertCameraPreviewRequest,
  assertCameraPreviewView,
} from "../../packages/domain/src/recording-view.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";

const jpeg = (fill: number): Buffer =>
  Buffer.from([0xff, 0xd8, fill, fill, 0x00, 0xff, 0xd9]);

test("a stream of pictures is split into whole JPEGs, keeping a partial one", () => {
  const stream = Buffer.concat([
    jpeg(1),
    jpeg(2),
    Buffer.from([0xff, 0xd8, 3]),
  ]);
  const { frames, rest } = splitJpegStream(stream);
  assert.equal(frames.length, 2);
  assert.deepEqual([...frames[1]!], [...jpeg(2)]);
  assert.deepEqual([...rest], [0xff, 0xd8, 3]);
  const next = splitJpegStream(
    Buffer.concat([rest, Buffer.from([0xff, 0xd9])]),
  );
  assert.equal(next.frames.length, 1);
  assert.equal(next.rest.length, 0);
  assert.deepEqual(splitJpegStream(Buffer.from([1, 2, 3])).frames, []);
});

test("the preview reads the same camera as a take, small and without sound", () => {
  const dshow = cameraPreviewArguments({
    id: "c",
    label: "Integrated Camera",
    format: "dshow",
    device: "Integrated Camera",
  });
  assert.ok(dshow.includes("video=Integrated Camera"));
  assert.ok(dshow.includes("-an"));
  assert.equal(dshow.at(-1), "pipe:1");
  assert.ok(dshow.join(" ").includes("scale=480:-2"));
  const v4l2 = cameraPreviewArguments({
    id: "c",
    label: "Cam",
    format: "v4l2",
    device: "/dev/video0",
  });
  assert.ok(v4l2.includes("/dev/video0"));
});

test("preview requests and views are checked", () => {
  assertCameraPreviewRequest({ schema_version: "1.0", camera_id: "cam-1" });
  assertCameraPreviewRequest({ schema_version: "1.0", camera_id: null });
  assert.throws(() =>
    assertCameraPreviewRequest({ schema_version: "1.0", camera_id: "../x" }),
  );
  assertCameraPreviewView({
    status: "live",
    jpeg_base64: "/9j/",
    message: null,
  });
  assert.throws(() =>
    assertCameraPreviewView({ status: "on", jpeg_base64: null, message: null }),
  );
  assert.throws(() =>
    assertCameraPreviewView({
      status: "live",
      jpeg_base64: "not base64!",
      message: null,
    }),
  );
});

test("FFmpeg turns the test camera into a stream of small JPEG pictures", async () => {
  const args = cameraPreviewArguments(testPatternCamera);
  // Two seconds are enough for several pictures.
  args.splice(args.indexOf("-an"), 0, "-t", "2");
  const output = await runProcess({
    executable: "ffmpeg",
    args,
    maxOutputBytes: 8 * 1024 * 1024,
  });
  const { frames } = splitJpegStream(Buffer.from(output.stdout));
  assert.ok(frames.length >= 4, `pictures: ${frames.length}`);
  assert.ok(frames.every((frame) => frame.length < 128 * 1024));
});
