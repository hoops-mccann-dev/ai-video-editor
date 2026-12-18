/**
 * Long unattended Windows run of the recorder itself (no app window, nothing
 * of the screen captured): a synthetic test picture and two test tones are
 * recorded with the Waiting preset (5 fps, five-minute closed parts, the real
 * hardware encoder) by a child process. Memory and handles of that process
 * tree are sampled every minute. A few minutes before the end the child tree
 * is killed (a crash), the take is recovered and finished the way the app
 * does, and the record states: frames against the wall clock, the sound
 * length against the picture at the end, every closed part decodable, memory
 * over time. Labelled synthetic: it is not a real-device run.
 *
 * node tests/longrun/recorder-long-run.ts <evidence-folder> [seconds] [kill-before-end-seconds]
 * Environment: LONGRUN_ENCODER (default hevc_amf), LONGRUN_SIZE (1920x1080),
 * LONGRUN_FPS (24, 25, 30 or 60 with the lean preset; default 30),
 * LONGRUN_KEEP_MEDIA=1 to keep the take (it is deleted after the checks).
 */
import { spawn, execFile } from "node:child_process";
import {
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { CaptureSession } from "../../packages/recorder/src/session.ts";

const run = promisify(execFile);
const [evidenceArg, secondsArg, killArg] = process.argv.slice(2);
if (!evidenceArg)
  throw new Error(
    "usage: recorder-long-run.ts <evidence-folder> [seconds] [kill-before-end]",
  );
const evidence = resolve(evidenceArg);
const seconds = Number(secondsArg ?? 3 * 3600);
const killBefore = Number(killArg ?? 180);
const encoder = process.env.LONGRUN_ENCODER ?? "hevc_amf";
const preset = process.env.LONGRUN_PRESET ?? "waiting";
const fps = preset === "lean" ? Number(process.env.LONGRUN_FPS ?? 30) : 5;
const [width, height] = (process.env.LONGRUN_SIZE ?? "1920x1080").split("x");
const take = join(evidence, "take");
await mkdir(take, { recursive: true });

const record: Record<string, unknown> = {
  scope: "windows-recorder-long-run-synthetic",
  realDevices: process.env.LONGRUN_SOURCE === "screen",
  input:
    process.env.LONGRUN_SOURCE === "screen"
      ? `primary screen ${width}x${height} (ddagrab) at ${fps} fps, computer sound (WASAPI loopback); no camera, no microphone`
      : `lavfi testsrc2 ${width}x${height} at ${fps} fps, 440 Hz and 880 Hz test tones`,
  preset:
    preset === "lean"
      ? "smaller files (30 fps, 12 Mbit/s cap, one file)"
      : "waiting (5 fps, 1 Mbit/s cap, five-minute closed parts)",
  encoder,
  plannedSeconds: seconds,
  killBeforeEndSeconds: killBefore,
  startedAt: new Date().toISOString(),
};
const save = () =>
  writeFile(
    join(evidence, "record.json"),
    `${JSON.stringify(record, null, 2)}\n`,
  );

async function probe(file: string, args: string[]): Promise<string> {
  const { stdout } = await run("ffprobe", ["-v", "error", ...args, file], {
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout.trim();
}

/** Working set (bytes) and handles of a process and all its descendants. */
async function treeUsage(
  pid: number,
): Promise<{ bytes: number; handles: number; processes: number }> {
  const { stdout } = await run(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId),$($_.ParentProcessId),$($_.WorkingSetSize),$($_.HandleCount)" }',
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  const rows = stdout
    .split(/\r?\n/u)
    .map((line) => line.split(",").map(Number))
    .filter((row) => row.length === 4 && row.every(Number.isFinite));
  const tree = new Set([pid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const [id, parent] of rows)
      if (tree.has(parent!) && !tree.has(id!)) {
        tree.add(id!);
        grew = true;
      }
  }
  let bytes = 0;
  let handles = 0;
  let processes = 0;
  for (const [id, , ws, h] of rows)
    if (tree.has(id!)) {
      bytes += ws!;
      handles += h!;
      processes += 1;
    }
  return { bytes, handles, processes };
}

const child = spawn(
  process.execPath,
  [
    resolve("tests/longrun/recorder-take.ts"),
    take,
    encoder,
    width!,
    height!,
    preset,
  ],
  { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
);
let childOutput = "";
child.stdout.on(
  "data",
  (chunk) => (childOutput = (childOutput + chunk).slice(-4000)),
);
child.stderr.on(
  "data",
  (chunk) => (childOutput = (childOutput + chunk).slice(-4000)),
);
let childExit: number | null | undefined;
child.on("exit", (code) => (childExit = code));

const started = Date.now();
const memory: {
  minute: number;
  mb: number;
  handles: number;
  processes: number;
}[] = [];
record.memory = memory;
const killAt = started + (seconds - killBefore) * 1000;
while (Date.now() < killAt) {
  await new Promise((done) => setTimeout(done, 60_000));
  if (childExit !== undefined) {
    record.failure = `the recording process ended on its own (code ${childExit}) after ${Math.round((Date.now() - started) / 1000)} s`;
    record.childOutput = childOutput;
    break;
  }
  const use = await treeUsage(child.pid!).catch(() => null);
  if (use)
    memory.push({
      minute: Math.round((Date.now() - started) / 60_000),
      mb: Math.round(use.bytes / 1e6),
      handles: use.handles,
      processes: use.processes,
    });
  await save();
}

// The crash: the whole recording process tree is killed without warning.
const killedAt = Date.now();
record.killedAfterSeconds = Math.round((killedAt - started) / 1000);
if (childExit === undefined)
  await run("taskkill", ["/PID", String(child.pid), "/T", "/F"]).catch(
    (error: Error) => {
      record.killError = error.message;
    },
  );
await new Promise((done) => setTimeout(done, 3000));
await save();

// Every part on disk decodes (the last one was open at the kill).
const parts = (await readdir(take))
  .filter((name) => /^segment-\d{3}(-\d{5})?\.mkv$/u.test(name))
  .sort();
const partChecks: {
  file: string;
  frames: number;
  decodeErrors: number;
  bytes: number;
}[] = [];
for (const name of parts) {
  const file = join(take, name);
  const frames = Number(
    await probe(file, [
      "-select_streams",
      "v:0",
      "-count_packets",
      "-show_entries",
      "stream=nb_read_packets",
      "-of",
      "csv=p=0",
    ]).catch(() => "0"),
  );
  const decode = await run(
    "ffmpeg",
    ["-v", "error", "-i", file, "-f", "null", "-"],
    { maxBuffer: 16 * 1024 * 1024 },
  ).then(
    (out) => out.stderr,
    (error: { stderr?: string }) => `${error.stderr ?? "failed"}\n`,
  );
  partChecks.push({
    file: name,
    frames,
    decodeErrors: decode.split(/\r?\n/u).filter(Boolean).length,
    bytes: (await stat(file)).size,
  });
}
record.parts = partChecks;
const startedFile = JSON.parse(
  await readFile(join(take, "recording-started.json"), "utf8").catch(
    () => "{}",
  ),
) as { at?: string };
const recordingSeconds = startedFile.at
  ? (killedAt - Date.parse(startedFile.at)) / 1000
  : null;
record.recordingSecondsBeforeKill = recordingSeconds;

// Recovery and finishing, as the app does after a crash.
try {
  const recovered = await CaptureSession.recover({
    ffmpeg: "ffmpeg",
    ffprobe: "ffprobe",
    directory: take,
  });
  const finished = await recovered.stop();
  const duration = async (file: string, stream: string) =>
    Number(
      await probe(file, [
        "-select_streams",
        stream,
        "-show_entries",
        "stream=duration",
        "-of",
        "csv=p=0",
      ]).catch(() => "NaN"),
    ) ||
    Number(
      await probe(file, ["-show_entries", "format=duration", "-of", "csv=p=0"]),
    );
  const pictureSeconds = finished.frames / fps;
  const soundSeconds = await duration(finished.path, "a:0");
  const stems = finished.stems
    ? {
        microphoneSeconds: await duration(
          finished.stems.microphone.path,
          "a:0",
        ),
        computerSoundSeconds: await duration(
          finished.stems.computerSound.path,
          "a:0",
        ),
      }
    : null;
  record.recovered = {
    frames: finished.frames,
    pictureSeconds,
    expectedFramesFromClock: recordingSeconds
      ? Math.round(recordingSeconds * fps)
      : null,
    soundSeconds,
    soundMinusPictureMs: Math.round((soundSeconds - pictureSeconds) * 1000),
    stems,
    stemsFailed: finished.stemsFailed,
    bytes: (await stat(finished.path)).size,
  };
  const fullDecode = await run(
    "ffmpeg",
    ["-v", "error", "-i", finished.path, "-f", "null", "-"],
    { maxBuffer: 16 * 1024 * 1024 },
  ).then(
    (out) => out.stderr,
    (error: { stderr?: string }) => `${error.stderr ?? "failed"}\n`,
  );
  (record.recovered as Record<string, unknown>).decodeErrors = fullDecode
    .split(/\r?\n/u)
    .filter(Boolean).length;
} catch (error) {
  record.recoveryFailure = (error as Error).message;
}
if (memory.length > 6) {
  const early = memory[5]!;
  const late = memory.at(-1)!;
  record.memoryGrowth = {
    fromMinute: early.minute,
    toMinute: late.minute,
    mbFrom: early.mb,
    mbTo: late.mb,
    handlesFrom: early.handles,
    handlesTo: late.handles,
  };
}
record.endedAt = new Date().toISOString();
record.takeBytes = (
  await Promise.all(
    (await readdir(take)).map((name) =>
      stat(join(take, name)).then(
        (s) => s.size,
        () => 0,
      ),
    ),
  )
).reduce((a, b) => a + b, 0);
await save();
if (process.env.LONGRUN_KEEP_MEDIA !== "1")
  await rm(take, { recursive: true, force: true });
console.log(JSON.stringify(record, null, 2));
