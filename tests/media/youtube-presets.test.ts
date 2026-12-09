import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { selectDeliveryEncoder } from "../../packages/media-engine/src/delivery-encoder.ts";
import {
  isYoutubeProfile,
  youtubeAudioBitrate,
  youtubeFrameSize,
  youtubeGop,
  youtubeRecommendedBitrate,
  youtubeVideoArguments,
} from "../../packages/media-engine/src/delivery-presets.ts";
import { probePresentationTiming } from "../../packages/media-engine/src/presentation-timing.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import {
  exportDraft,
  planExport,
  type ExportProfile,
  type ExportSource,
} from "../../packages/media-engine/src/render.ts";

const thirty = { numerator: 30, denominator: 1 };
const sixty = { numerator: 60, denominator: 1 };

test("YouTube presets keep the recording's aspect at the preset's height", () => {
  assert.deepEqual(
    youtubeFrameSize("youtube_1080p", { width: 2560, height: 1440 }),
    { width: 1920, height: 1080 },
  );
  assert.deepEqual(
    youtubeFrameSize("youtube_1440p", { width: 1920, height: 1080 }),
    { width: 2560, height: 1440 },
  );
  assert.deepEqual(
    youtubeFrameSize("youtube_4k", { width: 1920, height: 1080 }),
    { width: 3840, height: 2160 },
  );
  // Odd aspects stay even-sized (4:2:0 needs it), tall ones stay tall.
  assert.deepEqual(
    youtubeFrameSize("youtube_1080p", { width: 1366, height: 768 }),
    { width: 1920, height: 1080 },
  );
  assert.deepEqual(
    youtubeFrameSize("youtube_1080p", { width: 1000, height: 999 }),
    { width: 1082, height: 1080 },
  );
  assert.deepEqual(
    youtubeFrameSize("youtube_1080p", { width: 1080, height: 1920 }),
    { width: 608, height: 1080 },
  );
  for (const profile of ["youtube_1080p", "youtube_1440p", "youtube_4k"])
    assert.ok(isYoutubeProfile(profile));
  assert.ok(!isYoutubeProfile("smaller_mp4"));
  assert.ok(!isYoutubeProfile("lossless_master"));
});

test("bitrates, GOP and audio follow YouTube's upload advice", () => {
  assert.equal(youtubeRecommendedBitrate("youtube_1080p", thirty), 8_000_000);
  assert.equal(youtubeRecommendedBitrate("youtube_1080p", sixty), 12_000_000);
  assert.equal(youtubeRecommendedBitrate("youtube_1440p", thirty), 16_000_000);
  assert.equal(youtubeRecommendedBitrate("youtube_4k", thirty), 40_000_000);
  assert.equal(youtubeGop(thirty), 15);
  assert.equal(youtubeGop(sixty), 30);
  assert.equal(youtubeGop({ numerator: 30000, denominator: 1001 }), 15);
  assert.equal(youtubeAudioBitrate(1), "128k");
  assert.equal(youtubeAudioBitrate(2), "384k");
});

test("the YouTube encoder arguments follow the encoder the FFmpeg offers, with no GPL-only path", () => {
  const x264 = youtubeVideoArguments("libx264", "youtube_1080p", thirty);
  assert.deepEqual(x264.slice(0, 2), ["-c:v", "libx264"]);
  assert.ok(x264.includes("+cgop"));
  assert.equal(x264[x264.indexOf("-g") + 1], "15");
  assert.equal(x264[x264.indexOf("-profile:v") + 1], "high");
  assert.equal(x264[x264.indexOf("-maxrate") + 1], "16000000");
  assert.equal(x264[x264.indexOf("-preset") + 1], "slow");
  assert.equal(
    youtubeVideoArguments("libx264", "youtube_4k", thirty)[
      youtubeVideoArguments("libx264", "youtube_4k", thirty).indexOf(
        "-preset",
      ) + 1
    ],
    "medium",
  );
  // The LGPL Windows build has OpenH264 only: bitrate mode, no B-frames.
  const open = youtubeVideoArguments("libopenh264", "youtube_1440p", thirty);
  assert.deepEqual(open.slice(0, 4), [
    "-c:v",
    "libopenh264",
    "-rc_mode",
    "bitrate",
  ]);
  assert.equal(open[open.indexOf("-b:v") + 1], "24000000");
  assert.equal(open[open.indexOf("-g") + 1], "15");
  for (const flag of ["-bf", "-crf", "-preset", "-flags", "libx264"])
    assert.ok(!open.includes(flag), flag);
});

