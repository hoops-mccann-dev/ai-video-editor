import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  assertExportStartRequest,
  exportIssues,
  type ExportStartRequest,
} from "../../../packages/domain/src/export-view.ts";
import {
  assertRenderQueueView,
  isRenderQueueMessage,
  renderQueueIssues,
  renderQueueMaxActive,
  renderQueueMaxEnqueue,
  renderQueueStates,
  type RenderQueueJobView,
  type RenderQueueState,
  type RenderQueueView,
} from "../../../packages/domain/src/render-queue-view.ts";
import { MediaError } from "../../../packages/media-engine/src/process.ts";

/** What the queue asks the exporter to render. */
export interface RenderQueueWork {
  projectId: string;
  request: Pick<ExportStartRequest, "profile" | "loudness" | "shorts">;
  folder: string;
}

export interface RenderQueueOutcome {
  state: "done" | "failed" | "cancelled";
  fileName: string | null;
  message: string | null;
}

export interface RenderQueueOptions {
  /** The small JSON file in app data that keeps the queue across restarts. */
  file: string;
  /** The project's name; throws when the project does not exist. */
  projectName: (projectId: string) => Promise<string>;
  /** Renders one export; settles with its outcome and never throws. */
  run: (
    work: RenderQueueWork,
    signal: AbortSignal,
    onProgress: (phase: "rendering" | "verifying", fraction: number) => void,
  ) => Promise<RenderQueueOutcome>;
  /** The name of a folder for display, never its path. */
  folderLabel: (folder: string) => string;
  /** Shows a finished file in its folder. */
  reveal?: (file: string) => void;
}

interface Stored {
  id: string;
  projectId: string;
  label: string;
  request: Pick<ExportStartRequest, "profile" | "loudness" | "shorts">;
  folder: string;
  state: RenderQueueState;
  fileName: string | null;
  message: string | null;
}

interface Live extends Stored {
  phase: "rendering" | "verifying" | null;
  fraction: number | null;
}

const finishedStates = new Set<RenderQueueState>([
  "done",
  "failed",
  "cancelled",
  "interrupted",
]);
/** Finished entries kept for the list; older ones are dropped. */
const keepFinished = 50;

function revive(raw: unknown): Stored | null {
  try {
    if (!raw || typeof raw !== "object") return null;
    const item = raw as Record<string, unknown>;
    const request = item.request as Record<string, unknown>;
    assertExportStartRequest({
      schema_version: "1.0",
      project_id: item.projectId,
      profile: request.profile,
      loudness: request.loudness,
      shorts: request.shorts,
    });
    if (
      typeof item.id !== "string" ||
      typeof item.label !== "string" ||
      typeof item.folder !== "string" ||
      !path.isAbsolute(item.folder) ||
      !renderQueueStates.includes(item.state as RenderQueueState) ||
      (item.fileName !== null && typeof item.fileName !== "string") ||
      (item.message !== null && typeof item.message !== "string")
    )
      return null;
    const stored: Stored = {
      id: item.id,
      projectId: item.projectId as string,
      label: item.label,
      request: {
        profile: request.profile as Stored["request"]["profile"],
        loudness: request.loudness as Stored["request"]["loudness"],
        shorts: request.shorts as Stored["request"]["shorts"],
      },
      folder: item.folder,
      state: item.state as RenderQueueState,
      fileName: item.fileName,
      message: item.message,
    };
    // The same check the renderer's view passes.
    assertRenderQueueView({ jobs: [toView(stored, "folder")] });
    return stored;
  } catch {
    return null;
  }
}

function toView(job: Stored | Live, folderName: string): RenderQueueJobView {
  const live = "fraction" in job;
  return {
    id: job.id,
    projectId: job.projectId,
    label: job.label,
    profile: job.request.profile,
    loudness: job.request.loudness,
    withClips: job.request.shorts !== null,
    state: job.state,
    phase: live && job.state === "running" ? job.phase : null,
    fraction: job.state === "running" ? (live && job.fraction) || 0 : null,
    fileName: job.fileName,
    folderName,
    message: job.message,
  };
}

