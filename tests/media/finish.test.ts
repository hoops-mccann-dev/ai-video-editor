import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  FinishPipeline,
  type FinishDeps,
  type UploadPreparation,
} from "../../apps/desktop/src/finish.ts";
import { Publisher } from "../../apps/desktop/src/publish.ts";
import type { CaptionWord } from "../../packages/domain/src/captions.ts";
import {
  assertFinishProjectRequest,
  assertFinishRunRequest,
  assertFinishStartRequest,
  assertFinishView,
  finishMessages,
  finishUploadChoices,
  untouchedProposalFields,
  type FinishStartRequest,
  type FinishState,
  type FinishView,
} from "../../packages/domain/src/finish-view.ts";
import type { PublishRequest } from "../../packages/domain/src/publish.ts";
import type {
  RenderQueueJobView,
  RenderQueueView,
} from "../../packages/domain/src/render-queue-view.ts";
import {
  resolveUploadOptions,
  type YoutubeUploadChoices,
  type YoutubeUploadView,
} from "../../packages/domain/src/youtube-upload.ts";

const second = 1_000_000;
const projectId = "project-1";
const started = Date.parse("2026-12-10T10:00:00.000Z");
const request: PublishRequest = {
  schema_version: "1.0",
  project_id: projectId,
  kind: "video",
  subject_id: projectId,
};

function talk(seconds: number): CaptionWord[] {
  const words: CaptionWord[] = [];
  const sentence = ["The", "focus", "tree", "needs", "balance."];
  for (let at = 0; at + 3 <= seconds; at += 3)
    sentence.forEach((text, index) =>
      words.push({
        text,
        startUs: at * second + index * 500_000,
        endUs: at * second + index * 500_000 + 400_000,
      }),
    );
  return words;
}

function proposalInput() {
  return {
    titles: ["Why your focus tree feels unbalanced", "Balancing a focus tree"],
    description: "A walk through how I rebalanced the tree.",
    chapters: [
      { start_us: 0, title: "The problem" },
      { start_us: 90 * second, title: "The fix" },
      { start_us: 200 * second, title: "Testing it" },
    ],
    tags: ["skyforge", "mod", "focus tree"],
    posts: {
      x: "Rebalanced my focus tree.",
      reddit_title: "How I rebalanced a focus tree",
      reddit_body: "Notes on what changed.",
    },
    thumbnails: [
      { frame_time_us: 12 * second, overlay_text: "BROKEN?", idea: "The tree" },
      { frame_time_us: 250 * second, overlay_text: "FIXED", idea: "Result" },
    ],
  };
}

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);

/** A gate a test opens when it wants a stage to go on. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`Timed out waiting for ${what}`);
}

interface Options {
  claude?: boolean;
  claudeFails?: boolean;
  /** Jobs stay queued until the test finishes them. */
  manualQueue?: boolean;
  claudeGate?: Promise<void>;
  thumbnailGate?: Promise<void>;
  shortsGate?: Promise<void>;
  shortsCount?: number;
  upload?: UploadPreparation;
  uploadStays?: boolean;
  /** Another upload (from Publish) is running. */
  uploadBusy?: boolean;
  /** The upload's start waits for this. */
  startGate?: Promise<void>;
  /** What the person does while Claude works. */
  duringClaude?: (publisher: Publisher) => Promise<void>;
  /** Claude's run ends only when this opens (or the run is stopped). */
  startPublishGate?: Promise<void>;
  /** Reuse an earlier directory (a restart). */
  root?: string;
  /** An edit already saved before the run. */
  prepare?: (publisher: Publisher) => Promise<void>;
}

