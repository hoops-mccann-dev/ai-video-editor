import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import {
  exportDraft,
  planExport,
  type ExportSource,
  type WorkingAudioFormat,
} from "../../packages/media-engine/src/render.ts";
import { probePresentationTiming } from "../../packages/media-engine/src/presentation-timing.ts";
import {
  microphoneSpeechSteps,
  mixStems,
  stemDuckDb,
} from "../../packages/media-engine/src/stem-mix.ts";

const rate = 48_000;
const stereo16: WorkingAudioFormat = {
  sampleRate: rate,
  channels: 2,
  channelLayout: "stereo",
  raw: "s16le",
  bits: 16,
};

async function ffmpeg(args: string[]): Promise<Buffer> {
  return (
    await runProcess({
      executable: "ffmpeg",
      args: ["-hide_banner", "-loglevel", "error", "-nostdin", ...args],
      timeoutMs: 120_000,
      maxOutputBytes: 512 * 1024 * 1024,
    })
  ).stdout;
}

/** Amplitude of `frequency` between two times (Goertzel) in 16-bit mono. */
function level(
  audio: Buffer,
  frequency: number,
  from: number,
  to: number,
  channels = 1,
): number {
  let real = 0;
  let imaginary = 0;
  for (let index = Math.round(from * rate); index < to * rate; index++) {
    const value = audio.readInt16LE(index * channels * 2) / 32768;
    const phase = (2 * Math.PI * frequency * index) / rate;
    real += value * Math.cos(phase);
    imaginary -= value * Math.sin(phase);
  }
  return (2 * Math.hypot(real, imaginary)) / ((to - from) * rate);
}

const within = (actual: number, expected: number, share: number) =>
  assert.ok(
    Math.abs(actual - expected) <= expected * share,
    `${actual} is not within ${share * 100}% of ${expected}`,
  );

/** Raw stereo 16-bit audio: a tone of the given frequency over time ranges. */
function raw(
  seconds: number,
  frequency: number,
  ranges: [number, number][],
  amplitude = 0.3,
): Buffer {
  const total = rate * seconds;
  const buffer = Buffer.alloc(total * 4);
  for (let index = 0; index < total; index++) {
    const time = index / rate;
    const on = ranges.some(([from, to]) => time >= from && time < to);
    const value = on
      ? Math.round(amplitude * Math.sin(2 * Math.PI * frequency * time) * 32767)
      : 0;
    buffer.writeInt16LE(value, index * 4);
    buffer.writeInt16LE(value, index * 4 + 2);
  }
  return buffer;
}

test("the microphone's own noise floor does not count as speech", () => {
  // Steps at -44 dB (a fan) with a few at -20 dB (a voice): above the fixed
  // threshold of -48, but not speech.
  const levels = new Float32Array(1000).fill(-44);
  for (let index = 400; index < 500; index++) levels[index] = -20;
  const steps = microphoneSpeechSteps(levels);
  assert.equal(steps[100], 0);
  assert.equal(steps[450], 1);
  // A clean floor keeps the fixed threshold: quiet speech at -45 counts.
  const clean = new Float32Array(1000).fill(-90);
  for (let index = 400; index < 500; index++) clean[index] = -45;
  assert.equal(microphoneSpeechSteps(clean)[450], 1);
  assert.equal(microphoneSpeechSteps(clean)[100], 0);
  assert.equal(microphoneSpeechSteps(new Float32Array(0)).length, 0);
});

