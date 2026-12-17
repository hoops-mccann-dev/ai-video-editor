import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { DesktopExports } from "../../apps/desktop/src/export.ts";
import {
  RenderQueue,
  type RenderQueueOptions,
  type RenderQueueOutcome,
  type RenderQueueWork,
} from "../../apps/desktop/src/render-queue.ts";
import { exportIssues } from "../../packages/domain/src/export-view.ts";
import {
  assertRenderQueueEnqueueRequest,
  assertRenderQueueView,
  renderQueueIssues,
} from "../../packages/domain/src/render-queue-view.ts";
import { MediaLibrary } from "../../packages/media-engine/src/library.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import { ProjectStore } from "../../packages/project-store/src/store.ts";
import { DraftTransactionStore } from "../../packages/project-store/src/transactions.ts";

const base = resolve("test-results/render-queue");

async function scratch(): Promise<string> {
  await mkdir(base, { recursive: true });
  return mkdtemp(join(base, "case-"));
}

const entry = (
  projectId: string,
  profile: "youtube_1080p" | "youtube_1440p" | "youtube_4k" | "smaller_mp4",
) => ({
  project_id: projectId,
  profile,
  loudness: "project" as const,
  shorts: null,
});

/** A runner that settles on command, so the tests control the timing. */
function controlled() {
  const started: RenderQueueWork[] = [];
  const gates: Array<(outcome: RenderQueueOutcome) => void> = [];
  const signals: AbortSignal[] = [];
  const run: RenderQueueOptions["run"] = (work, signal, onProgress) =>
    new Promise<RenderQueueOutcome>((done) => {
      started.push(work);
      signals.push(signal);
      onProgress("rendering", 0.5);
      gates.push(done);
      signal.addEventListener("abort", () =>
        done({
          state: "cancelled",
          fileName: null,
          message: exportIssues.cancelled,
        }),
      );
    });
  return { started, gates, signals, run };
}

const okOutcome = (fileName: string): RenderQueueOutcome => ({
  state: "done",
  fileName,
  message: null,
});

function open(file: string, run: RenderQueueOptions["run"]) {
  return RenderQueue.open({
    file,
    run,
    folderLabel: () => "Videos",
    projectName: async (id) => {
      if (id === "missing-project") throw new Error("no such project");
      return `Name of ${id}`;
    },
  });
}

const tick = () => new Promise((done) => setTimeout(done, 15));

/** Polls until the condition holds (timers on a busy host are not exact). */
async function until(condition: () => boolean): Promise<void> {
  for (let wait = 0; wait < 400 && !condition(); wait++) await tick();
  assert.ok(condition(), "the queue did not reach the expected state");
}

test("exports run one at a time in the order they were added", async () => {
  const root = await scratch();
  try {
    const fake = controlled();
    const queue = await open(join(root, "queue.json"), fake.run);
    const events: string[] = [];
    queue.subscribe((view) =>
      events.push(view.jobs.map((job) => job.state[0]).join("")),
    );
    const view = await queue.enqueue(
      [
        entry("project-a", "youtube_1080p"),
        entry("project-a", "youtube_4k"),
        entry("project-b", "youtube_1440p"),
      ],
      join(root, "out"),
    );
    assert.equal(view.jobs.length, 3);
    await until(() => fake.started.length === 1);
    // Only the first runs; the others wait.
    assert.equal(fake.started.length, 1);
    assert.equal(fake.started[0]!.request.profile, "youtube_1080p");
    let current = queue.get();
    assert.deepEqual(
      current.jobs.map((job) => job.state),
      ["running", "queued", "queued"],
    );
    assert.equal(current.jobs[0]!.fraction, 0.5);
    assert.equal(current.jobs[0]!.label, "Name of project-a");
    fake.gates[0]!(okOutcome("A 1080p.mp4"));
    await until(() => fake.started.length === 2);
    assert.equal(fake.started.length, 2);
    assert.equal(fake.started[1]!.request.profile, "youtube_4k");
    fake.gates[1]!({
      state: "failed",
      fileName: null,
      message: exportIssues.failed,
    });
    await until(() => fake.started.length === 3);
    assert.equal(fake.started[2]!.projectId, "project-b");
    fake.gates[2]!(okOutcome("B 1440p.mp4"));
    await queue.idle();
    current = queue.get();
    assert.deepEqual(
      current.jobs.map((job) => [job.state, job.fileName, job.message]),
      [
        ["done", "A 1080p.mp4", null],
        ["failed", null, exportIssues.failed],
        ["done", "B 1440p.mp4", null],
      ],
    );
    // Progress events were published; a state change shows in the sequence.
    assert.ok(events.includes("rqq") && events.at(-1) === "dfd");
    assert.equal(fake.started.length, 3);
    await queue.close();
  } finally {
    await rm(root, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 50,
    });
  }
});

