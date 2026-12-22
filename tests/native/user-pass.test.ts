/**
 * One end-to-end user pass of the packaged app in the isolated guest:
 * synthetic recording (screen, camera, test-tone microphone and computer
 * sound) -> take opens and plays -> footage added -> manual edits -> every AI
 * function once with the real signed-in Claude -> restart and reopen ->
 * export (master and smaller file) checked with ffprobe and a full decode.
 *
 * Every step runs on its own: a failure is recorded as a fault (with a
 * screenshot) and the pass continues. Page errors and console errors are
 * collected for the whole pass. No pass or acceptance is claimed here; the
 * output is a fault list.
 *
 * node tests/native/user-pass.test.ts <packaged-executable> <claude-bin-dir>
 *   <profile-config-root> <footage.mp4>
 *
 * Environment: USERPASS_RECORD_SECONDS (default 600), USERPASS_AI_MINUTES
 * (timeout per AI step, default 40), USERPASS_ONECLICK=1 also runs "Edit my
 * video". USERPASS_NO_CLAUDE=1 leaves out the steps that need a signed-in
 * Claude (they are listed as skipped, never as passed), for machines without
 * a private profile. The footage is private and stays in the guest; frames of it are
 * screenshots in the guest only.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { _electron, expect } from "playwright/test";
import type { ElectronApplication, Page } from "playwright/test";
import { assertNativeTestEnvironment } from "../../scripts/native-test-environment.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import {
  exportFinished,
  openDisclosures,
  openFullEditor,
  openRefineTool,
  openStep,
} from "./disclosures.ts";

await assertNativeTestEnvironment();
const [executablePath, claudeBin, profileRoot, footagePath, fallbackPath] =
  process.argv.slice(2);
assert.ok(
  executablePath && claudeBin && profileRoot && footagePath,
  "executable, claude bin, profile and footage are required",
);
const recordSeconds = Number(process.env.USERPASS_RECORD_SECONDS ?? 600);
const aiMs = Number(process.env.USERPASS_AI_MINUTES ?? 40) * 60_000;
const oneClick = process.env.USERPASS_ONECLICK === "1";
const noClaude = process.env.USERPASS_NO_CLAUDE === "1";
const evidenceRoot = resolve("test-results");
await mkdir(evidenceRoot, { recursive: true, mode: 0o700 });
const evidence = await mkdtemp(join(evidenceRoot, "native-userpass-"));
const outputs = join(evidence, "outputs");
await mkdir(join(outputs, "folder"), { recursive: true });
const configRoot = resolve(profileRoot);

const started = Date.now();
const elapsed = () => Math.round((Date.now() - started) / 1000);
type Fault = { step: string; what: string; shot: string | null };
const faults: Fault[] = [];
const passed: string[] = [];
const skipped: string[] = [];
const notes: Record<string, unknown> = {};
const consoleLog: string[] = [];
let shotNumber = 0;
let page: Page;
let electron: ElectronApplication;

const log = (message: string) =>
  console.log(`[${String(elapsed()).padStart(5)}s] ${message}`);

async function shot(name: string): Promise<string> {
  const file = `${String(++shotNumber).padStart(2, "0")}-${name}.png`;
  await page.screenshot({ path: join(evidence, file) }).catch(() => undefined);
  return file;
}
function watch(target: Page, label: string) {
  target.on("pageerror", (error) => {
    consoleLog.push(`PAGEERROR(${label}): ${error.message}`);
    log(`PAGEERROR ${error.message}`);
  });
  target.on("console", (message) => {
    if (message.type() === "error") {
      consoleLog.push(`CONSOLE.ERROR(${label}): ${message.text()}`);
      log(`CONSOLE.ERROR ${message.text().slice(0, 200)}`);
    }
  });
  target.on("crash", () => {
    consoleLog.push(`CRASH(${label})`);
    log("PAGE CRASH");
  });
}
function fault(step: string, what: string, shotFile: string | null) {
  faults.push({ step, what, shot: shotFile });
  log(`FAULT [${step}] ${what}`);
}
/** Runs one step; a throw becomes a fault and the pass goes on. */
async function run(
  name: string,
  body: () => Promise<void>,
  needsClaude = false,
): Promise<boolean> {
  if (needsClaude && noClaude) {
    skipped.push(name);
    log(`skipped ${name} (needs a signed-in Claude)`);
    return false;
  }
  log(`step ${name}`);
  try {
    await body();
    passed.push(name);
    await shot(`${name}-ok`);
    return true;
  } catch (error) {
    const message = (error as Error).message
      .split("\n")
      .slice(0, 6)
      .join(" | ");
    const file = await shot(`${name}-FAIL`);
    fault(name, message, file);
    return false;
  }
}
async function save() {
  await writeFile(
    join(evidence, "result.json"),
    JSON.stringify(
      { seconds: elapsed(), passed, skipped, faults, notes, consoleLog },
      null,
      2,
    ),
  );
}