async function rig(options: Options = {}) {
  const base = resolve("test-results/finish");
  await mkdir(base, { recursive: true });
  const root = options.root ?? (await mkdtemp(join(base, "case-")));
  const videos = join(root, "Videos");
  const publisher = new Publisher({
    root: join(root, "publish"),
    videos: () => videos,
    context: async () => ({
      projectName: "Focus tree",
      name: "Focus tree",
      durationUs: 400 * second,
      words: talk(400),
      markers: [{ timeUs: 50 * second, note: "the reveal" }],
    }),
    now: () => "2026-12-10T10:00:01.000Z",
    copy: () => undefined,
    openPage: async () => undefined,
    reveal: () => undefined,
    renderThumbnail: async () => jpeg,
  });
  if (options.prepare) await options.prepare(publisher);
  const log = {
    enqueued: [] as { profile: string; loudness: string; shorts: unknown }[],
    cancelledJobs: [] as string[],
    claudeStarts: 0,
    claudeInterrupts: 0,
    uploads: [] as { file: string; choices: YoutubeUploadChoices }[],
    uploadCancels: 0,
    shortsRendered: 0,
  };
  let jobCount = 0;
  let jobs: RenderQueueJobView[] = [];
  const listeners = new Set<(view: RenderQueueView) => void>();
  const notify = () => {
    for (const listener of [...listeners]) listener({ jobs });
  };
  const patch = (id: string, change: Partial<RenderQueueJobView>) => {
    jobs = jobs.map((job) => (job.id === id ? { ...job, ...change } : job));
    notify();
  };
  const completeJob = (id: string) =>
    patch(id, {
      state: "done",
      phase: null,
      fraction: null,
      fileName: `${id}.mp4`,
    });
  const queue: FinishDeps["queue"] = {
    get: () => ({ jobs }),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    enqueue: async (requests, folder) => {
      assert.ok(folder.length > 0);
      const added = requests.map((item): RenderQueueJobView => {
        log.enqueued.push({
          profile: item.profile,
          loudness: item.loudness,
          shorts: item.shorts,
        });
        jobCount += 1;
        return {
          id: `rq-job${String(jobCount).padStart(8, "0")}`,
          projectId: item.project_id,
          label: "Focus tree",
          profile: item.profile,
          loudness: item.loudness,
          withClips: false,
          state: "queued",
          phase: null,
          fraction: null,
          fileName: null,
          folderName: "Video",
          message: null,
        };
      });
      jobs = [...jobs, ...added];
      notify();
      if (!options.manualQueue)
        setImmediate(() => added.forEach((job) => completeJob(job.id)));
      return { jobs };
    },
    cancel: async (id) => {
      log.cancelledJobs.push(id);
      patch(id, {
        state: "cancelled",
        message: "The export was cancelled.",
      });
      return { jobs };
    },
  };
  const upload = { state: "ready" as YoutubeUploadView["state"] };
  const view = (
    state: YoutubeUploadView["state"],
    done = false,
  ): YoutubeUploadView => ({
    state,
    connected: true,
    remembered: true,
    progress: state === "uploading" ? { sent: 5, total: 10 } : null,
    message: done ? "Uploaded as private." : null,
    receipt: done
      ? {
          video_id: "abcDEF123_-",
          url: "https://youtu.be/abcDEF123_-",
          title: "t",
          privacy: "private",
          publish_at: null,
          thumbnail_set: true,
          uploaded_at: "2026-12-10T10:05:00.000Z",
          file_name: "x.mp4",
          size_bytes: 10,
        }
      : null,
  });
  const deps: FinishDeps = {
    file: join(root, "finish-runs.json"),
    queue,
    exportFolder: async () => join(root, "Videos", "Video"),
    claude: {
      available: async () => options.claude ?? false,
      startPublish: async () => {
        log.claudeStarts += 1;
        if (options.claudeFails) throw new Error("Claude failed");
        if (options.startPublishGate) await options.startPublishGate;
        await publisher.propose(projectId, proposalInput());
        await options.duringClaude?.(publisher);
      },
      wait: async (_id, signal) => {
        if (options.claudeGate)
          await Promise.race([
            options.claudeGate,
            new Promise<void>((resolve) =>
              signal.aborted
                ? resolve()
                : signal.addEventListener("abort", () => resolve(), {
                    once: true,
                  }),
            ),
          ]);
      },
      interrupt: async () => {
        log.claudeInterrupts += 1;
      },
    },
    publish: {
      kit: async () => (await publisher.view(request)).kit,
      baseline: (id) => publisher.baselineKit({ ...request, project_id: id }),
      draft: async () => {
        await publisher.draft(request);
      },
      proposal: async () =>
        (await publisher.proposalView(request, false)).proposal,
      accept: async (_id, proposalId, fields) => {
        await publisher.acceptProposal(
          {
            ...request,
            proposal_id: proposalId,
            fields,
          },
          true,
        );
      },
      hasThumbnail: async () =>
        (await publisher.thumbnailFiles(request)).some(
          (file) => file.name === "thumbnail.jpg",
        ),
      thumbnailFromConcept: async (_id, proposalId, index) => {
        if (options.thumbnailGate) await options.thumbnailGate;
        await publisher.renderThumbnail({
          ...request,
          concept_index: index,
          proposal_id: proposalId,
        });
        await publisher.saveThumbnail(
          request,
          await readFile(await publisher.conceptFile(request, index)),
        );
      },
    },
    shorts: {
      count: async () => options.shortsCount ?? 0,
      render: async (_id, signal, onProgress) => {
        if (options.shortsGate)
          await Promise.race([
            options.shortsGate,
            new Promise<void>((resolve) =>
              signal.aborted
                ? resolve()
                : signal.addEventListener("abort", () => resolve(), {
                    once: true,
                  }),
            ),
          ]);
        if (signal.aborted) throw new Error("Cancelled");
        for (let i = 0; i < (options.shortsCount ?? 0); i++) {
          log.shortsRendered += 1;
          onProgress((i + 1) / (options.shortsCount ?? 1));
        }
        return options.shortsCount ?? 0;
      },
    },
    upload: {
      prepare: async () => options.upload ?? { ready: true },
      busy: () => options.uploadBusy ?? false,
      start: async (_id, file, choices) => {
        if (options.startGate) await options.startGate;
        log.uploads.push({ file, choices });
        upload.state = "uploading";
        return view("uploading");
      },
      status: async () => {
        if (options.uploadStays) return view("uploading");
        upload.state = "done";
        return view("done", true);
      },
      cancel: async () => {
        log.uploadCancels += 1;
      },
    },
    now: () => started,
    sleep: async (_ms, signal) => {
      if (!signal.aborted)
        await new Promise((resolve) => setTimeout(resolve, 2));
    },
  };
  const pipeline = await FinishPipeline.open(deps);
  const events: FinishView[] = [];
  pipeline.subscribe((value) => events.push(value));
  const startRequest = (
    extra: Partial<FinishStartRequest> = {},
  ): FinishStartRequest => ({
    schema_version: "1.0",
    project_id: projectId,
    presets: ["youtube_1080p"],
    include_shorts: false,
    ...extra,
  });
  return {
    root,
    videos,
    publisher,
    pipeline,
    deps,
    log,
    events,
    queue,
    complete: completeJob,
    get jobs() {
      return jobs;
    },
    startRequest,
    state: () => pipeline.get(projectId)?.state,
    wait: (state: FinishState) =>
      until(() => pipeline.get(projectId)?.state === state, state),
  };
}