test("the queue is saved and what a quit interrupted comes back as interrupted, never restarted", async () => {
  const root = await scratch();
  try {
    const file = join(root, "queue.json");
    const fake = controlled();
    const queue = await open(file, fake.run);
    await queue.enqueue(
      [
        entry("project-a", "youtube_1080p"),
        entry("project-a", "youtube_1440p"),
      ],
      join(root, "out"),
    );
    await until(() => fake.started.length === 1);
    fake.gates[0]!(okOutcome("first.mp4"));
    await until(() => fake.started.length === 2);
    assert.equal(fake.started.length, 2);
    // Quit while the second export runs and nothing else waits.
    await queue.close();
    const saved = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual(
      saved.jobs.map((job: { state: string }) => job.state),
      ["done", "running"],
    );
    // Next start: nothing resumes by itself.
    const again = controlled();
    const reopened = await open(file, again.run);
    await tick();
    assert.equal(again.started.length, 0);
    const view = reopened.get();
    assert.deepEqual(
      view.jobs.map((job) => [job.state, job.message, job.fraction]),
      [
        ["done", null, null],
        ["interrupted", renderQueueIssues.interrupted, null],
      ],
    );
    assert.equal(view.jobs[0]!.fileName, "first.mp4");
    assert.equal(reopened.busy(), false);
    // The interrupted state is saved too, so a second restart agrees.
    const third = await open(file, again.run);
    assert.deepEqual(
      third.get().jobs.map((job) => job.state),
      ["done", "interrupted"],
    );
    // Removing finished entries empties the list and the file.
    await third.clear();
    assert.deepEqual(third.get().jobs, []);
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")).jobs, []);
  } finally {
    await rm(root, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 50,
    });
  }
});

test("waiting exports a quit never reached are interrupted too, and a damaged file is ignored", async () => {
  const root = await scratch();
  try {
    const file = join(root, "queue.json");
    const fake = controlled();
    const queue = await open(file, fake.run);
    await queue.enqueue(
      [entry("project-a", "youtube_1080p"), entry("project-a", "youtube_4k")],
      join(root, "out"),
    );
    await until(() => fake.started.length === 1);
    await queue.close();
    const reopened = await open(file, fake.run);
    assert.deepEqual(
      reopened.get().jobs.map((job) => job.state),
      ["interrupted", "interrupted"],
    );
    await writeFile(file, "{ not json");
    assert.deepEqual((await open(file, fake.run)).get().jobs, []);
    // An entry with a tampered request is dropped, the rest stay.
    await writeFile(
      file,
      JSON.stringify({
        version: 1,
        jobs: [
          {
            id: "rq-1",
            projectId: "project-a",
            label: "x",
            request: { profile: "prores", loudness: "project", shorts: null },
            folder: join(root, "out"),
            state: "done",
            fileName: "x.mp4",
            message: null,
          },
        ],
      }),
    );
    assert.deepEqual((await open(file, fake.run)).get().jobs, []);
  } finally {
    await rm(root, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 50,
    });
  }
});