test("the computer sound is ducked by the microphone and set by its level", async () => {
  const root = await mkdtemp(join(tmpdir(), "stem-mix-"));
  try {
    const seconds = 4;
    const voice = join(root, "voice.raw");
    const computer = join(root, "computer.raw");
    // A voice from 1 s to 2.5 s; computer sound all the time.
    await writeFile(voice, raw(seconds, 440, [[1, 2.5]]));
    await writeFile(computer, raw(seconds, 880, [[0, seconds]]));
    const render = async (computerSoundDb: number) => {
      const output = join(root, `mix-${computerSoundDb}.raw`);
      const sha = await mixStems({
        ffmpeg: "ffmpeg",
        audio: stereo16,
        voicePath: voice,
        computerPath: computer,
        outputPath: output,
        staging: root,
        sampleCount: rate * seconds,
        computerSoundDb,
      });
      const bytes = await readFile(output);
      assert.equal(bytes.length, rate * seconds * 4);
      assert.equal(createHash("sha256").update(bytes).digest("hex"), sha);
      return bytes;
    };
    const plain = await render(0);
    const duck = 10 ** (-stemDuckDb / 20);
    // Before the voice and long after it: the computer sound as recorded.
    within(level(plain, 880, 0.1, 0.8, 2), 0.3, 0.05);
    within(level(plain, 880, 3.6, 3.95, 2), 0.3, 0.1);
    // Under the voice: eleven decibels lower; the voice itself is untouched.
    within(level(plain, 880, 1.3, 2.4, 2), 0.3 * duck, 0.2);
    within(level(plain, 440, 1.3, 2.4, 2), 0.3, 0.05);
    assert.ok(stemDuckDb >= 10 && stemDuckDb <= 12);
    // A lower level moves the whole computer sound, ducked or not.
    const lower = await render(-6);
    within(level(lower, 880, 0.1, 0.8, 2), 0.3 * 10 ** (-6 / 20), 0.05);
    within(level(lower, 880, 1.3, 2.4, 2), 0.3 * duck * 10 ** (-6 / 20), 0.2);
    within(level(lower, 440, 1.3, 2.4, 2), 0.3, 0.05);
    // The computer sound comes down before the first word, not after it.
    assert.ok(level(plain, 880, 0.97, 1.0, 2) < 0.3);
    // The release is gradual, not a jump.
    const early = level(plain, 880, 2.55, 2.65, 2);
    assert.ok(early < 0.3 * 0.9 && early > 0.3 * duck);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a voice with no computer sound under it passes through sample for sample", async () => {
  const root = await mkdtemp(join(tmpdir(), "stem-mix-"));
  try {
    const voice = join(root, "voice.raw");
    const computer = join(root, "computer.raw");
    const bytes = raw(3, 440, [[0, 3]], 0.9);
    await writeFile(voice, bytes);
    await writeFile(computer, Buffer.alloc(bytes.length));
    const output = join(root, "mix.raw");
    await mixStems({
      ffmpeg: "ffmpeg",
      audio: stereo16,
      voicePath: voice,
      computerPath: computer,
      outputPath: output,
      staging: root,
      sampleCount: rate * 3,
      computerSoundDb: 0,
    });
    assert.ok(bytes.equals(await readFile(output)));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const ffv1 = [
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
  "-c:a",
  "pcm_s16le",
];

async function recording(
  directory: string,
  name: string,
  seconds: number,
  audio: string,
): Promise<ExportSource> {
  const path = join(directory, name);
  await ffmpeg([
    "-f",
    "lavfi",
    "-i",
    `testsrc2=size=160x90:rate=30:duration=${seconds}`,
    "-f",
    "lavfi",
    "-i",
    audio,
    ...ffv1,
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
    sourceId: name.replace(/\W/gu, "-"),
    path,
    sha256: createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
    probe,
    timing: await probePresentationTiming("ffprobe", path, video),
  };
}

/** The exported master's left channel as 16-bit mono samples. */
async function leftChannel(master: string): Promise<Buffer> {
  return ffmpeg([
    "-i",
    master,
    "-map",
    "0:a:0",
    "-af",
    "pan=mono|c0=c0",
    "-f",
    "s16le",
    "-",
  ]);
}

test(
  "an export uses the separate sound files: voice on top, computer sound lowered under it, other sources untouched",
  { timeout: 240_000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "stem-export-"));
    try {
      const voiceTone = "0.3*sin(2*PI*440*t)*lt(t\\,3)";
      const gameTone = "0.3*sin(2*PI*880*t)";
      // A mono microphone is placed in both channels at -3 dB, as the
      // recorder's own mix places it, so the stem keeps that level.
      const placedTone = "0.21213203*sin(2*PI*440*t)*lt(t\\,3)";
      const placed = 0.3 * Math.SQRT1_2;
      // The recording's own audio holds both sounds; the stems are the two
      // sounds on their own (the microphone mono, as recorded).
      const take = await recording(
        directory,
        "take.mkv",
        6,
        `aevalsrc=${placedTone}+${gameTone}|${placedTone}+${gameTone}:s=48000:d=6`,
      );
      const microphone = join(directory, "microphone.mka");
      await ffmpeg([
        "-f",
        "lavfi",
        "-i",
        `aevalsrc=${voiceTone}:s=48000:d=6`,
        "-c:a",
        "pcm_s16le",
        microphone,
      ]);
      const computerSound = join(directory, "computer-sound.mka");
      await ffmpeg([
        "-f",
        "lavfi",
        "-i",
        `aevalsrc=${gameTone}|${gameTone}:s=48000:d=6`,
        "-c:a",
        "pcm_s16le",
        computerSound,
      ]);
      const stems = {
        sources: {
          [take.sourceId]: {
            microphonePath: microphone,
            computerSoundPath: computerSound,
          },
        },
        computerSoundDb: 0,
      };
      const duck = 10 ** (-stemDuckDb / 20);

      // A whole recording: 0–3 s with the voice, 3–6 s without.
      const whole = planExport(
        [
          {
            sourceId: take.sourceId,
            sourceStartUs: 0,
            sourceEndUs: 6_000_000,
          },
        ],
        [take],
      );
      const plainMaster = join(directory, "plain.mkv");
      const plain = await exportDraft({
        plan: whole,
        profile: "lossless_master",
        outputPath: plainMaster,
        replace: false,
      });
      assert.equal(plain.samplesEqual, true);
      // Without the files nothing is ducked: the recording's own audio.
      const unchanged = await leftChannel(plainMaster);
      within(level(unchanged, 880, 1.2, 2.5), 0.3, 0.05);
      within(level(unchanged, 440, 1.2, 2.5), placed, 0.05);

      const master = join(directory, "stems.mkv");
      const evidence = await exportDraft({
        plan: whole,
        profile: "lossless_master",
        outputPath: master,
        replace: false,
        stems,
      });
      // The master decodes to exactly the mix that was rendered.
      assert.equal(evidence.samplesEqual, true);
      assert.equal(evidence.audioSampleCount, whole.sampleCount);
      const mixed = await leftChannel(master);
      within(level(mixed, 440, 1.2, 2.5), placed, 0.05);
      within(level(mixed, 880, 1.2, 2.5), 0.3 * duck, 0.2);
      within(level(mixed, 880, 4.2, 5.8), 0.3, 0.08);
      within(
        level(mixed, 440, 1.2, 2.5),
        level(unchanged, 440, 1.2, 2.5),
        0.05,
      );

      // The computer sound level sets it against the voice, and the same
      // export with the files lowered 6 dB is lower everywhere.
      const quiet = join(directory, "quiet.mkv");
      assert.equal(
        (
          await exportDraft({
            plan: whole,
            profile: "lossless_master",
            outputPath: quiet,
            replace: false,
            stems: { ...stems, computerSoundDb: -6 },
          })
        ).samplesEqual,
        true,
      );
      const lowered = await leftChannel(quiet);
      within(level(lowered, 880, 4.2, 5.8), 0.3 * 10 ** (-6 / 20), 0.05);
      within(level(lowered, 440, 1.2, 2.5), placed, 0.05);

      // Cuts apply to the files exactly as to the recording: 0.5–2 s with the
      // voice, then 4–5.5 s without it, then a second recording that has no
      // separate files and keeps its own audio.
      const other = await recording(
        directory,
        "other.mkv",
        3,
        `aevalsrc=${placedTone}+${gameTone}|${placedTone}+${gameTone}:s=48000:d=3`,
      );
      const cut = planExport(
        [
          {
            sourceId: take.sourceId,
            sourceStartUs: 500_000,
            sourceEndUs: 2_000_000,
          },
          {
            sourceId: take.sourceId,
            sourceStartUs: 4_000_000,
            sourceEndUs: 5_500_000,
          },
          {
            sourceId: other.sourceId,
            sourceStartUs: 0,
            sourceEndUs: 2_000_000,
          },
        ],
        [take, other],
      );
      const cutMaster = join(directory, "cut.mkv");
      const cutEvidence = await exportDraft({
        plan: cut,
        profile: "lossless_master",
        outputPath: cutMaster,
        replace: false,
        stems,
      });
      assert.equal(cutEvidence.samplesEqual, true);
      const joined = await leftChannel(cutMaster);
      // 0–1.5 s: the voice with the computer sound lowered under it (the
      // first half second of the take's voice is already speaking).
      within(level(joined, 440, 0.3, 1.4), placed, 0.05);
      within(level(joined, 880, 0.3, 1.4), 0.3 * duck, 0.25);
      // 1.5–3 s: no voice; the computer sound is back to full.
      within(level(joined, 880, 2.6, 2.95), 0.3, 0.1);
      assert.ok(level(joined, 440, 2.6, 2.95) < 0.01);
      // 3–5 s: the recording without files: both sounds as recorded, not ducked.
      within(level(joined, 440, 3.2, 4.8), placed, 0.05);
      within(level(joined, 880, 3.2, 4.8), 0.3, 0.05);

      // Files are used only for the recordings they belong to:
      // a plan that names none of them keeps its own audio.
      const unused = join(directory, "unused.mkv");
      assert.equal(
        (
          await exportDraft({
            plan: planExport(
              [
                {
                  sourceId: other.sourceId,
                  sourceStartUs: 0,
                  sourceEndUs: 2_000_000,
                },
              ],
              [other],
            ),
            profile: "lossless_master",
            outputPath: unused,
            replace: false,
            stems,
          })
        ).samplesEqual,
        true,
      );
      within(level(await leftChannel(unused), 880, 0.5, 1.5), 0.3, 0.05);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
