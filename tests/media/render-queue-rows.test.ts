import assert from "node:assert/strict";
import test from "node:test";
import type { RenderQueueJobView } from "../../packages/domain/src/render-queue-view.ts";
import type { ShortClipsView } from "../../packages/domain/src/short-clips-view.ts";
import {
  againWithShorts,
  defaultChip,
  exportChoice,
  hasActive,
  hasFinished,
  hasKeptShorts,
  presetsToQueue,
  queueRows,
  type YoutubeProfile,
} from "../../apps/desktop/renderer/render-queue-rows.ts";

const job = (patch: Partial<RenderQueueJobView>): RenderQueueJobView => ({
  id: "rq-0123456789abcdef0123",
  projectId: "project-1",
  label: "My video",
  profile: "youtube_1440p",
  loudness: "project",
  withClips: false,
  state: "queued",
  phase: null,
  fraction: null,
  fileName: null,
  folderName: "Videos",
  message: null,
  ...patch,
});

test("the first chip is the chosen YouTube profile, otherwise 1080p", () => {
  assert.equal(defaultChip("youtube_4k"), "youtube_4k");
  assert.equal(defaultChip("smaller_mp4"), "youtube_1080p");
  assert.equal(defaultChip("lossless_master"), "youtube_1080p");
});

test("lossless queues one master; smaller queues one job per chip in order", () => {
  const chosen = new Set<YoutubeProfile>(["youtube_4k", "youtube_1080p"]);
  assert.deepEqual(presetsToQueue("lossless_master", chosen), [
    "lossless_master",
  ]);
  assert.deepEqual(presetsToQueue("smaller_mp4", chosen), [
    "youtube_1080p",
    "youtube_4k",
  ]);
  assert.deepEqual(presetsToQueue("smaller_mp4", new Set()), ["youtube_1080p"]);
});

test("only found, undiscarded clips offer Also export the Shorts", () => {
  const view = (status: ShortClipsView["status"], count: number) =>
    ({
      status,
      candidates: Array.from({ length: count }, () => ({})),
    }) as unknown as ShortClipsView;
  assert.equal(hasKeptShorts(null), false);
  assert.equal(hasKeptShorts(view("none", 0)), false);
  assert.equal(hasKeptShorts(view("ready", 0)), false);
  assert.equal(hasKeptShorts(view("ready", 2)), true);
  // Stale after a draft change: main refuses it, so it is not offered.
  assert.equal(hasKeptShorts(view("stale", 2)), false);
});

test("Add again keeps the clips only for the open project with a fresh set", () => {
  const view = (status: ShortClipsView["status"]) =>
    ({ status, candidates: [{}] }) as unknown as ShortClipsView;
  const withClips = { withClips: true, projectId: "project-1" };
  assert.equal(againWithShorts(withClips, "project-1", view("ready")), true);
  assert.equal(againWithShorts(withClips, "project-1", view("stale")), false);
  assert.equal(againWithShorts(withClips, "project-1", view("none")), false);
  assert.equal(againWithShorts(withClips, "project-2", view("ready")), false);
  assert.equal(
    againWithShorts(
      { ...withClips, withClips: false },
      "project-1",
      view("ready"),
    ),
    false,
  );
});

test("Export follows the chips: one chip is that preset, several are blocked", () => {
  assert.deepEqual(
    exportChoice("smaller_mp4", new Set<YoutubeProfile>(["youtube_1440p"])),
    { profile: "youtube_1440p", blocked: false },
  );
  assert.equal(
    exportChoice(
      "smaller_mp4",
      new Set<YoutubeProfile>(["youtube_1080p", "youtube_4k"]),
    ).blocked,
    true,
  );
  assert.deepEqual(exportChoice("lossless_master", new Set()), {
    profile: "lossless_master",
    blocked: false,
  });
});

test("rows show the real state of each job", () => {
  const rows = queueRows([
    job({ state: "running", phase: "rendering", fraction: 0.424 }),
    job({ state: "queued", profile: "youtube_1080p" }),
    job({ state: "done", fileName: "My video.mp4" }),
    job({ state: "interrupted" }),
    job({ state: "failed", message: "x" }),
    job({ state: "cancelled" }),
  ]);
  assert.deepEqual(
    rows.map((row) => [row.icon, row.percent, row.status, row.action]),
    [
      ["running", 42, "", "cancel"],
      ["waiting", null, "Waiting", "cancel"],
      ["done", null, "Done", "show"],
      ["warning", null, "Interrupted", "again"],
      ["warning", null, "Failed", "again"],
      ["stopped", null, "Cancelled", null],
    ],
  );
  assert.equal(rows[0]!.label, "My video · YouTube 1440p");
});

test("the list offers Cancel all and Clear finished only when they apply", () => {
  assert.equal(hasActive([job({ state: "queued" })]), true);
  assert.equal(hasFinished([job({ state: "queued" })]), false);
  assert.equal(hasFinished([job({ state: "done", fileName: "a.mp4" })]), true);
  assert.equal(hasActive([job({ state: "done", fileName: "a.mp4" })]), false);
});
