import assert from "node:assert/strict";
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DesktopPlaybackProxies } from "../../apps/desktop/src/playback-proxies.ts";
import {
  canCopyVideo,
  createPlaybackProxy,
  needsPlaybackProxy,
  proxyArguments,
  proxyEncoder,
} from "../../packages/media-engine/src/proxy.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";

async function probe(path: string): Promise<Record<string, unknown>> {
  return JSON.parse(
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
}

async function frameTimes(path: string): Promise<string[]> {
  const output = (
    await runProcess({
      executable: "ffprobe",
      args: [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "frame=best_effort_timestamp_time",
        "-of",
        "csv=p=0",
        path,
      ],
      maxOutputBytes: 1024 * 1024,
    })
  ).stdout.toString();
  return (
    output
      .split(/\r?\n/u)
      .filter(Boolean)
      // The first frame may carry an extra side-data column.
      .map((value) => Number(value.split(",")[0]).toFixed(3))
  );
}

async function lossless(directory: string): Promise<string> {
  const path = join(directory, "take.mkv");
  await runProcess({
    executable: "ffmpeg",
    args: [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=160x90:rate=30:duration=2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000:duration=2",
      "-c:v",
      "ffv1",
      "-pix_fmt",
      "bgr0",
      "-c:a",
      "pcm_s16le",
      "-f",
      "matroska",
      path,
    ],
  });
  return path;
}

test("only sources Chromium cannot decode need a playback copy", () => {
  const stream = (codec_type: string, codec_name: string) => ({
    codec_type,
    codec_name,
  });
  assert.equal(
    needsPlaybackProxy({
      streams: [stream("video", "h264"), stream("audio", "aac")],
    }),
    false,
  );
  assert.equal(
    needsPlaybackProxy({ streams: [stream("video", "vp9")] }),
    false,
  );
  assert.equal(
    needsPlaybackProxy({
      streams: [stream("video", "ffv1"), stream("audio", "pcm_s16le")],
    }),
    true,
  );
  assert.equal(
    needsPlaybackProxy({
      streams: [stream("video", "h264"), stream("audio", "pcm_s16le")],
    }),
    true,
  );
  assert.equal(needsPlaybackProxy({ streams: [] }), true);
});

test(
  "a playback copy keeps every frame at the source's time and has audio",
  { timeout: 120_000 },
  async () => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), "proxy-")));
    try {
      const input = await lossless(directory);
      const encoder = await proxyEncoder("ffmpeg");
      const output = join(
        directory,
        `copy.${encoder === "h264" ? "mp4" : "webm"}`,
      );
      const progress: number[] = [];
      await createPlaybackProxy({
        ffmpeg: "ffmpeg",
        input,
        output,
        encoder,
        hasAudio: true,
        durationUs: 2_000_000,
        onProgress: (value) => progress.push(value),
      });
      assert.equal(progress.at(-1), 1);
      const result = await probe(output);
      const streams = result.streams as Record<string, unknown>[];
      const video = streams.find((item) => item.codec_type === "video")!;
      assert.equal(video.codec_name, encoder);
      assert.equal(video.pix_fmt, "yuv420p");
      assert.ok(streams.some((item) => item.codec_type === "audio"));
      assert.equal(needsPlaybackProxy(result), false);
      assert.deepEqual(await frameTimes(output), await frameTimes(input));
      assert.deepEqual(
        (await readdir(directory)).filter((name) => name.endsWith(".partial")),
        [],
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test(
  "the service prepares copies in the background and serves them when ready",
  { timeout: 120_000 },
  async () => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), "proxy-")));
    try {
      const input = await lossless(directory);
      const service = new DesktopPlaybackProxies({
        root: join(directory, "proxies"),
      });
      const source = {
        sha256: "a".repeat(64),
        path: input,
        probe: await probe(input),
      };
      assert.equal(await service.resolve(source, "video/x-matroska"), null);
      const first = await service.view([source]);
      assert.equal(first.status, "preparing");
      let view = first;
      const deadline = Date.now() + 60_000;
      while (view.status === "preparing" && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        view = await service.view([source]);
      }
      assert.deepEqual(view, {
        status: "ready",
        progress: null,
        message: null,
      });
      const served = await service.resolve(source, "video/x-matroska");
      assert.ok(served && /video\/(mp4|webm)/u.test(served.mime));
      assert.ok(served.path.startsWith(join(directory, "proxies")));
      // A playable source is served as itself.
      const native = {
        ...source,
        probe: { streams: [{ codec_type: "video", codec_name: "h264" }] },
      };
      assert.deepEqual(await service.resolve(native, "video/mp4"), {
        path: input,
        mime: "video/mp4",
      });
      // A new service finds the finished copy without making another.
      const reopened = new DesktopPlaybackProxies({
        root: join(directory, "proxies"),
      });
      assert.equal((await reopened.view([source])).status, "ready");
      service.close();
      reopened.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

/** A short H.264 + PCM Matroska take, like a screen recorder's. */
async function h264Pcm(
  directory: string,
  size = "640x360",
  seconds = 3,
  extra: string[] = [],
): Promise<string> {
  const path = join(directory, "h264-pcm.mkv");
  await runProcess({
    executable: "ffmpeg",
    args: [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=${size}:rate=30:duration=${seconds}`,
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=440:sample_rate=48000:duration=${seconds}`,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      ...extra,
      "-c:a",
      "pcm_s16le",
      "-f",
      "matroska",
      path,
    ],
  });
  return path;
}

async function videoPacketsHash(path: string): Promise<string> {
  const { stdout } = await runProcess({
    executable: "ffmpeg",
    args: [
      "-v",
      "error",
      "-i",
      path,
      "-map",
      "0:v:0",
      "-c",
      "copy",
      "-f",
      "md5",
      "-",
    ],
  });
  return stdout.toString().trim();
}

test("only plain 8-bit 4:2:0 H.264 is copied into the playback file", () => {
  const video = (extra: Record<string, unknown>) => ({
    streams: [
      {
        codec_type: "video",
        codec_name: "h264",
        pix_fmt: "yuv420p",
        profile: "High",
        width: 2560,
        height: 1440,
        ...extra,
      },
    ],
  });
  assert.equal(canCopyVideo(video({})), true);
  assert.equal(canCopyVideo(video({ profile: "Constrained Baseline" })), true);
  assert.equal(canCopyVideo(video({ pix_fmt: "yuvj420p" })), true);
  assert.equal(canCopyVideo(video({ codec_name: "hevc" })), false);
  assert.equal(canCopyVideo(video({ pix_fmt: "yuv444p" })), false);
  assert.equal(canCopyVideo(video({ pix_fmt: "yuv420p10le" })), false);
  assert.equal(
    canCopyVideo(video({ profile: "High 4:4:4 Predictive" })),
    false,
  );
  assert.equal(canCopyVideo(video({ field_order: "tt" })), false);
  assert.equal(canCopyVideo(video({ width: 7680, height: 4320 })), false);
  assert.equal(canCopyVideo({ streams: [] }), false);
});

test("the copy arguments never decode or scale the picture; the others use hardware decode only when asked", () => {
  const base = { input: "in.mkv", output: "out.mp4", hasAudio: true } as const;
  const copy = proxyArguments({ ...base, encoder: "h264", copyVideo: true });
  assert.equal(copy[copy.indexOf("-c:v") + 1], "copy");
  assert.ok(!copy.includes("-vf") && !copy.includes("-hwaccel"));
  assert.equal(copy[copy.indexOf("-c:a") + 1], "aac");
  const plain = proxyArguments({ ...base, encoder: "h264" });
  assert.ok(!plain.includes("-hwaccel"));
  const hardware = proxyArguments({
    ...base,
    encoder: "h264",
    hardwareDecode: true,
  });
  assert.ok(hardware.indexOf("-hwaccel") < hardware.indexOf("-i"));
});

test(
  "H.264 with PCM sound is copied: same coded frames, same times, AAC sound",
  { timeout: 120_000 },
  async () => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), "proxy-")));
    try {
      const input = await h264Pcm(directory);
      const source = await probe(input);
      assert.equal(needsPlaybackProxy(source), true);
      assert.equal(canCopyVideo(source), true);
      const output = join(directory, "copy.mp4");
      await createPlaybackProxy({
        ffmpeg: "ffmpeg",
        input,
        output,
        encoder: "h264",
        copyVideo: true,
        hasAudio: true,
        durationUs: 3_000_000,
      });
      const result = await probe(output);
      const streams = result.streams as Record<string, unknown>[];
      assert.equal(
        streams.find((item) => item.codec_type === "audio")?.codec_name,
        "aac",
      );
      assert.equal(needsPlaybackProxy(result), false);
      assert.equal(
        await videoPacketsHash(output),
        await videoPacketsHash(input),
      );
      assert.deepEqual(await frameTimes(output), await frameTimes(input));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test(
  "the service makes an MP4 copy of H.264 with PCM and serves it as video/mp4",
  { timeout: 120_000 },
  async () => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), "proxy-")));
    try {
      const input = await h264Pcm(directory);
      const service = new DesktopPlaybackProxies({
        root: join(directory, "proxies"),
      });
      const source = {
        sha256: "b".repeat(64),
        path: input,
        probe: await probe(input),
      };
      let view = await service.view([source]);
      const deadline = Date.now() + 30_000;
      while (view.status === "preparing" && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        view = await service.view([source]);
      }
      assert.equal(view.status, "ready");
      const served = await service.resolve(source, "video/x-matroska");
      assert.ok(served && served.path.endsWith(".mp4"));
      assert.equal(served.mime, "video/mp4");
      service.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

// Time to a playable copy of a one-minute 2560x1440 take, on this machine.
// Slow to prepare, so it only runs when asked: PLAYBACK_TIMING=1.
test(
  "time to a playable copy of a 60 s 1440p take",
  { timeout: 600_000, skip: process.env.PLAYBACK_TIMING !== "1" },
  async () => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), "proxy-")));
    try {
      const encoder = await proxyEncoder("ffmpeg");
      const measure = async (
        name: string,
        input: string,
        options: { copyVideo: boolean; hardwareDecode: boolean },
      ) => {
        const output = join(directory, `${name}.mp4`);
        const started = performance.now();
        await createPlaybackProxy({
          ffmpeg: "ffmpeg",
          input,
          output,
          encoder,
          hasAudio: true,
          durationUs: 60_000_000,
          ...options,
        });
        const seconds = (performance.now() - started) / 1000;
        console.log(`playback copy ${name}: ${seconds.toFixed(2)} s`);
        assert.equal(
          (await frameTimes(output)).length,
          (await frameTimes(input)).length,
        );
      };
      const h264 = await h264Pcm(directory, "2560x1440", 60);
      await measure("h264-pcm-reencode", h264, {
        copyVideo: false,
        hardwareDecode: false,
      });
      await measure("h264-pcm-copy", h264, {
        copyVideo: true,
        hardwareDecode: false,
      });
      const hevc = join(directory, "hevc.mkv");
      // A recorder's own hardware encoder when there is one (its streams are
      // what a real "Smaller files" take looks like), else x265.
      const encoders = [
        ["hevc_amf", "-quality", "speed", "-b:v", "20M"],
        ["hevc_nvenc", "-b:v", "20M"],
        ["libx265", "-preset", "ultrafast"],
      ];
      let made = false;
      for (const [name, ...settings] of encoders) {
        try {
          await runProcess({
            executable: "ffmpeg",
            args: [
              "-v",
              "error",
              "-y",
              "-f",
              "lavfi",
              "-i",
              "testsrc2=size=2560x1440:rate=30:duration=60",
              "-f",
              "lavfi",
              "-i",
              "sine=frequency=440:sample_rate=48000:duration=60",
              "-c:v",
              name!,
              ...settings,
              "-pix_fmt",
              "yuv420p",
              "-c:a",
              "pcm_s16le",
              "-f",
              "matroska",
              hevc,
            ],
          });
          console.log(`hevc source made with ${name}`);
          made = true;
          break;
        } catch {
          // Try the next encoder.
        }
      }
      assert.ok(made);
      await measure("hevc-software-decode", hevc, {
        copyVideo: false,
        hardwareDecode: false,
      });
      await measure("hevc-hardware-decode", hevc, {
        copyVideo: false,
        hardwareDecode: true,
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