const noNetwork = () => {
  throw new Error("The finish pipeline must not use the network.");
};

test("happy path stops at awaiting_approval, private, with the thumbnail and Claude's text", async (t) => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (() => {
    calls += 1;
    return noNetwork();
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = real;
  });
  const r = await rig({ claude: true });
  const first = await r.pipeline.start(
    r.startRequest({ presets: ["youtube_1080p", "youtube_4k"] }),
  );
  assert.equal(first.state, "running");
  await r.wait("awaiting_approval");
  await r.pipeline.idle();
  const view = r.pipeline.get(projectId)!;
  assertFinishView(view);
  assert.equal(view.privacy, "private");
  assert.equal(view.stage, null);
  assert.equal(view.progress, 1);
  assert.deepEqual(
    view.stages.map((stage) => stage.status),
    ["done", "done", "done", "skipped", "pending"],
  );
  assert.deepEqual(
    r.log.enqueued.map((job) => job.profile),
    ["youtube_1080p", "youtube_4k"],
  );
  assert.ok(r.log.enqueued.every((job) => job.loudness === "project"));
  assert.equal(r.log.claudeStarts, 1);
  const kit = (await r.publisher.view(request)).kit!;
  assert.equal(kit.youtube.title, "Why your focus tree feels unbalanced");
  assert.equal(kit.youtube.intro, "A walk through how I rebalanced the tree.");
  assert.equal(kit.writtenBy, "provider");
  const thumbs = await r.publisher.thumbnailFiles(request);
  assert.ok(thumbs.some((file) => file.name === "thumbnail.jpg"));
  assert.equal(r.log.uploads.length, 0, "nothing uploads before approval");
  const text = JSON.stringify(view);
  assert.ok(!text.includes("Videos"), "no folder in the view");
  assert.ok(!/[A-Za-z]:[\\/]/u.test(text));
  assert.equal(calls, 0, "no network");
  assert.ok(r.events.length > 3);
  r.events.forEach(assertFinishView);
});

