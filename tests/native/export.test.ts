/**
 * Packaged native export: import a tagged H.264/AAC source, cut a range,
 * export the lossless master and a smaller MP4 through the Export step,
 * cancel a running export, and verify every published file independently.
 *
 * node tests/native/export.test.ts <packaged-executable> [--inspect]
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  access,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { _electron, expect } from "playwright/test";
import type { ElectronApplication, Page } from "playwright/test";
import { assertNativeTestEnvironment } from "../../scripts/native-test-environment.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import { rawFrameBytes } from "../../packages/media-engine/src/render.ts";
import {
  fadeClipEdges,
  joinFadeFrames,
} from "../../packages/media-engine/src/join-fade.ts";
import { openFullEditor, openStep, exportFinished } from "./disclosures.ts";

await assertNativeTestEnvironment();
const executablePath = process.argv[2];
assert.ok(executablePath, "Packaged executable path is required");
const inspect = process.argv.includes("--inspect");
const evidenceRoot = resolve("test-results");
await mkdir(evidenceRoot, { recursive: true, mode: 0o700 });
const evidence = await mkdtemp(join(evidenceRoot, "native-export-"));
const configRoot = join(evidence, "config");
const outputs = join(evidence, "exports");
await mkdir(outputs, { mode: 0o700 });
const sha = (data: Uint8Array) =>
  createHash("sha256").update(data).digest("hex");

async function ffmpeg(args: string[]): Promise<Buffer> {
  return (
    await runProcess({
      executable: "ffmpeg",
      args: ["-hide_banner", "-loglevel", "error", "-nostdin", ...args],
      timeoutMs: 300_000,
      maxOutputBytes: 1024 * 1024 * 1024,
    })
  ).stdout;
}

const sourcePath = join(evidence, "Talk.mp4");
await ffmpeg([
  "-f",
  "lavfi",
  "-i",
  "testsrc2=size=320x180:rate=30:duration=6",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:sample_rate=48000:duration=6",
  "-c:v",
  "libx264",
  "-g",
  "60",
  "-pix_fmt",
  "yuv420p",
  "-color_range",
  "tv",
  "-colorspace",
  "bt709",
  "-color_primaries",
  "bt709",
  "-color_trc",
  "bt709",
  "-c:a",
  "aac",
  "-ac",
  "2",
  "-shortest",
  sourcePath,
]);
const sourceHash = sha(await readFile(sourcePath));

let step = "launch";
const result: Record<string, unknown> = { scope: "P9-03-native-export" };
const launch = () =>
  _electron.launch({
    executablePath,
    env: { ...process.env, XDG_CONFIG_HOME: configRoot },
    chromiumSandbox: true,
    timeout: 30_000,
  });

async function stub(electron: ElectronApplication): Promise<void> {
  await electron.evaluate(
    ({ dialog, shell }, value) => {
      const state = globalThis as unknown as {
        __savePath?: string;
        __revealed?: string[];
        __opened?: string[];
      };
      state.__revealed = [];
      state.__opened = [];
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [value.source],
      });
      dialog.showSaveDialog = async () =>
        state.__savePath
          ? { canceled: false, filePath: state.__savePath }
          : { canceled: true, filePath: "" };
      shell.showItemInFolder = (file: string) => {
        state.__revealed!.push(file);
      };
      shell.openPath = async (file: string) => {
        state.__opened!.push(file);
        return "";
      };
      shell.openExternal = async () => {
        throw new Error("External launch disabled in isolated test");
      };
    },
    { source: sourcePath },
  );
}

async function savePath(electron: ElectronApplication, file: string | null) {
  await electron.evaluate((_, value) => {
    (globalThis as unknown as { __savePath?: string | null }).__savePath =
      value;
  }, file);
}

async function hold(name: string): Promise<void> {
  if (!inspect) return;
  await writeFile(join(evidence, `${name}.ready`), "ready\n");
  console.log(JSON.stringify({ inspectionReady: name, evidence }));
  const done = join(evidence, `${name}.done`);
  for (let index = 0; index < 720; index++) {
    try {
      await access(done);
      return;
    } catch {
      await delay(250);
    }
  }
}

async function decode(file: string, pixelFormat: string, audioRaw: string) {
  return {
    video: await ffmpeg([
      "-i",
      file,
      "-map",
      "0:v:0",
      "-fps_mode",
      "passthrough",
      "-c:v",
      "rawvideo",
      "-pix_fmt",
      pixelFormat,
      "-f",
      "rawvideo",
      "pipe:1",
    ]),
    audio: await ffmpeg([
      "-i",
      file,
      "-map",
      "0:a:0",
      "-c:a",
      `pcm_${audioRaw}`,
      "-f",
      audioRaw,
      "pipe:1",
    ]),
  };
}

async function exportView(page: Page, projectId: string) {
  const reply = await page.evaluate(
    (id) => window.desktop.getExport({ schema_version: "1.0", project_id: id }),
    projectId,
  );
  assert.ok(reply.ok);
  return reply.value;
}

const electron = await launch();
try {
  await stub(electron);
  const page = await electron.firstWindow();
  step = "import";
  await page.getByRole("button", { name: "Import video", exact: true }).click();
  await expect(page.locator("#frame")).toBeVisible({ timeout: 60_000 });
  const listed = await page.evaluate(() => window.desktop.listProjects());
  assert.ok(listed.ok);
  const project = listed.value[0]!;

  step = "cut";
  await openFullEditor(page);
  await expect(page.locator("#edit-actions")).toBeVisible();
  // Remove 1.0 s .. 2.5 s of output time (not frame-aligned at the end).
  const cut = await page.evaluate(
    (value) =>
      window.desktop.applyManualRangeCut({
        schema_version: "1.0",
        projectId: value.id,
        draftId: value.draft.id,
        baseRevisionId: value.draft.baseRevisionId,
        expectedSequence: value.draft.sequence,
        expectedTimelineSha256: value.draft.timelineSha256,
        startUs: 1_000_000,
        endUs: 2_510_000,
      }),
    project,
  );
  assert.ok(cut.ok, "The range cut must commit");
  const edited = await page.evaluate(() => window.desktop.listProjects());
  assert.ok(edited.ok);
  const clips = edited.value.find((item) => item.id === project.id)!.clips!;
  assert.equal(clips.length, 2);

  step = "export-step";
  await openStep(page, "Export");
  await expect(page.locator("#export-actions")).toBeVisible();
  await expect(page.locator("#export-profile")).toHaveValue("lossless_master");
  await expect(page.locator("#export-profile-note")).toContainText(
    "Nothing is lost",
  );
  await page.screenshot({ path: join(evidence, "export-setup.png") });
  await hold("export-setup");

  step = "save-dialog-cancel";
  await savePath(electron, null);
  await page.locator("#export-start").click();
  // The request returns only after the dialog closed without a choice.
  await expect(page.locator("#export-start")).toBeEnabled({ timeout: 60_000 });
  await expect(page.locator("#export-setup")).toBeVisible();
  assert.equal((await exportView(page, project.id)).status, "idle");

  step = "lossless-export";
  const master = join(outputs, "Talk master.mkv");
  await savePath(electron, master);
  await page.locator("#export-start").click();
  await expect(page.locator("#done-actions")).toBeVisible({
    timeout: 300_000,
  });
  await expect(page.locator("#done-name")).toHaveText("Talk master.mkv");
  await expect(page.locator("#done-meta")).toContainText("saved to");
  await page.screenshot({ path: join(evidence, "done-screen.png") });
  // Publish text writes the title, description and tags for the video.
  await page.locator("#done-publish").click();
  await expect(page.locator("#publish-title")).toHaveText("Publish your video");
  await expect(page.locator("#publish-title-input")).not.toHaveValue("", {
    timeout: 30_000,
  });
  await expect(page.locator("#publish-folder")).toHaveAttribute(
    "title",
    /Urushi[\\/].+[\\/]Publish/u,
  );
  await page.screenshot({ path: join(evidence, "publish-video.png") });
  // The thumbnail is composed from the footage and the title, saved as a
  // 1280 by 720 JPEG under 2 MB in the project's Thumbnails folder.
  await expect(page.locator("#publish-thumb")).toBeVisible({ timeout: 30_000 });
  await page.locator("#publish-thumb-save").click();
  await expect(page.locator("#publish-folder")).toHaveAttribute(
    "title",
    /Thumbnails/u,
    {
      timeout: 30_000,
    },
  );
  const thumbFolder = (await page
    .locator("#publish-folder")
    .getAttribute("title"))!;
  const thumbFile = join(thumbFolder, "thumbnail.jpg");
  const thumbBytes = await readFile(thumbFile);
  assert.ok(thumbBytes.length > 5_000 && thumbBytes.length < 2 * 1024 * 1024);
  assert.deepEqual([...thumbBytes.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  await writeFile(join(evidence, "thumbnail.jpg"), thumbBytes);
  const thumbProbe = JSON.parse(
    (
      await runProcess({
        executable: "ffprobe",
        args: [
          "-v",
          "error",
          "-show_entries",
          "stream=codec_name,width,height",
          "-of",
          "json",
          thumbFile,
        ],
      })
    ).stdout.toString(),
  ) as {
    streams: Array<{ codec_name: string; width: number; height: number }>;
  };
  assert.equal(thumbProbe.streams[0]!.codec_name, "mjpeg");
  assert.equal(thumbProbe.streams[0]!.width, 1280);
  assert.equal(thumbProbe.streams[0]!.height, 720);
  await page.locator("#publish-thumb-save").screenshot({
    path: join(evidence, "publish-thumb-button.png"),
  });
  await page.locator("#publish-close").click();
  await expect(page.locator("#publish-dialog")).toBeHidden();
  // Keep editing returns to Export, where the verified result is listed.
  await page.locator("#done-keep").click();
  await expect(page.locator("#export-done")).toBeVisible();
  await expect(page.locator("#export-result")).toContainText("Talk master.mkv");
  await expect(page.locator("#export-result")).toContainText(
    "verified lossless",
  );
  const done = await exportView(page, project.id);
  assert.equal(done.status, "completed");
  assert.equal(done.result?.samplesEqual, true);
  assert.equal(done.result?.draftSequence, 1);
  await page.screenshot({ path: join(evidence, "export-done.png") });
  await hold("export-done");
  await page.locator("#export-reveal").click();
  await page.locator("#export-open").click();
  const opened = await electron.evaluate(() => {
    const state = globalThis as unknown as {
      __revealed?: string[];
      __opened?: string[];
    };
    return { revealed: state.__revealed ?? [], opened: state.__opened ?? [] };
  });
  assert.deepEqual(opened, { revealed: [master], opened: [master] });

  step = "independent-verification";
  // Expected canonical: full no-seek decode of the source, sliced by the
  // frames whose presentation starts inside each clip's source range.
  const full = await decode(sourcePath, "yuv420p", "f32le");
  const frameBytes = rawFrameBytes("yuv420p", 320, 180);
  const expectedVideo: Buffer[] = [];
  const expectedAudio: Buffer[] = [];
  for (const clip of clips) {
    const first = Math.ceil((clip.sourceStartUs * 30) / 1_000_000);
    const end = Math.ceil((clip.sourceEndUs * 30) / 1_000_000);
    expectedVideo.push(
      full.video.subarray(first * frameBytes, end * frameBytes),
    );
    expectedAudio.push(
      Buffer.from(full.audio.subarray(first * 1600 * 8, end * 1600 * 8)),
    );
  }
  // Each cut between the two clips fades 8 ms on both sides of the join; the
  // samples elsewhere are exactly the source's.
  for (const [index, audio] of expectedAudio.entries()) {
    const frames = audio.length / 8;
    const fade = joinFadeFrames(48_000, 8, frames);
    fadeClipEdges(audio, 0, {
      raw: "f32le",
      channels: 2,
      totalFrames: frames,
      inFrames: index > 0 ? fade : 0,
      outFrames: index < expectedAudio.length - 1 ? fade : 0,
    });
  }
  const exported = await decode(master, "yuv420p", "f32le");
  assert.equal(sha(exported.video), sha(Buffer.concat(expectedVideo)));
  assert.equal(sha(exported.audio), sha(Buffer.concat(expectedAudio)));
  const probe = JSON.parse(
    (
      await runProcess({
        executable: "ffprobe",
        args: ["-v", "error", "-show_streams", "-of", "json", master],
      })
    ).stdout.toString(),
  ) as { streams: Record<string, unknown>[] };
  const video = probe.streams.find((stream) => stream.codec_type === "video")!;
  const audio = probe.streams.find((stream) => stream.codec_type === "audio")!;
  assert.equal(video.codec_name, "ffv1");
  assert.equal(video.pix_fmt, "yuv420p");
  assert.equal(video.color_space, "bt709");
  assert.equal(audio.codec_name, "pcm_f32le");
  result.losslessMaster = {
    frames: exported.video.length / frameBytes,
    independentFrameEquality: true,
    independentAudioEquality: true,
  };

  step = "smaller-export";
  await page.locator("#export-again").click();
  await expect(page.locator("#export-setup")).toBeVisible();
  await page.locator('[data-profile="smaller_mp4"]').click();
  // One chip (1080p) is chosen, so Export makes that YouTube size.
  await expect(page.locator("#export-profile-note")).toContainText(
    "1920 × 1080",
  );
  const share = join(outputs, "Talk share.mp4");
  await savePath(electron, share);
  await page.locator("#export-start").click();
  await exportFinished(page, 300_000);
  await expect(page.locator("#export-result")).not.toContainText(
    "verified lossless",
  );
  const shared = await decode(share, "yuv420p", "f32le");
  assert.equal(
    shared.video.length / rawFrameBytes("yuv420p", 1920, 1080),
    exported.video.length / frameBytes,
  );
  result.smallerMp4 = {
    frames: shared.video.length / rawFrameBytes("yuv420p", 1920, 1080),
  };

  step = "cancel";
  await page.locator("#export-again").click();
  await page.locator('[data-profile="lossless_master"]').click();
  const cancelled = join(outputs, "Cancelled.mkv");
  await savePath(electron, cancelled);
  await page.locator("#export-start").click();
  await page.locator("#export-cancel").click({ timeout: 30_000 });
  await expect(page.locator("#export-error")).toHaveText(
    "Export cancelled. No file was saved.",
    { timeout: 60_000 },
  );
  await expect(page.locator("#export-setup")).toBeVisible();
  assert.deepEqual((await readdir(outputs)).sort(), [
    "Talk master.mkv",
    "Talk share.mp4",
  ]);

  step = "queue";
  const queued = join(evidence, "queued");
  await mkdir(queued, { mode: 0o700 });
  // "Add to queue" asks for one folder for the whole batch.
  await electron.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [folder],
    });
  }, queued);
  await page.locator('[data-profile="lossless_master"]').click();
  await expect(page.locator("#export-youtube")).toBeHidden();
  await expect(page.locator("#render-queue")).toBeHidden();
  await page.locator('[data-profile="smaller_mp4"]').click();
  await expect(page.locator("#export-youtube")).toBeVisible();
  const chip = (size: string) =>
    page.locator(`#export-youtube [data-chip="youtube_${size}"]`);
  await expect(chip("1080p")).toHaveAttribute("aria-pressed", "true");
  await chip("1440p").click();
  await expect(chip("1440p")).toHaveAttribute("aria-pressed", "true");
  // Two sizes: Export would be ambiguous, so it waits for one size.
  await expect(page.locator("#export-start")).toBeDisabled();
  await expect(page.locator("#export-profile-note")).toContainText(
    "Several sizes",
  );
  await page.locator("#export-enqueue").click();
  const rows = page.locator("#render-queue-list li");
  await expect(rows).toHaveCount(2, { timeout: 30_000 });
  await expect(rows.nth(0)).toContainText("YouTube 1080p");
  await expect(rows.nth(1)).toContainText("YouTube 1440p");
  await expect(rows.nth(1)).toContainText("Waiting");
  await page.screenshot({ path: join(evidence, "export-queue.png") });
  // Cancel the waiting one; the running one finishes and is shown.
  await rows
    .nth(1)
    .getByRole("button", { name: /^Cancel/u })
    .click();
  await expect(rows.nth(1)).toContainText("Cancelled", { timeout: 30_000 });
  await expect(rows.nth(0)).toContainText("Done", { timeout: 300_000 });
  await rows
    .nth(0)
    .getByRole("button", { name: /^Show in folder/u })
    .click();
  await expect
    .poll(() =>
      electron.evaluate(
        () =>
          (globalThis as unknown as { __revealed: string[] }).__revealed.length,
      ),
    )
    .toBeGreaterThan(0);
  assert.ok(
    (await readdir(queued)).some((name) => /1080p.*\.mp4$/u.test(name)),
  );
  await page.getByRole("button", { name: "Clear finished" }).click();
  await expect(page.locator("#render-queue")).toBeHidden();
  result.queue = { presets: 2, cancelled: 1, finished: 1 };

  step = "unchanged-source";
  assert.equal(sha(await readFile(sourcePath)), sourceHash);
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
