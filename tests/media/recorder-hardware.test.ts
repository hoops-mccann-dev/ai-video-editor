import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import {
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  cameraQp,
  fallbackGrab,
  hardwareEncoderArguments,
  screenFilter,
  screenQp,
  segmentArguments,
  testPatternCamera,
  testToneInput,
  type CaptureFormat,
  type HardwareEncoder,
  type ScreenGrab,
  type SegmentRequest,
} from "../../packages/recorder/src/capture.ts";
import {
  detectHardwareEncoders,
  encoderProbeArguments,
  noHardwareEncoders,
  parseEncoderList,
  type EncoderProbeRunner,
} from "../../packages/recorder/src/encoders.ts";
import { CaptureSession } from "../../packages/recorder/src/session.ts";
import { killProcessTree } from "../../packages/recorder/src/process-tree.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import { MediaLibrary } from "../../packages/media-engine/src/library.ts";
import { probePresentationTiming } from "../../packages/media-engine/src/presentation-timing.ts";
import { planExport } from "../../packages/media-engine/src/render.ts";

const display = {
  id: "d",
  label: "Display",
  x: 0,
  y: 0,
  width: 2560,
  height: 1440,
};

function request(over: Partial<SegmentRequest> = {}): SegmentRequest {
  return {
    platform: "win32",
    display,
    microphone: null,
    frameRate: 60,
    outputPath: "C:/take/segment-001.mkv",
    ...over,
  };
}

/** Whether `args` contains `sequence` as consecutive arguments. */
function has(args: string[], ...sequence: string[]): boolean {
  for (let i = 0; i + sequence.length <= args.length; i++)
    if (sequence.every((item, j) => args[i + j] === item)) return true;
  return false;
}

const amf: CaptureFormat = { quality: "high_quality", encoder: "h264_amf" };

test("the small preset: constant quantiser, closed one-second GOPs, BT.709 4:2:0 in Matroska", () => {
  const args = segmentArguments(request({ format: amf }));
  // Encoder, quantiser (QP 16) and GOP of one second at 60 fps.
  assert.ok(
    has(
      args,
      "-c:v",
      "h264_amf",
      "-rc",
      "cqp",
      "-qp_i",
      "16",
      "-qp_p",
      "16",
      "-qp_b",
      "16",
      "-bf",
      "0",
      "-g",
      "60",
    ),
  );
  // The picture is converted in software with the BT.709 limited matrix, then
  // tagged: AMF's own RGB input was measured to use the full-range matrix.
  const filter = args[args.indexOf("-vf") + 1]!;
  assert.equal(
    filter,
    "format=bgra,setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=gbr:range=pc," +
      "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int," +
      "setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv,format=nv12",
  );
  assert.ok(has(args, "-pix_fmt", "nv12"));
  assert.ok(
    has(
      args,
      "-color_range",
      "tv",
      "-colorspace",
      "bt709",
      "-color_primaries",
      "bt709",
      "-color_trc",
      "bt709",
    ),
  );
  assert.ok(has(args, "-f", "matroska", "C:/take/segment-001.mkv"));
  // Nothing lossless or software is left in the take's arguments.
  for (const forbidden of ["ffv1", "libx264", "libx265", "-slicecrc"])
    assert.ok(!args.includes(forbidden), forbidden);
  // Still a constant frame rate at the chosen rate.
  assert.ok(has(args, "-fps_mode", "cfr", "-r", "60"));
  // 30 fps halves the GOP's frame count, not its length in seconds.
  assert.ok(
    has(segmentArguments(request({ format: amf, frameRate: 30 })), "-g", "30"),
  );
  // The default (no format) is exactly what it was: lossless FFV1.
  const lossless = segmentArguments(request());
  assert.ok(has(lossless, "-c:v", "ffv1", "-level", "3", "-g", "1"));
  assert.ok(has(lossless, "-pix_fmt", "bgra", "-color_range", "pc"));
  assert.equal(
    lossless[lossless.indexOf("-vf") + 1],
    "setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=gbr:range=pc",
  );
});