test("approve starts exactly one private upload of the first preset's file", async () => {
  const r = await rig({ claude: true });
  await r.pipeline.start(
    r.startRequest({ presets: ["youtube_1440p", "youtube_1080p"] }),
  );
  await r.wait("awaiting_approval");
  const run = r.pipeline.get(projectId)!;
  const approved = await r.pipeline.approve(projectId, run.run_id);
  assert.equal(approved.state, "uploading");
  await r.wait("done");
  await r.pipeline.idle();
  assert.equal(r.log.uploads.length, 1);
  const [call] = r.log.uploads;
  assert.deepEqual(call!.choices, finishUploadChoices);
  assert.equal(call!.choices.privacy, "private");
  assert.equal(call!.choices.publish_at, null);
  assert.equal(call!.choices.allow_duplicate, false);
  assert.ok(call!.file.endsWith(`${r.jobs[0]!.id}.mp4`));
  const done = r.pipeline.get(projectId)!;
  assert.equal(done.upload?.url, "https://youtu.be/abcDEF123_-");
  assert.equal(done.privacy, "private");
  await assert.rejects(
    r.pipeline.approve(projectId, run.run_id),
    new RegExp(finishMessages.notAwaiting),
  );
  await assert.rejects(
    r.pipeline.approve(projectId, "fn-other"),
    new RegExp(finishMessages.unknownRun),
  );
  assert.equal(r.log.uploads.length, 1, "still one upload");
});

test("the upload choices are private whatever the proposal or settings say", () => {
  assert.equal(finishUploadChoices.privacy, "private");
  assert.equal(finishUploadChoices.publish_at, null);
  const resolved = resolveUploadOptions(
    { ...finishUploadChoices },
    { privacy: "unlisted", publishAt: "2030-01-01T00:00:00Z" },
    "video",
    started,
  );
  assert.equal(resolved.privacy, "private");
  assert.equal(resolved.publishAt, null);
  assert.equal(resolved.allowDuplicate, false);
  assert.throws(() => {
    (finishUploadChoices as { privacy: string }).privacy = "unlisted";
  });
  // A proposal has no field that reaches privacy.
  assert.ok(
    !Object.keys(proposalInput()).some((key) =>
      /privacy|visibility/u.test(key),
    ),
  );
});

test("without Claude the plain draft stands in and no run starts", async () => {
  const r = await rig({ claude: false });
  await r.pipeline.start(r.startRequest());
  await r.wait("awaiting_approval");
  assert.equal(r.log.claudeStarts, 0);
  const kit = (await r.publisher.view(request)).kit!;
  assert.equal(kit.writtenBy, "draft");
  const text = r.pipeline.get(projectId)!.stages[1]!;
  assert.match(text.note ?? "", /Plain draft/u);
  assert.equal(
    r.pipeline.get(projectId)!.stages[2]!.status,
    "skipped",
    "no concept to draw without a proposal",
  );
  await r.pipeline.idle();
});

test("a Claude run that fails falls back to the plain draft", async () => {
  const r = await rig({ claude: true, claudeFails: true });
  await r.pipeline.start(r.startRequest());
  await r.wait("awaiting_approval");
  assert.equal(r.log.claudeStarts, 1);
  assert.equal((await r.publisher.view(request)).kit!.writtenBy, "draft");
  await r.pipeline.idle();
});

test("fields the person edited are never overwritten", async () => {
  const r = await rig({
    claude: true,
    prepare: async (publisher) => {
      const view = await publisher.draft(request);
      await publisher.save(request, {
        ...view.kit!,
        youtube: {
          ...view.kit!.youtube,
          title: "My own title",
          tags: ["mine"],
        },
        posts: { ...view.kit!.posts, x: "My own post" },
      });
    },
  });
  await r.pipeline.start(r.startRequest());
  await r.wait("awaiting_approval");
  const kit = (await r.publisher.view(request)).kit!;
  assert.equal(kit.youtube.title, "My own title");
  assert.deepEqual(kit.youtube.tags, ["mine"]);
  assert.equal(kit.posts.x, "My own post");
  // What the person did not touch takes Claude's words.
  assert.equal(kit.youtube.intro, "A walk through how I rebalanced the tree.");
  assert.equal(kit.youtube.chapters[1]?.title, "The fix");
  assert.equal(kit.posts.redditTitle, "How I rebalanced a focus tree");
  await r.pipeline.idle();
});

