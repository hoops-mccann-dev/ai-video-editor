import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  assertExportStartRequest,
  assertExportView,
  exportIssues,
  exportUnsupported,
  idleExportView,
  type ExportView,
} from "../../packages/domain/src/export-view.ts";

test("IPC schema export messages equal the domain's fixed messages", async () => {
  const schema = JSON.parse(
    await readFile("docs/schemas/desktop_ipc.schema.json", "utf8"),
  ) as {
    $defs: { exportView: { properties: { message: { enum: unknown[] } } } };
  };
  assert.deepEqual(schema.$defs.exportView.properties.message.enum, [
    null,
    ...Object.values(exportIssues),
    ...exportUnsupported,
  ]);
});

test("export views reject paths, raw errors and inconsistent states", () => {
  assertExportView(idleExportView());
  const completed: ExportView = {
    status: "completed",
    projectId: "project-1",
    profile: "lossless_master",
    phase: null,
    fraction: null,
    result: {
      fileName: "Talk master.mkv",
      folderName: "Videos",
      profile: "lossless_master",
      durationUs: 1_000_000,
      frameCount: 30,
      outputBytes: 1024,
      samplesEqual: true,
      draftSequence: 2,
      captionsFileName: null,
      captionsBurnedIn: false,
      audioCleaned: false,
      loudnessLufs: null,
    },
    message: null,
    queue: null,
  };
  assertExportView(completed);
  assertExportView({
    ...completed,
    result: { ...completed.result!, captionsFileName: "Talk master.srt" },
  });
  for (const captionsFileName of ["Talk master.txt", "../x.srt", "a/b.srt"])
    assert.throws(() =>
      assertExportView({
        ...completed,
        result: { ...completed.result!, captionsFileName },
      }),
    );
  for (const bad of [
    {
      ...completed,
      result: { ...completed.result!, fileName: "/tmp/Talk.mkv" },
    },
    { ...completed, result: { ...completed.result!, samplesEqual: false } },
    { ...completed, message: "ffmpeg: Invalid data found" },
    { ...completed, fraction: 0.5 },
    { ...completed, outputPath: "/tmp/Talk.mkv" },
    { ...idleExportView(), message: exportIssues.failed },
    { ...completed, status: "failed", result: null },
    {
      ...completed,
      status: "running",
      result: null,
      phase: "rendering",
      fraction: 2,
    },
  ])
    assert.throws(() => assertExportView(bad), JSON.stringify(bad));
  assertExportView({
    ...completed,
    status: "failed",
    result: null,
    message: exportUnsupported[5],
  });
  assertExportView({
    ...completed,
    profile: "smaller_mp4",
    result: {
      ...completed.result!,
      fileName: "Talk share.mp4",
      profile: "smaller_mp4",
      samplesEqual: false,
    },
  });
});

const clipOptions = {
  format: "vertical",
  framing: "fit",
  position: 0.5,
  captions: true,
  title: false,
  speed: 1,
} as const;

test("start requests name a preset, a loudness and the clip options or none", () => {
  const base = { schema_version: "1.0", project_id: "project-1" } as const;
  for (const profile of [
    "lossless_master",
    "smaller_mp4",
    "youtube_1080p",
    "youtube_1440p",
    "youtube_4k",
  ])
    for (const loudness of ["project", "-16", "-14"]) {
      assertExportStartRequest({ ...base, profile, loudness, shorts: null });
      assertExportStartRequest({
        ...base,
        profile,
        loudness,
        shorts: { ...clipOptions },
      });
    }
  for (const bad of [
    { ...base, profile: "youtube_8k", loudness: "project", shorts: null },
    { ...base, profile: "youtube_4k", loudness: "-23", shorts: null },
    { ...base, profile: "youtube_4k", loudness: -14, shorts: null },
    { ...base, profile: "youtube_4k", loudness: "-14" },
    { ...base, profile: "youtube_4k", loudness: "-14", shorts: true },
    {
      ...base,
      profile: "youtube_4k",
      loudness: "-14",
      shorts: { ...clipOptions, path: "/tmp" },
    },
    {
      ...base,
      profile: "youtube_4k",
      loudness: "-14",
      shorts: { ...clipOptions, speed: 3 },
    },
    {
      ...base,
      profile: "youtube_4k",
      loudness: "-14",
      shorts: null,
      folder: "/tmp",
    },
  ])
    assert.throws(() => assertExportStartRequest(bad), JSON.stringify(bad));
});

test("a queued export view shows the video then each clip, never a path", () => {
  const item = (
    kind: "video" | "short",
    label: string,
    state: "waiting" | "running" | "done" | "failed" | "cancelled",
    extra: Partial<{ fraction: number | null; fileName: string | null }> = {},
  ) => ({
    kind,
    label,
    state,
    fraction: state === "running" ? 0.25 : null,
    fileName: state === "done" ? `${label}.mp4` : null,
    ...extra,
  });
  const running: ExportView = {
    status: "running",
    projectId: "project-1",
    profile: "youtube_1080p",
    phase: "rendering",
    fraction: 0.25,
    result: null,
    message: null,
    queue: [
      item("video", "Video", "done"),
      item("short", "A clip", "running"),
      item("short", "Another", "waiting"),
    ],
  };
  assertExportView(running);
  // Cancelling keeps the running item visible until it stops.
  assertExportView({ ...running, status: "cancelling", phase: null });
  for (const bad of [
    // Two items cannot run at once.
    {
      ...running,
      queue: [
        item("video", "Video", "running"),
        item("short", "A clip", "running"),
      ],
    },
    // The first item is the video, the others are clips.
    {
      ...running,
      queue: [item("short", "A clip", "done"), item("short", "B", "waiting")],
    },
    // A single export has no queue of one.
    { ...running, queue: [item("video", "Video", "running")] },
    // A done item has a file name; a waiting one does not.
    {
      ...running,
      queue: [
        item("video", "Video", "done", { fileName: null }),
        item("short", "A clip", "running"),
      ],
    },
    {
      ...running,
      queue: [
        item("video", "Video", "done"),
        item("short", "B", "waiting", { fileName: "B.mp4" }),
      ],
    },
    // Names, not paths.
    {
      ...running,
      queue: [
        item("video", "Video", "done", { fileName: "/tmp/Video.mp4" }),
        item("short", "A clip", "running"),
      ],
    },
    { ...running, queue: [item("video", "Video", "running"), 7] },
    // An idle export has no queue.
    { ...idleExportView(), queue: running.queue },
  ])
    assert.throws(
      () => assertExportView(bad as ExportView),
      JSON.stringify(bad),
    );
  const completed: ExportView = {
    ...running,
    status: "completed",
    phase: null,
    fraction: null,
    message: exportIssues.queueIncomplete,
    queue: [
      item("video", "Video", "done"),
      item("short", "A clip", "done"),
      item("short", "Another", "failed"),
    ],
    result: {
      fileName: "Talk YouTube 1080p.mp4",
      folderName: "Videos",
      profile: "youtube_1080p",
      durationUs: 1_000_000,
      frameCount: 30,
      outputBytes: 1024,
      samplesEqual: false,
      draftSequence: 2,
      captionsFileName: null,
      captionsBurnedIn: false,
      audioCleaned: true,
      loudnessLufs: -14,
    },
  };
  assertExportView(completed);
  assert.throws(() =>
    assertExportView({
      ...completed,
      result: { ...completed.result!, loudnessLufs: -23 },
    } as unknown as ExportView),
  );
});