const launch = () =>
  _electron.launch({
    executablePath,
    env: {
      ...process.env,
      XDG_CONFIG_HOME: configRoot,
      AI_VIDEO_EDITOR_TEST_CAPTURE: "1",
      PATH: `${resolve(claudeBin)}:${process.env.PATH ?? "/usr/bin:/bin"}`,
    },
    chromiumSandbox: true,
    timeout: 60_000,
  });

async function stub(save: string | null, open: string[] = []) {
  await electron.evaluate(
    ({ dialog, shell }, value) => {
      let index = 0;
      dialog.showOpenDialog = (async (...args: unknown[]) => {
        const options = args.at(-1) as { properties?: string[] } | undefined;
        // A folder chooser (short clips) gets the pass's folder.
        return options?.properties?.includes("openDirectory")
          ? { canceled: false, filePaths: [value.folder] }
          : { canceled: false, filePaths: [value.open[index++]!] };
      }) as typeof dialog.showOpenDialog;
      dialog.showSaveDialog = async () =>
        value.save
          ? { canceled: false, filePath: value.save }
          : { canceled: true, filePath: "" };
      shell.showItemInFolder = () => undefined;
      shell.openPath = async () => "";
      shell.openExternal = async () => {
        throw new Error("External launch disabled in isolated test");
      };
    },
    { save, open, folder: join(outputs, "folder") },
  );
}
const projects = async () => {
  const reply = await page.evaluate(() => window.desktop.listProjects());
  assert.ok(reply.ok, "listProjects failed");
  return reply.value;
};
let projectId = "";
const current = async () => {
  const found = (await projects()).find((item) => item.id === projectId);
  assert.ok(found, "project is listed");
  return found;
};
async function seek(us: number) {
  await page.locator("#seek").evaluate((node, value) => {
    const input = node as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, us);
  await expect(page.locator("#preview-message")).toBeHidden({
    timeout: 120_000,
  });
}
async function openProjectFromHome(id: string) {
  const row = page.locator(`#projects [data-project-id="${id}"]`);
  await expect
    .poll(
      async () =>
        (await row.isVisible()) || (await page.locator("#frame").isVisible()),
      { timeout: 120_000 },
    )
    .toBe(true);
  if (await row.isVisible()) await row.click();
  await expect(page.locator("#frame")).toBeVisible({ timeout: 300_000 });
}
const claudeReady = async () => {
  await expect
    .poll(
      async () => {
        const reply = await page.evaluate(() => window.desktop.getClaude());
        return reply.ok ? reply.value.status : "error";
      },
      { timeout: 120_000 },
    )
    .toBe("signed_in");
};

try {
  electron = await launch();
  electron.process().stderr?.on("data", (chunk: Buffer) => {
    const text = chunk.toString().trim();
    if (
      /error|fatal|crash|exception/iu.test(text) &&
      !/dbus|ALSA|viz_main|PcmOpen|Unknown PCM|gpu_|vaapi/iu.test(text)
    )
      consoleLog.push(`MAIN-STDERR: ${text.slice(0, 300)}`);
  });
  page = await electron.firstWindow();
  watch(page, "first-launch");
  await stub(null, [footagePath]);
  await page.waitForLoadState("domcontentloaded");

  // ---------------------------------------------------------------- 1
  await run("01-home", async () => {
    await expect(
      page.getByRole("button", { name: "New recording", exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(
      page.getByRole("button", { name: "Import video", exact: true }),
    ).toBeVisible();
    if (!noClaude) await claudeReady();
    notes.existingProjects = (await projects()).length;
  });

  const known = new Set((await projects().catch(() => [])).map((p) => p.id));
  let recorded = false;
  await run("02-record", async () => {
    await page
      .getByRole("button", { name: "New recording", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "New recording" });
    await expect(dialog).toBeVisible();
    await page
      .locator("#record-camera")
      .selectOption({ label: "Test pattern (not a camera)" });
    await expect(page.locator("#record-camera-image")).toBeVisible({
      timeout: 30_000,
    });
    // Microphone: the test tone; computer sound: on when it can be.
    await page
      .locator("#record-microphone")
      .selectOption({ label: "Test tone (not a microphone)" });
    const desk = page.locator("#record-desktop-audio");
    notes.computerSoundOffered = await desk.isEnabled();
    if (notes.computerSoundOffered && !(await desk.isChecked()))
      await desk.check();
    // "Smaller files" if offered (the synthetic capture has no encoder).
    const lean = page.locator("#record-quality-lean");
    notes.smallerFilesOffered = await lean.isVisible();
    if (notes.smallerFilesOffered) await lean.click();
    notes.qualityNote = (await page.locator("#record-quality-note").isVisible())
      ? await page.locator("#record-quality-note").textContent()
      : null;
    await expect(page.locator("#record-room")).toHaveText(/.+/u, {
      timeout: 15_000,
    });
    notes.roomLine = await page.locator("#record-room").textContent();
    await shot("record-setup");
    // 24, 25, 30 and 60 fps are offered; no planned limit by default.
    notes.frameRates = await page
      .locator("#record-fps button:not([hidden])")
      .allTextContents();
    notes.plannedDefault = await page.locator("#record-planned").inputValue();
    // The footage added later must share the take's frame rate.
    if (process.env.USERPASS_FPS)
      await page.locator(`#record-fps-${process.env.USERPASS_FPS}`).click();
    // Test 5 seconds.
    await expect(page.locator("#record-start")).toBeEnabled({
      timeout: 30_000,
    });
    await page.locator("#record-test").click();
    await expect(page.locator("#record-test-result")).toBeVisible({
      timeout: 90_000,
    });
    notes.testLine = await page.locator("#record-test-text").textContent();
    await shot("record-test-result");
    // The real take.
    await page.locator("#record-start").click();
    await expect(page.locator("#record-pause")).toBeVisible({
      timeout: 60_000,
    });
    const t0 = Date.now();
    await expect(page.locator("#record-elapsed")).toHaveText("0:01", {
      timeout: 30_000,
    });
    await shot("record-live");
    notes.liveCameraFrames = await page
      .locator("#record-live-camera")
      .evaluate((canvas) => Number(canvas.dataset.frames ?? 0))
      .catch(() => null);
    await page.waitForTimeout(Math.min(5_000, recordSeconds * 300));
    await expect(page.locator("#record-mark")).toBeVisible();
    await page.locator("#record-mark").click();
    await expect(page.locator("#record-mark")).toHaveText("Marked");
    const health = new Set<string>();
    let midShot = false;
    while ((Date.now() - t0) / 1000 < recordSeconds) {
      health.add((await page.locator("#record-health").textContent()) ?? "");
      if (!midShot && (Date.now() - t0) / 1000 > recordSeconds / 2) {
        midShot = true;
        await shot("record-midway");
      }
      if (!(await page.locator("#record-stop").isVisible()))
        throw new Error("The recording window lost its Stop button mid-take.");
      await page.waitForTimeout(5_000);
    }
    notes.recordHealthTexts = [...health];
    notes.recordElapsedShown = await page
      .locator("#record-elapsed")
      .textContent();
    await shot("record-before-stop");
    const stopAt = Date.now();
    await page.locator("#record-stop").click();
    await expect(dialog).toBeHidden({ timeout: 30 * 60_000 });
    await expect(page.locator("#frame")).toBeVisible({ timeout: 10 * 60_000 });
    notes.stopToProjectSeconds = Math.round((Date.now() - stopAt) / 1000);
    const created = (await projects()).filter((item) => !known.has(item.id));
    assert.equal(created.length, 1, `new projects: ${created.length}`);
    projectId = created[0]!.id;
    const project = created[0]!;
    notes.takeDurationSeconds = Math.round(project.timeline.durationUs / 1e6);
    notes.takeMarkers = project.markers?.length ?? 0;
    assert.equal(project.markers?.length ?? 0, 1, "one Mark gives one marker");
    recorded = true;
  });
  await save();

  // ---------------------------------------------------------------- 2
  await run("03-take-opens-and-plays", async () => {
    assert.ok(recorded, "no take was recorded");
    const t0 = Date.now();
    await expect(page.locator("#play")).toBeEnabled({ timeout: 20 * 60_000 });
    notes.playableAfterSeconds = Math.round((Date.now() - t0) / 1000);
    await expect(page.locator("#error")).toBeHidden();
    await seek(0);
    await page.locator("#play").click();
    await expect(page.locator("#play")).toHaveAttribute("aria-label", "Pause", {
      timeout: 15_000,
    });
    await expect
      .poll(async () => Number(await page.locator("#seek").inputValue()), {
        timeout: 20_000,
      })
      .toBeGreaterThan(1_500_000);
    await page.locator("#play").click();
    await expect(page.locator("#error")).toBeHidden();
    // A seek far into the take shows a picture.
    const project = await current();
    await seek(Math.round(project.timeline.durationUs * 0.8));
    await openFullEditor(page);
    await openDisclosures(page);
    notes.cameraStatus = await page
      .locator("#camera-status")
      .textContent()
      .catch(() => null);
    const prev = page.getByRole("button", { name: "Previous marker" });
    notes.markerNavEnabled = await prev.isEnabled().catch(() => null);
    await page.locator("#full-editor-done").click();
  });

  // ---------------------------------------------------------------- 3
  let combined = false;
  await run("04-add-footage", async () => {
    assert.ok(recorded, "no take");
    // USERPASS_TAKE_ONLY=1: the take (with test speech) is the project.
    if (process.env.USERPASS_TAKE_ONLY === "1") {
      combined = true;
      notes.takeOnly = true;
      return;
    }
    await openStep(page, "Import");
    const add = page.getByRole("button", { name: "Add footage" });
    await expect(add).toBeVisible({ timeout: 30_000 });
    const before = projectId;
    await add.click();
    // Either the footage joins, or the app shows its error.
    const outcome = async () =>
      (await add.isHidden())
        ? "joined"
        : (await page.locator("#error").isVisible())
          ? "error"
          : "waiting";
    await expect.poll(outcome, { timeout: 15 * 60_000 }).not.toBe("waiting");
    if ((await outcome()) === "error") {
      const text = await page.locator("#error").textContent();
      notes.addFootageError = text;
      const file = await shot("add-footage-error");
      fault(
        "04-add-footage",
        `Adding the owner's footage to the take is refused with: "${text?.trim()}" (main log says the formats differ). Retrying with a format-matched copy.`,
        file,
      );
      assert.ok(fallbackPath, "no fallback footage given");
      await stub(null, [fallbackPath]);
      await page.locator("#error").evaluate(() => undefined);
      await add.click();
      await expect(add).toBeHidden({ timeout: 15 * 60_000 });
    }
    await expect(page.locator("#frame")).toBeVisible({ timeout: 10 * 60_000 });
    const two = (await projects()).filter(
      (item) => item.sources?.length === 2 && !known.has(item.id),
    );
    assert.equal(two.length, 1, `combined projects: ${two.length}`);
    projectId = two[0]!.id;
    combined = true;
    notes.combinedFrom = before;
    notes.combinedSeconds = Math.round(two[0]!.timeline.durationUs / 1e6);
    notes.combinedKeepsMarkers = two[0]!.markers?.length ?? 0;
    notes.combinedSeparateSounds = two[0]!.separateSounds ?? false;
  });
  await save();

  // ---------------------------------------------------------------- 4
  await run("05-manual-edits", async () => {
    assert.ok(combined, "no combined project");
    await expect(page.locator("#play")).toBeEnabled({ timeout: 20 * 60_000 });
    await openFullEditor(page);
    await openDisclosures(page);
    await expect(page.locator("#edit-actions")).toBeVisible({
      timeout: 60_000,
    });
    const start = await current();
    const total = start.timeline.durationUs;
    void start.draft.sequence;
    // A cut of 5 seconds.
    await seek(30_000_000);
    await page.locator("#mark-in").click();
    await seek(35_000_000);
    await page.locator("#mark-out").click();
    await expect(page.locator("#cut-range")).toBeEnabled();
    await page.locator("#cut-range").click();
    await expect
      .poll(async () => (await current()).timeline.durationUs, {
        timeout: 60_000,
      })
      .toBeLessThan(total - 4_000_000);
    notes.cutRemovedSeconds = Math.round(
      (total - (await current()).timeline.durationUs) / 1e6,
    );
    // A split.
    await seek(60_000_000);
    await page.locator("#split-clip").click();
    await expect
      .poll(async () => (await current()).clips?.length ?? 0, {
        timeout: 60_000,
      })
      .toBeGreaterThan(1);
    await shot("manual-cut-split");
    // "Move a part": the app has no control for it; nothing to press.
    notes.movePartControl = "none in the interface";
  });

  await run("05b-volume-computer-sound", async () => {
    assert.ok(combined, "no combined project");
    await openRefineTool(page, "volume");
    await expect(page.locator("#audio-card")).toBeVisible();
    const control = page.locator("#audio-computer");
    notes.computerSoundControlVisible = await control.isVisible();
    if (!(await control.isVisible()))
      throw new Error(
        "The Computer sound control is missing in the combined project (a recording with separate sounds, then footage added).",
      );
    await page.locator("#audio-computer-level").evaluate((input) => {
      (input as HTMLInputElement).value = "-6";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect(page.locator("#audio-computer-value")).toContainText("6 dB");
    await shot("volume-card");
  });

  await run("05c-title-graphic-via-ipc", async () => {
    assert.ok(combined, "no combined project");
    // There is no button for a title graphic; it can only be added by the
    // assistant or the bridge. This uses the bridge as the existing test does.
    const project = await current();
    const added = await page.evaluate(
      (value) => window.desktop.applyManualGraphic(value),
      {
        schema_version: "1.0" as const,
        projectId: project.id,
        draftId: project.draft.id,
        baseRevisionId: project.draft.baseRevisionId,
        expectedSequence: project.draft.sequence,
        expectedTimelineSha256: project.draft.timelineSha256,
        graphicId: null,
        startUs: 1_000_000,
        durationUs: 3_000_000,
        layer: 0,
        name: "Title",
        html: '<h1 class="title">Weekly review</h1>',
        css: ".title { position:absolute; left:40px; top:40px; margin:0; font-size:48px; color:white }",
      },
    );
    assert.ok(added.ok, "title graphic saved");
    await seek(2_000_000);
    await openFullEditor(page);
    await expect(page.locator(".timeline-graphic")).toHaveCount(1, {
      timeout: 30_000,
    });
  });

  await run("05d-undo-redo", async () => {
    assert.ok(combined, "no combined project");
    await openFullEditor(page);
    const before = (await current()).draft.sequence;
    await page.locator("#undo-edit").click();
    await expect
      .poll(async () => (await current()).draft.sequence, { timeout: 30_000 })
      .not.toBe(before);
    await expect(page.locator(".timeline-graphic")).toHaveCount(0);
    await page.locator("#redo-edit").click();
    await expect(page.locator(".timeline-graphic")).toHaveCount(1, {
      timeout: 30_000,
    });
  });
  await save();

  // ---------------------------------------------------------------- 5
  // USERPASS_SPEECH_WORDS: the person's words go in the Transcript card.
  if (process.env.USERPASS_SPEECH_WORDS)
    await run("06a-speech-words", async () => {
      await openStep(page, "Magic Edit");
      await openDisclosures(page);
      const field = page.locator("#speech-words");
      await expect(field).toBeVisible({ timeout: 30_000 });
      await field.fill(process.env.USERPASS_SPEECH_WORDS!);
      await field.blur();
      await expect(
        page.getByText("Saved. The next transcript uses these words."),
      ).toBeVisible({ timeout: 15_000 });
      await shot("magic-speech-words");
    });

  await run("06-transcription", async () => {
    assert.ok(combined, "no combined project");
    await openStep(page, "Magic Edit");
    await openDisclosures(page);
    const t0 = Date.now();
    await page
      .getByRole("button", { name: "Transcribe locally", exact: true })
      .click();
    await expect(page.locator("#transcription-status")).toContainText(
      "Transcript complete",
      { timeout: aiMs },
    );
    notes.transcriptionSeconds = Math.round((Date.now() - t0) / 1000);
    notes.transcriptSummary = await page
      .locator("#transcript-summary")
      .textContent()
      .catch(() => null);
    await shot("transcription-done");
  });

  await run("07-magic-edit-rough-cut", async () => {
    assert.ok(combined, "no combined project");
    await openStep(page, "Magic Edit");
    const before = (await current()).timeline.durationUs;
    const t0 = Date.now();
    await page.locator("#magic-start").click();
    await expect(page.locator("#magic-stop")).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("#magic-start")).toBeVisible({ timeout: aiMs });
    notes.magicEditSeconds = Math.round((Date.now() - t0) / 1000);
    notes.magicStatus = await page.locator("#magic-status").textContent();
    if (await page.locator("#magic-error").isVisible()) {
      const error = (await page.locator("#magic-error").textContent()) ?? "";
      // Without Claude the tightening still runs and says what was skipped.
      if (noClaude && /Claude Code is not installed/u.test(error))
        notes.magicStoryEdit = "skipped: no Claude in this container";
      else throw new Error(`Magic Edit error: ${error}`);
    }
    notes.magicRemovedSeconds = Math.round(
      (before - (await current()).timeline.durationUs) / 1e6,
    );
    await shot("magic-edit-done");
  });
  await save();

  await run(
    "08-claude-instruction-edit",
    async () => {
      assert.ok(combined, "no combined project");
      await openFullEditor(page);
      await expect(page.locator("#edit-actions")).toBeVisible({
        timeout: 60_000,
      });
      await page.getByRole("button", { name: "Claude", exact: true }).click();
      const open = page.getByRole("button", {
        name: "Open conversation",
        exact: true,
      });
      if (await open.isVisible())
        await open.click({ timeout: 5_000 }).catch(() => undefined);
      const thread = async () => {
        const reply = await page.evaluate(
          (id) =>
            window.desktop.getClaudeThread({
              schema_version: "1.0",
              project_id: id,
            }),
          projectId,
        );
        assert.ok(reply.ok);
        return reply.value;
      };
      await expect
        .poll(async () => (await thread()).status, { timeout: 120_000 })
        .toMatch(/^(ready|failed)$/u);
      const clipsBefore = (await current()).clips?.length ?? 0;
      const t0 = Date.now();
      await page
        .locator("#codex-thread-input")
        .fill(
          "Use the editor tools to split the timeline at exactly 20 seconds on the output timeline, then tell me in one short sentence what you did.",
        );
      await page.locator("#send-codex-thread").click();
      await expect
        .poll(async () => (await thread()).status, { timeout: 120_000 })
        .toBe("running")
        .catch(() => undefined);
      await expect
        .poll(
          async () => {
            const view = await thread();
            if (view.status === "failed")
              throw new Error(
                `Claude turn failed: ${view.message ?? "unknown"}`,
              );
            return view.status;
          },
          { timeout: 15 * 60_000, intervals: [2_000] },
        )
        .toBe("ready");
      notes.claudeTurnSeconds = Math.round((Date.now() - t0) / 1000);
      const view = await thread();
      notes.claudeReplyLength = view.messages.at(-1)?.text.length ?? 0;
      notes.claudeThreadTail = view.messages
        .slice(-6)
        .map((message) => `${message.role}: ${message.text.slice(0, 160)}`);
      assert.equal(
        view.messages.at(-1)?.role,
        "assistant",
        "no assistant reply",
      );
      notes.claudeClipsBefore = clipsBefore;
      notes.claudeClipsAfter = (await current()).clips?.length ?? 0;
      assert.ok(
        (await current()).clips!.length > clipsBefore,
        "Claude's reply came but the timeline has no new split",
      );
      await shot("claude-reply");
      await page.locator("#close-codex").click();
      // Shared Undo reverses it.
      await page.locator("#undo-edit").click();
      await expect
        .poll(async () => (await current()).clips?.length ?? 0, {
          timeout: 60_000,
        })
        .toBe(clipsBefore);
    },
    true,
  );
  await save();

  await run("09-captions", async () => {
    assert.ok(combined, "no combined project");
    await openRefineTool(page, "captions");
    await expect(page.locator("#captions-enabled")).toBeEnabled({
      timeout: 30_000,
    });
    await page.locator("#captions-enabled").check();
    await page.locator("#captions-style").selectOption("highlight");
    await shot("captions-card");
    // Find a moment with a caption: step through the edit for text.
    const total = (await current()).timeline.durationUs;
    let seen = false;
    for (const fraction of [0.1, 0.2, 0.35, 0.5, 0.65, 0.8]) {
      await seek(Math.round(total * fraction));
      await page.waitForTimeout(500);
      if (
        await page
          .locator("#caption-overlay")
          .isVisible()
          .catch(() => false)
      ) {
        seen = true;
        await shot("captions-visible");
        break;
      }
    }
    notes.captionSeenInPreview = seen;
    assert.ok(seen, "no caption showed in the preview at six probe points");
  });

  await run("10-short-clips", async () => {
    assert.ok(combined, "no combined project");
    await openStep(page, "Clips");
    await expect(page.locator("#shorts-export-all")).toHaveText("Find clips", {
      timeout: 60_000,
    });
    await page.locator("#shorts-export-all").click();
    const items = page.locator("#shorts-list .short-item");
    await expect(items.first()).toBeVisible({ timeout: 5 * 60_000 });
    notes.shortClipsFound = await items.count();
    // Every card gets its picture, and reading them disturbs nothing.
    await expect(
      page.locator("#shorts-list .short-picture canvas"),
    ).toHaveCount(await items.count(), { timeout: 2 * 60_000 });
    await expect(page.locator("#error")).toBeHidden();
    await shot("clips-found");
    await items
      .first()
      .getByRole("button", { name: /^Preview / })
      .click();
    await expect(page.locator("#play")).toHaveAttribute("aria-label", "Pause", {
      timeout: 30_000,
    });
    await page
      .locator("#play")
      .click()
      .catch(() => undefined);
    // Claude's pick.
    if (!noClaude && (await page.locator("#shorts-pick").isEnabled())) {
      const t0 = Date.now();
      await page.locator("#shorts-pick").click();
      await expect(
        page.locator("#shorts-list .short-origin").first(),
      ).toHaveText("Claude's pick", { timeout: 15 * 60_000 });
      notes.claudePickSeconds = Math.round((Date.now() - t0) / 1000);
      await shot("clips-claude-pick");
    } else notes.claudePick = "button disabled";
    // Save the chosen clips with the step's own button, into a folder.
    await stub(null);
    await expect(page.locator("#shorts-export-all")).toHaveText(
      /^Make \d+ clip/,
    );
    await page.locator("#shorts-export-all").click();
    // A saved clip joins the project's list of saved clips.
    await expect(page.locator(".short-saved").first()).toBeVisible({
      timeout: 15 * 60_000,
    });
    notes.shortExportStatus = await page
      .locator(".short-saved")
      .first()
      .textContent();
    const clipName = (await readdir(join(outputs, "folder"))).find((name) =>
      name.endsWith(".mp4"),
    );
    assert.ok(clipName, "the clip file is in the chosen folder");
    const decoded = await runProcess({
      executable: "ffmpeg",
      args: [
        ...["-v", "error", "-nostdin", "-i"],
        join(outputs, "folder", clipName),
        ...["-map", "0:v", "-map", "0:a", "-f", "null", "-"],
      ],
      timeoutMs: 5 * 60_000,
    });
    assert.equal(`${decoded.stderr}`.trim(), "", "the clip file plays");
    await shot("clip-saved");
    await expect(page.locator("#error")).toBeHidden();
  });
  await save();

  if (oneClick)
    await run(
      "11-edit-my-video",
      async () => {
        await openStep(page, "Magic Edit");
        await page.locator("#auto-all-start").click();
        await expect(page.locator("#auto-all-refine")).toBeVisible({
          timeout: aiMs * 2,
        });
        await expect(page.locator("#auto-all-error")).toBeHidden();
      },
      true,
    );

  // ---------------------------------------------------------------- 6
  let head = { sequence: -1, sha: "" };
  await run("12-restart-and-reopen", async () => {
    assert.ok(combined, "no combined project");
    const now = await current();
    head = { sequence: now.draft.sequence, sha: now.draft.timelineSha256 };
    const clipsNow = now.clips?.length ?? 0;
    await electron.close();
    electron = await launch();
    page = await electron.firstWindow();
    watch(page, "relaunch");
    await stub(null, [footagePath]);
    await page.waitForLoadState("domcontentloaded");
    await openProjectFromHome(projectId);
    const after = await current();
    assert.deepEqual(
      { sequence: after.draft.sequence, sha: after.draft.timelineSha256 },
      head,
      "the draft differs after restart",
    );
    assert.equal(after.clips?.length ?? 0, clipsNow);
    await expect(page.locator("#play")).toBeEnabled({ timeout: 20 * 60_000 });
    await openFullEditor(page);
    await expect(page.locator("#undo-edit")).toBeEnabled({ timeout: 30_000 });
    // Undo and Redo still work after the restart.
    await page.locator("#undo-edit").click();
    await expect
      .poll(async () => (await current()).draft.sequence, { timeout: 30_000 })
      .not.toBe(head.sequence);
    await page.locator("#redo-edit").click();
    await expect
      .poll(async () => (await current()).draft.sequence, { timeout: 30_000 })
      .not.toBe(head.sequence - 1);
    await page.locator("#full-editor-done").click();
  });
  await save();

  // ---------------------------------------------------------------- 7
  const probe = async (file: string, label: string) => {
    const info = JSON.parse(
      (
        await runProcess({
          executable: "ffprobe",
          args: [
            "-v",
            "error",
            "-show_format",
            "-show_streams",
            "-of",
            "json",
            file,
          ],
        })
      ).stdout.toString(),
    ) as {
      format: { duration: string; size: string };
      streams: Array<Record<string, string>>;
    };
    const decode = await runProcess({
      executable: "ffmpeg",
      args: ["-v", "error", "-nostdin", "-i", file, "-f", "null", "-"],
      timeoutMs: 60 * 60_000,
      maxOutputBytes: 1024 * 1024,
    });
    const decodeErrors = `${decode.stderr}`.trim();
    notes[`export-${label}`] = {
      durationSeconds: Number(info.format.duration),
      sizeMB: Math.round(Number(info.format.size) / 1e6),
      streams: info.streams.map((stream) => stream.codec_name),
      decodeErrors: decodeErrors.slice(0, 300) || "none",
    };
    assert.ok(
      info.streams.some((stream) => stream.codec_type === "audio"),
      `${label}: no audio stream`,
    );
    assert.equal(decodeErrors, "", `${label}: decode errors`);
    const expected = (await current()).timeline.durationUs / 1e6;
    assert.ok(
      Math.abs(Number(info.format.duration) - expected) < 1.5,
      `${label}: duration ${info.format.duration} vs draft ${expected}`,
    );
    // Audio is not silent.
    const level = await runProcess({
      executable: "ffmpeg",
      args: [
        "-nostdin",
        "-i",
        file,
        "-vn",
        "-af",
        "volumedetect",
        "-f",
        "null",
        "-",
      ],
      timeoutMs: 60 * 60_000,
      maxOutputBytes: 1024 * 1024,
    });
    const mean = /mean_volume: (-?[\d.]+|-inf) dB/u.exec(`${level.stderr}`);
    (notes[`export-${label}`] as Record<string, unknown>).meanVolumeDb =
      mean?.[1] ?? "unmeasured";
    assert.ok(mean && mean[1] !== "-inf", `${label}: audio is silent`);
  };

  const doExport = async (profile: string, file: string, label: string) => {
    await stub(file, [footagePath]);
    await openStep(page, "Export");
    // After an export the step shows its result; Export again returns to
    // the choice of format.
    if (await page.locator("#export-again").isVisible())
      await page.locator("#export-again").click();
    await page.locator(`[data-profile="${profile}"]`).click();
    await expect(page.locator("#export-profile")).toHaveValue(profile);
    const t0 = Date.now();
    await page.locator("#export-start").click();
    const deadline = Date.now() + 2 * 3_600_000;
    for (;;) {
      if (await page.locator("#done-actions").isVisible()) break;
      const reply = await page.evaluate(
        (id) =>
          window.desktop.getExport({ schema_version: "1.0", project_id: id }),
        projectId,
      );
      if (
        reply.ok &&
        !["idle", "running", "cancelling", "completed"].includes(
          reply.value.status,
        )
      ) {
        const visible = await page.locator("#export-error").isVisible();
        notes[`exportFailure-${label}`] = {
          status: reply.value.status,
          message: reply.value.message,
          errorVisibleOnScreen: visible,
        };
        await shot(`export-${label}-failed-view`);
        await page
          .locator("#export-error")
          .scrollIntoViewIfNeeded()
          .catch(() => undefined);
        await shot(`export-${label}-failed-scrolled`);
        throw new Error(
          `Export ${label} failed: ${reply.value.status} / ${reply.value.message} (error shown on screen without scrolling: ${visible})`,
        );
      }
      if (Date.now() > deadline)
        throw new Error(`Export ${label} ran over 2 h`);
      await page.waitForTimeout(3_000);
    }
    notes[`exportSeconds-${label}`] = Math.round((Date.now() - t0) / 1000);
  };

  let exportedMaster = false;
  await run("13-export-master", async () => {
    assert.ok(combined, "no combined project");
    await openStep(page, "Export");
    notes.defaultExportProfile = await page
      .locator("#export-profile")
      .inputValue();
    const file = join(outputs, "pass master.mkv");
    try {
      await doExport("lossless_master", file, "master");
    } catch (error) {
      // The first pass found that a project holding the title graphic fails
      // verification; record it, take the graphic out and try again.
      fault(
        "13-export-master",
        (error as Error).message.slice(0, 300),
        await shot("export-master-FAIL"),
      );
      const view = await current();
      for (const graphic of view.graphics ?? []) {
        const latest = await current();
        const removed = await page.evaluate(
          (value) => window.desktop.removeManualGraphic(value),
          {
            schema_version: "1.0" as const,
            projectId: latest.id,
            draftId: latest.draft.id,
            baseRevisionId: latest.draft.baseRevisionId,
            expectedSequence: latest.draft.sequence,
            expectedTimelineSha256: latest.draft.timelineSha256,
            graphicId: (graphic as unknown as { graphic_id: string })
              .graphic_id,
          },
        );
        notes.graphicRemoved = removed.ok;
      }
      await doExport("lossless_master", file, "master-retry");
    }
    exportedMaster = true;
    await probe(file, "master");
    await exportFinished(page, 60_000);
  });
  await save();

  let exportedMp4 = false;
  await run("14-export-mp4", async () => {
    assert.ok(combined, "no combined project");
    const file = join(outputs, "pass smaller.mp4");
    await doExport("smaller_mp4", file, "mp4");
    exportedMp4 = true;
    await probe(file, "mp4");
    await shot("export-done");
    // Play the export in the app's own player for a moment.
    const open = page.getByRole("button", { name: "Open video" });
    if (await open.isVisible()) {
      await page.locator("#play").click();
      await page.waitForTimeout(2_000);
      await shot("export-playing");
      await page.locator("#play").click();
    }
  });
  await save();

  await run(
    "15-publish-proposal",
    async () => {
      assert.ok(exportedMp4, "no finished smaller export for Done");
      await expect(page.locator("#done-actions")).toBeVisible();
      await shot("done-screen");
      await page.locator("#done-publish").click();
      await expect(page.locator("#publish-title-input")).not.toHaveValue("", {
        timeout: 60_000,
      });
      await shot("publish-open");
      const ask = page.locator("#publish-ask");
      await expect(ask).toBeVisible({ timeout: 30_000 });
      const t0 = Date.now();
      await ask.click();
      await expect(page.locator("#publish-more-titles")).toBeVisible({
        timeout: 15 * 60_000,
      });
      notes.publishProposalSeconds = Math.round((Date.now() - t0) / 1000);
      notes.publishMoreTitles = await page
        .locator("#publish-more-titles")
        .textContent();
      await page.locator("#publish-more-titles").click();
      await shot("publish-claude-titles");
      await page.locator("#publish-close").click();
    },
    true,
  );
  await save();
  void exportedMaster;
} catch (error) {
  fault(
    "harness",
    (error as Error).message.slice(0, 400),
    await shot("HARNESS").catch(() => null),
  );
} finally {
  await save().catch(() => undefined);
  console.log(
    JSON.stringify(
      { evidence, passed, skipped, faults, notes, consoleLog },
      null,
      1,
    ),
  );
  await electron!.close().catch(() => undefined);
}
void readdir;