test("untouchedProposalFields leaves changed fields alone", async () => {
  const r = await rig();
  const view = await r.publisher.draft(request);
  const baseline = await r.publisher.baselineKit(request);
  await r.publisher.propose(projectId, proposalInput());
  const proposal = (await r.publisher.proposalView(request, false)).proposal!;
  const all = untouchedProposalFields(null, baseline, proposal);
  assert.ok(all.includes("title") && all.includes("post_x"));
  const same = untouchedProposalFields(view.kit!, baseline, proposal);
  assert.deepEqual(same, all);
  const edited = untouchedProposalFields(
    {
      ...view.kit!,
      youtube: { ...view.kit!.youtube, intro: "mine" },
    },
    baseline,
    proposal,
  );
  assert.ok(!edited.includes("description"));
  assert.ok(edited.includes("title"));
});

test("no Google client or connection ends at ready_without_upload with a plain message", async () => {
  for (const message of [
    finishMessages.noUploadClient,
    finishMessages.notConnected,
  ]) {
    const r = await rig({ claude: true, upload: { ready: false, message } });
    await r.pipeline.start(r.startRequest());
    await r.wait("ready_without_upload");
    const view = r.pipeline.get(projectId)!;
    assert.equal(view.message, message);
    assert.equal(view.stages[4]!.status, "skipped");
    assert.equal(r.log.uploads.length, 0);
    await assert.rejects(r.pipeline.approve(projectId, view.run_id));
    assert.equal(r.log.uploads.length, 0);
    await r.pipeline.idle();
  }
});

test("a duplicate of an earlier upload is not prepared", async () => {
  const r = await rig({
    upload: {
      ready: false,
      message: "This video is already on YouTube: https://youtu.be/abcDEF123_-",
    },
  });
  await r.pipeline.start(r.startRequest());
  await r.wait("ready_without_upload");
  assert.match(r.pipeline.get(projectId)!.message ?? "", /already on YouTube/u);
});

test("proposed Shorts are rendered when asked and clips exist", async () => {
  const withClips = await rig({ shortsCount: 2 });
  await withClips.pipeline.start(
    withClips.startRequest({ include_shorts: true }),
  );
  await withClips.wait("awaiting_approval");
  assert.equal(withClips.log.shortsRendered, 2);
  assert.equal(withClips.pipeline.get(projectId)!.stages[3]!.status, "done");
  const notAsked = await rig({ shortsCount: 2 });
  await notAsked.pipeline.start(notAsked.startRequest());
  await notAsked.wait("awaiting_approval");
  assert.equal(notAsked.log.shortsRendered, 0);
  const none = await rig({ shortsCount: 0 });
  await none.pipeline.start(none.startRequest({ include_shorts: true }));
  await none.wait("awaiting_approval");
  assert.match(
    none.pipeline.get(projectId)!.stages[3]!.note ?? "",
    /No clips/u,
  );
});

test("only one run works at a time", async () => {
  const r = await rig({ manualQueue: true });
  await r.pipeline.start(r.startRequest());
  await assert.rejects(
    r.pipeline.start(r.startRequest()),
    new RegExp(finishMessages.busy),
  );
  await r.pipeline.cancel(projectId, r.pipeline.get(projectId)!.run_id);
  await r.wait("cancelled");
});

test("a failed export fails the run with the queue's own message", async () => {
  const r = await rig({ manualQueue: true });
  await r.pipeline.start(r.startRequest());
  await until(() => r.jobs.length === 1, "the job");
  // The queue ends the job without finishing it (here: cancelled from outside).
  await r.queue.cancel(r.jobs[0]!.id);
  await r.wait("failed");
  assert.match(r.pipeline.get(projectId)!.message ?? "", /cancelled/u);
  assert.equal(r.log.uploads.length, 0);
});

test("cancel during the export cancels the queue jobs", async () => {
  const r = await rig({ manualQueue: true });
  await r.pipeline.start(
    r.startRequest({ presets: ["youtube_1080p", "youtube_1440p"] }),
  );
  await until(() => r.jobs.length === 2, "the jobs");
  const view = await r.pipeline.cancel(
    projectId,
    r.pipeline.get(projectId)!.run_id,
  );
  assert.ok(["running", "cancelled"].includes(view.state));
  await r.wait("cancelled");
  assert.deepEqual(
    r.log.cancelledJobs.sort(),
    r.jobs.map((job) => job.id).sort(),
  );
  assert.equal(r.log.claudeStarts, 0);
  assert.equal(r.log.uploads.length, 0);
});