test("cancel stops one waiting export or the running one; cancel all stops everything", async () => {
  const root = await scratch();
  try {
    const fake = controlled();
    const queue = await open(join(root, "queue.json"), fake.run);
    await queue.enqueue(
      [
        entry("project-a", "youtube_1080p"),
        entry("project-a", "youtube_1440p"),
        entry("project-a", "youtube_4k"),
      ],
      join(root, "out"),
    );
    await until(() => fake.started.length === 1);
    const [running, second, third] = queue.get().jobs;
    // A waiting export is cancelled without ever starting.
    await queue.cancel(second!.id);
    assert.equal(queue.get().jobs[1]!.state, "cancelled");
    assert.equal(queue.get().jobs[1]!.message, exportIssues.cancelled);
    // The running export is aborted and the queue goes on with the next.
    await queue.cancel(running!.id);
    for (let wait = 0; wait < 100 && fake.started.length < 2; wait++)
      await tick();
    assert.equal(fake.signals[0]!.aborted, true);
    assert.equal(queue.get().jobs[0]!.state, "cancelled");
    assert.equal(fake.started.length, 2);
    assert.equal(fake.started[1]!.request.profile, "youtube_4k");
    assert.equal(queue.get().jobs[2]!.state, "running");
    // Cancel all: the running export and anything still waiting.
    await queue.enqueue(
      [entry("project-b", "youtube_1080p")],
      join(root, "out"),
    );
    await queue.cancelAll();
    await queue.idle();
    assert.deepEqual(
      queue.get().jobs.map((job) => job.state),
      ["cancelled", "cancelled", "cancelled", "cancelled"],
    );
    assert.equal(fake.started.length, 2);
    assert.equal(queue.busy(), false);
    assert.equal(third!.id, queue.get().jobs[2]!.id);
    // Cancelling something unknown or finished changes nothing.
    await queue.cancel("rq-unknown");
    await queue.close();
  } finally {
    await rm(root, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 50,
    });
  }
});

test("an unknown project and an over-full queue are refused; a throwing runner fails only its export", async () => {
  const root = await scratch();
  try {
    const fake = controlled();
    const queue = await open(join(root, "queue.json"), fake.run);
    await assert.rejects(
      queue.enqueue([entry("missing-project", "youtube_1080p")], root),
      { message: renderQueueIssues.noProject },
    );
    assert.deepEqual(queue.get().jobs, []);
    await assert.rejects(
      queue
        .enqueue(
          Array.from({ length: 16 }, () => entry("project-a", "youtube_1080p")),
          root,
        )
        .then(() =>
          queue.enqueue(
            Array.from({ length: 16 }, () => entry("project-a", "youtube_4k")),
            root,
          ),
        )
        .then(() => queue.enqueue([entry("project-a", "youtube_4k")], root)),
      { message: renderQueueIssues.full },
    );
    await queue.cancelAll();
    await queue.idle();
    await queue.close();

    const throwing = await open(join(root, "other.json"), async () => {
      throw new Error("boom with C:\\private\\path");
    });
    await throwing.enqueue([entry("project-a", "youtube_1080p")], root);
    await throwing.idle();
    const job = throwing.get().jobs[0]!;
    assert.equal(job.state, "failed");
    assert.equal(job.message, exportIssues.failed);
    assert.ok(!JSON.stringify(throwing.get()).includes("private"));
  } finally {
    await rm(root, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 50,
    });
  }
});

test("the contract accepts only path-free views and bounded requests", () => {
  assert.throws(() =>
    assertRenderQueueEnqueueRequest({ schema_version: "1.0", jobs: [] }),
  );
  assert.throws(() =>
    assertRenderQueueEnqueueRequest({
      schema_version: "1.0",
      jobs: [{ ...entry("project-a", "youtube_4k"), path: "C:\\x.mp4" }],
    }),
  );
  const job = {
    id: "rq-1",
    projectId: "project-a",
    label: "Video",
    profile: "youtube_1080p",
    loudness: "project",
    withClips: false,
    state: "done",
    phase: null,
    fraction: null,
    fileName: "Video.mp4",
    folderName: "Videos",
    message: null,
  };
  assertRenderQueueView({ jobs: [job] });
  for (const bad of [
    { ...job, fileName: "C:\\Videos\\Video.mp4" },
    { ...job, folderName: "/home/user/Videos" },
    { ...job, message: "ffmpeg exited with code 1" },
    { ...job, state: "failed", message: null, fileName: null },
    { ...job, state: "running", fileName: null },
  ])
    assert.throws(() => assertRenderQueueView({ jobs: [bad] }));
});