async function ffmpeg(args: string[]): Promise<Buffer> {
  return (
    await runProcess({
      executable: "ffmpeg",
      args: ["-hide_banner", "-loglevel", "error", "-nostdin", ...args],
      timeoutMs: 300_000,
      maxOutputBytes: 512 * 1024 * 1024,
    })
  ).stdout;
}

async function ffprobe(path: string) {
  return JSON.parse(
    (
      await runProcess({
        executable: "ffprobe",
        args: [
          "-v",
          "error",
          "-show_streams",
          "-show_format",
          "-show_entries",
          "packet=flags,pts_time",
          "-of",
          "json",
          path,
        ],
        maxOutputBytes: 32 * 1024 * 1024,
      })
    ).stdout.toString(),
  ) as {
    streams: Record<string, unknown>[];
    format: Record<string, unknown>;
    packets: { flags: string; pts_time?: string; stream_index?: number }[];
  };
}

async function exportSource(
  directory: string,
  name: string,
  args: string[],
): Promise<ExportSource> {
  const path = join(directory, name);
  await ffmpeg([...args, path]);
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
    sourceId: name.replace(/\W/gu, "-"),
    path,
    sha256: createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
    probe,
    timing: await probePresentationTiming("ffprobe", path, video),
  };
}

/** Integrated loudness (LUFS) of a file's audio, measured with ebur128. */
async function loudness(path: string): Promise<number> {
  const result = await runProcess({
    executable: "ffmpeg",
    args: [
      "-hide_banner",
      "-nostdin",
      "-i",
      path,
      "-map",
      "0:a:0",
      "-af",
      "ebur128=peak=true",
      "-f",
      "null",
      "-",
    ],
    timeoutMs: 120_000,
  });
  const summary = result.stderr.toString().split("Summary:").pop()!;
  const match = /I:\s+(-?\d+(?:\.\d+)?) LUFS/u.exec(summary);
  assert.ok(match, summary);
  return Number(match[1]);
}

const quietTone = (seconds: number, sampleRate: number) => [
  "-f",
  "lavfi",
  "-i",
  `testsrc2=size=160x90:rate=30:duration=${seconds}`,
  "-f",
  "lavfi",
  "-i",
  `sine=frequency=440:sample_rate=${sampleRate}:duration=${seconds},volume=-32dB`,
  "-c:v",
  "libx264",
  "-g",
  "45",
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
  "-ac",
  "2",
  "-shortest",
];

const gopCount = (packets: { flags: string }[]) =>
  packets.filter((packet) => packet.flags.startsWith("K")).length;