test("cancel during Claude's run interrupts it and uploads nothing", async () => {
  const hold = gate();
  const r = await rig({ claude: true, claudeGate: hold.opened });
  await r.pipeline.start(r.startRequest());
  await until(
    () => r.pipeline.get(projectId)?.stage === "text",
    "the text stage",
  );
  await until(() => r.log.claudeStarts === 1, "claude");
  await r.pipeline.cancel(projectId, r.pipeline.get(projectId)!.run_id);
  await r.wait("cancelled");
  assert.ok(r.log.claudeInterrupts >= 1);
  assert.equal(r.log.uploads.length, 0);
  hold.open();
  await r.pipeline.idle();
});

test("cancel during the thumbnail and the Shorts leaves nothing running", async () => {
  const thumb = gate();
  const a = await rig({ claude: true, thumbnailGate: thumb.opened });
  await a.pipeline.start(a.startRequest());
  await until(
    () => a.pipeline.get(projectId)?.stage === "thumbnail",
    "the thumbnail stage",
  );
  await a.pipeline.cancel(projectId, a.pipeline.get(projectId)!.run_id);
  thumb.open();
  await a.wait("cancelled");
  assert.equal(a.log.uploads.length, 0);

  const clips = gate();
  const b = await rig({ shortsCount: 2, shortsGate: clips.opened });
  await b.pipeline.start(b.startRequest({ include_shorts: true }));
  await until(() => b.pipeline.get(projectId)?.stage === "shorts", "shorts");
  await b.pipeline.cancel(projectId, b.pipeline.get(projectId)!.run_id);
  await b.wait("cancelled");
  assert.equal(b.log.shortsRendered, 0);
});

test("cancel while waiting for approval, and during the upload", async () => {
  const waiting = await rig();
  await waiting.pipeline.start(waiting.startRequest());
  await waiting.wait("awaiting_approval");
  const id = waiting.pipeline.get(projectId)!.run_id;
  await waiting.pipeline.cancel(projectId, id);
  assert.equal(waiting.state(), "cancelled");
  await assert.rejects(waiting.pipeline.approve(projectId, id));
  assert.equal(waiting.log.uploads.length, 0);

  const sending = await rig({ uploadStays: true });
  await sending.pipeline.start(sending.startRequest());
  await sending.wait("awaiting_approval");
  const run = sending.pipeline.get(projectId)!.run_id;
  await sending.pipeline.approve(projectId, run);
  await until(() => sending.log.uploads.length === 1, "the upload");
  await sending.pipeline.cancel(projectId, run);
  await sending.wait("cancelled");
  assert.equal(sending.log.uploadCancels, 1);
  assert.equal(sending.log.uploads.length, 1);
});

test("after a restart a run that was working is interrupted and never resumes", async () => {
  const first = await rig({ manualQueue: true });
  await first.pipeline.start(first.startRequest());
  await until(() => first.jobs.length === 1, "the job");
  await first.pipeline.close();
  // The saved file still says the run was working.
  const saved = JSON.parse(await readFile(first.deps.file, "utf8")) as {
    runs: { state: string }[];
  };
  assert.equal(saved.runs[0]!.state, "running");

  const second = await rig({ root: first.root, manualQueue: true });
  assert.equal(second.state(), "interrupted");
  assert.equal(
    second.pipeline.get(projectId)!.message,
    finishMessages.interrupted,
  );
  assert.ok(
    second.pipeline.get(projectId)!.stages.every((s) => s.status !== "running"),
  );
  await tick();
  await tick();
  assert.equal(second.log.enqueued.length, 0, "nothing resumes by itself");
  assert.equal(second.log.uploads.length, 0);
  assert.equal(second.pipeline.busy(), false);
  await assert.rejects(
    second.pipeline.approve(projectId, second.pipeline.get(projectId)!.run_id),
  );
});

