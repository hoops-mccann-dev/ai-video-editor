import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  DesktopExports,
  type QueuedClip,
} from "../../apps/desktop/src/export.ts";
import {
  exportIssues,
  type ExportStartRequest,
  type ExportView,
} from "../../packages/domain/src/export-view.ts";
import { MediaLibrary } from "../../packages/media-engine/src/library.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import { ProjectStore } from "../../packages/project-store/src/store.ts";
import { DraftTransactionStore } from "../../packages/project-store/src/transactions.ts";

const clipOptions = {
  format: "vertical",
  framing: "fit",
  position: 0.5,
  captions: true,
  title: false,
  speed: 1,
} as const;

async function fixture(
  clips: Partial<{
    render: (clip: QueuedClip, signal: AbortSignal) => Promise<void>;
    titles: string[];
    folder: string | null;
  }> = {},
) {
  const base = resolve("test-results/export-queue");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "fixture-"));
  const source = join(root, "talk.mkv");
  await runProcess({
    executable: "ffmpeg",
    args: [
      "-v",
      "error",
      "-nostdin",
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=64x36:rate=30:duration=1",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000:duration=1",
      "-c:v",
      "ffv1",
      "-pix_fmt",
      "bgra",
      "-c:a",
      "pcm_s16le",
      "-ac",
      "1",
      source,
    ],
  });
  const library = new MediaLibrary(join(root, "library"));
  const media = await library.importFile(source);
  const projectsRoot = join(root, "projects");
  const projects = new ProjectStore(projectsRoot, library);
  const baseline = await projects.createFromMedia(media.id);
  const drafts = new DraftTransactionStore(projectsRoot, projects);
  const out = join(root, "out");
  await mkdir(out);
  const rendered: QueuedClip[] = [];
  const titles = clips.titles ?? ["First idea", "Second idea"];
  const exports = new DesktopExports({
    drafts,
    recordRoot: join(root, "records"),
    defaultDirectory: () => out,
    chooseDestination: async () => null,
    chooseFolder: async () => (clips.folder === undefined ? out : clips.folder),
    clips: {
      targets: async (_project, folder) => {
        if (titles.length === 0) throw new Error("no clips");
        return titles.map((title, index) => ({
          id: `clip-${index}`,
          title,
          outputPath: join(folder, `${title}.mp4`),
        }));
      },
      render: async (_project, clip, _options, signal, onProgress) => {
        onProgress(0.5);
        await (clips.render?.(clip, signal) ?? Promise.resolve());
        rendered.push(clip);
      },
      busy: () => false,
    },
    showInFolder: () => undefined,
    openFile: async () => undefined,
  });
  return {
    root,
    out,
    exports,
    rendered,
    projectId: baseline.project.project_id,
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

const request = (projectId: string, shorts: boolean): ExportStartRequest => ({
  schema_version: "1.0",
  project_id: projectId,
  profile: "youtube_1080p",
  loudness: "-14",
  shorts: shorts ? { ...clipOptions } : null,
});

async function settled(
  exports: DesktopExports,
  projectId: string,
  seen: ExportView[] = [],
): Promise<ExportView> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const view = exports.get(projectId);
    seen.push(view);
    if (view.status !== "running" && view.status !== "cancelling") return view;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error("the export did not finish");
}

