import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DesktopStemPreviews } from "../../apps/desktop/src/stem-previews.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import { createStemPreview } from "../../packages/media-engine/src/preview-mix.ts";
import type { WorkingAudioFormat } from "../../packages/media-engine/src/render.ts";
import { mixStems } from "../../packages/media-engine/src/stem-mix.ts";

const rate = 44_100;
const exportFormat: WorkingAudioFormat = {
  sampleRate: 48_000,
  channels: 2,
  channelLayout: "stereo",
  raw: "s16le",
  bits: 16,
};

async function ffmpeg(args: string[], output = false): Promise<Buffer> {
  const result = await runProcess({
    executable: "ffmpeg",
    args: ["-hide_banner", "-loglevel", "error", "-nostdin", ...args],
    timeoutMs: 120_000,
    maxOutputBytes: 256 * 1024 * 1024,
  });
  return output ? result.stdout : Buffer.alloc(0);
}

const sha = async (file: string) =>
  createHash("sha256")
    .update(await readFile(file))
    .digest("hex");

/** Amplitude of `frequency` between two times (Goertzel), mono 16-bit. */
function level(audio: Buffer, frequency: number, from: number, to: number) {
  let real = 0;
  let imaginary = 0;
  for (let index = Math.round(from * rate); index < to * rate; index++) {
    const value = audio.readInt16LE(index * 2) / 32768;
    const phase = (2 * Math.PI * frequency * index) / rate;
    real += value * Math.cos(phase);
    imaginary -= value * Math.sin(phase);
  }
  return (2 * Math.hypot(real, imaginary)) / ((to - from) * rate);
}

const db = (value: number, reference: number) =>
  20 * Math.log10(value / reference);

/** The audio of a preview copy as mono 16-bit samples at `rate`. */
const heard = (file: string) =>
  ffmpeg(
    [
      "-i",
      file,
      "-map",
      "0:a:0",
      "-ac",
      "1",
      "-ar",
      String(rate),
      "-f",
      "s16le",
      "-",
    ],
    true,
  );

interface Fixture {
  root: string;
  video: string;
  microphone: string;
  computer: string;
}

/** A 6 s video (carrying a loud original mix), a voice from 1 to 2.5 s and
 * computer sound all the time. */
async function fixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), "stem-preview-"));
  const video = join(root, "take.mp4");
  const microphone = join(root, "mic.wav");
  const computer = join(root, "computer.wav");
  await ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=160x90:rate=10:duration=6",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=1000:sample_rate=48000:duration=6",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    video,
  ]);
  await ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000:duration=6",
    "-af",
    "volume=2.4,volume=enable='lt(t,1)+gte(t,2.5)':volume=0",
    microphone,
  ]);
  await ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=880:sample_rate=48000:duration=6",
    "-af",
    "volume=2.4",
    computer,
  ]);
  return { root, video, microphone, computer };
}

