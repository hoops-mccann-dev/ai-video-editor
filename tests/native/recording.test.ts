/**
 * Packaged native recording with labelled synthetic devices: a test pattern
 * instead of a screen and a test tone instead of a microphone (no real
 * hardware is claimed). The setup shows Lossless only (the synthetic capture
 * has no hardware encoder), remembers the frame rate, meters the test tone
 * live and stops metering before the take, and shows the room line with
 * Change. The take is recorded, paused, resumed and stopped,
 * then opens as a project whose preview frame equals an independent decode
 * of the managed lossless file.
 *
 * node tests/native/recording.test.ts <packaged-executable>
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { _electron, expect } from "playwright/test";
import { assertNativeTestEnvironment } from "../../scripts/native-test-environment.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";

await assertNativeTestEnvironment();
const executablePath = process.argv[2];
assert.ok(executablePath, "Packaged executable path is required");
const evidenceRoot = resolve("test-results");
await mkdir(evidenceRoot, { recursive: true, mode: 0o700 });
const evidence = await mkdtemp(join(evidenceRoot, "native-recording-"));
const result: Record<string, unknown> = {
  scope: "P4-native-recording-synthetic-devices",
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
  step = "setup";
  await page
    .getByRole("button", { name: "New recording", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "New recording" });
  await expect(dialog).toBeVisible();
  const display = dialog.getByRole("radio", { name: /Test pattern/ });
  await expect(display).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#record-microphone option")).toHaveText([
    "Test tone (not a microphone)",
    "No microphone",
  ]);

  step = "quality";
  // The synthetic capture reports no encoder, so its test takes are
  // lossless (a real computer is never offered Lossless).
  await expect(page.locator("#record-quality-lean")).toBeHidden();
  await expect(page.locator("#record-quality-high")).toBeHidden();
  await expect(page.locator("#record-quality-lossless")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  // The synthetic capture records lossless test takes without the
  // cannot-record note a real computer with no encoder gets.
  await expect(page.locator("#record-quality-note")).toBeHidden();
  // There are no windows to record with the synthetic capture.
  await expect(page.locator("#record-displays [data-window]")).toHaveCount(0);
  await expect(page.locator("#record-window")).toBeHidden();
  // The frame rate is a radio pair: click and arrow keys choose, and the
  // choice is remembered without overwriting the stored quality.
  await page.locator("#record-fps-60").click();
  await expect(page.locator("#record-fps-60")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect
    .poll(async () => {
      const stored = await page.evaluate(() => window.desktop.getPreferences());
      return stored.ok ? stored.value.recordingFormat : null;
    })
    .toEqual({
      quality: "high_quality",
      codec: "h264",
      frameRate: 60,
      plannedMinutes: 60,
    });
  await page.locator("#record-fps-60").press("ArrowLeft");
  await expect(page.locator("#record-fps-30")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(page.locator("#record-fps-30")).toBeFocused();
  await expect
    .poll(async () => {
      const stored = await page.evaluate(() => window.desktop.getPreferences());
      return stored.ok ? stored.value.recordingFormat?.frameRate : null;
    })
    .toBe(30);

  step = "size and planned length";
  // The size an hour takes is shown beside the choices, from the check; the
  // synthetic capture has no small format, so only the lossless line shows.
  await expect(page.locator("#record-size-lossless")).toHaveText(
    /^Lossless: about \d+(\.\d)? GB per hour$/u,
    { timeout: 10_000 },
  );
  await expect(page.locator("#record-size-high")).toBeHidden();
  // A higher frame rate makes the lossless hour larger, without a layout shift.
  const sizeBefore = await page.locator("#record-size-lossless").textContent();
  const planBox = await page.locator("#record-planned").boundingBox();
  await page.locator("#record-fps-60").click();
  await expect
    .poll(() => page.locator("#record-size-lossless").textContent())
    .not.toBe(sizeBefore);
  assert.deepEqual(
    await page.locator("#record-planned").boundingBox(),
    planBox,
    "the form moved when the size line changed",
  );
  await page.locator("#record-fps-30").click();
  // The planned length defaults to no limit, is remembered and is checked.
  await expect(page.locator("#record-planned")).toHaveValue("0");
  // 24 and 25 fps are offered beside 30 and 60.
  await page.locator("#record-fps-24").click();
  await expect(page.locator("#record-fps-24")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.locator("#record-fps-30").click();
  await page.locator("#record-planned").selectOption("180");
  await expect
    .poll(async () => {
      const stored = await page.evaluate(() => window.desktop.getPreferences());
      return stored.ok ? stored.value.recordingFormat?.plannedMinutes : null;
    })
    .toBe(180);
  await page.locator("#record-planned").selectOption("0");
  await expect
    .poll(async () => {
      const stored = await page.evaluate(() => window.desktop.getPreferences());
      return stored.ok ? stored.value.recordingFormat?.plannedMinutes : null;
    })
    .toBe(0);

  step = "meters";
  // The test tone is about -18 dBFS: the microphone meter shows it live.
  const micMeter = page.locator("#record-microphone-meter");
  await expect(micMeter).toHaveAttribute("role", "meter");
  await expect(micMeter).toHaveAttribute("data-state", "live", {
    timeout: 10_000,
  });
  await expect
    .poll(async () => Number(await micMeter.getAttribute("aria-valuenow")), {
      timeout: 10_000,
    })
    .toBeGreaterThan(-30);
  await expect(micMeter.locator(".level-value")).toHaveText(/^-\d+ dB$/u);
  const deskMeter = page.locator("#record-desktop-audio-meter");
  if (await page.locator("#record-desktop-audio").isEnabled()) {
    await expect(deskMeter).toHaveAttribute("data-state", "live", {
      timeout: 10_000,
    });
    // Turning computer sound off turns its meter off.
    await page.locator("#record-desktop-audio").uncheck();
    await expect(deskMeter).toHaveAttribute("data-state", "off");
    await page.locator("#record-desktop-audio").check();
    await expect(deskMeter).toHaveAttribute("data-state", /^(starting|live)$/u);
  }
  // Choosing no microphone turns its meter off without moving the form.
  const formBox = await page.locator("#record-camera").boundingBox();
  await page.locator("#record-microphone").selectOption("");
  await expect(micMeter).toHaveAttribute("data-state", "off");
  assert.deepEqual(
    await page.locator("#record-camera").boundingBox(),
    formBox,
    "the form moved when a meter went off",
  );
  await page
    .locator("#record-microphone")
    .selectOption({ label: "Test tone (not a microphone)" });
  await expect(micMeter).toHaveAttribute("data-state", "live", {
    timeout: 10_000,
  });

  step = "room";
  await expect(page.locator("#record-room")).toHaveText(
    /^(Room for (about |more than )?\d.* (on|in) .+|No room (on|in) .+|Saved (on|in) .+)$/u,
    { timeout: 10_000 },
  );
  await expect(page.locator("#record-folder")).toBeVisible();
  await expect(page.locator("#record-folder")).toHaveText("Change");
  await expect(page.locator("#record-folder-default")).toBeHidden();
  const notice = page.locator("#record-notice");
  if (await notice.isVisible())
    result.setupNotice = {
      severity: await notice.getAttribute("data-severity"),
      text: await page.locator("#record-notice-text").textContent(),
    };
  await expect(page.locator("#record-start")).toBeEnabled();
  await page.screenshot({ path: join(evidence, "record-setup.png") });

  step = "test-take";
  // Test 5 seconds sits between Cancel and Start recording, records with the
  // form's settings and plays the take back in the camera's frame.
  const testUserData = await electron.evaluate(({ app }) =>
    app.getPath("userData"),
  );
  const leftovers = async () =>
    (await readdir(join(testUserData, "recordings")).catch(() => [])).filter(
      (name) => name.startsWith("test-take-"),
    );
  const footer = await page
    .locator("#record-cancel, #record-test, #record-start")
    .evaluateAll((nodes) => nodes.map((node) => node.id));
  assert.deepEqual(footer, ["record-cancel", "record-test", "record-start"]);
  await expect(page.locator("#record-test")).toHaveText("Test 5 seconds");
  await expect(page.locator("#record-test")).toBeEnabled();
  const dialogBox = await dialog.boundingBox();
  // Cancel while it runs stops the test and leaves the dialog open.
  await page.locator("#record-test").click();
  await expect(page.locator("#record-start")).toBeDisabled();
  await expect(page.locator("#record-test")).toBeDisabled();
  await expect(page.locator("#record-camera-status")).toHaveText(
    /^Recording a test for 5 seconds/u,
  );
  await page.locator("#record-cancel").click();
  await expect(page.locator("#record-start")).toBeEnabled({ timeout: 30_000 });
  await expect(dialog).toBeVisible();
  await expect(page.locator("#record-test-result")).toBeHidden();
  await expect.poll(leftovers, { timeout: 10_000 }).toEqual([]);
  // A test that runs to its end: one line, a player and nothing imported.
  await page.locator("#record-test").click();
  await expect(page.locator("#record-test-result")).toBeVisible({
    timeout: 60_000,
  });
  const line = (await page.locator("#record-test-text").textContent())!;
  assert.match(
    line,
    /^Picture and (both sounds|microphone) recorded\. Microphone peak -\d+ dB\.$/u,
  );
  const player = page.locator("#record-test-video");
  await expect(player).toBeVisible();
  await expect
    .poll(() =>
      player.evaluate((node) => (node as HTMLVideoElement).readyState),
    )
    .toBeGreaterThanOrEqual(2);
  const testSeconds = await player.evaluate(
    (node) => (node as HTMLVideoElement).duration,
  );
  assert.ok(testSeconds >= 3.5 && testSeconds <= 7, `test ${testSeconds} s`);
  assert.match(
    await player.evaluate((node) => (node as HTMLVideoElement).src),
    /\/recording-test\/[0-9a-f-]{36}\/preview$/u,
  );
  // The dialog keeps its size, and the form is usable again.
  assert.deepEqual(await dialog.boundingBox(), dialogBox);
  await expect(page.locator("#record-start")).toBeEnabled();
  await expect(page.locator("#record-test")).toBeEnabled();
  assert.equal((await leftovers()).length, 1);
  await page.screenshot({ path: join(evidence, "record-test.png") });
  result.testTake = { line, seconds: testSeconds };
  // Closing the dialog deletes the test take; nothing was imported.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect.poll(leftovers, { timeout: 10_000 }).toEqual([]);
  const library = await page.evaluate(() => window.desktop.listProjects());
  assert.ok(library.ok);
  assert.equal(library.value.length, 0);
  await page
    .getByRole("button", { name: "New recording", exact: true })
    .click();
  await expect(dialog).toBeVisible();
  await expect(page.locator("#record-test-result")).toBeHidden();
  await expect(page.locator("#record-start")).toBeEnabled({ timeout: 30_000 });
  // Start recording deletes a shown test take too (the take folder check
  // after Stop finds only the real take).
  await page.locator("#record-test").click();
  await expect(page.locator("#record-test-result")).toBeVisible({
    timeout: 60_000,
  });
  assert.equal((await leftovers()).length, 1);

  step = "record";
  await page.locator("#record-start").click();
  await expect(page.locator("#record-countdown")).toBeVisible();
  // The meters let go of the sources before the take opens them.
  await expect(micMeter).toHaveAttribute("data-state", "off");
  await expect(page.locator("#record-pause")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#record-elapsed")).toHaveText("0:01", {
    timeout: 10_000,
  });
  // On a loaded machine the synthetic source can miss a frame; the take says
  // so instead of "Recording".
  await expect(page.locator("#record-health")).toHaveText(
    /^(Recording|\d+ frames? (was|were) missed; the take stays in sync\.)$/u,
  );
  // A running take cannot be dismissed with Escape.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: join(evidence, "record-live.png") });
  await page.locator("#record-pause").click();
  await expect(page.locator("#record-pause")).toHaveText("Resume");
  await expect(page.locator("#record-health")).toHaveText("Paused");
  const pausedAt = await page.locator("#record-elapsed").textContent();
  await page.waitForTimeout(1200);
  await expect(page.locator("#record-elapsed")).toHaveText(pausedAt!);
  await page.locator("#record-pause").click();
  await expect(page.locator("#record-pause")).toHaveText("Pause");
  await expect(page.locator("#record-elapsed")).toHaveText("0:02", {
    timeout: 10_000,
  });

  step = "stop";
  await page.locator("#record-stop").click();
  await expect(dialog).toBeHidden({ timeout: 60_000 });
  await expect(page.locator("#frame")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("#preview-message")).toBeHidden();
  await page.screenshot({ path: join(evidence, "record-project.png") });

  step = "verify";
  const listed = await page.evaluate(() => window.desktop.listProjects());
  assert.ok(listed.ok);
  assert.equal(listed.value.length, 1);
  const project = listed.value[0]!;
  assert.match(
    project.name,
    /^Recording \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.mkv$/u,
  );
  assert.equal(project.source.width, 320);
  assert.equal(project.source.height, 180);
  assert.equal(project.source.frameRate, 30);
  assert.equal(project.source.previewAvailable, true);
  const durationUs = project.timeline.durationUs;
  assert.ok(
    durationUs >= 2_000_000 && durationUs <= 4_000_000,
    `duration ${durationUs}`,
  );
  const userData = await electron.evaluate(({ app }) =>
    app.getPath("userData"),
  );
  const managed = join(
    userData,
    "media-library",
    "assets",
    `${project.source.id}.media`,
  );
  const probe = JSON.parse(
    (
      await runProcess({
        executable: "ffprobe",
        args: ["-v", "error", "-show_streams", "-of", "json", managed],
      })
    ).stdout.toString(),
  ) as { streams: Record<string, unknown>[] };
  const video = probe.streams.find((stream) => stream.codec_type === "video")!;
  const audio = probe.streams.find((stream) => stream.codec_type === "audio")!;
  assert.equal(video.codec_name, "ffv1");
  assert.equal(video.pix_fmt, "bgr0");
  assert.equal(audio.codec_name, "pcm_s16le");
  assert.equal(Number(audio.sample_rate), 48_000);
  const bgr0 = (
    await runProcess({
      executable: "ffmpeg",
      args: [
        "-v",
        "error",
        "-i",
        managed,
        "-frames:v",
        "1",
        "-pix_fmt",
        "bgr0",
        "-f",
        "rawvideo",
        "pipe:1",
      ],
      maxOutputBytes: 320 * 180 * 4 + 1024,
    })
  ).stdout;
  // Decoded without colour conversion; the preview must show B, G, R as-is.
  const expected = Buffer.alloc(bgr0.length);
  for (let i = 0; i < bgr0.length; i += 4)
    expected.set([bgr0[i + 2]!, bgr0[i + 1]!, bgr0[i]!, 255], i);
  const actual = await page.locator("#frame").evaluate((node) => {
    const canvas = node as HTMLCanvasElement;
    return Array.from(
      canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height)
        .data,
    );
  });
  assert.ok(Buffer.from(actual).equals(expected), "preview frame differs");
  // Only the session record remains once the library holds the verified copy.
  const takes = await readdir(join(userData, "recordings"));
  assert.equal(takes.length, 1);
  assert.deepEqual(await readdir(join(userData, "recordings", takes[0]!)), [
    "session.json",
  ]);
  // The screen take also kept its mouse pointer as its own track (docs/36):
  // a header and at least one sample, moved in beside the recording's note.
  const extrasRoot = join(userData, "recording-extras");
  const pointerFiles = [];
  for (const entry of await readdir(extrasRoot).catch(() => [] as string[]))
    if (!entry.endsWith(".json"))
      pointerFiles.push(join(extrasRoot, entry, "pointer.jsonl"));
  assert.equal(pointerFiles.length, 1, "one take has one pointer track");
  const pointerLines = (await readFile(pointerFiles[0]!, "utf8"))
    .trim()
    .split("\n");
  assert.equal(JSON.parse(pointerLines[0]!).schema_version, "1.0");
  assert.ok(pointerLines.length > 1, "the pointer track has samples");
  result.pointerSamples = pointerLines.length - 1;
  result.durationUs = durationUs;
  result.previewEqualsDecode = true;

  step = "playback";
  // FFV1/PCM is not playable in Chromium; Play waits for the playback copy.
  await expect(page.locator("#play")).toBeEnabled({ timeout: 120_000 });
  await expect(page.locator("#playback-status")).toBeHidden();
  await page.locator("#play").click();
  await expect(page.locator("#play")).toHaveAttribute("aria-label", "Pause");
  const playing = page.locator("video.preview-video:visible");
  await expect(playing).toHaveCount(1, { timeout: 10_000 });
  await expect
    .poll(
      () => playing.evaluate((node) => (node as HTMLVideoElement).currentTime),
      {
        timeout: 10_000,
      },
    )
    .toBeGreaterThan(0.5);
  const served = await playing.evaluate(
    (node) => (node as HTMLVideoElement).src,
  );
  assert.match(served, /\/media\//u);
  await expect(page.locator("#play")).toHaveAttribute("aria-label", "Play", {
    timeout: 15_000,
  });
  await expect(page.locator("#error")).toBeHidden();
  result.playedThroughCopy = true;
  result.step = "complete";
  await writeFile(
    join(evidence, "result.json"),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify({ evidence, result }));
} catch (error) {
  await writeFile(
    join(evidence, "failure.json"),
    JSON.stringify({ step, result, error: String(error) }, null, 2),
  );
  console.error(`failed at ${step}: ${String(error)}`);
  await electron
    .firstWindow()
    .then((page) =>
      page.screenshot({ path: join(evidence, "FAIL.png"), timeout: 5_000 }),
    )
    .catch(() => undefined);
  throw error;
} finally {
  // A take that still runs makes the app ask before it closes.
  const child = electron.process();
  const forced = setTimeout(() => child.kill("SIGKILL"), 20_000);
  await electron.close().catch(() => undefined);
  clearTimeout(forced);
}