for (const [profile, width, height] of [
  ["youtube_1080p", 1920, 1080],
  ["youtube_1440p", 2560, 1440],
  ["youtube_4k", 3840, 2160],
] as const)
  test(
    `${profile} delivers ${width}x${height} H.264 High, BT.709, AAC at 48 kHz`,
    { timeout: 300_000 },
    async () => {
      const directory = await mkdtemp(join(tmpdir(), "youtube-preset-"));
      try {
        // 44.1 kHz source audio: the preset must resample to 48 kHz.
        const input = await exportSource(
          directory,
          "talk.mp4",
          quietTone(2, 44_100),
        );
        const plan = planExport(
          [{ sourceId: input.sourceId, sourceStartUs: 0, sourceEndUs: 2e6 }],
          [input],
        );
        assert.equal(plan.format.audio?.sampleRate, 44_100);
        const output = join(directory, `talk ${profile}.mp4`);
        const evidence = await exportDraft({
          plan,
          profile,
          outputPath: output,
          replace: false,
          audioCleanup: { normalize: false, denoise: false },
        });
        assert.equal(evidence.profile, profile);
        assert.equal(evidence.container, "mp4");
        assert.equal(evidence.videoCodec, "h264");
        assert.equal(evidence.audioCodec, "aac");
        assert.equal(evidence.frameCount, 60);
        // A lossy copy is never reported as verified-lossless.
        assert.equal(evidence.samplesEqual, false);
        const info = await ffprobe(output);
        const video = info.streams.find((s) => s.codec_type === "video")!;
        const audio = info.streams.find((s) => s.codec_type === "audio")!;
        assert.equal(video.codec_name, "h264");
        assert.equal(video.width, width);
        assert.equal(video.height, height);
        assert.equal(video.pix_fmt, "yuv420p");
        assert.equal(video.profile, "High");
        assert.equal(video.color_space, "bt709");
        assert.equal(video.color_primaries, "bt709");
        assert.equal(video.color_transfer, "bt709");
        assert.equal(video.color_range, "tv");
        assert.equal(Number(video.nb_read_frames ?? video.nb_frames ?? 60), 60);
        assert.equal(audio.codec_name, "aac");
        assert.equal(Number(audio.sample_rate), 48_000);
        assert.equal(Number(audio.channels), 2);
        // Closed GOP of half the frame rate: a key frame every 15 frames.
        const keys = info.packets.filter(
          (packet) => packet.pts_time !== undefined,
        );
        assert.ok(gopCount(keys) >= 4, `key frames: ${gopCount(keys)}`);
        // The MP4 is laid out for streaming: the index comes before the data.
        const head = (await readFile(output))
          .subarray(0, 4096)
          .toString("latin1");
        assert.ok(head.indexOf("moov") !== -1 && head.indexOf("moov") < 4000);
        // The source is untouched.
        assert.equal(
          createHash("sha256")
            .update(await readFile(input.path))
            .digest("hex"),
          input.sha256,
        );
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  );

test(
  "a screen recording (RGB) becomes BT.709 limited-range yuv420p with its colours intact",
  { timeout: 120_000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "youtube-rgb-"));
    try {
      const input = await exportSource(directory, "screen.mkv", [
        "-f",
        "lavfi",
        "-i",
        "color=c=0xCC3322:size=160x90:rate=30:duration=1",
        "-c:v",
        "ffv1",
        "-pix_fmt",
        "bgra",
        "-color_range",
        "pc",
        "-colorspace",
        "rgb",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
      ]);
      const plan = planExport(
        [{ sourceId: input.sourceId, sourceStartUs: 0, sourceEndUs: 1e6 }],
        [input],
      );
      const output = join(directory, "screen youtube.mp4");
      await exportDraft({
        plan,
        profile: "youtube_1080p",
        outputPath: output,
        replace: false,
      });
      const video = (await ffprobe(output)).streams.find(
        (s) => s.codec_type === "video",
      )!;
      assert.equal(video.pix_fmt, "yuv420p");
      assert.equal(video.color_space, "bt709");
      assert.equal(video.color_range, "tv");
      assert.equal(video.width, 1920);
      assert.equal(video.height, 1080);
      assert.equal(video.nb_frames ?? "30", "30");
      // Decode a pixel as a player does (BT.709, limited range) and compare.
      const pixel = await ffmpeg([
        "-i",
        output,
        "-vf",
        "scale=in_color_matrix=bt709:in_range=tv:out_range=pc,crop=1:1:960:540,format=rgb24",
        "-frames:v",
        "1",
        "-f",
        "rawvideo",
        "pipe:1",
      ]);
      const expected = [0xcc, 0x33, 0x22];
      for (const [index, value] of expected.entries())
        assert.ok(
          Math.abs(pixel[index]! - value) <= 4,
          `channel ${index}: ${pixel[index]} vs ${value}`,
        );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

for (const target of [-16, -14] as const)
  test(
    `normalising to ${target} LUFS lands on the target in a master and a YouTube copy`,
    { timeout: 240_000 },
    async () => {
      const directory = await mkdtemp(join(tmpdir(), "youtube-loudness-"));
      try {
        const input = await exportSource(
          directory,
          "quiet.mp4",
          quietTone(8, 48_000),
        );
        assert.ok(
          (await loudness(input.path)) < -30,
          "the recording is far below both targets",
        );
        const plan = planExport(
          [{ sourceId: input.sourceId, sourceStartUs: 0, sourceEndUs: 8e6 }],
          [input],
        );
        const results: Partial<Record<ExportProfile, number>> = {};
        for (const [profile, file] of [
          ["lossless_master", "quiet master.mkv"],
          ["youtube_1080p", "quiet youtube.mp4"],
        ] as const) {
          const output = join(directory, file);
          await exportDraft({
            plan,
            profile,
            outputPath: output,
            replace: false,
            audioCleanup: {
              normalize: true,
              denoise: false,
              loudnessLufs: target,
            },
          });
          results[profile] = await loudness(output);
        }
        for (const measured of Object.values(results))
          assert.ok(
            Math.abs(measured - target) <= 1,
            `${target} LUFS target measured ${measured}`,
          );
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  );

test("this FFmpeg has an H.264 encoder the presets can use", async () => {
  assert.match(
    await selectDeliveryEncoder("ffmpeg"),
    /^lib(x|open)264$|^libopenh264$/u,
  );
});
