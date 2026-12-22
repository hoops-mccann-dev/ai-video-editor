/**
 * The "finish and publish" pipeline (decision U-013): one explicit request
 * exports the open project, writes its publishing text (Claude's proposal
 * when connected, the plain draft otherwise, never over the person's own
 * words), draws the first thumbnail concept when no thumbnail is saved,
 * optionally renders the proposed Shorts and gets a PRIVATE YouTube upload
 * ready. It stops at `awaiting_approval`; `approve` starts that one private
 * upload. Nothing here posts anywhere, nothing is ever sent public or
 * unlisted, and a run never resumes by itself after a restart.
 *
 * Every collaborator is injected, so the pipeline is tested with fakes and
 * touches no network.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  finishLimits,
  finishMessages,
  finishStageIds,
  finishUploadChoices,
  untouchedProposalFields,
  assertFinishView,
  finishActive,
  type FinishPreset,
  type FinishStageId,
  type FinishStageStatus,
  type FinishStartRequest,
  type FinishState,
  type FinishView,
} from "../../../packages/domain/src/finish-view.ts";
import type { PublishKit } from "../../../packages/domain/src/publish.ts";
import type { PublishProposal } from "../../../packages/domain/src/publish-proposal.ts";
import type {
  RenderQueueJobView,
  RenderQueueView,
} from "../../../packages/domain/src/render-queue-view.ts";
import type { ExportStartRequest } from "../../../packages/domain/src/export-view.ts";
import {
  youtubeBusy,
  type YoutubeUploadChoices,
  type YoutubeUploadView,
} from "../../../packages/domain/src/youtube-upload.ts";

/** The part of the render queue the pipeline uses. */
export interface FinishQueue {
  enqueue(
    requests: Pick<
      ExportStartRequest,
      "project_id" | "profile" | "loudness" | "shorts"
    >[],
    folder: string,
  ): Promise<RenderQueueView>;
  get(): RenderQueueView;
  cancel(id: string): Promise<RenderQueueView>;
  subscribe(listener: (view: RenderQueueView) => void): () => void;
}

export type UploadPreparation =
  { ready: true } | { ready: false; message: string };