test("an upload in flight at a restart is interrupted; a run awaiting approval stays so", async () => {
  const a = await rig({ uploadStays: true });
  await a.pipeline.start(a.startRequest());
  await a.wait("awaiting_approval");
  const run = a.pipeline.get(projectId)!.run_id;
  await a.pipeline.approve(projectId, run);
  await until(() => a.log.uploads.length === 1, "the upload");
  await a.pipeline.close();
  const b = await rig({ root: a.root });
  assert.equal(b.state(), "interrupted");
  assert.equal(b.log.uploads.length, 0);

  const c = await rig();
  await c.pipeline.start(c.startRequest());
  await c.wait("awaiting_approval");
  await c.pipeline.idle();
  const d = await rig({ root: c.root });
  assert.equal(d.state(), "awaiting_approval");
  assert.equal(d.log.uploads.length, 0, "approval is still the person's");
});

test("requests and views are strict and carry no path", () => {
  const start = {
    schema_version: "1.0",
    project_id: projectId,
    presets: ["youtube_1080p"],
    include_shorts: true,
  };
  assertFinishStartRequest(start);
  for (const bad of [
    { ...start, presets: [] },
    { ...start, presets: ["lossless_master"] },
    { ...start, presets: ["youtube_1080p", "youtube_1080p"] },
    { ...start, include_shorts: "yes" },
    { ...start, path: "C:/x" },
    { ...start, privacy: "public" },
    { ...start, project_id: "../x" },
  ])
    assert.throws(() => assertFinishStartRequest(bad));
  assertFinishProjectRequest({ schema_version: "1.0", project_id: projectId });
  assertFinishRunRequest({
    schema_version: "1.0",
    project_id: projectId,
    run_id: "fn-0123456789abcdef0123",
  });
  assert.throws(() =>
    assertFinishRunRequest({ schema_version: "1.0", project_id: projectId }),
  );
});

test("a view with a path, a public privacy or a stray key is refused", async () => {
  const r = await rig();
  await r.pipeline.start(r.startRequest());
  await r.wait("awaiting_approval");
  const view = r.pipeline.get(projectId)!;
  assertFinishView(view);
  assert.throws(() => assertFinishView({ ...view, privacy: "public" }));
  assert.throws(() => assertFinishView({ ...view, path: "C:/x" }));
  assert.throws(() =>
    assertFinishView({ ...view, message: "see C:\\Videos\\x.mp4" }),
  );
  assert.throws(() =>
    assertFinishView({
      ...view,
      stages: view.stages.map((stage, i) =>
        i === 1 ? { ...stage, note: "/home/me/x" } : stage,
      ),
    }),
  );
  assert.throws(() =>
    assertFinishView({
      ...view,
      upload: { state: "done", progress: null, url: "http://evil" },
    }),
  );
  await r.pipeline.idle();
});

test("the person's edit made while Claude works is kept, title ideas included", async () => {
  const r = await rig({
    claude: true,
    prepare: async (publisher) => {
      await publisher.draft(request);
    },
    duringClaude: async (publisher) => {
      const kit = (await publisher.view(request)).kit!;
      await publisher.save(request, {
        ...kit,
        youtube: {
          ...kit.youtube,
          title: "Typed during the run",
          tags: ["typed"],
        },
      });
    },
  });
  await r.pipeline.start(r.startRequest());
  await r.wait("awaiting_approval");
  const kit = (await r.publisher.view(request)).kit!;
  assert.equal(kit.youtube.title, "Typed during the run");
  assert.deepEqual(kit.youtube.tags, ["typed"]);
  assert.deepEqual(
    kit.youtube.titleIdeas,
    [],
    "Claude's titles were not taken",
  );
  assert.equal(kit.youtube.intro, "A walk through how I rebalanced the tree.");
  await r.pipeline.idle();
});

test("a title idea the person edited keeps Claude's title out", async () => {
  const r = await rig();
  const view = await r.publisher.draft(request);
  const baseline = await r.publisher.baselineKit(request);
  await r.publisher.propose(projectId, proposalInput());
  const proposal = (await r.publisher.proposalView(request, false)).proposal!;
  const edited = {
    ...view.kit!,
    youtube: { ...view.kit!.youtube, titleIdeas: ["My idea"] },
  };
  assert.ok(
    !untouchedProposalFields(edited, baseline, proposal).includes("title"),
  );
  assert.ok(
    untouchedProposalFields(view.kit!, baseline, proposal).includes("title"),
  );
  await r.pipeline.idle();
});

