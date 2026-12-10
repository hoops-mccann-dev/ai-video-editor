import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  DesktopWaveforms,
  decodePeaks,
  encodePeaks,
} from "../../apps/desktop/src/waveforms.ts";
import {
  assertGainRange,
  assertGainRanges,
  gainIntervals,
  windowGainIntervals,
} from "../../packages/domain/src/gain.ts";
import {
  assertWaveformRequest,
  assertWaveformView,
} from "../../packages/domain/src/waveform-view.ts";
import { applyGainSpans } from "../../packages/media-engine/src/gain-ranges.ts";
import { createStemPreview } from "../../packages/media-engine/src/preview-mix.ts";
import { probePresentationTiming } from "../../packages/media-engine/src/presentation-timing.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import {
  exportDraft,
  planExport,
  type ExportSource,
  type WorkingAudioFormat,
} from "../../packages/media-engine/src/render.ts";
import { computePeaks } from "../../packages/media-engine/src/waveform.ts";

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
      maxOutputBytes: 256 * 1024 * 1024,
    })
  ).stdout;
}

/** Amplitude of `frequency` between two times (Goertzel); interleaved s16. */
function level(
  audio: Buffer,
  frequency: number,
  from: number,
  to: number,
  channels = 1,
  sampleRate = rate,
): number {
  let real = 0;
  let imaginary = 0;
  for (
    let index = Math.round(from * sampleRate);
    index < to * sampleRate;
    index++
  ) {
    const value = audio.readInt16LE(index * channels * 2) / 32768;
    const phase = (2 * Math.PI * frequency * index) / sampleRate;
    real += value * Math.cos(phase);
    imaginary -= value * Math.sin(phase);
  }
  return (2 * Math.hypot(real, imaginary)) / ((to - from) * sampleRate);
}