export interface FinishDeps {
  /** Where the small JSON record of runs is kept (userData). */
  file: string;
  queue: FinishQueue;
  /** The project's own video folder, created when missing. */
  exportFolder(projectId: string): Promise<string>;
  claude: {
    /** Signed in and not busy with something else on this project. */
    available(projectId: string): Promise<boolean>;
    /** Starts the publish run (kind "publish"); resolves once started. */
    startPublish(projectId: string): Promise<void>;
    /** Resolves when the run is over (or the signal aborts). */
    wait(projectId: string, signal: AbortSignal): Promise<void>;
    interrupt(projectId: string): Promise<void>;
  };
  publish: {
    kit(projectId: string): Promise<PublishKit | null>;
    /** The plain draft written from the transcript, not saved. */
    baseline(projectId: string): Promise<PublishKit>;
    /** Writes and saves the plain draft (an API provider may word it). */
    draft(projectId: string): Promise<void>;
    proposal(projectId: string): Promise<PublishProposal | null>;
    accept(
      projectId: string,
      proposalId: string,
      fields: ReturnType<typeof untouchedProposalFields>,
    ): Promise<void>;
    hasThumbnail(projectId: string): Promise<boolean>;
    /** Draws one concept and saves it as the upload thumbnail. */
    thumbnailFromConcept(
      projectId: string,
      proposalId: string,
      index: number,
    ): Promise<void>;
  };
  shorts: {
    /** How many proposed clips are waiting to be rendered. */
    count(projectId: string): Promise<number>;
    render(
      projectId: string,
      signal: AbortSignal,
      onProgress: (fraction: number) => void,
    ): Promise<number>;
  };
  upload: {
    /**
     * Whether a private upload of `file` can start: a client file, a
     * connection, saved text, the file, and not a duplicate of an earlier
     * upload. Never starts anything.
     */
    prepare(
      projectId: string,
      file: string,
      signal: AbortSignal,
    ): Promise<UploadPreparation>;
    /** True while any upload (also one started from Publish) is running. */
    busy(): boolean;
    start(
      projectId: string,
      file: string,
      choices: YoutubeUploadChoices,
    ): Promise<YoutubeUploadView>;
    status(projectId: string): Promise<YoutubeUploadView>;
    cancel(projectId: string): Promise<void>;
  };
  /** Where a failed write of the runs file is reported (never shown to the person). */
  log?(message: string): void;
  now(): number;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

interface Stored {
  run_id: string;
  project_id: string;
  state: FinishState;
  stage: FinishStageId | null;
  progress: number;
  stages: { status: FinishStageStatus; note: string | null }[];
  presets: FinishPreset[];
  include_shorts: boolean;
  upload: { state: string; progress: number | null; url: string | null } | null;
  message: string | null;
  /** Main-only: where the export went and which file is to be uploaded. */
  upload_file: string | null;
  job_ids: string[];
  started_at: number;
}

const weights: Record<FinishStageId, number> = {
  export: 0.5,
  text: 0.15,
  thumbnail: 0.05,
  shorts: 0.2,
  upload: 0.1,
};

class Cancelled extends Error {}
class Failed extends Error {}

/** A state the app can show: a message with no path, control or marker text. */
function safeMessage(value: unknown, fallback: string): string {
  if (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= finishLimits.message &&
    !/[\u0000-\u001f\u007f]/u.test(value) &&
    !/(?:(?:^|[\s"'(])[A-Za-z]:[\\/]|\\\\|(?:^|\s)\/(?:home|Users|tmp|var|mnt)\/)/u.test(
      value,
    )
  )
    return value;
  return fallback;
}

function emptyStages(): Stored["stages"] {
  return finishStageIds.map(() => ({ status: "pending", note: null }));
}

function toView(run: Stored): FinishView {
  return {
    run_id: run.run_id,
    project_id: run.project_id,
    state: run.state,
    stage: run.stage,
    progress: Math.min(1, Math.max(0, Math.round(run.progress * 100) / 100)),
    stages: finishStageIds.map((id, index) => ({
      id,
      status: run.stages[index]!.status,
      note: run.stages[index]!.note,
    })),
    presets: run.presets,
    include_shorts: run.include_shorts,
    privacy: "private",
    upload: run.upload
      ? ({
          state: run.upload.state,
          progress: run.upload.progress,
          url: run.upload.url,
        } as FinishView["upload"])
      : null,
    message: run.message,
  };
}

function revive(raw: unknown): Stored | null {
  try {
    if (!raw || typeof raw !== "object") return null;
    const item = raw as Stored;
    const run: Stored = {
      run_id: item.run_id,
      project_id: item.project_id,
      state: item.state,
      stage: item.stage,
      progress: item.progress,
      stages: item.stages,
      presets: item.presets,
      include_shorts: item.include_shorts,
      upload: item.upload,
      message: item.message,
      upload_file:
        typeof item.upload_file === "string" &&
        path.isAbsolute(item.upload_file)
          ? item.upload_file
          : null,
      job_ids: Array.isArray(item.job_ids)
        ? item.job_ids.filter((id) => typeof id === "string")
        : [],
      started_at: Number.isFinite(item.started_at) ? item.started_at : 0,
    };
    assertFinishView(toView(run));
    return run;
  } catch {
    return null;
  }
}

const finalJob = new Set(["done", "failed", "cancelled", "interrupted"]);

export class FinishPipeline {
  private readonly deps: FinishDeps;
  private runs: Stored[];
  private readonly controllers = new Map<string, AbortController>();
  private readonly tasks = new Set<Promise<void>>();
  /** Exports already asked to cancel, so each is asked once. */
  private readonly asked = new Set<string>();
  private readonly listeners = new Set<(view: FinishView) => void>();
  private writing: Promise<void> = Promise.resolve();
  private closing = false;

  private constructor(deps: FinishDeps, runs: Stored[]) {
    this.deps = deps;
    this.runs = runs;
  }

  /** Loads the saved runs; whatever was working comes back as interrupted. */
  static async open(deps: FinishDeps): Promise<FinishPipeline> {
    let saved: unknown[] = [];
    try {
      const parsed = JSON.parse(await readFile(deps.file, "utf8")) as {
        version?: unknown;
        runs?: unknown;
      };
      if (parsed.version === 1 && Array.isArray(parsed.runs))
        saved = parsed.runs;
    } catch {
      saved = [];
    }
    const runs: Stored[] = [];
    let changed = false;
    for (const raw of saved) {
      const run = revive(raw);
      if (!run) continue;
      if (finishActive(run.state)) {
        // An upload may already be on YouTube (private) when the app closed.
        run.message =
          run.state === "uploading"
            ? finishMessages.uploadInterrupted
            : finishMessages.interrupted;
        run.state = "interrupted";
        run.stage = null;
        for (const stage of run.stages)
          if (stage.status === "running") stage.status = "failed";
        changed = true;
      }
      runs.push(run);
    }
    const pipeline = new FinishPipeline(deps, runs);
    if (changed) await pipeline.persist();
    return pipeline;
  }

  get(projectId: string): FinishView | null {
    const run = this.latest(projectId);
    return run ? toView(run) : null;
  }

  subscribe(listener: (view: FinishView) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** True while a run works by itself (the app asks before quitting). */
  busy(): boolean {
    return this.runs.some((run) => finishActive(run.state));
  }

  /** Resolves when no run is working (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.tasks.size > 0) await Promise.all([...this.tasks]);
    await this.writing;
  }

  /**
   * Stops what is working without recording a result: the saved file keeps
   * the run as working, so the next start reports it as interrupted.
   */
  async close(): Promise<void> {
    this.closing = true;
    for (const controller of this.controllers.values()) controller.abort();
    await this.idle();
  }

  private latest(projectId: string): Stored | undefined {
    return this.runs.findLast((run) => run.project_id === projectId);
  }

  /** The explicit request: starts exporting and returns at once. */
  async start(request: FinishStartRequest): Promise<FinishView> {
    if (this.busy()) throw new Error(finishMessages.busy);
    const run: Stored = {
      run_id: `fn-${randomUUID().replace(/-/gu, "").slice(0, 20)}`,
      project_id: request.project_id,
      state: "running",
      stage: "export",
      progress: 0,
      stages: emptyStages(),
      presets: [...request.presets],
      include_shorts: request.include_shorts,
      upload: null,
      message: null,
      upload_file: null,
      job_ids: [],
      started_at: this.deps.now(),
    };
    run.stages[0]!.status = "running";
    this.runs = this.runs.filter((item) => item.project_id !== run.project_id);
    this.runs.push(run);
    while (this.runs.length > finishLimits.kept) this.runs.shift();
    const controller = new AbortController();
    this.controllers.set(run.run_id, controller);
    await this.persist();
    this.emit(run);
    this.track(
      this.work(run, controller).finally(() =>
        this.release(run.run_id, controller),
      ),
    );
    return toView(run);
  }

  /** Starts the one private upload of a run that waits for approval. */
  async approve(projectId: string, runId: string): Promise<FinishView> {
    const run = this.find(projectId, runId);
    if (run.state !== "awaiting_approval" || !run.upload_file)
      throw new Error(finishMessages.notAwaiting);
    if (this.busy()) throw new Error(finishMessages.busy);
    // An upload from the Publish screen is never adopted as this run's.
    if (this.deps.upload.busy()) throw new Error(finishMessages.uploadBusy);
    const controller = new AbortController();
    this.controllers.set(run.run_id, controller);
    run.state = "uploading";
    run.stage = "upload";
    run.stages[4] = { status: "running", note: null };
    run.upload = { state: "connecting", progress: null, url: null };
    run.message = null;
    await this.persist();
    this.emit(run);
    this.track(
      this.upload(run, controller).finally(() =>
        this.release(run.run_id, controller),
      ),
    );
    return toView(run);
  }

  /** Cancels the queue's exports, Claude's run and any upload of this run. */
  async cancel(projectId: string, runId: string): Promise<FinishView> {
    const run = this.find(projectId, runId);
    if (run.state === "awaiting_approval") {
      run.state = "cancelled";
      run.stage = null;
      run.message = finishMessages.cancelled;
      await this.persist();
      this.emit(run);
      return toView(run);
    }
    if (!finishActive(run.state)) return toView(run);
    this.controllers.get(run.run_id)?.abort();
    await this.cancelJobs(run);
    if (run.stage === "text")
      await this.deps.claude.interrupt(run.project_id).catch(() => undefined);
    if (run.state === "uploading")
      await this.deps.upload.cancel(run.project_id).catch(() => undefined);
    return toView(run);
  }

  /** Cancels the run's exports that are still waiting or running. */
  private async cancelJobs(run: Stored): Promise<void> {
    const open = new Set(
      this.deps.queue
        .get()
        .jobs.filter((job) => !finalJob.has(job.state))
        .map((job) => job.id),
    );
    for (const id of run.job_ids)
      if (open.has(id) && !this.asked.has(id)) {
        this.asked.add(id);
        await this.deps.queue.cancel(id).catch(() => undefined);
      }
  }

  private find(projectId: string, runId: string): Stored {
    const run = this.runs.find(
      (item) => item.project_id === projectId && item.run_id === runId,
    );
    if (!run) throw new Error(finishMessages.unknownRun);
    return run;
  }

  /**
   * The next stage may already have its own controller by the time the last
   * one winds down; only the finished stage's is let go, or Cancel would
   * silently do nothing.
   */
  private release(runId: string, controller: AbortController): void {
    if (this.controllers.get(runId) === controller)
      this.controllers.delete(runId);
  }

  private track(task: Promise<void>): void {
    this.tasks.add(task);
    void task.finally(() => this.tasks.delete(task));
  }

  private emit(run: Stored): void {
    if (this.listeners.size === 0) return;
    const view = toView(run);
    for (const listener of [...this.listeners]) listener(view);
  }

  private async save(run: Stored): Promise<void> {
    await this.persist();
    this.emit(run);
  }

  private begin(run: Stored, id: FinishStageId): void {
    run.stage = id;
    run.stages[finishStageIds.indexOf(id)] = { status: "running", note: null };
    this.progress(run, id, 0);
  }

  private end(
    run: Stored,
    id: FinishStageId,
    status: FinishStageStatus,
    note: string | null,
  ): void {
    run.stages[finishStageIds.indexOf(id)] = {
      status,
      note:
        note === null
          ? null
          : safeMessage(note, "").slice(0, finishLimits.note) || null,
    };
    this.progress(run, id, 1);
  }

  private progress(run: Stored, id: FinishStageId, fraction: number): void {
    let before = 0;
    for (const key of finishStageIds) {
      if (key === id) break;
      before += weights[key];
    }
    run.progress = before + weights[id] * Math.min(1, Math.max(0, fraction));
  }

  private check(signal: AbortSignal): void {
    if (signal.aborted) throw new Cancelled();
  }

  private async work(run: Stored, controller: AbortController): Promise<void> {
    const signal = controller.signal;
    try {
      await this.exportStage(run, signal);
      await this.textStage(run, signal);
      await this.thumbnailStage(run, signal);
      await this.shortsStage(run, signal);
      await this.prepareStage(run, signal);
    } catch (error) {
      // A quit leaves the saved "running" entry for the next start to mark.
      if (this.closing) return;
      if (error instanceof Cancelled || signal.aborted) {
        run.state = "cancelled";
        run.message = finishMessages.cancelled;
      } else {
        run.state = "failed";
        run.message = safeMessage(
          error instanceof Failed ? error.message : null,
          "Finishing stopped before it was done. Nothing was uploaded.",
        );
      }
      for (const stage of run.stages)
        if (stage.status === "running") stage.status = "failed";
      run.stage = null;
      await this.save(run);
      return;
    }
    if (this.closing) return;
    await this.save(run);
  }

  // 1. Exports: the request itself is the explicit export action.
  private async exportStage(run: Stored, signal: AbortSignal): Promise<void> {
    this.begin(run, "export");
    await this.save(run);
    const folder = await this.deps.exportFolder(run.project_id);
    this.check(signal);
    const known = new Set(this.deps.queue.get().jobs.map((job) => job.id));
    const view = await this.deps.queue.enqueue(
      run.presets.map((profile) => ({
        project_id: run.project_id,
        profile,
        // The project's own Volume setting decides; nothing extra is added.
        loudness: "project" as const,
        shorts: null,
      })),
      folder,
    );
    const mine = view.jobs.filter((job) => !known.has(job.id));
    run.job_ids = mine.map((job) => job.id);
    await this.persist();
    let jobs: RenderQueueJobView[];
    try {
      jobs = await this.waitForJobs(run, signal);
    } catch (error) {
      await this.cancelJobs(run);
      throw error;
    }
    const failed = jobs.find((job) => job.state !== "done");
    if (failed)
      throw new Failed(
        safeMessage(
          failed.message,
          "The export did not finish. Nothing was uploaded.",
        ),
      );
    const first = jobs[0];
    if (!first?.fileName) throw new Failed("The export left no file.");
    run.upload_file = path.join(folder, first.fileName);
    this.end(
      run,
      "export",
      "done",
      jobs.length === 1 ? "Exported." : `Exported ${jobs.length} versions.`,
    );
    await this.save(run);
  }

  private waitForJobs(
    run: Stored,
    signal: AbortSignal,
  ): Promise<RenderQueueJobView[]> {
    const pick = (): RenderQueueJobView[] | null => {
      const all = this.deps.queue.get().jobs;
      const mine = run.job_ids.map((id) => all.find((job) => job.id === id));
      if (mine.some((job) => !job)) return [];
      const jobs = mine as RenderQueueJobView[];
      const average =
        jobs.reduce(
          (sum, job) => sum + (job.state === "done" ? 1 : (job.fraction ?? 0)),
          0,
        ) / Math.max(1, jobs.length);
      if (run.stage === "export") {
        const before = run.progress;
        this.progress(run, "export", average);
        if (run.progress - before >= 0.01) this.emit(run);
      }
      return jobs.every((job) => finalJob.has(job.state)) ? jobs : null;
    };
    return new Promise((resolve, reject) => {
      let off: () => void = () => undefined;
      const finish = (value: RenderQueueJobView[] | Error) => {
        off();
        signal.removeEventListener("abort", onAbort);
        if (value instanceof Error) reject(value);
        else resolve(value);
      };
      const onAbort = () => finish(new Cancelled());
      const look = () => {
        const jobs = pick();
        if (jobs) finish(jobs);
      };
      off = this.deps.queue.subscribe(look);
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) onAbort();
      else look();
    });
  }

  // 2. The publishing text: Claude's proposal or the plain draft.
  private async textStage(run: Stored, signal: AbortSignal): Promise<void> {
    this.begin(run, "text");
    await this.save(run);
    const { publish, claude } = this.deps;
    let note: string | null = null;
    let proposal: PublishProposal | null = null;
    if (await claude.available(run.project_id).catch(() => false)) {
      try {
        await claude.startPublish(run.project_id);
        // A stop that landed while the run was starting still stops it.
        if (signal.aborted) throw new Cancelled();
        await claude.wait(run.project_id, signal);
        this.check(signal);
        proposal = await this.freshProposal(run);
      } catch (error) {
        if (error instanceof Cancelled || signal.aborted) {
          await claude.interrupt(run.project_id).catch(() => undefined);
          throw new Cancelled();
        }
        proposal = null;
      }
    }
    this.check(signal);
    // The saved text as it is now: the person may have edited it during
    // Claude's run, and those words are never replaced.
    const before = await publish.kit(run.project_id);
    if (proposal) {
      try {
        const baseline = await publish.baseline(run.project_id);
        const fields = untouchedProposalFields(before, baseline, proposal);
        await publish.accept(run.project_id, proposal.id, fields);
        const kept = fields.filter((field) => field !== "thumbnails").length;
        note =
          kept > 0
            ? "Claude wrote the text; fields you had edited were left alone."
            : "Your own text was kept; Claude's proposal was not applied.";
      } catch {
        // The edit changed since the proposal: the plain draft stands in.
        proposal = null;
      }
    }
    if (!proposal) {
      if (before === null) await publish.draft(run.project_id);
      note =
        before === null
          ? "Plain draft written from the transcript."
          : "Your saved text was kept.";
    }
    this.check(signal);
    const kit = await publish.kit(run.project_id);
    if (!kit) throw new Failed("The publishing text could not be written.");
    const reddit = kit.posts.redditCommunities?.length ?? 0;
    if (reddit > 0)
      note = `${note} Reddit posts for ${reddit} ${reddit === 1 ? "community" : "communities"} are ready to copy.`;
    this.end(run, "text", "done", note);
    await this.save(run);
  }

  /** The proposal this run asked for, not an older one left in the folder. */
  private async freshProposal(run: Stored): Promise<PublishProposal | null> {
    const proposal = await this.deps.publish.proposal(run.project_id);
    if (!proposal) return null;
    const made = Date.parse(proposal.created_at);
    return Number.isFinite(made) && made >= run.started_at - 1000
      ? proposal
      : null;
  }

  // The first concept becomes the upload thumbnail, unless one is saved.
  private async thumbnailStage(
    run: Stored,
    signal: AbortSignal,
  ): Promise<void> {
    this.begin(run, "thumbnail");
    await this.save(run);
    const { publish } = this.deps;
    if (await publish.hasThumbnail(run.project_id)) {
      this.end(run, "thumbnail", "skipped", "A thumbnail is already saved.");
    } else {
      const proposal = await this.freshProposal(run).catch(() => null);
      if (!proposal || proposal.thumbnails.length === 0) {
        this.end(run, "thumbnail", "skipped", "No thumbnail idea to draw.");
      } else {
        try {
          await publish.thumbnailFromConcept(run.project_id, proposal.id, 0);
          this.end(run, "thumbnail", "done", "First concept saved.");
        } catch {
          this.end(
            run,
            "thumbnail",
            "failed",
            "The thumbnail could not be drawn.",
          );
        }
      }
    }
    this.check(signal);
    await this.save(run);
  }

  // 3. The proposed Shorts, through the existing clip export.
  private async shortsStage(run: Stored, signal: AbortSignal): Promise<void> {
    this.begin(run, "shorts");
    await this.save(run);
    if (!run.include_shorts) {
      this.end(run, "shorts", "skipped", null);
    } else if ((await this.deps.shorts.count(run.project_id)) === 0) {
      this.end(run, "shorts", "skipped", "No clips have been proposed.");
    } else {
      try {
        const made = await this.deps.shorts.render(
          run.project_id,
          signal,
          (fraction) => {
            const before = run.progress;
            this.progress(run, "shorts", fraction);
            if (run.progress - before >= 0.01) this.emit(run);
          },
        );
        this.check(signal);
        this.end(
          run,
          "shorts",
          "done",
          `${made} clip${made === 1 ? "" : "s"} saved.`,
        );
      } catch (error) {
        if (error instanceof Cancelled || signal.aborted) throw new Cancelled();
        this.end(run, "shorts", "failed", "The clips could not be rendered.");
      }
    }
    await this.save(run);
  }

  // 4. Prepare, never start, the private upload.
  private async prepareStage(run: Stored, signal: AbortSignal): Promise<void> {
    this.begin(run, "upload");
    await this.save(run);
    const ready = await this.deps.upload
      .prepare(run.project_id, run.upload_file!, signal)
      .catch((): UploadPreparation => ({
        ready: false,
        message: "The upload could not be prepared.",
      }));
    this.check(signal);
    if (ready.ready) {
      run.state = "awaiting_approval";
      run.message = finishMessages.awaiting;
      this.end(run, "upload", "pending", "Waiting for your approval.");
    } else {
      run.state = "ready_without_upload";
      run.message = safeMessage(ready.message, finishMessages.noUploadClient);
      this.end(run, "upload", "skipped", null);
    }
    run.stage = null;
    run.progress = 1;
    await this.save(run);
  }

  // The approved upload: private, with the duplicate guard, once.
  private async upload(
    run: Stored,
    controller: AbortController,
  ): Promise<void> {
    const signal = controller.signal;
    const { upload } = this.deps;
    const settle = async (
      state: FinishState,
      status: FinishStageStatus,
      message: string | null,
    ) => {
      if (this.closing) return;
      run.state = state;
      run.stage = null;
      run.message = message;
      run.stages[4] = { status, note: null };
      if (state === "done") run.progress = 1;
      await this.save(run);
    };
    try {
      const ready = await upload.prepare(
        run.project_id,
        run.upload_file!,
        signal,
      );
      this.check(signal);
      if (upload.busy()) {
        run.upload = null;
        await settle("awaiting_approval", "pending", finishMessages.uploadBusy);
        return;
      }
      if (!ready.ready) {
        await settle(
          "ready_without_upload",
          "skipped",
          safeMessage(ready.message, finishMessages.noUploadClient),
        );
        return;
      }
      let view = await upload.start(run.project_id, run.upload_file!, {
        ...finishUploadChoices,
      });
      // A cancel that landed while the upload was starting.
      if (signal.aborted) {
        await upload.cancel(run.project_id).catch(() => undefined);
        throw new Cancelled();
      }
      for (;;) {
        const next = {
          state: view.state,
          progress:
            view.progress && view.progress.total > 0
              ? Math.min(1, view.progress.sent / view.progress.total)
              : null,
          url: view.receipt?.url ?? null,
        };
        if (JSON.stringify(next) !== JSON.stringify(run.upload)) {
          run.upload = next;
          this.emit(run);
        }
        if (!youtubeBusy(view.state)) break;
        await this.deps.sleep(500, signal);
        this.check(signal);
        view = await upload.status(run.project_id);
      }
      if (view.state === "done" && view.receipt)
        await settle(
          "done",
          "done",
          safeMessage(view.message, "Uploaded to YouTube as private."),
        );
      else if (view.state === "cancelled")
        await settle("cancelled", "failed", finishMessages.cancelled);
      else
        await settle(
          "failed",
          "failed",
          safeMessage(view.message, "The upload did not finish."),
        );
    } catch (error) {
      if (error instanceof Cancelled || signal.aborted)
        await settle("cancelled", "failed", finishMessages.cancelled);
      else await settle("failed", "failed", "The upload did not finish.");
    }
  }

  /** Atomic small write; writes never overlap and a failure is not fatal. */
  private persist(): Promise<void> {
    const body = JSON.stringify({ version: 1, runs: this.runs });
    this.writing = this.writing
      .catch(() => undefined)
      .then(async () => {
        const temporary = `${this.deps.file}.${randomUUID()}.tmp`;
        try {
          await mkdir(path.dirname(this.deps.file), { recursive: true });
          await writeFile(temporary, body, { mode: 0o600 });
          await rename(temporary, this.deps.file);
        } catch {
          this.deps.log?.(
            "The finish runs file could not be written; the saved record may be out of date.",
          );
          await rm(temporary, { force: true }).catch(() => undefined);
        }
      });
    return this.writing;
  }
}

/** The pause between upload status looks; ends early when cancelled. */
export function sleepUnlessAborted(
  ms: number,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}