test("the preview audio follows the computer sound level and the ducking", async () => {
  const { root, video, microphone, computer } = await fixture();
  try {
    const make = async (computerSoundDb: number) => {
      const output = join(root, `preview-${computerSoundDb}.mp4`);
      await createStemPreview({
        ffmpeg: "ffmpeg",
        videoPath: video,
        microphonePath: microphone,
        computerSoundPath: computer,
        computerSoundDb,
        outputPath: output,
        staging: root,
      });
      return heard(output);
    };
    const plain = await make(0);
    const lowered = await make(-12);
    const raised = await make(6);
    // Computer sound alone (5 to 5.9 s): set by the level, in dB.
    const base = level(plain, 880, 5, 5.9);
    assert.ok(base > 0.15 && base < 0.3, `${base}`);
    assert.ok(Math.abs(db(level(lowered, 880, 5, 5.9), base) + 12) < 1);
    assert.ok(Math.abs(db(level(raised, 880, 5, 5.9), base) - 6) < 1);
    // Under the voice (1.3 to 2.2 s) it is lowered by 11 dB more.
    const ducked = level(plain, 880, 1.3, 2.2);
    assert.ok(Math.abs(db(ducked, base) + 11) < 1.5, `${db(ducked, base)}`);
    assert.ok(
      Math.abs(db(level(lowered, 880, 1.3, 2.2), base) + 23) < 1.5,
      "the level and the ducking add",
    );
    // The voice keeps its level whatever the computer sound does.
    const voice = level(plain, 440, 1.3, 2.2);
    assert.ok(voice > 0.15 && voice < 0.3, `${voice}`);
    within(level(lowered, 440, 1.3, 2.2), voice);
    // The original mix (1 kHz) is not in the preview at all.
    assert.ok(level(plain, 1000, 0.2, 3.9) < 0.01);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function within(actual: number, expected: number) {
  assert.ok(
    Math.abs(actual - expected) <= expected * 0.05,
    `${actual} is not within 5% of ${expected}`,
  );
}

test("the preview copies the video untouched and the export mix is unchanged", async () => {
  const { root, video, microphone, computer } = await fixture();
  try {
    const before = [
      await sha(video),
      await sha(microphone),
      await sha(computer),
    ];
    const exportMix = async (name: string) => {
      // The export's own mix of the same stems, at the export's format.
      const voiceRaw = join(root, `${name}-voice.raw`);
      const computerRaw = join(root, `${name}-computer.raw`);
      for (const [input, output] of [
        [microphone, voiceRaw],
        [computer, computerRaw],
      ] as const)
        await ffmpeg([
          "-i",
          input,
          "-ar",
          "48000",
          "-ac",
          "2",
          "-c:a",
          "pcm_s16le",
          "-f",
          "s16le",
          output,
        ]);
      const mixed = join(root, `${name}-mix.raw`);
      return mixStems({
        ffmpeg: "ffmpeg",
        audio: exportFormat,
        voicePath: voiceRaw,
        computerPath: computerRaw,
        outputPath: mixed,
        staging: root,
        sampleCount: 48_000 * 6,
        computerSoundDb: -6,
      });
    };
    const first = await exportMix("a");
    const preview = join(root, "preview.mp4");
    await createStemPreview({
      ffmpeg: "ffmpeg",
      videoPath: video,
      microphonePath: microphone,
      computerSoundPath: computer,
      computerSoundDb: -6,
      outputPath: preview,
      staging: root,
    });
    assert.equal(await exportMix("b"), first, "export mix is deterministic");
    assert.deepEqual(
      [await sha(video), await sha(microphone), await sha(computer)],
      before,
      "source and stem files are never changed",
    );
    // The video stream is copied: the same codec and the same packets.
    const packets = async (file: string) =>
      (
        await ffmpeg(
          ["-i", file, "-map", "0:v:0", "-c", "copy", "-f", "md5", "-"],
          true,
        )
      ).toString();
    assert.equal(await packets(preview), await packets(video));
    // Nothing is left behind in the staging folder.
    assert.deepEqual(
      (await readdir(root)).filter(
        (name) => name.startsWith("preview-") || name.endsWith(".partial.mp4"),
      ),
      [],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the desktop preview remakes the copy when the level changes", async () => {
  const { root, video, microphone, computer } = await fixture();
  try {
    const previews = new DesktopStemPreviews({
      root: join(root, "stem-previews"),
      stems: async (sourceId) =>
        sourceId === "take"
          ? { microphonePath: microphone, computerSoundPath: computer }
          : null,
    });
    const base = { path: video, mime: "video/mp4" };
    const at0 = await previews.resolve("take", base, 0);
    assert.notEqual(at0.path, video);
    const first = level(await heard(at0.path), 880, 5, 5.9);
    const lower = await previews.resolve("take", base, -12);
    assert.notEqual(lower.path, at0.path);
    const second = level(await heard(lower.path), 880, 5, 5.9);
    assert.ok(Math.abs(db(second, first) + 12) < 1);
    // The same request again uses the same copy, and only one is kept.
    assert.equal((await previews.resolve("take", base, -12)).path, lower.path);
    assert.deepEqual(await readdir(join(root, "stem-previews")), [
      lower.path.split(/[\\/]/u).pop(),
    ]);
    // A source without separate sounds plays as it is.
    assert.deepEqual(await previews.resolve("other", base, -12), base);
    previews.close();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the export audio path does not read preview copies", async () => {
  // The preview is display only (docs/15): the export imports the stem mix,
  // never the preview module or the preview copies.
  const exportSource = await readFile(
    new URL("../../apps/desktop/src/export.ts", import.meta.url),
    "utf8",
  );
  const render = await readFile(
    new URL("../../packages/media-engine/src/render.ts", import.meta.url),
    "utf8",
  );
  for (const text of [exportSource, render])
    assert.doesNotMatch(text, /preview-mix|stem-previews/u);
});