test("each hardware encoder gets its own constant-quality options", () => {
  const options = (encoder: HardwareEncoder, qp: number) =>
    hardwareEncoderArguments(encoder, qp, 30);
  assert.deepEqual(options("h264_amf", 16), [
    "-c:v",
    "h264_amf",
    "-rc",
    "cqp",
    "-qp_i",
    "16",
    "-qp_p",
    "16",
    "-qp_b",
    "16",
    "-bf",
    "0",
    "-g",
    "30",
    "-profile:v",
    "high",
  ]);
  // HEVC has no B-frame or profile options here and a finer quantiser step.
  assert.deepEqual(options("hevc_amf", 18), [
    "-c:v",
    "hevc_amf",
    "-rc",
    "cqp",
    "-qp_i",
    "18",
    "-qp_p",
    "18",
    "-g",
    "30",
  ]);
  assert.deepEqual(options("h264_nvenc", 16), [
    "-c:v",
    "h264_nvenc",
    "-preset",
    "p5",
    "-tune",
    "hq",
    "-rc",
    "constqp",
    "-qp",
    "16",
    "-bf",
    "0",
    "-g",
    "30",
    "-forced-idr",
    "1",
    "-profile:v",
    "high",
  ]);
  assert.deepEqual(options("hevc_nvenc", 18), [
    "-c:v",
    "hevc_nvenc",
    "-preset",
    "p5",
    "-tune",
    "hq",
    "-rc",
    "constqp",
    "-qp",
    "18",
    "-bf",
    "0",
    "-g",
    "30",
    "-forced-idr",
    "1",
  ]);
  assert.deepEqual(options("h264_qsv", 16), [
    "-c:v",
    "h264_qsv",
    "-preset",
    "medium",
    "-global_quality",
    "16",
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
  assert.deepEqual(options("hevc_qsv", 18), [
    "-c:v",
    "hevc_qsv",
    "-preset",
    "medium",
    "-global_quality",
    "18",
    "-look_ahead",
    "0",
    "-bf",
    "0",
    "-g",
    "30",
    "-idr_interval",
    "0",
  ]);
  // The quantisers are the owner's measured ones: HEVC two steps higher, the
  // camera two coarser than the screen.
  assert.deepEqual(screenQp, { h264: 16, hevc: 18 });
  assert.deepEqual(cameraQp, { h264: 18, hevc: 20 });
  const hevc = segmentArguments(
    request({ format: { quality: "high_quality", encoder: "hevc_amf" } }),
  );
  assert.ok(has(hevc, "-c:v", "hevc_amf", "-rc", "cqp", "-qp_i", "18"));
});

test("the camera uses the same hardware encoder at its own quantiser and sound stays PCM", () => {
  const args = segmentArguments(
    request({
      format: amf,
      microphone: testToneInput,
      camera: testPatternCamera,
      cameraOutputPath: "C:/take/camera-001.mkv",
    }),
  );
  const camera = args.slice(args.indexOf("2:v:0") - 1);
  assert.ok(has(camera, "-map", "2:v:0", "-an"));
  assert.ok(has(camera, "-vf", "format=nv12"));
  assert.ok(
    has(camera, "-c:v", "h264_amf", "-rc", "cqp", "-qp_i", "18", "-qp_p", "18"),
  );
  assert.ok(has(camera, "-f", "matroska", "C:/take/camera-001.mkv"));
  assert.ok(!camera.includes("ffv1"));
  assert.ok(has(args, "-c:a", "pcm_s16le", "-ar", "48000"));
  // Without the preset the camera is the lossless 4:2:2 file it was.
  const lossless = segmentArguments(
    request({
      microphone: testToneInput,
      camera: testPatternCamera,
      cameraOutputPath: "C:/take/camera-001.mkv",
    }),
  );
  assert.ok(lossless.includes("ffv1") && has(lossless, "-pix_fmt", "yuv422p"));
});

test("Desktop Duplication reads a whole output or a part of it and hands BGRA on", () => {
  const whole: ScreenGrab = {
    method: "ddagrab",
    outputIndex: 1,
    offsetX: 0,
    offsetY: 0,
    full: true,
  };
  const args = segmentArguments(request({ grab: whole }));
  assert.ok(
    has(
      args,
      "-use_wallclock_as_timestamps",
      "1",
      "-f",
      "lavfi",
      "-i",
      "ddagrab=output_idx=1:framerate=60:draw_mouse=1:allow_fallback=1,hwdownload,format=bgra",
    ),
  );
  assert.ok(!args.includes("gdigrab"));
  // Still lossless by default: the same FFV1 and tags as the GDI path.
  assert.ok(args.includes("ffv1") && has(args, "-pix_fmt", "bgra"));
  // A part of an output: the area is relative to that output.
  const part = segmentArguments(
    request({
      grab: { ...whole, full: false, offsetX: 100, offsetY: 50 },
      display: { ...display, width: 1281, height: 721 },
    }),
  );
  assert.ok(
    part.includes(
      "ddagrab=output_idx=1:framerate=60:draw_mouse=1:allow_fallback=1:video_size=1280x720:offset_x=100:offset_y=50,hwdownload,format=bgra",
    ),
  );
  // The small preset downloads the frames and converts them in software.
  const small = segmentArguments(request({ grab: whole, format: amf }));
  assert.ok(small.some((arg) => arg.endsWith("hwdownload,format=bgra")));
  assert.ok(small.includes(screenFilter({ format: amf, grab: whole })));
  // Nothing from outside the listing can reach the filter graph.
  for (const bad of [-1, 1.5, 70_000, Number.NaN])
    assert.throws(() =>
      segmentArguments(request({ grab: { ...whole, outputIndex: bad } })),
    );
});

test("a window is read through gdigrab by handle, with the title as the fallback", () => {
  const window: ScreenGrab = {
    method: "window",
    hwnd: "0x1a2b3c",
    title: "Sky Forge",
  };
  const args = segmentArguments(request({ grab: window, frameRate: 30 }));
  assert.ok(
    has(
      args,
      "-f",
      "gdigrab",
      "-framerate",
      "30",
      "-draw_mouse",
      "1",
      "-i",
      "hwnd=0x1a2b3c",
    ),
  );
  // A window has any size; the picture is cut to even sizes (4:2:0 and
  // sharing exports need them).
  assert.equal(
    args[args.indexOf("-vf") + 1],
    "crop=trunc(iw/2)*2:trunc(ih/2)*2,setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=gbr:range=pc",
  );
  assert.ok(!args.includes("-offset_x") && !args.includes("-video_size"));
  const small = segmentArguments(request({ grab: window, format: amf }));
  assert.ok(
    small[small.indexOf("-vf") + 1]!.startsWith(
      "crop=trunc(iw/2)*2:trunc(ih/2)*2,format=bgra,",
    ),
  );
  // The title is used when the handle is not (the retry after a failed start).
  const retry = fallbackGrab(window)!;
  assert.deepEqual(retry, {
    method: "window",
    hwnd: null,
    title: "Sky Forge",
  });
  assert.ok(
    has(segmentArguments(request({ grab: retry })), "-i", "title=Sky Forge"),
  );
  assert.equal(fallbackGrab(retry), null);
  assert.deepEqual(
    fallbackGrab({
      method: "ddagrab",
      outputIndex: 0,
      offsetX: 0,
      offsetY: 0,
      full: true,
    }),
    { method: "gdigrab" },
  );
  assert.equal(fallbackGrab({ method: "gdigrab" }), null);
  assert.equal(fallbackGrab(undefined), null);
  // Only a handle in the listing's own form, and a plain title, are accepted.
  for (const bad of [
    "1234",
    "0xZZ",
    "0x",
    "hwnd=0x1",
    "0x1 -i x",
    "0x" + "f".repeat(17),
  ])
    assert.throws(() =>
      segmentArguments(request({ grab: { ...window, hwnd: bad } })),
    );
  for (const title of ["", "a\nb", "x".repeat(201)])
    assert.throws(() =>
      segmentArguments(request({ grab: { ...window, title } })),
    );
  // gdigrab of the whole desktop is unchanged.
  const desktop = segmentArguments(request({ grab: { method: "gdigrab" } }));
  assert.ok(
    has(
      desktop,
      "-offset_x",
      "0",
      "-offset_y",
      "0",
      "-video_size",
      "2560x1440",
      "-draw_mouse",
      "1",
      "-i",
      "desktop",
    ),
  );
  assert.deepEqual(desktop, segmentArguments(request()));
});

const listing = [
  " V....D h264_amf            AMD AMF H.264 Encoder (codec h264)",
  " V....D h264_nvenc          NVIDIA NVENC H.264 encoder (codec h264)",
  " V..... h264_qsv            H.264 / AVC (Intel Quick Sync Video acceleration) (codec h264)",
  " V....D hevc_amf            AMD AMF HEVC encoder (codec hevc)",
  " V....D hevc_nvenc          NVIDIA NVENC hevc encoder (codec hevc)",
  " V..... hevc_qsv            HEVC (Intel Quick Sync Video acceleration) (codec hevc)",
  " V.S..D ffv1                FFmpeg video codec #1",
  " A....D pcm_s16le           PCM signed 16-bit little-endian",
].join("\n");

function fakeRunner(working: string[], names = listing) {
  const calls: string[] = [];
  const runner: EncoderProbeRunner = async (_executable, args) => {
    if (args.includes("-encoders")) return { ok: true, text: names };
    const encoder = args[args.indexOf("-c:v") + 1]!;
    calls.push(encoder);
    return { ok: working.includes(encoder), text: "" };
  };
  return { runner, calls };
}

test("hardware encoders are listed, then opened once in the order AMD, NVIDIA, Intel", async () => {
  assert.deepEqual([...parseEncoderList(listing)].sort(), [
    "ffv1",
    "h264_amf",
    "h264_nvenc",
    "h264_qsv",
    "hevc_amf",
    "hevc_nvenc",
    "hevc_qsv",
  ]);
  // AMD present: nothing else is opened.
  const amd = fakeRunner(["h264_amf", "hevc_amf"]);
  assert.deepEqual(await detectHardwareEncoders("ffmpeg", amd.runner), {
    h264: "h264_amf",
    hevc: "hevc_amf",
  });
  assert.deepEqual(amd.calls, ["h264_amf", "hevc_amf"]);
  // Listed but no such GPU (the build lists every vendor): the next is tried.
  const nvidia = fakeRunner(["h264_nvenc", "hevc_nvenc", "h264_qsv"]);
  assert.deepEqual(await detectHardwareEncoders("ffmpeg", nvidia.runner), {
    h264: "h264_nvenc",
    hevc: "hevc_nvenc",
  });
  assert.deepEqual(nvidia.calls, [
    "h264_amf",
    "h264_nvenc",
    "hevc_amf",
    "hevc_nvenc",
  ]);
  const intel = fakeRunner(["h264_qsv", "hevc_qsv"]);
  assert.deepEqual(await detectHardwareEncoders("ffmpeg", intel.runner), {
    h264: "h264_qsv",
    hevc: "hevc_qsv",
  });
  // HEVC missing: only H.264 is offered.
  const h264Only = fakeRunner(["h264_amf"]);
  assert.deepEqual(await detectHardwareEncoders("ffmpeg", h264Only.runner), {
    h264: "h264_amf",
    hevc: null,
  });
  // Nothing works, an encoder that is not in the build is never opened, and a
  // failed listing means none.
  const none = fakeRunner([]);
  assert.deepEqual(
    await detectHardwareEncoders("ffmpeg", none.runner),
    noHardwareEncoders,
  );
  const unlisted = fakeRunner(["h264_amf"], " V.S..D ffv1  FFV1\n");
  assert.deepEqual(
    await detectHardwareEncoders("ffmpeg", unlisted.runner),
    noHardwareEncoders,
  );
  assert.deepEqual(unlisted.calls, []);
  assert.deepEqual(
    await detectHardwareEncoders("ffmpeg", async () => ({
      ok: false,
      text: "",
    })),
    noHardwareEncoders,
  );
  assert.deepEqual(
    await detectHardwareEncoders("ffmpeg", async () => {
      throw new Error("no ffmpeg");
    }),
    noHardwareEncoders,
  );
  // The probe reads a synthetic picture and writes nothing.
  const probe = encoderProbeArguments("h264_amf");
  assert.ok(has(probe, "-f", "lavfi", "-i", "color=c=black:s=640x360:r=30"));
  assert.ok(has(probe, "-c:v", "h264_amf", "-f", "null", "-"));
});

// --- real hardware encoders on this computer, synthetic input only ---------

const found = await detectHardwareEncoders("ffmpeg");
const hardware = found.h264 !== null || found.hevc !== null;
const skip = hardware ? false : "no hardware video encoder on this computer";

async function frames(file: string): Promise<{
  video: Record<string, unknown>;
  audio: Record<string, unknown> | undefined;
  probe: { streams: Record<string, unknown>[] } & Record<string, unknown>;
}> {
  const probe = JSON.parse(
    (
      await runProcess({
        executable: "ffprobe",
        args: [
          "-v",
          "error",
          "-count_packets",
          "-show_streams",
          "-show_format",
          "-of",
          "json",
          file,
        ],
      })
    ).stdout.toString(),
  ) as { streams: Record<string, unknown>[] } & Record<string, unknown>;
  return {
    probe,
    video: probe.streams.find((stream) => stream.codec_type === "video")!,
    audio: probe.streams.find((stream) => stream.codec_type === "audio"),
  };
}

async function keyframeTimes(file: string): Promise<number[]> {
  const out = (
    await runProcess({
      executable: "ffprobe",
      args: [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "packet=pts_time,flags",
        "-of",
        "csv=p=0",
        file,
      ],
    })
  ).stdout.toString();
  return out
    .split(/\r?\n/u)
    .filter((line) => line.includes("K"))
    .map((line) => Number(line.split(",")[0]));
}

for (const codec of ["h264", "hevc"] as const) {
  const encoder = found[codec];
  test(
    `a paused and resumed ${codec} take joins by stream copy into one exact, tagged, importable file`,
    {
      timeout: 180_000,
      skip: encoder === null ? `no ${codec} encoder` : false,
    },
    async () => {
      const directory = await realpath(
        await mkdtemp(join(tmpdir(), `recorder-${codec}-`)),
      );
      try {
        const session = new CaptureSession({
          ffmpeg: "ffmpeg",
          ffprobe: "ffprobe",
          directory,
          request: {
            platform: "test",
            display: {
              id: "t",
              label: "t",
              x: 0,
              y: 0,
              width: 320,
              height: 180,
            },
            microphone: testToneInput,
            camera: testPatternCamera,
            frameRate: 30,
            format: { quality: "high_quality", encoder: encoder! },
          },
        });
        await session.record();
        await new Promise((resolve) => setTimeout(resolve, 2300));
        await session.pause();
        await new Promise((resolve) => setTimeout(resolve, 400));
        await session.record();
        await new Promise((resolve) => setTimeout(resolve, 1300));
        const finished = await session.stop();
        assert.ok(finished.frames >= 80, `frames ${finished.frames}`);
        const { video, audio, probe } = await frames(finished.path);
        assert.equal(video.codec_name, codec);
        assert.equal(video.pix_fmt, "yuv420p");
        assert.equal(Number(video.nb_read_packets), finished.frames);
        assert.equal(Number(video.start_time), 0);
        // Tagged BT.709, limited range, like every HD video.
        assert.equal(video.color_range, "tv");
        assert.equal(video.color_space, "bt709");
        assert.equal(video.color_primaries, "bt709");
        assert.equal(video.color_transfer, "bt709");
        assert.equal(audio?.codec_name, "pcm_s16le");
        // Exactly one video duration of audio: 1600 samples per 30 fps frame.
        const pcm = (
          await runProcess({
            executable: "ffmpeg",
            args: [
              "-v",
              "error",
              "-i",
              finished.path,
              "-map",
              "0:a:0",
              "-f",
              "s16le",
              "pipe:1",
            ],
            maxOutputBytes: 64 * 1024 * 1024,
          })
        ).stdout;
        assert.equal(pcm.length / 2, finished.frames * 1600);
        // Closed one-second GOPs: a keyframe at most every second, one at the
        // start of each segment, so the join needs no re-encode.
        const keys = await keyframeTimes(finished.path);
        assert.equal(keys[0], 0);
        assert.ok(keys.length >= 3, `keyframes ${keys.join(",")}`);
        for (let i = 1; i < keys.length; i++)
          assert.ok(keys[i]! - keys[i - 1]! <= 1.001, `gap at ${keys[i]}`);
        const record = JSON.parse(await readFile(finished.record, "utf8")) as {
          quality: string;
          encoder: string;
          segments: { frames: number; interrupted: boolean }[];
          pauses: unknown[];
        };
        assert.equal(record.quality, "high_quality");
        assert.equal(record.encoder, encoder);
        assert.equal(record.segments.length, 2);
        assert.equal(record.pauses.length, 1);
        assert.equal(
          record.segments.reduce((sum, segment) => sum + segment.frames, 0),
          finished.frames,
        );
        // The camera is the same codec with the screen's own frames.
        const camera = await frames(finished.cameraPath!);
        assert.equal(camera.video.codec_name, codec);
        assert.equal(Number(camera.video.nb_read_packets), finished.frames);
        // It is a valid constant-rate export source.
        const timing = await probePresentationTiming(
          "ffprobe",
          finished.path,
          video,
        );
        const plan = planExport(
          [
            {
              sourceId: "take",
              sourceStartUs: 0,
              sourceEndUs: finished.durationUs,
            },
          ],
          [
            {
              sourceId: "take",
              path: finished.path,
              sha256: "x",
              probe,
              timing,
            },
          ],
        );
        assert.equal(plan.frameCount, finished.frames);
        // It imports with a verified preview, and the working copy of the
        // library decodes frames from it.
        const library = new MediaLibrary(join(directory, "library"));
        const media = await library.importFile(finished.path);
        assert.equal(media.previewAvailable, true);
        const frame = await library.frame(media.id, 100_000);
        assert.equal(
          Buffer.from(frame.rgbaBase64, "base64").length,
          320 * 180 * 4,
        );
        // The take is far smaller than the lossless one would be.
        assert.ok(
          Number((probe.format as { size: string }).size) <
            finished.frames * 320 * 180 * 4 * 0.2 + 400_000,
        );
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  );
}

test(
  "a 60 fps hardware take has 800 audio samples per frame and a one-second GOP of 60 frames",
  { timeout: 120_000, skip },
  async () => {
    const encoder = (found.h264 ?? found.hevc)!;
    const directory = await realpath(
      await mkdtemp(join(tmpdir(), "recorder-60-")),
    );
    try {
      const session = new CaptureSession({
        ffmpeg: "ffmpeg",
        ffprobe: "ffprobe",
        directory,
        request: {
          platform: "test",
          display: { id: "t", label: "t", x: 0, y: 0, width: 320, height: 180 },
          microphone: testToneInput,
          frameRate: 60,
          format: { quality: "high_quality", encoder },
        },
      });
      await session.record();
      await new Promise((resolve) => setTimeout(resolve, 2500));
      const finished = await session.stop();
      const { video } = await frames(finished.path);
      assert.equal(video.avg_frame_rate, "60/1");
      assert.equal(Number(video.nb_read_packets), finished.frames);
      const pcm = (
        await runProcess({
          executable: "ffmpeg",
          args: [
            "-v",
            "error",
            "-i",
            finished.path,
            "-map",
            "0:a:0",
            "-f",
            "s16le",
            "pipe:1",
          ],
          maxOutputBytes: 64 * 1024 * 1024,
        })
      ).stdout;
      assert.equal(pcm.length / 2, finished.frames * 800);
      const keys = await keyframeTimes(finished.path);
      assert.ok(keys.length >= 2);
      assert.ok(Math.abs(keys[1]! - 1) < 0.02, `second keyframe at ${keys[1]}`);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test(
  "a hardware take cut short by a crash is recovered with its encoder, tags and exact sound",
  { timeout: 120_000, skip },
  async () => {
    const encoder = (found.h264 ?? found.hevc)!;
    const directory = await realpath(
      await mkdtemp(join(tmpdir(), "recorder-recover-")),
    );
    try {
      const session = new CaptureSession({
        ffmpeg: "ffmpeg",
        ffprobe: "ffprobe",
        directory,
        request: {
          platform: "test",
          display: { id: "t", label: "t", x: 0, y: 0, width: 320, height: 180 },
          microphone: testToneInput,
          frameRate: 30,
          format: { quality: "high_quality", encoder },
        },
      });
      await session.record();
      await new Promise((resolve) => setTimeout(resolve, 2200));
      await session.pause();
      await session.record();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      // What a crash does: the capture dies without being asked to finish.
      const running = (
        session as unknown as {
          current: { child: ChildProcess };
        }
      ).current;
      killProcessTree(running.child);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const take = JSON.parse(
        await readFile(join(directory, "take.json"), "utf8"),
      ) as { quality: string; encoder: string };
      assert.equal(take.quality, "high_quality");
      assert.equal(take.encoder, encoder);
      assert.ok((await readdir(directory)).includes("segment-001.mkv"));
      // A new process reads the take record and finishes the take.
      const recovered = await CaptureSession.recover({
        ffmpeg: "ffmpeg",
        ffprobe: "ffprobe",
        directory,
      });
      const finished = await recovered.stop();
      assert.ok(finished.frames >= 60, `frames ${finished.frames}`);
      const { video } = await frames(finished.path);
      assert.ok(["h264", "hevc"].includes(String(video.codec_name)));
      assert.equal(video.color_space, "bt709");
      assert.equal(video.color_range, "tv");
      assert.equal(Number(video.nb_read_packets), finished.frames);
      const pcm = (
        await runProcess({
          executable: "ffmpeg",
          args: [
            "-v",
            "error",
            "-i",
            finished.path,
            "-map",
            "0:a:0",
            "-f",
            "s16le",
            "pipe:1",
          ],
          maxOutputBytes: 64 * 1024 * 1024,
        })
      ).stdout;
      assert.equal(pcm.length / 2, finished.frames * 1600);
      await writeFile(join(directory, "done"), "");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test("software H.264 (x264, then OpenH264) records the small format where no hardware encoder works", async () => {
  const names = [
    listing,
    " V....D libx264             libx264 H.264 / AVC (codec h264)",
    " V....D libopenh264         OpenH264 H.264 (codec h264)",
  ].join("\n");
  // The Windows build has OpenH264 only.
  const lgpl = fakeRunner(
    ["libopenh264"],
    listing + "\n V....D libopenh264  OpenH264 (codec h264)\n",
  );
  assert.deepEqual(await detectHardwareEncoders("ffmpeg", lgpl.runner), {
    h264: "libopenh264",
    hevc: null,
  });
  // A build with x264 prefers it; hardware still comes first.
  const gpl = fakeRunner(["libx264", "libopenh264"], names);
  assert.equal(
    (await detectHardwareEncoders("ffmpeg", gpl.runner)).h264,
    "libx264",
  );
  const amd = fakeRunner(["h264_amf", "libx264"], names);
  assert.equal(
    (await detectHardwareEncoders("ffmpeg", amd.runner)).h264,
    "h264_amf",
  );
  // The software encoders take planar 4:2:0 and keep closed one-second groups.
  const openh264 = hardwareEncoderArguments("libopenh264", 16, 30);
  assert.deepEqual(openh264.slice(0, 2), ["-c:v", "libopenh264"]);
  assert.ok(openh264.join(" ").includes("-qmin 16 -qmax 16"));
  assert.ok(openh264.join(" ").includes("-g 30"));
  const x264 = hardwareEncoderArguments("libx264", 16, 60);
  assert.ok(x264.join(" ").includes("-qp 16 -bf 0 -sc_threshold 0 -g 60"));
  assert.match(
    screenFilter({
      format: { quality: "high_quality", encoder: "libopenh264" },
    }),
    /format=yuv420p$/u,
  );
  assert.match(
    screenFilter({ format: { quality: "high_quality", encoder: "h264_amf" } }),
    /format=nv12$/u,
  );
});