/**
 * The render queue: exports wait in main, run one at a time in the order they
 * were added, and persist across a restart. Adding an export is the user's
 * explicit action. What a quit interrupted comes back as "interrupted" and is
 * never started again by itself.
 */
export class RenderQueue {
  private readonly options: RenderQueueOptions;
  private jobs: Live[];
  private readonly listeners = new Set<(view: RenderQueueView) => void>();
  private controller: AbortController | null = null;
  private pumping: Promise<void> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private closing = false;

  private constructor(options: RenderQueueOptions, jobs: Live[]) {
    this.options = options;
    this.jobs = jobs;
  }

  /** Loads the saved queue; whatever was waiting or running is interrupted. */
  static async open(options: RenderQueueOptions): Promise<RenderQueue> {
    let saved: unknown[] = [];
    try {
      const parsed = JSON.parse(await readFile(options.file, "utf8")) as {
        version?: unknown;
        jobs?: unknown;
      };
      if (parsed.version === 1 && Array.isArray(parsed.jobs))
        saved = parsed.jobs;
    } catch {
      saved = [];
    }
    const jobs: Live[] = [];
    let changed = false;
    for (const raw of saved) {
      const stored = revive(raw);
      if (!stored) continue;
      if (stored.state === "queued" || stored.state === "running") {
        stored.state = "interrupted";
        stored.message = renderQueueIssues.interrupted;
        changed = true;
      }
      jobs.push({ ...stored, phase: null, fraction: null });
    }
    const queue = new RenderQueue(options, jobs);
    if (changed) await queue.persist();
    return queue;
  }

  get(): RenderQueueView {
    const view: RenderQueueView = {
      jobs: this.jobs.map((job) =>
        toView(job, this.options.folderLabel(job.folder)),
      ),
    };
    assertRenderQueueView(view);
    return view;
  }

