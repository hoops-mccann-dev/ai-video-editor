/**
 * Packaged native overnight recording with the labelled synthetic capture:
 * the Waiting preset (screen only, 5 fps; the guest has no hardware encoder,
 * so the synthetic take is lossless at the same rate) runs for a long time,
 * rotated into closed five-minute files. At the end it checks the files, the
 * sound sync and that the app and capture processes did not grow.
 *
 * Duration: OVERNIGHT_SECONDS (default 28800, eight hours). A short run for a
 * smoke check: OVERNIGHT_SECONDS=120 (the segment
 * length is fixed at five minutes in the app, so a run under five minutes
 * has one part; the rotation itself is covered at a tiny scale in
 * tests/media/waiting-rotation.test.ts). Not run by the phase checks.
 *
 * OVERNIGHT_QUALITY=lean records a working day's take instead: 30 pictures a
 * second with the camera, the microphone and the computer sound, one file.
 *
 * node tests/native/overnight-recording.test.ts <packaged-executable>
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { _electron } from "playwright/test";
import { assertNativeTestEnvironment } from "../../scripts/native-test-environment.ts";

await assertNativeTestEnvironment();
const executablePath = process.argv[2];
assert.ok(executablePath, "Packaged executable path is required");
const seconds = Number(process.env.OVERNIGHT_SECONDS ?? 8 * 3600);
assert.ok(Number.isFinite(seconds) && seconds >= 30, "OVERNIGHT_SECONDS");
const segmentSeconds = 300;
const lean = process.env.OVERNIGHT_QUALITY === "lean";
const rate = lean ? 30 : 5;
const evidenceRoot = resolve("test-results");
await mkdir(evidenceRoot, { recursive: true, mode: 0o700 });
const evidence = await mkdtemp(join(evidenceRoot, "native-overnight-"));
const result: Record<string, unknown> = {
  scope: "overnight-waiting-recording-synthetic-capture",
  realHardware: false,
  seconds,
  quality: lean ? "lean" : "waiting",
};

/** Resident memory (kB) and open handles of a process and its children. */
async function usage(pid: number): Promise<{ rssKb: number; fds: number }> {
  let rssKb = 0;
  let fds = 0;
  const all = new Set<number>([pid]);
  for (const name of await readdir("/proc").catch(() => [] as string[])) {
    if (!/^\d+$/u.test(name)) continue;
    const stat = await readFile(`/proc/${name}/stat`, "utf8").catch(() => "");
    // Field 4 (after the parenthesised name) is the parent process id.
    const parent = Number(/\) \S+ (\d+)/u.exec(stat)?.[1]);
    if (all.has(parent)) all.add(Number(name));
  }
  for (const id of all) {
    const status = await readFile(`/proc/${id}/status`, "utf8").catch(() => "");
    rssKb += Number(/VmRSS:\s+(\d+)/u.exec(status)?.[1] ?? 0);
    fds += (await readdir(`/proc/${id}/fd`).catch(() => [])).length;
  }
  return { rssKb, fds };
}

