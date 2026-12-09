import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { DesktopRecorder } from "../../apps/desktop/src/recording.ts";
import { PreferencesStore } from "../../apps/desktop/src/preferences.ts";
import { MediaLibrary } from "../../packages/media-engine/src/library.ts";
import {
  assertPreferences,
  effectiveRecordingFormat,
} from "../../packages/domain/src/preferences.ts";
import {
  assertRecordingFolderView,
  recordingIssues,
} from "../../packages/domain/src/recording-view.ts";
import { testToneInput } from "../../packages/recorder/src/capture.ts";
import { CaptureSession } from "../../packages/recorder/src/session.ts";
import { killProcessTree } from "../../packages/recorder/src/process-tree.ts";
import { noHardwareEncoders } from "../../packages/recorder/src/encoders.ts";

const GiB = 1024 ** 3;

async function scratch(): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), "recording-folder-")));
}

/** A recorder on the synthetic display, with the chosen folder kept in memory. */
function folderRecorder(
  root: string,
  stored: { folder: string | null },
  dialog: { next: string | null },
  asked: string[] = [],
) {
  const library = new MediaLibrary(join(root, "library"));
  return new DesktopRecorder({
    root: join(root, "recordings"),
    platform: "linux",
    env: { AI_VIDEO_EDITOR_TEST_CAPTURE: "1" },
    importFile: (file, adopt) =>
      library.importFile(file, undefined, adopt ? { adopt } : {}),
    displays: () => [],
    encoders: async () => noHardwareEncoders,
    freeBytes: async (directory) => {
      asked.push(directory);
      return 500 * GiB;
    },
    folder: {
      read: async () => stored.folder,
      write: async (folder) => {
        stored.folder = folder;
      },
    },
    pickFolder: async () => dialog.next,
  });
}

const request = {
  schema_version: "1.0" as const,
  display_id: "test-pattern",
  microphone_id: "test-tone",
  quality: "lossless" as const,
};