const near = (actual: number, expected: number, tolerance: number) =>
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} is not within ${tolerance} of ${expected}`,
  );
const db = (value: number, reference: number) =>
  20 * Math.log10(value / reference);

/** Raw interleaved stereo s16: one tone for `seconds`. */
function tone(seconds: number, frequency: number, amplitude = 0.3): Buffer {
  const total = Math.round(rate * seconds);
  const buffer = Buffer.alloc(total * 4);
  for (let index = 0; index < total; index++) {
    const value = Math.round(
      amplitude * Math.sin((2 * Math.PI * frequency * index) / rate) * 32767,
    );
    buffer.writeInt16LE(value, index * 4);
    buffer.writeInt16LE(value, index * 4 + 2);
  }
  return buffer;
}

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

const range = {
  gain_id: "gain-001",
  source_id: "source-a",
  source_start_us: 1_000_000,
  source_end_us: 2_000_000,
  gain_db: -6,
};

test("a gain is a bounded, non-zero, half-dB range of one source that does not overlap another", () => {
  assertGainRange(range);
  assertGainRange({ ...range, gain_db: 12 });
  assertGainRange({ ...range, gain_db: -24 });
  assertGainRange({ ...range, gain_db: 3.5 });
  for (const bad of [
    { ...range, gain_db: 0 },
    { ...range, gain_db: 12.5 },
    { ...range, gain_db: -24.5 },
    { ...range, gain_db: 1.25 },
    { ...range, gain_db: Number.NaN },
    { ...range, source_end_us: 1_050_000 },
    { ...range, source_start_us: -1 },
    { ...range, gain_id: "../x" },
    { ...range, extra: true },
    { gain_id: "gain-001" },
    null,
  ])
    assert.throws(() => assertGainRange(bad), /Invalid gain/u);
  const sources = [
    { source_id: "source-a", source_start_us: 0, source_end_us: 5_000_000 },
  ];
  assertGainRanges([], sources);
  assertGainRanges(
    [
      range,
      {
        ...range,
        gain_id: "gain-002",
        source_start_us: 2_000_000,
        source_end_us: 3_000_000,
      },
    ],
    sources,
  );
  for (const bad of [
    [range, { ...range, source_start_us: 1_500_000, source_end_us: 2_500_000 }],
    [range, { ...range }],
    [{ ...range, source_end_us: 6_000_000 }],
    [{ ...range, source_id: "source-b" }],
  ])
    assert.throws(() => assertGainRanges(bad, sources), /Invalid gain/u);
});

test("gain stretches follow cuts and speed, hold through a cut inside them and ramp only at real edges", () => {
  const clips = (list: [number, number, number][]) => {
    let at = 0;
    return list.map(([from, to, speed]) => {
      const length = Math.ceil((to - from) / speed);
      const clip = {
        sourceId: "source-a",
        sourceStartUs: from,
        sourceEndUs: to,
        timelineStartUs: at,
        timelineEndUs: at + length,
        ...(speed > 1 ? { speed } : {}),
      };
      at += length;
      return clip;
    });
  };
  // Whole range kept: one stretch, ramped at both ends.
  assert.deepEqual(gainIntervals([range], clips([[0, 5_000_000, 1]])), [
    {
      gainId: "gain-001",
      startUs: 1_000_000,
      endUs: 2_000_000,
      gainDb: -6,
      rampIn: true,
      rampOut: true,
    },
  ]);
  // A cut inside the range (1.4-1.6 s removed): the two pieces join, so the
  // level holds through the cut and only the real ends ramp.
  assert.deepEqual(
    gainIntervals(
      [range],
      clips([
        [0, 1_400_000, 1],
        [1_600_000, 5_000_000, 1],
      ]),
    ),
    [
      {
        gainId: "gain-001",
        startUs: 1_000_000,
        endUs: 1_800_000,
        gainDb: -6,
        rampIn: true,
        rampOut: true,
      },
    ],
  );
  // The start cut away: only the rest remains and it does not ramp in.
  assert.deepEqual(gainIntervals([range], clips([[1_300_000, 5_000_000, 1]])), [
    {
      gainId: "gain-001",
      startUs: 0,
      endUs: 700_000,
      gainDb: -6,
      rampIn: false,
      rampOut: true,
    },
  ]);
  // Sped up 2x: the stretch lasts half as long.
  assert.deepEqual(gainIntervals([range], clips([[0, 5_000_000, 2]])), [
    {
      gainId: "gain-001",
      startUs: 500_000,
      endUs: 1_000_000,
      gainDb: -6,
      rampIn: true,
      rampOut: true,
    },
  ]);
  // A different source is untouched.
  assert.deepEqual(
    gainIntervals(
      [{ ...range, source_id: "source-b" }],
      clips([[0, 5_000_000, 1]]),
    ),
    [],
  );
  // A window cuts the stretch and moves it; cut edges do not ramp.
  const whole = gainIntervals([range], clips([[0, 5_000_000, 1]]));
  assert.deepEqual(windowGainIntervals(whole, 1_500_000, 4_000_000), [
    {
      gainId: "gain-001",
      startUs: 0,
      endUs: 500_000,
      gainDb: -6,
      rampIn: false,
      rampOut: true,
    },
  ]);
  assert.deepEqual(windowGainIntervals(whole, 2_000_000, 3_000_000), []);
});

test("applying gain changes only the chosen range, by exactly the set dB, without a click", async () => {
  const directory = await mkdtemp(join(tmpdir(), "gain-apply-"));
  try {
    const file = join(directory, "audio.raw");
    const original = tone(2, 440);
    await writeFile(file, original);
    const hash = await applyGainSpans({
      audio: stereo16,
      audioPath: file,
      sampleCount: rate * 2,
      spans: [
        {
          startUs: 500_000,
          endUs: 1_500_000,
          gainDb: -12,
          rampIn: true,
          rampOut: true,
        },
      ],
    });
    const changed = await readFile(file);
    assert.equal(changed.length, original.length);
    assert.equal(sha(changed), hash);
    // Outside the range, and outside its ramps' reach, bytes are identical.
    const first = Math.round(0.5 * rate) * 4;
    const last = Math.round(1.5 * rate) * 4;
    assert.ok(changed.subarray(0, first).equals(original.subarray(0, first)));
    assert.ok(changed.subarray(last).equals(original.subarray(last)));
    // Inside, after the ramp: exactly the set level.
    const base = level(original, 440, 0.7, 1.3, 2);
    near(db(level(changed, 440, 0.7, 1.3, 2), base), -12, 0.1);
    // No click: the largest step between neighbouring samples is no bigger
    // than the tone's own, at the edges and everywhere.
    const step = (audio: Buffer) => {
      let largest = 0;
      for (let index = 1; index < audio.length / 4; index++)
        largest = Math.max(
          largest,
          Math.abs(
            audio.readInt16LE(index * 4) - audio.readInt16LE((index - 1) * 4),
          ),
        );
      return largest;
    };
    assert.ok(
      step(changed) <= step(original) * 1.02,
      `${step(changed)} > ${step(original)}`,
    );
    // A range cut by a window does not ramp at that edge.
    await writeFile(file, original);
    await applyGainSpans({
      audio: stereo16,
      audioPath: file,
      sampleCount: rate * 2,
      spans: [
        {
          startUs: 0,
          endUs: 1_000_000,
          gainDb: -12,
          rampIn: false,
          rampOut: true,
        },
      ],
    });
    const edge = await readFile(file);
    assert.equal(
      edge.readInt16LE(4 * 100),
      Math.round(original.readInt16LE(4 * 100) * 10 ** (-12 / 20)),
    );
    // Loud audio boosted past full scale is clipped, not wrapped.
    const loud = tone(1, 440, 0.9);
    await writeFile(file, loud);
    await applyGainSpans({
      audio: stereo16,
      audioPath: file,
      sampleCount: rate,
      spans: [
        {
          startUs: 100_000,
          endUs: 900_000,
          gainDb: 12,
          rampIn: true,
          rampOut: true,
        },
      ],
    });
    const boosted = await readFile(file);
    let peak = 0;
    for (let index = 0; index < boosted.length / 4; index++)
      peak = Math.max(peak, Math.abs(boosted.readInt16LE(index * 4)));
    assert.ok(peak >= 32767);
    // Float audio is multiplied without rounding.
    const floats = Buffer.alloc(8 * 100 * 4);
    for (let index = 0; index < 800; index++)
      floats.writeFloatLE(0.5, index * 4);
    await writeFile(file, floats);
    await applyGainSpans({
      audio: { ...stereo16, raw: "f32le", bits: 32 },
      audioPath: file,
      sampleCount: 400,
      spans: [
        { startUs: 0, endUs: 8_333, gainDb: -6, rampIn: false, rampOut: false },
      ],
    });
    const out = await readFile(file);
    assert.ok(Math.abs(out.readFloatLE(0) - 0.5 * 10 ** (-6 / 20)) < 1e-6);
    // No spans, or none inside the audio: unchanged.
    await writeFile(file, original);
    await applyGainSpans({
      audio: stereo16,
      audioPath: file,
      sampleCount: rate * 2,
      spans: [],
    });
    assert.ok((await readFile(file)).equals(original));
  } finally {
    await rm(directory, { recursive: true, force: true });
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
    sha256: sha(await readFile(path)),
    probe,
    timing: await probePresentationTiming("ffprobe", path, video),
  };
}

const leftChannel = (master: string) =>
  ffmpeg([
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

test(
  "an export raises and lowers a part by the set dB, leaves the rest alone and keeps the stems' balance",
  { timeout: 240_000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "gain-export-"));
    try {
      const take = await recording(
        directory,
        "take.mkv",
        6,
        `aevalsrc=0.2*sin(2*PI*440*t)|0.2*sin(2*PI*440*t):s=48000:d=6`,
      );
      const before = await readFile(take.path);
      const whole = planExport(
        [{ sourceId: take.sourceId, sourceStartUs: 0, sourceEndUs: 6_000_000 }],
        [take],
      );
      const render = async (
        name: string,
        gains?: Parameters<typeof exportDraft>[0]["gains"],
      ) => {
        const master = join(directory, name);
        const evidence = await exportDraft({
          plan: whole,
          profile: "lossless_master",
          outputPath: master,
          replace: false,
          ...(gains ? { gains } : {}),
        });
        assert.equal(evidence.samplesEqual, true);
        assert.equal(evidence.audioSampleCount, whole.sampleCount);
        return leftChannel(master);
      };
      const plain = await render("plain.mkv");
      const gained = await render("gained.mkv", [
        {
          startUs: 1_000_000,
          endUs: 2_500_000,
          gainDb: 6,
          rampIn: true,
          rampOut: true,
        },
        {
          startUs: 4_000_000,
          endUs: 5_000_000,
          gainDb: -12,
          rampIn: true,
          rampOut: true,
        },
      ]);
      const base = level(plain, 440, 1.2, 2.3);
      near(db(level(gained, 440, 1.2, 2.3), base), 6, 0.1);
      near(db(level(gained, 440, 4.2, 4.8), base), -12, 0.1);
      // Outside the ranges the master's samples are the plain export's.
      const bytes = (from: number, to: number, audio: Buffer) =>
        audio.subarray(Math.round(from * rate) * 2, Math.round(to * rate) * 2);
      for (const [from, to] of [
        [0, 0.99],
        [2.52, 3.99],
        [5.01, 6],
      ] as const)
        assert.ok(
          bytes(from, to, gained).equals(bytes(from, to, plain)),
          `${from}-${to}`,
        );
      assert.ok((await readFile(take.path)).equals(before));

      // A recording with separate files: the gain moves voice and computer
      // sound together, so their balance (the Computer sound level) is kept.
      const stemTake = await recording(
        directory,
        "stem-take.mkv",
        4,
        "aevalsrc=0.2*sin(2*PI*440*t)+0.2*sin(2*PI*880*t)|0.2*sin(2*PI*440*t)+0.2*sin(2*PI*880*t):s=48000:d=4",
      );
      const microphone = join(directory, "mic.mka");
      const computer = join(directory, "computer.mka");
      await ffmpeg([
        "-f",
        "lavfi",
        "-i",
        "aevalsrc=0.2*sin(2*PI*440*t):s=48000:d=4",
        "-c:a",
        "pcm_s16le",
        microphone,
      ]);
      await ffmpeg([
        "-f",
        "lavfi",
        "-i",
        "aevalsrc=0.2*sin(2*PI*880*t)|0.2*sin(2*PI*880*t):s=48000:d=4",
        "-c:a",
        "pcm_s16le",
        computer,
      ]);
      const stemPlan = planExport(
        [
          {
            sourceId: stemTake.sourceId,
            sourceStartUs: 0,
            sourceEndUs: 4_000_000,
          },
        ],
        [stemTake],
      );
      const stems = {
        sources: {
          [stemTake.sourceId]: {
            microphonePath: microphone,
            computerSoundPath: computer,
          },
        },
        computerSoundDb: 0,
      };
      const stemRender = async (
        name: string,
        gains?: Parameters<typeof exportDraft>[0]["gains"],
      ) => {
        const master = join(directory, name);
        assert.equal(
          (
            await exportDraft({
              plan: stemPlan,
              profile: "lossless_master",
              outputPath: master,
              replace: false,
              stems,
              ...(gains ? { gains } : {}),
            })
          ).samplesEqual,
          true,
        );
        return leftChannel(master);
      };
      const stemPlain = await stemRender("stem-plain.mkv");
      const stemGained = await stemRender("stem-gained.mkv", [
        {
          startUs: 1_000_000,
          endUs: 3_000_000,
          gainDb: -6,
          rampIn: true,
          rampOut: true,
        },
      ]);
      // Voice (440 Hz) and computer sound (880 Hz) both fall by 6 dB in the
      // part (the computer sound is 11 dB ducked while the voice speaks).
      for (const frequency of [440, 880])
        near(
          db(
            level(stemGained, frequency, 1.3, 2.7),
            level(stemPlain, frequency, 1.3, 2.7),
          ),
          -6,
          0.2,
        );
      assert.ok(bytes(0, 0.99, stemGained).equals(bytes(0, 0.99, stemPlain)));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test(
  "a stem preview applies the source-time gains to its mix",
  { timeout: 120_000 },
  async () => {
    const root = await mkdtemp(join(tmpdir(), "gain-preview-"));
    try {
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
        "anullsrc=r=48000:cl=mono",
        "-t",
        "6",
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
      const heard = async (
        gains: Parameters<typeof createStemPreview>[0]["gains"],
      ) => {
        const output = join(root, `preview-${gains?.length ?? 0}.mp4`);
        await createStemPreview({
          ffmpeg: "ffmpeg",
          videoPath: video,
          microphonePath: microphone,
          computerSoundPath: computer,
          computerSoundDb: 0,
          outputPath: output,
          staging: root,
          ...(gains ? { gains } : {}),
        });
        return ffmpeg([
          "-i",
          output,
          "-map",
          "0:a:0",
          "-ac",
          "1",
          "-ar",
          "44100",
          "-f",
          "s16le",
          "-",
        ]);
      };
      const plain = await heard(undefined);
      const gained = await heard([
        {
          startUs: 2_000_000,
          endUs: 4_000_000,
          gainDb: 6,
          rampIn: true,
          rampOut: true,
        },
      ]);
      const at = (audio: Buffer, from: number, to: number) =>
        level(audio, 880, from, to, 1, 44_100);
      assert.ok(
        Math.abs(db(at(gained, 2.3, 3.7), at(plain, 2.3, 3.7)) - 6) < 1,
      );
      assert.ok(Math.abs(db(at(gained, 4.5, 5.8), at(plain, 4.5, 5.8))) < 0.5);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test("peaks summarise audio at 100 per second as min/max bytes, mixing stems, and never touch the file", async () => {
  const directory = await mkdtemp(join(tmpdir(), "peaks-"));
  try {
    // 0.5 amplitude 440 Hz tone for 1 s then silence for 1 s.
    const voice = join(directory, "voice.wav");
    await ffmpeg([
      "-f",
      "lavfi",
      "-i",
      "aevalsrc=0.5*sin(2*PI*440*t)*lt(t\\,1):s=48000:d=2",
      "-c:a",
      "pcm_s16le",
      voice,
    ]);
    const before = sha(await readFile(voice));
    const summary = await computePeaks({ ffmpeg: "ffmpeg", inputs: [voice] });
    assert.equal(summary.peaksPerSecond, 100);
    assert.equal(summary.count, 200);
    assert.equal(summary.data.length, 400);
    for (let index = 0; index < 100; index++) {
      const min = summary.data[index * 2]!;
      const max = summary.data[index * 2 + 1]!;
      assert.ok(max <= 64 && max >= 56, `max ${max} at ${index}`);
      assert.ok(min >= -64 && min <= -56, `min ${min} at ${index}`);
    }
    for (let index = 101; index < 200; index++) {
      assert.equal(summary.data[index * 2], 0);
      assert.equal(summary.data[index * 2 + 1], 0);
    }
    // A recording's two stem files are summed like the export's mix.
    const computer = join(directory, "computer.wav");
    await ffmpeg([
      "-f",
      "lavfi",
      "-i",
      "aevalsrc=0.25*sin(2*PI*440*t)|0.25*sin(2*PI*440*t):s=44100:d=2",
      "-c:a",
      "pcm_s16le",
      computer,
    ]);
    const mixed = await computePeaks({
      ffmpeg: "ffmpeg",
      inputs: [voice, computer],
    });
    assert.equal(mixed.count, 200);
    // In phase: 0.5 + 0.25 = 0.75 of full scale (about 96 of 127).
    assert.ok(mixed.data[20 * 2 + 1]! >= 90 && mixed.data[20 * 2 + 1]! <= 100);
    assert.ok(mixed.data[150 * 2 + 1]! <= 33 && mixed.data[150 * 2 + 1]! >= 29);
    assert.equal(sha(await readFile(voice)), before);
    // Bad requests are refused.
    await assert.rejects(computePeaks({ ffmpeg: "ffmpeg", inputs: [] }));
    await assert.rejects(
      computePeaks({ ffmpeg: "ffmpeg", inputs: [voice], peaksPerSecond: 7 }),
    );
    await assert.rejects(
      computePeaks({
        ffmpeg: "ffmpeg",
        inputs: [join(directory, "missing.wav")],
      }),
    );
    // The cache file format round-trips and rejects damage.
    const encoded = encodePeaks(summary);
    assert.deepEqual(decodePeaks(encoded)?.data, summary.data);
    assert.equal(decodePeaks(encoded.subarray(0, encoded.length - 1)), null);
    assert.equal(decodePeaks(Buffer.alloc(40)), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the peaks cache is reused, rebuilt when the audio changes or the file is damaged, and old files are removed", async () => {
  const directory = await mkdtemp(join(tmpdir(), "peaks-cache-"));
  try {
    const audio = join(directory, "voice.wav");
    const make = (seconds: number) =>
      ffmpeg([
        "-y",
        "-f",
        "lavfi",
        "-i",
        `sine=frequency=440:sample_rate=48000:duration=${seconds}`,
        "-c:a",
        "pcm_s16le",
        audio,
      ]);
    await make(1);
    const root = join(directory, "waveforms");
    const waveforms = new DesktopWaveforms({ root });
    const first = await waveforms.get("source-a", { paths: [audio] });
    assert.equal(first.count, 100);
    assert.equal(waveforms.computed, 1);
    // Two requests at once share one computation; later ones read the cache.
    const [again, concurrent] = await Promise.all([
      waveforms.get("source-a", { paths: [audio] }),
      waveforms.get("source-a", { paths: [audio] }),
    ]);
    assert.deepEqual(again.data, first.data);
    assert.deepEqual(concurrent.data, first.data);
    assert.equal(waveforms.computed, 1);
    const fresh = new DesktopWaveforms({ root });
    assert.deepEqual(
      (await fresh.get("source-a", { paths: [audio] })).data,
      first.data,
    );
    assert.equal(fresh.computed, 0);
    const files = await readdir(root);
    assert.equal(files.length, 1);
    // A damaged cache file is rebuilt.
    await writeFile(join(root, files[0]!), Buffer.from("not peaks"));
    const repaired = new DesktopWaveforms({ root });
    assert.equal(
      (await repaired.get("source-a", { paths: [audio] })).count,
      100,
    );
    assert.equal(repaired.computed, 1);
    // Changed audio (new size) makes a new summary and removes the old file.
    await make(2);
    const changed = await repaired.get("source-a", { paths: [audio] });
    assert.equal(changed.count, 200);
    assert.equal(repaired.computed, 2);
    const after = await readdir(root);
    assert.equal(after.length, 1);
    assert.notEqual(after[0], files[0]);
    // A changed modification time alone also invalidates.
    await utimes(audio, new Date(2020, 1, 1), new Date(2020, 1, 1));
    await repaired.get("source-a", { paths: [audio] });
    assert.equal(repaired.computed, 3);
    // Another source's summaries are left alone.
    await repaired.get("source-b", { paths: [audio] });
    assert.equal((await readdir(root)).length, 2);
    await assert.rejects(
      repaired.get("source-a", { paths: [join(directory, "gone.wav")] }),
    );
    await mkdir(join(directory, "x"), { recursive: true });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the waveform exchange is path-free and its peaks match their count", () => {
  const request = {
    schema_version: "1.0",
    project_id: "project-1",
    source_id: "source-1",
  };
  assertWaveformRequest(request);
  for (const bad of [
    { ...request, path: "/x" },
    { ...request, source_id: "../x" },
    { schema_version: "1.0", project_id: "project-1" },
  ])
    assert.throws(() => assertWaveformRequest(bad));
  const view = {
    ...request,
    peaks_per_second: 100,
    count: 3,
    peaks: Buffer.from([0, 1, 2, 3, 4, 5]).toString("base64"),
  };
  assertWaveformView(view);
  assertWaveformView({ ...view, count: 0, peaks: "" });
  for (const bad of [
    { ...view, count: 4 },
    { ...view, peaks_per_second: 50 },
    { ...view, peaks: "!!!!" },
    { ...view, count: -1 },
    { ...view, extra: 1 },
  ])
    assert.throws(() => assertWaveformView(bad));
});