  subscribe(listener: (view: RenderQueueView) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** True while an export is waiting or running. */
  busy(): boolean {
    return this.jobs.some(
      (job) => job.state === "queued" || job.state === "running",
    );
  }

  /** Adds exports to the end of the queue, all to one chosen folder. */
  async enqueue(
    requests: Pick<
      ExportStartRequest,
      "project_id" | "profile" | "loudness" | "shorts"
    >[],
    folder: string,
  ): Promise<RenderQueueView> {
    if (requests.length < 1 || requests.length > renderQueueMaxEnqueue)
      throw new MediaError("INVALID_INPUT", exportIssues.failed);
    const active = this.jobs.filter(
      (job) => job.state === "queued" || job.state === "running",
    ).length;
    if (active + requests.length > renderQueueMaxActive)
      throw new MediaError("INVALID_INPUT", renderQueueIssues.full);
    const names = new Map<string, string>();
    for (const request of requests) {
      if (names.has(request.project_id)) continue;
      try {
        names.set(
          request.project_id,
          (await this.options.projectName(request.project_id))
            .replace(/[\\/\u0000-\u001f\u007f]/gu, " ")
            .trim()
            .slice(0, 120) || "Video",
        );
      } catch {
        throw new MediaError("INVALID_INPUT", renderQueueIssues.noProject);
      }
    }
    for (const request of requests)
      this.jobs.push({
        id: `rq-${randomUUID().replace(/-/gu, "").slice(0, 20)}`,
        projectId: request.project_id,
        label: names.get(request.project_id)!,
        request: {
          profile: request.profile,
          loudness: request.loudness,
          shorts: request.shorts,
        },
        folder,
        state: "queued",
        fileName: null,
        message: null,
        phase: null,
        fraction: null,
      });
    this.trim();
    await this.persist();
    this.emit();
    this.pump();
    return this.get();
  }

  /** Cancels one waiting export, or stops the running one. */
  async cancel(id: string): Promise<RenderQueueView> {
    const job = this.jobs.find((item) => item.id === id);
    if (job?.state === "queued") {
      this.finish(job, "cancelled", null, exportIssues.cancelled);
      await this.persist();
      this.emit();
    } else if (job?.state === "running") this.controller?.abort();
    return this.get();
  }

  /** Cancels everything waiting and stops the running export. */
  async cancelAll(): Promise<RenderQueueView> {
    for (const job of this.jobs)
      if (job.state === "queued")
        this.finish(job, "cancelled", null, exportIssues.cancelled);
    this.controller?.abort();
    await this.persist();
    this.emit();
    return this.get();
  }

  /** Shows a finished export in its folder; anything else is ignored. */
  reveal(id: string): RenderQueueView {
    const job = this.jobs.find((item) => item.id === id);
    if (job?.state === "done" && job.fileName)
      this.options.reveal?.(path.join(job.folder, job.fileName));
    return this.get();
  }

  /** Removes the finished entries from the list. */
  async clear(): Promise<RenderQueueView> {
    this.jobs = this.jobs.filter((job) => !finishedStates.has(job.state));
    await this.persist();
    this.emit();
    return this.get();
  }

  /** Resolves when nothing is waiting or running (for tests and shutdown). */
  async idle(): Promise<void> {
    while (this.pumping) await this.pumping;
  }

  /**
   * Stops the running export without recording a result: the saved file
   * keeps it as running, so the next start reports it as interrupted.
   */
  async close(): Promise<void> {
    this.closing = true;
    this.controller?.abort();
    await this.idle();
    await this.writing;
  }

  private finish(
    job: Live,
    state: "done" | "failed" | "cancelled",
    fileName: string | null,
    message: string | null,
  ): void {
    job.state = state;
    job.fileName = fileName;
    job.message = message;
    job.phase = null;
    job.fraction = null;
  }

  private trim(): void {
    let finished = this.jobs.filter((job) => finishedStates.has(job.state));
    while (finished.length > keepFinished) {
      this.jobs.splice(this.jobs.indexOf(finished[0]!), 1);
      finished = finished.slice(1);
    }
  }

  private pump(): void {
    if (this.pumping || this.closing) return;
    this.pumping = (async () => {
      try {
        for (;;) {
          const job = this.jobs.find((item) => item.state === "queued");
          if (!job || this.closing) return;
          await this.runOne(job);
        }
      } finally {
        this.pumping = null;
      }
    })();
  }

  private async runOne(job: Live): Promise<void> {
    const controller = new AbortController();
    this.controller = controller;
    job.state = "running";
    job.phase = "rendering";
    job.fraction = 0;
    await this.persist();
    this.emit();
    let outcome: RenderQueueOutcome;
    try {
      outcome = await this.options.run(
        { projectId: job.projectId, request: job.request, folder: job.folder },
        controller.signal,
        (phase, fraction) => {
          const next = Math.round(fraction * 100) / 100;
          if (job.phase === phase && job.fraction === next) return;
          job.phase = phase;
          job.fraction = next;
          this.emit();
        },
      );
    } catch {
      outcome = {
        state: "failed",
        fileName: null,
        message: exportIssues.failed,
      };
    }
    this.controller = null;
    // A quit leaves the saved "running" entry for the next start to mark.
    if (this.closing) return;
    this.finish(
      job,
      outcome.state,
      outcome.state === "done" ? outcome.fileName : null,
      outcome.message,
    );
    if (job.message !== null && !isRenderQueueMessage(job.message))
      job.message = exportIssues.failed;
    if (outcome.state === "failed" && job.message === null)
      job.message = exportIssues.failed;
    await this.persist();
    this.emit();
  }

  private emit(): void {
    if (!this.listeners.size) return;
    const view = this.get();
    for (const listener of [...this.listeners]) listener(view);
  }

  /** Atomic small write; writes never overlap and a failure is not fatal. */
  private persist(): Promise<void> {
    const body = JSON.stringify({
      version: 1,
      jobs: this.jobs.map((job): Stored => ({
        id: job.id,
        projectId: job.projectId,
        label: job.label,
        request: job.request,
        folder: job.folder,
        state: job.state,
        fileName: job.fileName,
        message: job.message,
      })),
    });
    this.writing = this.writing
      .catch(() => undefined)
      .then(async () => {
        const temporary = `${this.options.file}.${randomUUID()}.tmp`;
        try {
          await mkdir(path.dirname(this.options.file), { recursive: true });
          await writeFile(temporary, body, { mode: 0o600 });
          await rename(temporary, this.options.file);
        } catch {
          await rm(temporary, { force: true }).catch(() => undefined);
        }
      });
    return this.writing;
  }
}
