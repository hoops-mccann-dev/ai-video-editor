/**
 * Packaged native run on an hour-long recording: a person records a whole
 * tutorial in one go, so opening, playing, transcribing, cutting, reopening
 * and exporting must all hold at that length.
 *
 * node tests/native/long-take.test.ts <packaged-executable> <long-video> [--only=<export profile>]
 *
 * The video must hold public or synthetic speech. Only facts are printed.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, stat, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { _electron, expect } from "playwright/test";
import { assertNativeTestEnvironment } from "../../scripts/native-test-environment.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import { exportFinished, openDisclosures, openStep } from "./disclosures.ts";

await assertNativeTestEnvironment();
const [executablePath, sourceArgument] = process.argv.slice(2);
assert.ok(executablePath && sourceArgument, "Executable and video required");
const sourcePath = resolve(sourceArgument);
const only = process.argv.find((value) => value.startsWith("--only="));
const root = resolve("test-results");
await mkdir(root, { recursive: true, mode: 0o700 });
const evidence = await mkdtemp(join(root, "native-long-take-"));
const outputs = join(evidence, "outputs");
await mkdir(outputs);
const facts: Record<string, unknown> = {};
let step = "launch";
let since = Date.now();
const next = async (name: string) => {
  facts[`${step}Seconds`] = Math.round((Date.now() - since) / 1000);
  step = name;
  since = Date.now();
  console.log(JSON.stringify({ step, facts }));
};
const seconds = async (file: string) =>
  Number(
    (
      await runProcess({
        executable: "ffprobe",
        args: [
          "-v",
          "error",
          "-show_entries",
          "format=duration",
          "-of",
          "csv=p=0",
          file,
        ],
      })
    ).stdout.toString(),
  );

const launch = async () => {
  const electron = await _electron.launch({
    executablePath,
    env: { ...process.env, XDG_CONFIG_HOME: join(evidence, "config") },
    chromiumSandbox: true,
    timeout: 60_000,
  });
  await electron.evaluate(({ dialog }, source) => {
    const state = globalThis as unknown as { __save?: string };
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [source],
    });
    dialog.showSaveDialog = async () =>
      state.__save
        ? { canceled: false, filePath: state.__save }
        : { canceled: true, filePath: "" };
  }, sourcePath);
  return electron;
};

let electron = await launch();
try {
  let page = await electron.firstWindow();
  await openDisclosures(page);
  const shot = (name: string) =>
    page.screenshot({ path: join(evidence, `${name}.png`) });
  const project = async () => {
    const reply = await page.evaluate(() => window.desktop.listProjects());
    assert.ok(reply.ok);
    return reply.value[0]!;
  };
  const plays = async () => {
    await expect(page.locator("#play")).toBeEnabled({ timeout: 600_000 });
    await page.locator("#seek").evaluate((node) => {
      const input = node as HTMLInputElement;
      input.value = String(Math.round(Number(input.max) * 0.8));
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const at = async () => Number(await page.locator("#seek").inputValue());
    await page.waitForTimeout(3_000);
    const from = await at();
    await page.locator("#play").click();
    await expect.poll(at, { timeout: 120_000 }).toBeGreaterThan(from + 2e6);
    await page.locator("#play").click();
  };

  await next("import");
  await page.getByRole("button", { name: "Import video", exact: true }).click();
  await expect(page.locator("#frame")).toBeVisible({ timeout: 900_000 });
  const originalUs = (await project()).timeline.durationUs;
  facts.takeMinutes = Math.round(originalUs / 6e7);
  await next("play");
  await plays();
  await shot("plays");

  await next("transcribe");
  await openStep(page, "Magic Edit");
  await openDisclosures(page);
  await page
    .getByRole("button", { name: "Transcribe locally", exact: true })
    .click();
  // Progress moves while the hour is heard.
  await expect(page.locator("#transcription-status")).toContainText(
    /[5-9]\d%/u,
    { timeout: 90 * 60_000 },
  );
  await shot("transcribing");
  await expect(page.locator("#transcription-status")).toContainText(
    "Transcript complete",
    { timeout: 90 * 60_000 },
  );
  facts.transcript = await page.locator("#transcription-status").textContent();
  await shot("transcribed");

  await next("magicEdit");
  await page.locator("#magic-start").click();
  await expect(page.locator("#magic-status")).toContainText("Removed", {
    timeout: 20 * 60_000,
  });
  facts.magic = await page.locator("#magic-status").textContent();
  const edited = await project();
  assert.ok(edited.timeline.durationUs < originalUs, "pauses were removed");
  facts.parts = edited.clips?.length;
  await openStep(page, "Review");
  await plays();
  await shot("review");

  await next("reopen");
  await electron.close();
  electron = await launch();
  page = await electron.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  const after = await project();
  assert.equal(after.draft.timelineSha256, edited.draft.timelineSha256);
  const row = page.locator(`#projects [data-project-id="${after.id}"]`);
  await expect(row.or(page.locator("#frame")).first()).toBeVisible({
    timeout: 120_000,
  });
  if (await row.isVisible()) await row.click();
  await expect(page.locator("#frame")).toBeVisible({ timeout: 600_000 });

  for (const [profile, name] of [
    ["smaller_mp4", "long.mp4"],
    ["lossless_master", "long.mkv"],
  ] as const) {
    if (only && only !== `--only=${profile}`) continue;
    await next(profile);
    await openStep(page, "Export");
    if (await page.locator("#export-again").isVisible())
      await page.locator("#export-again").click();
    await page.locator(`[data-profile="${profile}"]`).click();
    const file = join(outputs, name);
    await electron.evaluate((_, value) => {
      (globalThis as unknown as { __save?: string }).__save = value;
    }, file);
    await page.locator("#export-start").click();
    await exportFinished(page, 120 * 60_000);
    const length = await seconds(file);
    facts[`${profile}File`] = {
      seconds: length,
      megabytes: Math.round((await stat(file)).size / 1e6),
    };
    assert.ok(
      Math.abs(length - edited.timeline.durationUs / 1e6) < 1.5,
      `${profile}: ${length} s`,
    );
    await shot(profile);
    await unlink(file);
  }
  await next("done");
  await writeFile(join(evidence, "result.json"), JSON.stringify(facts));
  console.log(JSON.stringify({ passed: true, facts }));
} catch (error) {
  const page = electron.windows()[0];
  await page
    ?.screenshot({ path: join(evidence, "FAIL.png") })
    .catch(() => undefined);
  facts.failedAt = step;
  await writeFile(join(evidence, "result.json"), JSON.stringify(facts));
  console.log(JSON.stringify({ passed: false, facts }));
  throw error;
} finally {
  await electron.close().catch(() => undefined);
}
