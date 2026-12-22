/**
 * Packaged native markers (roadmap B2) with labelled synthetic devices: Mark
 * in the recording strip drops markers during a take; the finished project
 * shows them as flags in the timeline's marker lane at their times, Previous
 * and Next marker move the playhead and disable at the ends, and a flag moves
 * the playhead too.
 *
 * node tests/native/markers.test.ts <packaged-executable>
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { _electron, expect } from "playwright/test";
import { assertNativeTestEnvironment } from "../../scripts/native-test-environment.ts";
import { openFullEditor } from "./disclosures.ts";

await assertNativeTestEnvironment();
const executablePath = process.argv[2];
assert.ok(executablePath, "Packaged executable path is required");
const evidenceRoot = resolve("test-results");
await mkdir(evidenceRoot, { recursive: true, mode: 0o700 });
const evidence = await mkdtemp(join(evidenceRoot, "native-markers-"));
const result: Record<string, unknown> = {
  scope: "B2-native-markers-synthetic-devices",
  realHardware: false,
};
let step = "launch";
const electron = await _electron.launch({
  executablePath,
  env: {
    ...process.env,
    XDG_CONFIG_HOME: join(evidence, "config"),
    AI_VIDEO_EDITOR_TEST_CAPTURE: "1",
  },
  chromiumSandbox: true,
  timeout: 30_000,
});
try {
  const page = await electron.firstWindow();
  step = "record";
  await page
    .getByRole("button", { name: "New recording", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "New recording" });
  await expect(dialog).toBeVisible();
  await expect(page.locator("#record-start")).toBeEnabled({ timeout: 30_000 });
  await expect(page.locator("#record-mark")).toBeHidden();
  await page.locator("#record-start").click();
  const mark = page.locator("#record-mark");
  await expect(mark).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#record-elapsed")).toHaveText("0:01", {
    timeout: 10_000,
  });
  // The shortcut comes from the settings, not from fixed text.
  await expect(page.locator("#record-mark-hint")).toHaveText(
    /^.+ adds a marker$/u,
  );
  await expect(mark).toHaveAttribute("title", /^Mark this moment: .+ \(.+\)$/u);
  await mark.click();
  await expect(mark).toHaveText("Marked");
  await expect(mark).toHaveText("Mark", { timeout: 5000 });
  await expect(page.locator("#record-elapsed")).toHaveText("0:02", {
    timeout: 10_000,
  });
  await mark.click();
  await expect(mark).toHaveText("Marked");
  await page.screenshot({ path: join(evidence, "record-live.png") });
  await page.locator("#record-stop").click();
  await expect(dialog).toBeHidden({ timeout: 60_000 });
  await expect(page.locator("#frame")).toBeVisible({ timeout: 60_000 });

  step = "verify the project's markers";
  const listed = await page.evaluate(() => window.desktop.listProjects());
  assert.ok(listed.ok);
  const project = listed.value[0]!;
  const markers = project.markers ?? [];
  assert.equal(markers.length, 2, "Mark added two markers");
  const [first, second] = markers as [
    (typeof markers)[number],
    (typeof markers)[number],
  ];
  assert.ok(first.timeUs >= 500_000 && first.timeUs <= 2_000_000);
  assert.ok(second.timeUs > first.timeUs + 500_000);
  const durationUs = project.timeline.durationUs;

  step = "lane";
  await openFullEditor(page);
  const flags = page.locator(".timeline-markers .timeline-marker");
  await expect(flags).toHaveCount(2);
  await expect(page.locator(".timeline-markers")).toBeVisible();
  const lane = (await page.locator(".timeline-markers").boundingBox())!;
  const boxes = await flags.evaluateAll((nodes) =>
    nodes.map((node) => (node as HTMLElement).getBoundingClientRect().left),
  );
  for (const [index, marker] of [first, second].entries()) {
    const expectedX = lane.x + (marker.timeUs / durationUs) * lane.width;
    // The flag sits two pixels left of its time (the pole is its time).
    assert.ok(
      Math.abs(boxes[index]! + 2 - expectedX) < 3,
      `flag ${index} at ${boxes[index]} expected near ${expectedX}`,
    );
  }
  await expect(flags.nth(0)).toContainText("Marker 1");
  await expect(flags.nth(1)).toContainText(/^M(arker 2|\S*…)/u); // cut short near the end
  await page.screenshot({ path: join(evidence, "lane.png") });

  step = "previous and next";
  const prev = page.getByRole("button", { name: "Previous marker" });
  const next = page.getByRole("button", { name: "Next marker" });
  const head = async () =>
    page
      .locator("#seek")
      .evaluate((node) => Number((node as HTMLInputElement).value));
  await expect.poll(head).toBeLessThan(first.timeUs - 100_000);
  await expect(prev).toBeDisabled();
  await expect(next).toBeEnabled();
  await next.click();
  await expect
    .poll(async () => Math.abs((await head()) - first.timeUs))
    .toBeLessThan(60_000);
  await expect(flags.nth(0)).toHaveClass(/current/u);
  await expect(flags.nth(1)).not.toHaveClass(/current/u);
  await expect(prev).toBeDisabled();
  await next.click();
  await expect
    .poll(async () => Math.abs((await head()) - second.timeUs))
    .toBeLessThan(60_000);
  await expect(flags.nth(1)).toHaveClass(/current/u);
  await expect(next).toBeDisabled();
  await expect(prev).toBeEnabled();
  await prev.click();
  await expect
    .poll(async () => Math.abs((await head()) - first.timeUs))
    .toBeLessThan(60_000);
  // A flag moves the playhead too.
  await flags.nth(1).click();
  await expect
    .poll(async () => Math.abs((await head()) - second.timeUs))
    .toBeLessThan(60_000);
  await page.screenshot({ path: join(evidence, "lane-second.png") });

  result.markers = markers.length;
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
