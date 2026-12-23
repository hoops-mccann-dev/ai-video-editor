import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  audioClock,
  audioClockFilter,
} from "../../packages/recorder/src/audio-clock.ts";

const rate = 48_000;

/** Two hours of 10 ms packets read late by a varying amount. */
function packets(
  seconds: number,
  speed: number,
  gapAt = Infinity,
  gap = 0,
): { times: number[]; samples: number[] } {
  const times: number[] = [];
  const samples: number[] = [];
  let noise = 1;
  for (let sent = 480; sent / rate < seconds; sent += 480) {
    noise = (noise * 48271) % 2147483647;
    const late = (noise % 100) / 100 > 0.9 ? 0.3 : (noise % 7) / 1000;
    const true_ = sent / (rate * speed);
    times.push(true_ + (true_ > gapAt ? gap : 0) + late);
    samples.push(480);
  }
  return { times, samples };
}

test("a sound card's own speed is found over two hours of late packets", () => {
  // 60 parts per million fast: 0.43 s ahead of the picture at the end.
  const knots = audioClock(packets(7200, 1.00006), true);
  assert.ok(knots.length <= 6, `${knots.length} pieces`);
  const last = knots.at(-1)!;
  assert.ok(Math.abs(last.lag + (last.sample / rate) * 0.00006) < 0.006);
  assert.ok(audioClockFilter(knots));
});

test("sound lost for half a second is found where it is missing", () => {
  const knots = audioClock(packets(600, 1, 300, 0.5), true);
  const jump = knots.findIndex(
    (knot, index) => index > 0 && knot.lag - knots[index - 1]!.lag > 0.4,
  );
  assert.ok(Math.abs(knots[jump]!.sample / rate - 300) < 0.3);
});

test("a steady clock changes nothing", () => {
  assert.equal(audioClockFilter(audioClock(packets(600, 1), true)), null);
});

test("the filter keeps beeps on time through drift and a gap", async () => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "clock-")));
  try {
    // A card 0.3 % fast that also loses 0.4 s at 30 s; a beep each true second.
    const seconds = 60;
    const speed = 1.003;
    const pcm: number[] = [];
    for (let n = 0; n < seconds * rate * speed; n++) {
      const at = n / (rate * speed);
      if (at >= 30.2 && at < 30.6) continue;
      pcm.push(at % 1 < 0.05 ? Math.sin(at * 6283) * 12000 : 0);
    }
    const input = join(folder, "in.pcm");
    await writeFile(input, Buffer.from(Int16Array.from(pcm).buffer));
    const given = packets(pcm.length / rate, 1);
    let sent = 0;
    given.times = given.samples.map((count) => {
      sent += count;
      const at = sent / (rate * speed);
      return at < 30.2 ? at : at + 0.4;
    });
    const filter = audioClockFilter(audioClock(given, true));
    assert.ok(filter);
    const output = join(folder, "out.pcm");
    await new Promise<void>((done, fail) => {
      const raw = ["-f", "s16le", "-ar", String(rate), "-ac", "1"];
      const child = spawn("ffmpeg", [
        ...["-v", "error", "-y", ...raw, "-i", input],
        ...["-af", `${filter},asetpts=N/SR/TB`, ...raw, output],
      ]);
      child.once("close", (code) => (code === 0 ? done() : fail(code)));
    });
    const result = await readFile(output);
    const beeps: number[] = [];
    for (let i = 0, last = -rate; i + 1 < result.length; i += 2)
      if (Math.abs(result.readInt16LE(i)) > 4000) {
        if (i / 2 - last > rate / 2) beeps.push(i / 2 / rate);
        last = i / 2;
      }
    assert.ok(beeps.length >= 59, `${beeps.length} beeps`);
    for (const beep of beeps) {
      const off = beep - Math.round(beep);
      assert.ok(Math.abs(off) < 0.012, `beep at ${beep}`);
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
