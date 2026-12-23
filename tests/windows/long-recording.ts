/**
 * A real Windows take with the app's own capture session, on a throwaway
 * machine: the real screen grab, a DirectShow microphone and WASAPI computer
 * sound (both ends of a virtual cable), the synthetic camera, and a load on
 * the processor. A window flashes and beeps every five seconds, so the
 * finished file itself says whether sound and picture are still together.
 *
 * node tests/windows/long-recording.ts <long|cut> <ffmpeg folder> <engine> <seconds> <folder>
 * TAKE_LOAD: busy threads (default 0). TAKE_BESIDE: a name to report only.
 */
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdir, readdir, stat, statfs, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import {
  parseDshowAudio,
  testPatternCamera,
} from "../../packages/recorder/src/capture.ts";
import { detectHardwareEncoders } from "../../packages/recorder/src/encoders.ts";
import { CaptureSession } from "../../packages/recorder/src/session.ts";

const [mode, bin, engine, secondsText, folder] = process.argv.slice(2);
assert.ok(mode && bin && engine && secondsText && folder);
const seconds = Number(secondsText);
const ffmpeg = join(bin, "ffmpeg.exe");
const ffprobe = join(bin, "ffprobe.exe");
const directory = resolve(folder);
await mkdir(directory, { recursive: true });
const out = resolve("windows-evidence");
await mkdir(out, { recursive: true });
const name = process.env.TAKE_BESIDE
  ? `${mode}-${process.env.TAKE_BESIDE}`
  : mode;
const report: Record<string, unknown> = { mode, seconds };
const save = () =>
  writeFile(join(out, `${name}.json`), JSON.stringify(report, null, 2));

if (mode === "recover") {
  const session = await CaptureSession.recover({ ffmpeg, ffprobe, directory });
  const done = await session.stop();
  report.recoveredSeconds = done.durationUs / 1e6;
  report.sync = await events(done.path, 0, done.durationUs / 1e6);
  await save();
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

const list = await new Promise<string>((done) => {
  let text = "";
  const child = spawn(ffmpeg, [
    "-hide_banner",
    "-list_devices",
    "true",
    "-f",
    "dshow",
    "-i",
    "dummy",
  ]);
  child.stderr.on("data", (chunk: Buffer) => (text += chunk.toString()));
  child.once("close", () => done(text));
});
const microphone = parseDshowAudio(list)[0];
assert.ok(microphone, list);
const [width, height] = execFileSync(
  "powershell",
  [
    "-NoProfile",
    "-Command",
    'Add-Type -A System.Windows.Forms; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; "$($b.Width)x$($b.Height)"',
  ],
  { encoding: "utf8" },
)
  .trim()
  .split("x")
  .map(Number) as [number, number];
const encoders = await detectHardwareEncoders(ffmpeg);
const encoder = encoders.hevc ?? encoders.h264;
assert.ok(encoder, "no encoder");
Object.assign(report, { microphone: microphone.label, width, height, encoder });

// The flash and the beep come from one clock: the player's.
const player = spawn(
  join(bin, "ffplay.exe"),
  [
    "-hide_banner",
    "-loglevel",
    "error",
    "-noborder",
    "-left",
    "0",
    "-top",
    "0",
    "-alwaysontop",
    "-f",
    "lavfi",
    "-i",
    "color=black:s=320x240:r=30,drawbox=c=white:t=fill:enable='lt(mod(t,5),0.2)'[out0];aevalsrc='0.5*sin(2*PI*1000*t)*lt(mod(t,5),0.2)':s=48000[out1]",
  ],
  { stdio: ["ignore", "ignore", "pipe"] },
);
let playerSaid = "";
player.stderr.on("data", (chunk: Buffer) => (playerSaid += chunk.toString()));
await delay(4000);

const session = new CaptureSession({
  ffmpeg,
  ffprobe,
  directory,
  loopback: { executable: resolve(engine), args: ["loopback"] },
  supervisor: {
    executable: process.execPath,
    script: fileURLToPath(new URL("logged-supervisor.ts", import.meta.url)),
  },
  request: {
    platform: "win32",
    display: { id: "1", label: "Screen", x: 0, y: 0, width, height },
    grab: {
      method: "ddagrab",
      outputIndex: 0,
      offsetX: 0,
      offsetY: 0,
      full: true,
    },
    format: { quality: "high_quality", encoder, rate: "lean" },
    microphone,
    desktopAudio: {
      id: "desktop-audio",
      label: "Computer sound",
      format: "loopback",
      device: "",
    },
    camera: {
      ...testPatternCamera,
      mode: { width: 640, height: 360, frameRate: 30 },
    },
    frameRate: 30,
  },
});
await session.record();
report.method = JSON.stringify(session).includes("ddagrab")
  ? "ddagrab"
  : "gdigrab";
if (mode === "cut") {
  console.log("RECORDING");
  await delay(seconds * 1000);
  process.exit(0);
}

const busy = Array.from(
  { length: Number(process.env.TAKE_LOAD ?? 0) },
  () => new Worker("for (;;) Math.sqrt(Math.random());", { eval: true }),
);
const size = async () => {
  let bytes = 0;
  for (const file of await readdir(directory))
    bytes += (await stat(join(directory, file)).catch(() => ({ size: 0 })))
      .size;
  return bytes;
};
const usage = () =>
  execFileSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      '$c=Get-Counter \'\\Processor(_Total)\\% Processor Time\' -SampleInterval 5 -EA 0; "all cpu%=$([math]::Round($c.CounterSamples[0].CookedValue))"; Get-Process ffmpeg,urushi-engine,obs64 -EA 0 | % { "$($_.ProcessName) cpu=$([math]::Round($_.CPU)) mb=$([math]::Round($_.WorkingSet64/1MB))" }; exit 0',
    ],
    { encoding: "utf8" },
  )
    .trim()
    .split(/\r?\n/u);