test(
  "several YouTube presets of one project render through the real exporter into one folder",
  { timeout: 180_000 },
  async () => {
    const root = await scratch();
    try {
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
          "sine=frequency=440:sample_rate=44100:duration=1",
          "-c:v",
          "ffv1",
          "-pix_fmt",
          "bgra",
          "-c:a",
          "pcm_s16le",
          "-ac",
          "2",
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
      const projectId = baseline.project.project_id;
      const exports = new DesktopExports({
        drafts,
        recordRoot: join(root, "records"),
        defaultDirectory: () => out,
        // The queue never opens a dialog: any use of one fails the export.
        chooseDestination: async () => {
          throw new Error("dialog used");
        },
        showInFolder: () => undefined,
        openFile: async () => undefined,
      });
      const queue = await RenderQueue.open({
        file: join(root, "queue.json"),
        folderLabel: () => "out",
        projectName: async (id) =>
          (await drafts.snapshotWithProject(id)).project.project.name,
        run: async (work, signal, onProgress) => {
          const view = await exports.renderInFolder(
            work.projectId,
            work.request,
            work.folder,
            signal,
            (progress) => {
              if (progress.phase && progress.fraction !== null)
                onProgress(progress.phase, progress.fraction);
            },
          );
          return view.status === "completed"
            ? {
                state: "done",
                fileName: view.result!.fileName,
                message: view.message,
              }
            : {
                state:
                  view.message === exportIssues.cancelled
                    ? "cancelled"
                    : "failed",
                fileName: null,
                message: view.message,
              };
        },
      });
      await queue.enqueue(
        [entry(projectId, "youtube_1080p"), entry(projectId, "youtube_1440p")],
        out,
      );
      await queue.idle();
      const jobs = queue.get().jobs;
      assert.deepEqual(
        jobs.map((job) => job.state),
        ["done", "done"],
        JSON.stringify(jobs),
      );
      assert.match(jobs[0]!.fileName!, /YouTube 1080p\.mp4$/u);
      assert.match(jobs[1]!.fileName!, /YouTube 1440p\.mp4$/u);
      // The exporter is free again and shows nothing left over.
      assert.equal(exports.busy(), false);
      assert.equal(exports.get(projectId).status, "idle");
      const expected = [
        [1920, 1080],
        [2560, 1440],
      ];
      for (const [index, job] of jobs.entries()) {
        const probe = await runProcess({
          executable: "ffprobe",
          args: [
            "-v",
            "error",
            "-show_streams",
            "-of",
            "json",
            join(out, job.fileName!),
          ],
        });
        const streams = JSON.parse(probe.stdout.toString()).streams as Array<
          Record<string, unknown>
        >;
        const video = streams.find((s) => s.codec_type === "video")!;
        const audio = streams.find((s) => s.codec_type === "audio")!;
        assert.equal(video.codec_name, "h264");
        assert.equal(video.profile, "High");
        assert.equal(video.pix_fmt, "yuv420p");
        assert.equal(video.color_space, "bt709");
        assert.equal(video.color_transfer, "bt709");
        assert.equal(video.color_primaries, "bt709");
        assert.deepEqual([video.width, video.height], expected[index]);
        assert.equal(audio.codec_name, "aac");
        assert.equal(audio.sample_rate, "48000");
      }
      // A second, identical request does not replace the first files.
      await queue.enqueue([entry(projectId, "youtube_1080p")], out);
      await queue.idle();
      const names = (await readdir(out)).filter((n) => n.endsWith(".mp4"));
      assert.equal(names.length, 3);
      assert.ok(names.some((n) => /1080p \(2\)\.mp4$/u.test(n)));
      await queue.close();
    } finally {
      await rm(root, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 50,
      });
    }
  },
);

test("Show reveals only a finished export's file in its folder", async () => {
  const root = await scratch();
  try {
    const fake = controlled();
    const shown: string[] = [];
    const queue = await RenderQueue.open({
      file: join(root, "queue.json"),
      run: fake.run,
      folderLabel: () => "Videos",
      projectName: async () => "Talk",
      reveal: (file) => shown.push(file),
    });
    const out = join(root, "out");
    const view = await queue.enqueue(
      [entry("project-a", "youtube_1080p"), entry("project-a", "youtube_4k")],
      out,
    );
    await until(() => fake.started.length === 1);
    queue.reveal(view.jobs[0]!.id);
    queue.reveal(view.jobs[1]!.id);
    assert.deepEqual(shown, [], "a running or waiting job has no file yet");
    fake.gates[0]!(okOutcome("Talk 1080p.mp4"));
    await until(() => queue.get().jobs[0]!.state === "done");
    queue.reveal(view.jobs[0]!.id);
    assert.deepEqual(shown, [join(out, "Talk 1080p.mp4")]);
    await queue.cancelAll();
    await queue.idle();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
