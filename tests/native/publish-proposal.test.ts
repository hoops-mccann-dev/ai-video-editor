/**
 * Packaged native Publish dialog with a stored Claude proposal (docs/59, D4).
 * Run in the isolated guest where Claude is not signed in: the Ask Claude
 * action stays hidden, while a proposal that is already stored (written here
 * as the app's own file, exactly as the propose tool would) still offers its
 * title ideas, per-field "Use Claude's" actions and the Thumbnails tab with
 * the concepts drawn from the edit's real frames.
 *
 * node tests/native/publish-proposal.test.ts <packaged-executable>
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { _electron, expect } from "playwright/test";
import type { ElectronApplication } from "playwright/test";
import { assertNativeTestEnvironment } from "../../scripts/native-test-environment.ts";
import { appIdentity } from "../../packages/domain/src/app-identity.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import { openStep } from "./disclosures.ts";

await assertNativeTestEnvironment();
const executablePath = process.argv[2];
assert.ok(executablePath, "Packaged executable path is required");
const evidenceRoot = resolve("test-results");
await mkdir(evidenceRoot, { recursive: true, mode: 0o700 });
const evidence = await mkdtemp(join(evidenceRoot, "native-publish-proposal-"));
const configRoot = join(evidence, "config");
const outputs = join(evidence, "exports");
await mkdir(outputs, { mode: 0o700 });

const sourcePath = join(evidence, "Talk.mp4");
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
    "sine=frequency=440:sample_rate=48000:duration=4",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    sourcePath,
  ],
  timeoutMs: 120_000,
  maxOutputBytes: 64 * 1024 * 1024,
});

const sourceHash = createHash("sha256")
  .update(await readFile(sourcePath))
  .digest("hex");

let step = "launch";
const result: Record<string, unknown> = { scope: "publish-proposal" };
const electron: ElectronApplication = await _electron.launch({
  executablePath,
  env: { ...process.env, XDG_CONFIG_HOME: configRoot },
  chromiumSandbox: true,
  timeout: 30_000,
});
try {
  await electron.evaluate(
    ({ dialog, shell }, value) => {
      const state = globalThis as unknown as { __savePath?: string };
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [value.source],
      });
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: state.__savePath ?? "",
      });
      shell.showItemInFolder = () => undefined;
      shell.openPath = async () => "";
    },
    { source: sourcePath },
  );
  const page = await electron.firstWindow();

  step = "export";
  await page.getByRole("button", { name: "Import video", exact: true }).click();
  await expect(page.locator("#frame")).toBeVisible({ timeout: 60_000 });
  await openStep(page, "Export");
  await page.locator('[data-profile="smaller_mp4"]').click();
  await electron.evaluate(
    (_, file) => {
      (globalThis as unknown as { __savePath: string }).__savePath = file;
    },
    join(outputs, "Talk share.mp4"),
  );
  await page.locator("#export-start").click();
  await expect(page.locator("#done-actions")).toBeVisible({
    timeout: 300_000,
  });

  step = "no-claude";
  await page.locator("#done-publish").click();
  await expect(page.locator("#publish-title-input")).not.toHaveValue("", {
    timeout: 30_000,
  });
  // Not signed in: nothing of Claude's is offered, and there is no tab.
  await expect(page.locator("#publish-ask")).toBeHidden();
  await expect(page.locator("#publish-tab-thumbnails")).toBeHidden();
  await expect(page.locator("#publish-more-titles")).toBeHidden();

  step = "seed";
  const projects = await page.evaluate(() => window.desktop.listProjects());
  assert.ok(projects.ok);
  const projectId = projects.value[0]!.id;
  const view = await page.evaluate(
    (id) =>
      window.desktop.getPublish({
        schema_version: "1.0",
        project_id: id,
        kind: "video",
        subject_id: id,
      }),
    projectId,
  );
  assert.ok(view.ok && view.value.kit);
  const durationUs = view.value.kit.subject.durationUs;
  const folder = join(configRoot, appIdentity.slug, "publish", projectId);
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, "video-proposal.json"),
    `${JSON.stringify({
      schema_version: "1.0",
      id: "native-proposal-1",
      created_at: new Date().toISOString(),
      duration_us: durationUs,
      titles: ["A clearer title for this talk", "What this talk is about"],
      description: "A short walk through the talk.",
      chapters: [],
      tags: ["talk", "native"],
      posts: {},
      thumbnails: [
        { frame_time_us: 500_000, overlay_text: "START", idea: "The opening" },
        { frame_time_us: 2_500_000, overlay_text: "LATER", idea: "The middle" },
      ],
      accepted: [],
    })}\n`,
  );

  step = "reopen";
  await page.locator("#publish-close").click();
  await page.locator("#done-publish").click();
  await expect(page.locator("#publish-more-titles")).toHaveText(
    "2 more title ideas",
    { timeout: 30_000 },
  );

  step = "title";
  await page.locator("#publish-more-titles").click();
  await page
    .getByRole("button", {
      name: "Use Claude's title: What this talk is about",
    })
    .click();
  await expect(page.locator("#publish-title-input")).toHaveValue(
    "What this talk is about",
  );

  step = "description-and-tags";
  await page.locator("#publish-use-description").click();
  await expect(page.locator("#publish-intro")).toHaveValue(
    "A short walk through the talk.",
  );
  await expect(page.locator("#publish-use-description")).toBeHidden();
  await page.locator("#publish-use-tags").click();
  await expect(page.locator("#publish-tag-chips")).toContainText("native");

  step = "thumbnails";
  await page.locator("#publish-tab-thumbnails").click();
  const concepts = page.locator("#publish-concepts [role=radio]");
  await expect(concepts).toHaveCount(2);
  await concepts.nth(1).click();
  await expect(concepts.nth(1)).toHaveAttribute("aria-checked", "true");
  // Arrow keys move the selection between the concepts (roving focus).
  await concepts.nth(1).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(concepts.nth(0)).toHaveAttribute("aria-checked", "true");
  await expect(concepts.nth(0)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(concepts.nth(1)).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#publish-concept-use")).toBeVisible({
    timeout: 120_000,
  });
  await page.screenshot({ path: join(evidence, "publish-thumbnails.png") });
  await page.locator("#publish-concept-use").click();
  // The reply names no folder; the file is looked for on disk instead.
  await expect(page.locator("#publish-message")).toHaveText(
    "Thumbnail saved.",
    { timeout: 30_000 },
  );
  const videos = await electron.evaluate(({ app }) => app.getPath("videos"));
  const found = (await readdir(videos, { recursive: true })).filter((entry) =>
    /[\\/]Thumbnails[\\/]thumbnail\.jpg$/u.test(entry),
  );
  assert.equal(found.length, 1, "thumbnail.jpg was written");
  const saved = await readFile(join(videos, found[0]!));
  assert.deepEqual([...saved.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  result.thumbnailBytes = saved.length;

  step = "unchanged-source";
  assert.equal(
    createHash("sha256")
      .update(await readFile(sourcePath))
      .digest("hex"),
    sourceHash,
    "the source file is unchanged",
  );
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
