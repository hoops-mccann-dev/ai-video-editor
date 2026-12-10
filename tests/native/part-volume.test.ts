/**
 * Packaged native part volume (roadmap C3): in the complete editor the audio
 * lane draws the recording's waveform; the Volume tool makes a marked part
 * +4 dB, which shows as a tinted band with its label and as a row of "Volume
 * changes"; Undo and Redo move it; a second part at -6 dB is added and the
 * first is removed from its row menu. Draft state is read back from main and
 * the source file stays byte for byte the same.
 *
 * node tests/native/part-volume.test.ts <packaged-executable>
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { _electron, expect } from "playwright/test";
import type { Page } from "playwright/test";
import { assertNativeTestEnvironment } from "../../scripts/native-test-environment.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import { openDisclosures, openFullEditor } from "./disclosures.ts";

await assertNativeTestEnvironment();
const executablePath = process.argv[2];
assert.ok(executablePath, "Packaged executable path is required");
const evidenceRoot = resolve("test-results");
await mkdir(evidenceRoot, { recursive: true, mode: 0o700 });
const evidence = await mkdtemp(join(evidenceRoot, "native-part-volume-"));
const configRoot = join(evidence, "config");
const sha = (data: Uint8Array) =>
  createHash("sha256").update(data).digest("hex");

const sourcePath = join(evidence, "Walkthrough.mp4");
await runProcess({
  executable: "ffmpeg",
  args: [
    "-hide_banner",
    "-loglevel",
    "error",
    "-nostdin",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=320x180:rate=30:duration=4",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=330:sample_rate=48000:duration=4",
    "-c:v",
    "libx264",
    "-g",
    "60",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-ac",
    "2",
    "-shortest",
    sourcePath,
  ],
  timeoutMs: 300_000,
  maxOutputBytes: 1024 * 1024,
});
const sourceHash = sha(await readFile(sourcePath));

let step = "launch";
const result: Record<string, unknown> = { scope: "C3-native-part-volume" };
const electron = await _electron.launch({
  executablePath,
  env: { ...process.env, XDG_CONFIG_HOME: configRoot },
  chromiumSandbox: true,
  timeout: 30_000,
});

async function seekTo(page: Page, us: number): Promise<void> {
  await page.evaluate((value) => {
    const seek = document.querySelector<HTMLInputElement>("#seek")!;
    seek.value = String(value);
    seek.dispatchEvent(new Event("input"));
  }, us);
  await expect(page.locator(".preview")).not.toHaveClass(/loading/u);
  await page.waitForTimeout(300);
}

async function gains(page: Page) {
  const listed = await page.evaluate(() => window.desktop.listProjects());
  assert.ok(listed.ok);
  return listed.value[0]!.gains ?? [];
}

async function setLevel(page: Page, db: number): Promise<void> {
  await page.locator("#gain-level").evaluate((input, value) => {
    (input as HTMLInputElement).value = String(value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, db);
}

async function markRange(page: Page, from: number, to: number): Promise<void> {
  await seekTo(page, from);
  await page.locator("#mark-in").click();
  await seekTo(page, to);
  await page.locator("#mark-out").click();
}

try {
  await electron.evaluate(
    ({ dialog }, value) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [value.source],
      });
    },
    { source: sourcePath },
  );
  const page = await electron.firstWindow();
  await openDisclosures(page);
  step = "import";
  await page.getByRole("button", { name: "Import video", exact: true }).click();
  await expect(page.locator("#frame")).toBeVisible({ timeout: 60_000 });
  await openFullEditor(page);
  await expect(page.locator("#edit-actions")).toBeVisible();

  step = "waveform";
  const lane = page.locator(".timeline-audio");
  await expect(lane).toBeVisible({ timeout: 30_000 });
  const drawn = await page.locator(".timeline-wave").evaluate((canvas) => {
    const element = canvas as HTMLCanvasElement;
    const pixels = element
      .getContext("2d")!
      .getImageData(0, 0, element.width, element.height).data;
    let filled = 0;
    for (let index = 3; index < pixels.length; index += 4)
      if (pixels[index]! > 0) filled++;
    return filled;
  });
  assert.ok(drawn > 0, "the waveform is drawn");
  await expect(page.locator(".timeline-gain")).toHaveCount(0);
  await expect(page.locator("#gain-card")).toBeHidden();

  step = "tool";
  const tool = page.getByRole("button", { name: "Part volume" });
  await tool.click();
  const card = page.locator("#gain-card");
  await expect(card).toBeVisible();
  await expect(tool).toHaveAttribute("aria-pressed", "true");
  await markRange(page, 1_000_000, 2_500_000);
  await expect(page.locator("#gain-part")).toHaveText("Part 0:01 – 0:02.5");
  const set = page.getByRole("button", { name: "Set volume" });
  await expect(set).toBeDisabled();

  step = "set-plus-4";
  await setLevel(page, 4);
  await expect(page.locator("#gain-value")).toHaveText("+4 dB");
  await expect(set).toBeEnabled();
  await set.click();
  await expect(page.locator(".timeline-gain")).toHaveCount(1, {
    timeout: 30_000,
  });
  await expect(page.locator(".timeline-gain-label")).toHaveText("+4 dB");
  const added = await gains(page);
  assert.equal(added.length, 1);
  assert.equal(added[0]!.gain_db, 4);
  assert.equal(added[0]!.source_start_us, 1_000_000);
  assert.equal(added[0]!.source_end_us, 2_500_000);
  await expect(page.locator("#gain-changes-title")).toHaveText(
    "Volume changes (1)",
  );
  const rows = page.locator(".gain-row");
  await expect(rows).toHaveCount(1);
  await expect(rows.first().locator(".gain-row-db")).toHaveText("+4 dB");
  await expect(rows.first().locator(".gain-row-range")).toHaveText(
    "0:01 – 0:02.5",
  );
  // The marks are used up; the playhead sits on the change, so the card
  // shows its level.
  await expect(page.locator("#cut-selection")).toBeHidden();
  await expect(page.locator("#gain-level")).toHaveValue("4");
  await page.screenshot({ path: join(evidence, "part-volume-set.png") });

  step = "undo-redo";
  await page.keyboard.press("Control+z");
  await expect(page.locator(".timeline-gain")).toHaveCount(0, {
    timeout: 30_000,
  });
  assert.equal((await gains(page)).length, 0);
  await expect(page.locator("#gain-changes")).toBeHidden();
  await page.keyboard.press("Control+Shift+z");
  await expect(page.locator(".timeline-gain")).toHaveCount(1, {
    timeout: 30_000,
  });
  assert.equal((await gains(page))[0]!.gain_id, added[0]!.gain_id);

  step = "second-part";
  await markRange(page, 3_000_000, 3_600_000);
  await expect(page.locator("#gain-part")).toHaveText("Part 0:03 – 0:03.6");
  await setLevel(page, -6);
  await expect(page.locator("#gain-value")).toHaveText("−6 dB");
  await set.click();
  await expect(page.locator(".timeline-gain")).toHaveCount(2, {
    timeout: 30_000,
  });
  await expect(page.locator("#gain-changes-title")).toHaveText(
    "Volume changes (2)",
  );
  await expect(rows.nth(1).locator(".gain-row-db")).toHaveText("−6 dB");

  step = "remove-row";
  await page.getByRole("button", { name: "Options for +4 dB" }).click();
  await page.getByRole("menuitem", { name: "Remove +4 dB" }).click();
  await expect(page.locator(".timeline-gain")).toHaveCount(1, {
    timeout: 30_000,
  });
  const left = await gains(page);
  assert.equal(left.length, 1);
  assert.equal(left[0]!.gain_db, -6);
  await expect(page.locator("#gain-changes-title")).toHaveText(
    "Volume changes (1)",
  );

  step = "row-seeks";
  await seekTo(page, 0);
  await rows.first().locator(".gain-row-main").click();
  await expect(page.locator("#seek")).toHaveValue("3000000");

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
