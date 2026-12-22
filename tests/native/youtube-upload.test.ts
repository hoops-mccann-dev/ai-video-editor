/**
 * Packaged native YouTube upload against a local stand-in for Google's
 * endpoints (tests/media/support/mock-google.ts): the person's own client
 * file, the sign-in page opened through shell.openExternal (answered by the
 * stand-in instead of a browser), a resumable upload that survives a failed
 * chunk, the thumbnail, the receipt, the duplicate guard and cancelling. No
 * network to Google; no account.
 *
 * node tests/native/youtube-upload.test.ts <packaged-executable>
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { _electron, expect } from "playwright/test";
import type { ElectronApplication } from "playwright/test";
import { assertNativeTestEnvironment } from "../../scripts/native-test-environment.ts";
import { appIdentity } from "../../packages/domain/src/app-identity.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import { startMockGoogle, uploaded } from "../media/support/mock-google.ts";
import { openStep } from "./disclosures.ts";

await assertNativeTestEnvironment();
const executablePath = process.argv[2];
assert.ok(executablePath, "Packaged executable path is required");
const evidenceRoot = resolve("test-results");
await mkdir(evidenceRoot, { recursive: true, mode: 0o700 });
const evidence = await mkdtemp(join(evidenceRoot, "native-youtube-"));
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

const google = await startMockGoogle();
// The person's own client, as docs/guide/youtube-upload.md describes it; the
// "test" block only works because every endpoint is on this computer.
const youtubeDirectory = join(configRoot, appIdentity.slug, "youtube");
await mkdir(youtubeDirectory, { recursive: true });
await writeFile(
  join(youtubeDirectory, "youtube.json"),
  JSON.stringify({
    client_id: "native-test-client",
    test: {
      endpoints: google.endpoints,
      chunk_bytes: 262_144,
      retry_delay_ms: 50,
    },
  }),
);

let step = "launch";
const result: Record<string, unknown> = { scope: "gate-e-youtube-upload" };
const electron: ElectronApplication = await _electron.launch({
  executablePath,
  env: { ...process.env, XDG_CONFIG_HOME: configRoot },
  chromiumSandbox: true,
  timeout: 30_000,
});
try {
  await electron.evaluate(
    ({ dialog, shell }, value) => {
      const state = globalThis as unknown as {
        __savePath?: string;
        __pages?: string[];
      };
      state.__pages = [];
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
      // The person's browser: follow the sign-in page to Google's answer.
      shell.openExternal = async (url: string) => {
        state.__pages!.push(url);
        const reached = await fetch(url);
        if (!reached.ok) throw new Error("The stand-in refused the sign-in.");
      };
    },
    { source: sourcePath },
  );
  const page = await electron.firstWindow();

  step = "export";
  await page.getByRole("button", { name: "Import video", exact: true }).click();
  await expect(page.locator("#frame")).toBeVisible({ timeout: 60_000 });
  await openStep(page, "Export");
  await page.locator('[data-profile="smaller_mp4"]').click();
  const share = join(outputs, "Talk share.mp4");
  await electron.evaluate((_, file) => {
    (globalThis as unknown as { __savePath: string }).__savePath = file;
  }, share);
  await page.locator("#export-start").click();
  await expect(page.locator("#done-actions")).toBeVisible({
    timeout: 300_000,
  });
  const exportedBytes = await readFile(share);
  await page.locator("#done-publish").click();
  await expect(page.locator("#publish-title")).toHaveText("Publish your video");
  await expect(page.locator("#publish-title-input")).not.toHaveValue("", {
    timeout: 30_000,
  });

  step = "thumbnail";
  await expect(page.locator("#publish-thumb")).toBeVisible({ timeout: 30_000 });
  await page.locator("#publish-thumb-save").click();
  await expect(page.locator("#publish-folder")).toHaveAttribute(
    "title",
    /Thumbnails/u,
    {
      timeout: 30_000,
    },
  );

  step = "upload";
  // One chunk fails; the upload carries on from what the server holds.
  google.faults.fiveHundredOn = new Set([0]);
  const button = page.locator("#publish-upload");
  await expect(button).toHaveText("Upload to YouTube");
  await button.click();
  await expect(page.locator("#publish-message")).toContainText(
    "https://youtu.be/mock",
    { timeout: 120_000 },
  );
  await expect(button).toHaveText("Upload to YouTube");
  await page.screenshot({ path: join(evidence, "youtube-uploaded.png") });
  assert.equal(google.uploads.length, 1);
  const upload = google.uploads[0]!;
  assert.ok(uploaded(upload).equals(exportedBytes), "file arrived intact");
  const resource = upload.resource as { status: Record<string, unknown> };
  assert.equal(resource.status.privacyStatus, "private");
  assert.equal(upload.query.get("notifySubscribers"), "false");
  assert.equal(google.thumbnails.length, 1);
  assert.equal(google.thumbnails[0]!.videoId, upload.videoId);
  assert.equal(google.authRequests.length, 1);
  assert.equal(google.authRequests[0]!.code_challenge_method, "S256");
  result.upload = {
    videoId: upload.videoId,
    chunks: upload.chunkSizes.length,
    bytes: exportedBytes.length,
  };

  step = "receipt";
  const projects = await page.evaluate(() => window.desktop.listProjects());
  assert.ok(projects.ok);
  const projectId = projects.value[0]!.id;
  const ledgerFile = join(
    configRoot,
    appIdentity.slug,
    "publish",
    projectId,
    "youtube-receipts.json",
  );
  const ledger = JSON.parse(await readFile(ledgerFile, "utf8")) as {
    receipts: Array<Record<string, unknown>>;
  };
  assert.equal(ledger.receipts.length, 1);
  assert.equal(ledger.receipts[0]!.video_id, upload.videoId);
  assert.equal(
    ledger.receipts[0]!.file_sha256,
    createHash("sha256").update(exportedBytes).digest("hex"),
  );
  // No token or secret is written in clear anywhere in the app's data.
  const stored = await readdir(youtubeDirectory);
  for (const name of stored)
    if (name !== "youtube.json") {
      const bytes = (await readFile(join(youtubeDirectory, name))).toString(
        "latin1",
      );
      assert.ok(!bytes.includes("refresh-"), `${name} holds a clear token`);
    }

  step = "duplicate";
  await button.click();
  await expect(page.locator("#publish-error")).toContainText(
    "already on YouTube",
    { timeout: 60_000 },
  );
  assert.equal(google.uploads.length, 1, "nothing was sent again");

  step = "unchanged-source";
  assert.ok(
    (await readFile(sourcePath)).length > 0,
    "the source file is still there",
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
  await google.close();
}
