/**
 * Packaged native separate sound files (docs/15): a synthetic recording whose
 * mixed track holds a 440 Hz "voice" for 2 s and an 880 Hz "computer sound"
 * for 4 s gets the two sounds as their own files in the app's recording
 * extras (as the recorder keeps them). The Audio card shows the Computer sound
 * slider only once the recording has them; the level is a shared-Undo draft
 * choice; and the lossless master has the computer sound lowered under the
 * voice and back to the chosen level after it.
 *
 * Not run on the development host; it runs in the isolated guest.
 *
 * node tests/native/stem-audio.test.ts <packaged-executable>
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { _electron, expect } from "playwright/test";
import {
  exportFinished,
  openDisclosures,
  openFullEditor,
  openRefineTool,
  openStep,
} from "./disclosures.ts";
import { assertNativeTestEnvironment } from "../../scripts/native-test-environment.ts";
import { encodeVerifiedMaster } from "../../packages/media-engine/src/lossless.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";

await assertNativeTestEnvironment();
const executablePath = process.argv[2];
assert.ok(executablePath, "Packaged executable path is required");
const evidenceRoot = resolve("test-results");
await mkdir(evidenceRoot, { recursive: true, mode: 0o700 });
const evidence = await mkdtemp(join(evidenceRoot, "native-stem-audio-"));

const sampleRate = 48_000;
const samplesPerFrame = 24_000;
const frames = 8;
const total = frames * samplesPerFrame;
const voiceSamples = 2 * sampleRate;
// The mixed track: voice (to 2 s) plus computer sound (all 4 s), mono.
const audio = Buffer.alloc(total * 2);
for (let sample = 0; sample < total; sample++) {
  const voice =
    sample < voiceSamples
      ? 0.25 * Math.sin((2 * Math.PI * 440 * sample) / sampleRate)
      : 0;
  const game = 0.25 * Math.sin((2 * Math.PI * 880 * sample) / sampleRate);
  audio.writeInt16LE(Math.round((voice + game) * 32767), sample * 2);
}
const width = 96;
const height = 64;
const video = Buffer.alloc(frames * width * height * 4);
for (let frame = 0; frame < frames; frame++)
  for (let pixel = 0; pixel < width * height; pixel++)
    video.set(
      [(180 + frame * 23) % 256, (100 + frame * 17) % 256, 40, 255],
      (frame * width * height + pixel) * 4,
    );
const videoPath = join(evidence, "video.bgra");
const audioPath = join(evidence, "mix.s16le");
const sourcePath = join(evidence, "Voice and game sound.mkv");
await writeFile(videoPath, video, { mode: 0o600 });
await writeFile(audioPath, audio, { mode: 0o600 });
await encodeVerifiedMaster(
  {
    videoPath,
    audioPath,
    role: "canonical",
    format: {
      width,
      height,
      frameRate: { numerator: 2, denominator: 1 },
      pixelFormat: "bgra",
      color: {
        range: "pc",
        space: "gbr",
        primaries: "bt709",
        transfer: "bt709",
      },
      audio: { format: "s16le", sampleRate, channelLayout: "mono" },
    },
  },
  sourcePath,
);
// The two sounds on their own, exactly the recording's 4 s, 16-bit PCM.
const microphonePath = join(evidence, "microphone.mka");
const computerPath = join(evidence, "computer-sound.mka");
const lavfi = (expression: string, file: string) =>
  runProcess({
    executable: "ffmpeg",
    args: [
      "-hide_banner",
      "-nostdin",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      `aevalsrc=${expression}:s=48000:d=4`,
      "-c:a",
      "pcm_s16le",
      file,
    ],
  });
await lavfi("0.25*sin(2*PI*440*t)*lt(t\\,2)", microphonePath);
await lavfi("0.25*sin(2*PI*880*t)|0.25*sin(2*PI*880*t)", computerPath);
const sha = async (file: string) =>
  createHash("sha256")
    .update(await readFile(file))
    .digest("hex");

let step = "launch";
const result: Record<string, unknown> = { scope: "stem-audio-native" };
const config = join(evidence, "config");
const env = { ...process.env, XDG_CONFIG_HOME: config };
const outputs = join(evidence, "outputs");
await mkdir(outputs, { recursive: true });
const launch = () =>
  _electron.launch({
    executablePath,
    env,
    chromiumSandbox: true,
    timeout: 30_000,
  });
const electron = await launch();
try {
  const master = join(outputs, "Voice master.mkv");
  const choose = (file: string) =>
    electron.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [chosen],
      });
    }, file);
  await choose(sourcePath);
  const page = await electron.firstWindow();
  await openDisclosures(page);
  step = "import";
  await page.getByRole("button", { name: "Import video", exact: true }).click();
  await expect(page.locator("#frame")).toBeVisible({ timeout: 60_000 });
  const listed = await page.evaluate(() => window.desktop.listProjects());
  assert.ok(listed.ok);
  const project = listed.value[0]!;
  const projectId = project.id;
  assert.equal(project.separateSounds, undefined);

  step = "no-control-without-files";
  await openRefineTool(page, "volume");
  await expect(page.locator("#audio-card")).toBeVisible();
  await expect(page.locator("#audio-computer")).toBeHidden();

  step = "seed-the-recording-extras";
  // The recorder keeps these beside the library recording (docs/06); here the
  // test writes the same files for the imported synthetic recording.
  const userData = await electron.evaluate(({ app }) =>
    app.getPath("userData"),
  );
  const folder = join(userData, "recording-extras", project.source.id);
  await mkdir(folder, { recursive: true });
  const kept = async (from: string, name: string) => {
    const bytes = await readFile(from);
    await writeFile(join(folder, name), bytes, { mode: 0o600 });
    return {
      file: name,
      sha256: await sha(from),
      size_bytes: (await stat(from)).size,
    };
  };
  const record = {
    schema_version: "1.0",
    media_id: project.source.id,
    markers: [],
    stems: {
      sample_rate: 48000,
      duration_us: 4_000_000,
      microphone: await kept(microphonePath, "microphone.mka"),
      computer_sound: await kept(computerPath, "computer-sound.mka"),
    },
  };
  await writeFile(
    join(userData, "recording-extras", `${project.source.id}.json`),
    `${JSON.stringify(record, null, 2)}\n`,
    { mode: 0o600 },
  );

  step = "reopen";
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await page
    .getByRole("button", { name: /Voice and game sound/u })
    .first()
    .click();
  await expect(page.locator("#frame")).toBeVisible({ timeout: 60_000 });
  await openDisclosures(page);
  const reopened = await page.evaluate(() => window.desktop.listProjects());
  assert.ok(reopened.ok);
  assert.equal(reopened.value[0]!.separateSounds, true);

  step = "control";
  await openRefineTool(page, "volume");
  await expect(page.locator("#audio-computer")).toBeVisible();
  await expect(page.locator("#audio-computer-value")).toHaveText("As recorded");
  const settings = async () => {
    const reply = await page.evaluate(
      (id) =>
        window.desktop.getAudioSettings({
          schema_version: "1.0",
          project_id: id,
        }),
      projectId,
    );
    assert.ok(reply.ok);
    return reply.value;
  };
  await page.locator("#audio-computer-level").evaluate((input) => {
    (input as HTMLInputElement).value = "-6";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(page.locator("#audio-computer-value")).toContainText("6 dB");
  await expect.poll(async () => (await settings()).computerSoundDb).toBe(-6);
  await page.screenshot({ path: join(evidence, "computer-sound-card.png") });

  step = "undo";
  await openFullEditor(page);
  await page.locator("#undo-edit").click();
  await expect
    .poll(async () => (await settings()).computerSoundDb)
    .toBe(undefined);
  await page.locator("#redo-edit").click();
  await expect.poll(async () => (await settings()).computerSoundDb).toBe(-6);

  step = "export";
  await electron.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, master);
  await openStep(page, "Export");
  await page.locator("#export-start").click();
  await exportFinished(page, 300_000);
  await expect(page.locator("#export-result")).toContainText(
    "verified lossless",
  );
  // The 880 Hz computer sound alone, as a mean level, under the voice
  // (0.4 s to 1.6 s) and after it (2.6 s to 3.6 s). It is lowered 6 dB by the
  // slider everywhere and 11 dB more under the voice.
  const level = async (from: number, length: number) => {
    const probe = await runProcess({
      executable: "ffmpeg",
      args: [
        "-hide_banner",
        "-nostdin",
        "-ss",
        String(from),
        "-t",
        String(length),
        "-i",
        master,
        "-vn",
        "-af",
        "bandpass=f=880:width_type=h:w=120,volumedetect",
        "-f",
        "null",
        "-",
      ],
      maxOutputBytes: 1024 * 1024,
    });
    const match = /mean_volume: (-?[\d.]+) dB/u.exec(
      `${probe.stderr}${probe.stdout}`,
    );
    assert.ok(match, "no volume measurement");
    return Number(match[1]);
  };
  const under = await level(0.4, 1.2);
  const after = await level(2.6, 1.0);
  assert.ok(
    after - under > 8 && after - under < 14,
    `computer sound ${under} dB under the voice, ${after} dB after it`,
  );
  result.computerSoundUnderVoiceDb = under;
  result.computerSoundAfterVoiceDb = after;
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