test(
  "a queue renders the video then each clip into one folder with per-item progress",
  { timeout: 120_000 },
  async () => {
    // Each clip takes a moment, so the polling sees the queue move on.
    const f = await fixture({
      render: () => new Promise((done) => setTimeout(done, 150)),
    });
    try {
      const first = await f.exports.start(
        f.projectId,
        request(f.projectId, true),
      );
      assert.equal(first.status, "running");
      assert.deepEqual(
        first.queue!.map((item) => [item.kind, item.label]),
        [
          ["video", "Video"],
          ["short", "First idea"],
          ["short", "Second idea"],
        ],
      );
      assert.equal(first.queue![0]!.state, "running");
      const seen: ExportView[] = [];
      const done = await settled(f.exports, f.projectId, seen);
      assert.equal(done.status, "completed", String(done.message));
      assert.equal(done.message, null);
      assert.deepEqual(
        done.queue!.map((item) => item.state),
        ["done", "done", "done"],
      );
      assert.equal(done.result!.profile, "youtube_1080p");
      assert.equal(done.result!.loudnessLufs, -14);
      assert.match(done.queue![0]!.fileName!, /\.mp4$/u);
      assert.deepEqual(
        done.queue!.slice(1).map((item) => item.fileName),
        ["First idea.mp4", "Second idea.mp4"],
      );
      // The clips ran in order, after the video was on disk.
      assert.deepEqual(
        f.rendered.map((clip) => clip.title),
        ["First idea", "Second idea"],
      );
      const files = await readdir(f.out);
      assert.ok(files.includes(done.queue![0]!.fileName!));
      assert.ok((await stat(join(f.out, done.queue![0]!.fileName!))).size > 0);
      // While the clips ran the video item was finished and one clip moved.
      assert.ok(
        seen.some(
          (view) =>
            view.status === "running" &&
            view.queue?.[0]?.state === "done" &&
            view.queue[1]?.state === "running",
        ),
        "a running view shows the video done and the first clip running",
      );
      // Nothing but file names reaches the view.
      assert.ok(!JSON.stringify(done).includes(f.root));
    } finally {
      await f.cleanup();
    }
  },
);

test(
  "a clip that fails does not stop the others and the video is kept",
  { timeout: 120_000 },
  async () => {
    const f = await fixture({
      titles: ["One", "Two", "Three"],
      render: async (clip) => {
        if (clip.title === "Two") throw new Error("encoder failed");
      },
    });
    try {
      await f.exports.start(f.projectId, request(f.projectId, true));
      const done = await settled(f.exports, f.projectId);
      assert.equal(done.status, "completed");
      assert.equal(done.message, exportIssues.queueIncomplete);
      assert.deepEqual(
        done.queue!.map((item) => item.state),
        ["done", "done", "failed", "done"],
      );
      assert.equal(done.queue![2]!.fileName, null);
      assert.deepEqual(
        f.rendered.map((clip) => clip.title),
        ["One", "Three"],
      );
    } finally {
      await f.cleanup();
    }
  },
);

test(
  "cancelling during the clips keeps the video and marks the rest cancelled",
  { timeout: 120_000 },
  async () => {
    let release: () => void = () => undefined;
    let reached: () => void = () => undefined;
    const atFirstClip = new Promise<void>((resolve) => (reached = resolve));
    const f = await fixture({
      titles: ["One", "Two", "Three"],
      render: (_clip, signal) =>
        new Promise<void>((resolve, reject) => {
          reached();
          release = resolve;
          signal.addEventListener("abort", () =>
            reject(new Error("cancelled")),
          );
        }),
    });
    try {
      await f.exports.start(f.projectId, request(f.projectId, true));
      await atFirstClip;
      const cancelling = f.exports.cancel(f.projectId);
      assert.equal(cancelling.status, "cancelling");
      const done = await settled(f.exports, f.projectId);
      release();
      assert.equal(done.status, "completed");
      assert.equal(done.message, exportIssues.queueCancelled);
      assert.deepEqual(
        done.queue!.map((item) => item.state),
        ["done", "cancelled", "cancelled", "cancelled"],
      );
      assert.ok(
        (await readdir(f.out)).some((name) =>
          name.endsWith("YouTube 1080p.mp4"),
        ),
      );
    } finally {
      await f.cleanup();
    }
  },
);

test("a queue needs clips and a folder, and a cancelled dialog changes nothing", async () => {
  const none = await fixture({ titles: [] });
  try {
    const failed = await none.exports.start(
      none.projectId,
      request(none.projectId, true),
    );
    assert.equal(failed.status, "failed");
    assert.equal(failed.message, exportIssues.noClips);
    assert.deepEqual(await readdir(none.out), []);
  } finally {
    await none.cleanup();
  }
  const cancelled = await fixture({ folder: null });
  try {
    const view = await cancelled.exports.start(
      cancelled.projectId,
      request(cancelled.projectId, true),
    );
    assert.equal(view.status, "idle");
    assert.deepEqual(await readdir(cancelled.out), []);
  } finally {
    await cancelled.cleanup();
  }
});