let step = "launch";
const electron = await _electron.launch({
  executablePath,
  env: {
    ...process.env,
    XDG_CONFIG_HOME: join(evidence, "config"),
    AI_VIDEO_EDITOR_TEST_CAPTURE: "1",
    ...(lean ? { AI_VIDEO_EDITOR_TEST_HARDWARE_ENCODER: "1" } : {}),
  },
  chromiumSandbox: true,
  timeout: 30_000,
});
try {
  const page = await electron.firstWindow();
  const pid = electron.process().pid!;
  step = "start";
  const devices = await page.evaluate(() =>
    window.desktop.getRecordingDevices(),
  );
  assert.ok(devices.ok);
  const started = await page.evaluate(
    (request) => window.desktop.startRecording(request),
    {
      schema_version: "1.0" as const,
      display_id: devices.value.displays[0]!.id,
      microphone_id: devices.value.microphones[0]?.id ?? null,
      ...(lean
        ? {
            quality: "lean" as const,
            camera_id: devices.value.cameras[0]?.id ?? null,
            desktop_audio: true,
          }
        : { quality: "waiting" as const }),
    },
  );
  assert.ok(started.ok, JSON.stringify(started));

  step = "record";
  const samples: { atS: number; rssKb: number; fds: number }[] = [];
  const begun = Date.now();
  // The first look is after a minute, once the app has settled.
  await delay(60_000);
  samples.push({ atS: 60, ...(await usage(pid)) });
  while ((Date.now() - begun) / 1000 < seconds) {
    await delay(
      Math.min(600_000, Math.max(1000, seconds * 1000 - (Date.now() - begun))),
    );
    const atS = Math.round((Date.now() - begun) / 1000);
    // Only the newest sample per ten minutes is kept: the list stays small.
    samples.push({ atS, ...(await usage(pid)) });
    // The take keeps recording: the bar must still say so.
    const state = await page.evaluate(() => window.desktop.getRecording());
    assert.ok(state.ok);
    assert.equal(state.value.status, "recording", "still recording");
  }

  step = "stop";
  const stopAt = Date.now();
  const stopped = await page.evaluate(() => window.desktop.stopRecording());
  assert.ok(stopped.ok, JSON.stringify(stopped));
  assert.equal(stopped.value.status, "finished");
  result.stopSeconds = (Date.now() - stopAt) / 1000;

  step = "check";
  const userData = await electron.evaluate(({ app }) =>
    app.getPath("userData"),
  );
  const takes = await readdir(join(userData, "recordings"));
  assert.equal(takes.length, 1);
  const session = JSON.parse(
    await readFile(
      join(userData, "recordings", takes[0]!, "session.json"),
      "utf8",
    ),
  ) as {
    frame_rate: number;
    frames: number;
    started_at: string;
    ended_at: string;
    camera: string | null;
    segments: {
      rotated: boolean;
      interrupted: boolean;
      parts?: {
        file: string;
        frames: number;
        started_at: string;
        ended_at: string;
      }[];
    }[];
  };
  assert.equal(session.frame_rate, rate);
  assert.equal(session.camera !== null, lean);
  const parts = session.segments.flatMap((segment) => segment.parts ?? []);
  if (!lean) {
    // One part per five minutes, a short one at the end.
    assert.ok(
      Math.abs(parts.length - Math.ceil(seconds / segmentSeconds)) <= 1,
      `${parts.length} parts for ${seconds} s`,
    );
    // Every part but the last holds five minutes of frames; they follow one
    // another with no gap and add up to the take.
    for (const [index, part] of parts.entries()) {
      if (index < parts.length - 1)
        assert.ok(
          Math.abs(part.frames - segmentSeconds * 5) <= 5,
          `${part.file} ${part.frames}`,
        );
      if (index > 0)
        assert.equal(part.started_at, parts[index - 1]!.ended_at, part.file);
    }
    assert.equal(
      parts.reduce((sum, part) => sum + part.frames, 0),
      session.frames,
    );
  }
  // The take's length is the time recorded (a few seconds either way).
  assert.ok(
    Math.abs(session.frames / rate - seconds) < 30,
    `${session.frames / rate} s for ${seconds} s`,
  );
  assert.ok(Date.parse(session.ended_at) > Date.parse(session.started_at));
  result.parts = parts.length;
  result.frames = session.frames;

  // Kept in the evidence whatever the checks below say.
  result.samples = samples;

  step = "sync";
  // The imported project: picture and sound end together (exact samples).
  // The recording dialog opens the finished take as a project; so does this.
  const opened = await page.evaluate(
    (id) => window.desktop.createProject({ id }),
    stopped.value.media!.id,
  );
  assert.ok(opened.ok, JSON.stringify(opened));
  const project = opened.value;
  assert.ok(
    Math.abs(project.timeline.durationUs / 1e6 - session.frames / rate) < 0.01,
  );

  step = "memory";
  // Flat over hours: after the first look, the app and capture may not grow
  // by more than a quarter, nor hold more than a few more handles.
  const first = samples[0]!;
  const last = samples.at(-1)!;
  result.first = first;
  result.last = last;
  assert.ok(
    last.rssKb <= first.rssKb * 1.25 + 50_000,
    `memory ${first.rssKb} kB to ${last.rssKb} kB`,
  );
  assert.ok(last.fds <= first.fds + 16, `handles ${first.fds} to ${last.fds}`);

  result.step = "complete";
  await writeFile(
    join(evidence, "result.json"),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify({ evidence, result }));
} catch (error) {
  await writeFile(
    join(evidence, "failure.json"),
    JSON.stringify({ step, result }, null, 2),
  );
  throw error;
} finally {
  await electron.close().catch(() => undefined);
}
