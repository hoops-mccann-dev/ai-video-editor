import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ChildProcess } from "node:child_process";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import {
  partTemplate,
  segmentArguments,
  testToneInput,
} from "../../packages/recorder/src/capture.ts";
import { killProcessTree } from "../../packages/recorder/src/process-tree.ts";
import { CaptureSession } from "../../packages/recorder/src/session.ts";

const display = { id: "t", label: "t", x: 0, y: 0, width: 128, height: 72 };
const rate = 5;

async function probe(file: string, args: string[]): Promise<string> {
  return (
    await runProcess({
      executable: "ffprobe",
      args: ["-v", "error", ...args, file],
      maxOutputBytes: 1024 * 1024,
    })
  ).stdout
    .toString()
    .trim();
}

const frames = async (file: string) =>
  Number(
    await probe(file, [
      "-select_streams",
      "v:0",
      "-count_packets",
      "-show_entries",
      "stream=nb_read_packets",
      "-of",
      "csv=p=0",
    ]),
  );

function session(directory: string): CaptureSession {
  return new CaptureSession({
    ffmpeg: "ffmpeg",
    ffprobe: "ffprobe",
    directory,
    request: {
      platform: "test",
      display,
      microphone: testToneInput,
      frameRate: rate,
      rotateSeconds: 2,
    },
  });
}

test("the rotation arguments write a series of closed files", () => {
  assert.equal(
    partTemplate("C:/t/segment-001.mkv"),
    "C:/t/segment-001-%05d.mkv",
  );
  const args = segmentArguments({
    platform: "test",
    display,
    microphone: null,
    frameRate: rate,
    outputPath: "C:/t/segment-001.mkv",
    rotateSeconds: 300,
  });
  const at = args.indexOf("segment");
  assert.equal(args[at - 1], "-f");
  assert.equal(args[args.indexOf("-segment_time") + 1], "300");
  assert.equal(args[args.indexOf("-segment_format") + 1], "matroska");
  assert.equal(args.at(-1), "C:/t/segment-001-%05d.mkv");
  assert.ok(
    !segmentArguments({
      platform: "test",
      display,
      microphone: null,
      frameRate: rate,
      outputPath: "C:/t/segment-001.mkv",
    }).includes("segment"),
  );
});

test(
  "rotation: every closed part plays, parts run on without a gap, Stop joins them with exact sound",
  { timeout: 120_000 },
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "rotate-")));
    try {
      const take = session(root);
      await take.record();
      await new Promise((resolve) => setTimeout(resolve, 9000));
      // While recording: every part but the newest is closed and plays alone.
      const during = (await readdir(root))
        .filter((name) => /^segment-001-\d{5}\.mkv$/u.test(name))
        .sort();
      assert.ok(during.length >= 3, during.join());
      for (const name of during.slice(0, -1))
        assert.ok((await frames(join(root, name))) >= 5, name);
      const finished = await take.stop();
      const saved = JSON.parse(await readFile(finished.record, "utf8")) as {
        segments: {
          rotated: boolean;
          parts: {
            file: string;
            frames: number;
            started_at: string;
            ended_at: string;
          }[];
        }[];
      };
      const parts = saved.segments[0]!.parts;
      assert.ok(parts.length >= 3);
      // Contiguous in time: each part starts where the one before ended, and
      // the frames add up to the take's.
      for (let index = 1; index < parts.length; index += 1)
        assert.equal(parts[index]!.started_at, parts[index - 1]!.ended_at);
      assert.equal(
        parts.reduce((sum, part) => sum + part.frames, 0),
        finished.frames,
      );
      // The joined file: every frame, and sound of exactly the same length.
      assert.equal(await frames(finished.path), finished.frames);
      // Decoded sample count: stereo 16-bit at 48 kHz is 192000 bytes a second.
      const decoded = await runProcess({
        executable: "ffmpeg",
        args: [
          "-v",
          "error",
          "-i",
          finished.path,
          "-map",
          "0:a:0",
          "-ac",
          "2",
          "-ar",
          "48000",
          "-f",
          "s16le",
          "-",
        ],
        maxOutputBytes: 64 * 1024 * 1024,
      });
      const audio = decoded.stdout.length / 192_000;
      assert.ok(
        Math.abs(audio - finished.frames / rate) < 0.0001,
        `${audio} ${finished.frames}`,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test(
  "rotation: a take killed mid-way is recovered from its closed parts",
  { timeout: 120_000 },
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "rotate-kill-")));
    try {
      const take = session(root);
      await take.record();
      await new Promise((resolve) => setTimeout(resolve, 7000));
      const running = (
        take as unknown as {
          current: { child: ChildProcess; done: Promise<void> };
        }
      ).current;
      killProcessTree(running.child);
      await running.done;
      const recovered = await CaptureSession.recover({
        ffmpeg: "ffmpeg",
        ffprobe: "ffprobe",
        directory: root,
      });
      const finished = await recovered.stop();
      // At least the closed parts survive (two seconds each at 5 fps).
      assert.ok(finished.frames >= 20, String(finished.frames));
      assert.equal(await frames(finished.path), finished.frames);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