const samples: unknown[] = [];
const begun = Date.now();
while (Date.now() - begun < seconds * 1000) {
  await delay(Math.min(300_000, seconds * 1000 - (Date.now() - begun)));
  const state = session.state();
  samples.push({
    at: Math.round((Date.now() - begun) / 1000),
    ...state,
    bytes: await size(),
    processes: usage(),
  });
  console.log(JSON.stringify(samples.at(-1)));
  report.samples = samples;
  await save();
  assert.equal(state.status, "recording");
}
const taken = await size();
report.bytesPerHour = Math.round((taken / (Date.now() - begun)) * 3_600_000);
for (const worker of busy) void worker.terminate();
player.kill();
report.player = playerSaid.slice(0, 500);
const stopAt = Date.now();
const done = await session.stop();
report.stopSeconds = (Date.now() - stopAt) / 1000;
report.takeSeconds = done.durationUs / 1e6;
report.finishedBytes = await size();
report.free =
  (await statfs(directory)).bavail * (await statfs(directory)).bsize;
report.stemsFailed = done.stemsFailed;
const length = done.durationUs / 1e6;
const at = [0, 0.25, 0.5, 0.75].map((part) => Math.floor(part * length));
at.push(Math.max(0, Math.floor(length) - 60));
report.sync = [];
for (const start of [...new Set(at)])
  (report.sync as unknown[]).push({
    start,
    mix: await events(done.path, start, 60),
    ...(done.stems
      ? {
          microphone: await events(
            done.path,
            start,
            60,
            done.stems.microphone.path,
          ),
          computer: await events(
            done.path,
            start,
            60,
            done.stems.computerSound.path,
          ),
        }
      : {}),
  });
await save();
console.log(JSON.stringify(report, null, 2));
// Every flash is in the picture: the screen was recorded, not a slideshow.
// The sound stays with it: the last minute is as far off as the first.
const parts = report.sync as {
  start: number;
  mix: { flashes: number; medianMs: number | null };
}[];
for (const part of parts)
  assert.ok(
    part.mix.flashes >= Math.floor(Math.min(60, length - part.start) / 5) - 1,
    "the screen's pictures are missing",
  );
assert.ok(
  Math.abs(parts.at(-1)!.mix.medianMs! - parts[0]!.mix.medianMs!) < 60,
  "sound and picture drift apart",
);
process.exit(0);

/** Runs FFmpeg and returns the raw bytes it writes. */
function bytes(args: string[]): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const parts: Buffer[] = [];
    const child = spawn(ffmpeg, ["-v", "error", ...args, "pipe:1"]);
    child.stdout.on("data", (part: Buffer) => parts.push(part));
    child.once("error", fail);
    child.once("close", () => ok(Buffer.concat(parts)));
  });
}

/** How late each beep is after its flash, in milliseconds (median and range). */
async function events(
  picture: string,
  start: number,
  length: number,
  sound = picture,
): Promise<unknown> {
  const frames = await bytes([
    "-ss",
    String(start),
    "-t",
    String(length),
    "-i",
    picture,
    "-vf",
    "crop=100:100:100:70,scale=1:1:flags=area,format=gray",
    "-fps_mode",
    "passthrough",
    "-f",
    "rawvideo",
  ]);
  const flashes: number[] = [];
  for (let i = 1; i < frames.length; i++)
    if (frames[i]! > 128 && frames[i - 1]! <= 128) flashes.push(i / 30);
  const raw = await bytes([
    "-ss",
    String(start),
    "-t",
    String(length),
    "-i",
    sound,
    "-map",
    "0:a:0",
    // After a jump the first sound can begin later than asked for: keep that.
    "-af",
    "aresample=async=1:first_pts=0",
    "-ac",
    "1",
    "-ar",
    "48000",
    "-f",
    "s16le",
  ]);
  const beeps: number[] = [];
  let last = -48_000;
  for (let i = 0; i + 1 < raw.length; i += 2)
    if (Math.abs(raw.readInt16LE(i)) > 1500) {
      if (i / 2 - last > 24_000) beeps.push(i / 2 / 48_000);
      last = i / 2;
    }
  const late = flashes
    .map((flash) => {
      const near = beeps.reduce(
        (best, beep) =>
          Math.abs(beep - flash) < Math.abs(best - flash) ? beep : best,
        Infinity,
      );
      return (near - flash) * 1000;
    })
    .filter((ms) => Math.abs(ms) < 2400)
    .sort((a, b) => a - b);
  return {
    flashes: flashes.length,
    beeps: beeps.length,
    medianMs: late.length ? Math.round(late[late.length >> 1]!) : null,
    minMs: late.length ? Math.round(late[0]!) : null,
    maxMs: late.length ? Math.round(late.at(-1)!) : null,
  };
}