test("accepting at write time skips a field changed after it was judged", async () => {
  const r = await rig({
    prepare: async (publisher) => {
      await publisher.draft(request);
    },
  });
  await r.publisher.propose(projectId, proposalInput());
  const proposal = (await r.publisher.proposalView(request, false)).proposal!;
  const kit = (await r.publisher.view(request)).kit!;
  await r.publisher.save(request, {
    ...kit,
    youtube: { ...kit.youtube, title: "Changed late" },
  });
  await r.publisher.acceptProposal(
    {
      ...request,
      proposal_id: proposal.id,
      fields: ["title", "description"],
    },
    true,
  );
  const after = (await r.publisher.view(request)).kit!;
  assert.equal(after.youtube.title, "Changed late");
  assert.equal(after.youtube.intro, proposal.description);
});

test("cancel while the upload is starting cancels it again once start returns", async () => {
  const hold = gate();
  const r = await rig({ startGate: hold.opened });
  await r.pipeline.start(r.startRequest());
  await r.wait("awaiting_approval");
  const run = r.pipeline.get(projectId)!.run_id;
  await r.pipeline.approve(projectId, run);
  await tick();
  await r.pipeline.cancel(projectId, run);
  assert.equal(r.log.uploadCancels, 1);
  hold.open();
  await r.wait("cancelled");
  assert.equal(r.log.uploadCancels, 2, "cancelled again after start returned");
  assert.equal(r.pipeline.get(projectId)!.message, finishMessages.cancelled);
});

test("cancel still works when the upload is approved the moment it is offered", async () => {
  const hold = gate();
  const r = await rig({ startGate: hold.opened });
  await r.pipeline.start(r.startRequest());
  // Approved while the offer itself is still being saved, so the earlier
  // stages wind down after the upload has begun.
  while (r.state() !== "awaiting_approval") await tick();
  await r.pipeline.approve(projectId, r.pipeline.get(projectId)!.run_id);
  await new Promise((resolve) => setTimeout(resolve, 300));
  await r.pipeline.cancel(projectId, r.pipeline.get(projectId)!.run_id);
  hold.open();
  await r.wait("cancelled");
});

test("an upload already running from Publish is not adopted", async () => {
  const r = await rig({ uploadBusy: true });
  await r.pipeline.start(r.startRequest());
  await r.wait("awaiting_approval");
  const run = r.pipeline.get(projectId)!.run_id;
  await assert.rejects(
    r.pipeline.approve(projectId, run),
    new RegExp(finishMessages.uploadBusy.slice(0, 20), "u"),
  );
  assert.equal(r.state(), "awaiting_approval");
  assert.equal(r.log.uploads.length, 0);
});

test("a quit during the upload says it may be on YouTube, not that nothing was uploaded", async () => {
  const a = await rig({ uploadStays: true });
  await a.pipeline.start(a.startRequest());
  await a.wait("awaiting_approval");
  await a.pipeline.approve(projectId, a.pipeline.get(projectId)!.run_id);
  await until(() => a.log.uploads.length === 1, "the upload");
  await a.pipeline.close();
  const b = await rig({ root: a.root });
  assert.equal(b.state(), "interrupted");
  const message = b.pipeline.get(projectId)!.message!;
  assert.equal(message, finishMessages.uploadInterrupted);
  assert.doesNotMatch(message, /nothing was uploaded/iu);
  assert.match(message, /private/u);
});

test("cancel while Claude's run is starting interrupts it", async () => {
  const hold = gate();
  const r = await rig({ claude: true, startPublishGate: hold.opened });
  await r.pipeline.start(r.startRequest());
  await until(() => r.log.claudeStarts === 1, "Claude's start");
  await r.pipeline.cancel(projectId, r.pipeline.get(projectId)!.run_id);
  hold.open();
  await r.wait("cancelled");
  assert.ok(r.log.claudeInterrupts >= 1);
  assert.equal(r.log.uploads.length, 0);
});

test("a failed write of the runs file is reported to the log", async () => {
  const base = resolve("test-results/finish");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "case-"));
  // A directory where the file should be makes the rename fail.
  await mkdir(join(root, "finish-runs.json"), { recursive: true });
  const seen: string[] = [];
  const r = await rig({ root });
  const pipeline = await FinishPipeline.open({
    ...r.deps,
    file: join(root, "finish-runs.json"),
    log: (message) => seen.push(message),
  });
  await pipeline.start(r.startRequest());
  await pipeline.idle();
  assert.ok(seen.length > 0);
  assert.doesNotMatch(seen.join(" "), /finish-runs|[A-Za-z]:[\\/]/u);
});