test("a chosen folder must be writable; the page never sends a path", async () => {
  const root = await scratch();
  try {
    const stored: { folder: string | null } = { folder: null };
    const dialog: { next: string | null } = { next: null };
    const service = folderRecorder(root, stored, dialog);
    // Nothing chosen: the app's own folder, and the dialog was cancelled.
    const initial = await service.resetFolder();
    assert.equal(initial.is_default, true);
    assert.equal(initial.path, join(root, "recordings"));
    assertRecordingFolderView(initial);
    dialog.next = null;
    const cancelled = await service.chooseFolder();
    assert.equal(cancelled.changed, false);
    assert.equal(stored.folder, null);

    // A folder that can be written to is stored (as an absolute path) and the
    // probe file used to find out is gone again.
    const good = join(root, "D drive", "Takes");
    await mkdir(good, { recursive: true });
    dialog.next = good;
    const chosen = await service.chooseFolder();
    assert.deepEqual(chosen, {
      path: good,
      is_default: false,
      free_bytes: 500 * GiB,
      changed: true,
    });
    assert.equal(stored.folder, good);
    assert.deepEqual(await readdir(good), []);

    // Things that cannot be recordings folders are refused and change nothing:
    // a folder that is not there, a file, and a folder one cannot write to.
    const file = join(root, "a-file.txt");
    await writeFile(file, "x");
    for (const bad of [join(root, "missing"), file, join(file, "inside")]) {
      dialog.next = bad;
      await assert.rejects(service.chooseFolder(), {
        message: recordingIssues.folderNotWritable,
      });
      assert.equal(stored.folder, good);
    }
    // Resetting goes back to the default and tells the page so.
    const reset = await service.resetFolder();
    assert.equal(reset.is_default, true);
    assert.equal(reset.path, join(root, "recordings"));
    assert.equal(stored.folder, null);
    // No dialog is available: nothing can be chosen.
    const noDialog = new DesktopRecorder({
      root: join(root, "recordings"),
      platform: "linux",
      env: { AI_VIDEO_EDITOR_TEST_CAPTURE: "1" },
      importFile: () => Promise.reject(new Error("unused")),
      displays: () => [],
    });
    await assert.rejects(noDialog.chooseFolder(), {
      message: recordingIssues.folderNotWritable,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("takes, the free-space check and recovery use the chosen folder", async () => {
  const root = await scratch();
  try {
    const stored: { folder: string | null } = { folder: null };
    const dialog: { next: string | null } = { next: null };
    const asked: string[] = [];
    const service = folderRecorder(root, stored, dialog, asked);
    const folder = join(root, "Other drive", "Urushi");
    await mkdir(folder, { recursive: true });
    dialog.next = folder;
    await service.chooseFolder();
    await service.devices();

    // The check names the folder and measures its drive.
    asked.length = 0;
    const view = await service.check(request);
    assert.deepEqual(view.folder, { path: folder, is_default: false });
    assert.deepEqual(asked, [folder]);
    assert.equal(view.free_bytes, 500 * GiB);
    assert.equal(view.status, "ok");

    // A take is written inside it, and nothing in the default folder.
    await service.start(request);
    await new Promise((resolve) => setTimeout(resolve, 700));
    const inside = await readdir(folder);
    assert.equal(inside.length, 1);
    assert.match(inside[0]!, /^[0-9a-f-]{36}$/u);
    assert.deepEqual(
      await readdir(join(root, "recordings")).catch(() => []),
      [],
    );
    await service.cancel();

    // A take a crash left in the chosen folder is listed and recovered from
    // there (and, with the folder changed back, from where it was).
    const directory = join(folder, randomUUID());
    await mkdir(directory);
    const session = new CaptureSession({
      ffmpeg: "ffmpeg",
      ffprobe: "ffprobe",
      directory,
      request: {
        platform: "test",
        display: {
          id: "test-pattern",
          label: "Test pattern (not a screen)",
          x: 0,
          y: 0,
          width: 320,
          height: 180,
        },
        microphone: testToneInput,
        frameRate: 30,
      },
    });
    await session.record();
    await new Promise((resolve) => setTimeout(resolve, 900));
    const running = (
      session as unknown as {
        current: { child: ChildProcess; done: Promise<void> };
      }
    ).current;
    killProcessTree(running.child);
    await running.done;
    const takeId = directory.split(/[\\/]/u).pop()!;
    assert.deepEqual(
      (await service.interrupted()).takes.map((take) => take.id),
      [takeId],
    );
    // Another take left in the app's own folder before the folder was
    // changed is still offered: nothing is orphaned by the change.
    const older = join(root, "recordings", randomUUID());
    await mkdir(older, { recursive: true });
    await writeFile(
      join(older, "take.json"),
      JSON.stringify({ created_at: "2026-10-07T10:00:00.000Z" }),
    );
    await writeFile(join(older, "segment-001.mkv"), "");
    assert.equal((await service.interrupted()).takes.length, 2);
    const recovered = await service.recover(takeId);
    assert.equal(recovered.status, "finished");
    assert.equal(recovered.media!.previewAvailable, true);
    assert.deepEqual(await readdir(directory), ["session.json"]);
    assert.deepEqual(
      (await service.interrupted()).takes.map((take) => take.id),
      [older.split(/[\\/]/u).pop()],
    );
    // Discarding removes the folder that was found, wherever it is.
    await service.discardInterrupted(older.split(/[\\/]/u).pop()!);
    assert.deepEqual((await service.interrupted()).takes, []);
    assert.deepEqual(await readdir(root).then((names) => names.sort()), [
      "Other drive",
      "library",
      "recordings",
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a chosen folder that is missing at Start refuses plainly and the default can be restored", async () => {
  const root = await scratch();
  try {
    const stored: { folder: string | null } = {
      folder: join(root, "E drive", "Recordings"),
    };
    const service = folderRecorder(root, stored, { next: null });
    await service.devices();
    // The drive is not there: the check blocks, Start refuses, and nothing
    // is created in its place.
    const view = await service.check(request);
    assert.equal(view.status, "block");
    assert.deepEqual(view.folder, { path: stored.folder, is_default: false });
    assert.equal(view.free_bytes, null);
    assert.deepEqual(
      view.problems
        .filter((problem) => problem.severity === "block")
        .map((problem) => [problem.source, problem.message]),
      [["folder", recordingIssues.folderMissing]],
    );
    await assert.rejects(service.start(request), {
      message: recordingIssues.folderMissing,
    });
    await assert.rejects(readdir(join(root, "E drive")));
    assert.match(
      recordingIssues.folderMissing,
      /another folder or the default/u,
    );
    // Interrupted takes of the default folder are still listed meanwhile.
    assert.deepEqual((await service.interrupted()).takes, []);
    // Going back to the default makes recording possible again.
    const reset = await service.resetFolder();
    assert.equal(reset.is_default, true);
    assert.equal((await service.check(request)).status, "ok");
    await service.start(request);
    assert.equal((await readdir(join(root, "recordings"))).length, 1);
    await service.cancel();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function prefs(): Promise<string> {
  const base = resolve("test-results/preferences");
  await mkdir(base, { recursive: true });
  return mkdtemp(join(base, "folder-"));
}

test("main keeps the recordings folder in its preferences; the page cannot read or set it", async () => {
  const root = await prefs();
  const store = new PreferencesStore(root);
  const folder = resolve(root, "..", "chosen");
  assert.equal(await store.readRecordingsFolder(), null);
  await store.write({ interfaceScale: 1.25 });
  await store.writeRecordingsFolder(folder);
  assert.equal(await store.readRecordingsFolder(), folder);
  // The page reads preferences without it, and writing them keeps it.
  assert.deepEqual(await store.read(), { interfaceScale: 1.25 });
  await store.write({ interfaceScale: 1.5 });
  assert.equal(await store.readRecordingsFolder(), folder);
  assert.deepEqual(await new PreferencesStore(root).read(), {
    interfaceScale: 1.5,
  });
  const saved = JSON.parse(
    await readFile(join(root, "preferences.json"), "utf8"),
  ) as Record<string, unknown>;
  assert.equal(saved.recordingsFolder, folder);
  // A path in what the page writes is refused, as are unusable folders.
  assert.throws(() =>
    assertPreferences({ interfaceScale: 1, recordingsFolder: "C:\\x" }),
  );
  assert.throws(() =>
    store.write({ interfaceScale: 1, recordingsFolder: "D:/other" }),
  );
  for (const bad of [
    "relative/folder",
    "",
    "C:\\a\u0000b",
    `${folder}${"x".repeat(1100)}`,
  ])
    await assert.rejects(store.writeRecordingsFolder(bad));
  assert.equal(await store.readRecordingsFolder(), folder);
  // Resetting removes it; the other settings stay.
  await store.writeRecordingsFolder(null);
  assert.equal(await store.readRecordingsFolder(), null);
  assert.deepEqual(await store.read(), { interfaceScale: 1.5 });
  // A damaged file is neither used nor replaced.
  await writeFile(
    join(root, "preferences.json"),
    JSON.stringify({ interfaceScale: 1, recordingsFolder: 7 }),
  );
  await assert.rejects(store.readRecordingsFolder());
  await assert.rejects(store.writeRecordingsFolder(folder));
});

test("the recording format preference defaults to the small preset and lossless is a stored choice", async () => {
  assert.deepEqual(effectiveRecordingFormat({ interfaceScale: 1 }), {
    quality: "high_quality",
    codec: "h264",
    frameRate: 30,
  });
  const lossless = {
    quality: "lossless" as const,
    codec: "h264" as const,
    frameRate: 60 as const,
  };
  assertPreferences({ interfaceScale: 1, recordingFormat: lossless });
  assertPreferences({
    interfaceScale: 1,
    recordingFormat: { ...lossless, quality: "high_quality", codec: "hevc" },
  });
  assertPreferences({
    interfaceScale: 1,
    recordingFormat: { ...lossless, plannedMinutes: 120 },
  });
  for (const wrong of [
    { ...lossless, plannedMinutes: 45 },
    { ...lossless, plannedMinutes: "60" },
    { ...lossless, quality: "small" },
    { ...lossless, codec: "av1" },
    { ...lossless, frameRate: 24 },
    { quality: "lossless", codec: "h264" },
    { ...lossless, extra: 1 },
    null,
    "lossless",
  ])
    assert.throws(() =>
      assertPreferences({ interfaceScale: 1, recordingFormat: wrong }),
    );
  const root = await prefs();
  const store = new PreferencesStore(root);
  const written = await store.write({
    interfaceScale: 1,
    recordingFormat: lossless,
  });
  assert.deepEqual(written.recordingFormat, lossless);
  assert.deepEqual(
    effectiveRecordingFormat(await new PreferencesStore(root).read()),
    lossless,
  );
});
