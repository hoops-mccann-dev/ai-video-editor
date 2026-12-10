import type {
  ExportLoudnessChoice,
  ExportProfileChoice,
  ExportView,
} from "../../../packages/domain/src/export-view.ts";
import type { ProjectView } from "../../../packages/domain/src/project-view.ts";
import type { RenderQueueView } from "../../../packages/domain/src/render-queue-view.ts";
import type { ShortClipsView } from "../../../packages/domain/src/short-clips-view.ts";
import type {
  ShortFormat,
  ShortFraming,
  ShortSpeed,
} from "../../../packages/domain/src/short-clips.ts";

import { iconElement } from "./icons.ts";
import {
  defaultChip,
  hasActive,
  hasFinished,
  hasKeptShorts,
  presetsToQueue,
  queueRows,
  type QueueIcon,
  type YoutubeProfile,
} from "./render-queue-rows.ts";

const youtubeNote = (size: string) =>
  `MP4 for YouTube: ${size}, H.264 High, AAC at 48 kHz. A lossy copy; your lossless master is untouched.`;
const profileNotes: Record<ExportProfileChoice, string> = {
  lossless_master:
    "Matroska, FFV1 video and PCM audio. Nothing is lost; files are large.",
  smaller_mp4:
    "Compressed H.264/AAC copy for sharing. Your lossless master is untouched.",
  youtube_1080p: youtubeNote("1920 × 1080"),
  youtube_1440p: youtubeNote("2560 × 1440"),
  youtube_4k: youtubeNote("3840 × 2160"),
};

function size(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function clock(us: number): string {
  const total = Math.round(us / 1000);
  const minutes = Math.floor(total / 60000);
  const seconds = ((total % 60000) / 1000).toFixed(1).padStart(4, "0");
  return `${minutes}:${seconds}`;
}

export interface ExportPanel {
  /** Re-renders for the current project and visibility. */
  render(project: ProjectView | undefined, visible: boolean): void;
}

/** Export step: one quality choice, a save dialog in main, verified result. */
export function setupExportPanel(options: {
  /** An export that was running has finished and is verified. */
  completed(): void;
}): ExportPanel {
  const element = <T extends HTMLElement = HTMLElement>(id: string) =>
    document.getElementById(id)! as T;
  const panel = element("export-actions");
  const profileSelect = element<HTMLSelectElement>("export-profile");
  const note = element("export-profile-note");
  const cards = [
    ...document.querySelectorAll<HTMLButtonElement>(".quality-card"),
  ];
  const startButton = element<HTMLButtonElement>("export-start");
  const enqueueButton = element<HTMLButtonElement>("export-enqueue");
  const youtubeRow = element("export-youtube");
  const chips = [
    ...document.querySelectorAll<HTMLButtonElement>(
      "#export-youtube [data-chip]",
    ),
  ];
  const clipsLabel = element("export-with-clips-label");
  const queueSection = element("render-queue");
  const queueRowsList = element("render-queue-list");
  const cancelAllButton = element<HTMLButtonElement>("render-queue-cancel-all");
  const clearButton = element<HTMLButtonElement>("render-queue-clear");
  const running = element("export-running");
  const progress = element<HTMLProgressElement>("export-progress");
  const phase = element("export-phase");
  const cancelButton = element<HTMLButtonElement>("export-cancel");
  const loudness = element<HTMLSelectElement>("export-loudness");
  const withClips = element<HTMLInputElement>("export-with-clips");
  const queueList = element("export-queue");
  const done = element("export-done");
  const result = element("export-result");
  const errorText = element("export-error");
  let project: ProjectView | undefined;
  let visible = false;
  let view: ExportView | undefined;
  let pending = false;
  let localError: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let viewProject: string | undefined;
  const chosen = new Set<YoutubeProfile>();
  let shorts: ShortClipsView | null = null;
  let queue: RenderQueueView = { jobs: [] };

  /** The options currently chosen in the Clips step. */
  const clipOptions = () => ({
    format: element<HTMLSelectElement>("shorts-format").value as ShortFormat,
    framing: element<HTMLSelectElement>("shorts-framing").value as ShortFraming,
    position: Number(element<HTMLInputElement>("shorts-position").value) / 100,
    captions: element<HTMLInputElement>("shorts-captions").checked,
    title: element<HTMLInputElement>("shorts-title").checked,
    speed: Number(
      element<HTMLSelectElement>("shorts-speed").value,
    ) as ShortSpeed,
  });

  const request = () => ({
    schema_version: "1.0" as const,
    project_id: project!.id,
  });

  /** Takes a new view; a running export that completes moves on to Done. */
  function setView(next: ExportView): void {
    const was = view?.status;
    view = next;
    if (
      (was === "running" || was === "cancelling") &&
      next.status === "completed"
    )
      options.completed();
  }

  function paint(): void {
    panel.hidden = !visible;
    if (!visible || !project) return;
    const state = view?.status ?? "idle";
    const active = state === "running" || state === "cancelling";
    element("export-setup").hidden = active || state === "completed";
    running.hidden = !active;
    done.hidden = state !== "completed";
    note.textContent = profileNotes[profileSelect.value as ExportProfileChoice];
    // The button lives in the action bar; it shows while there is a choice to act on.
    startButton.hidden = active || state === "completed";
    startButton.disabled = pending;
    enqueueButton.hidden = startButton.hidden;
    enqueueButton.disabled = pending;
    const smaller = profileSelect.value === "smaller_mp4";
    if (smaller && !chosen.size)
      chosen.add(defaultChip(profileSelect.value as ExportProfileChoice));
    youtubeRow.hidden = !smaller;
    for (const chip of chips) {
      chip.setAttribute(
        "aria-pressed",
        String(chosen.has(chip.dataset.chip as YoutubeProfile)),
      );
      chip.disabled = pending;
    }
    clipsLabel.hidden = !hasKeptShorts(shorts);
    profileSelect.disabled = pending;
    loudness.disabled = pending;
    withClips.disabled = pending;
    // The queue's rows: the video, then each clip, with where each stands.
    queueList.hidden = !active || !view?.queue;
    queueList.replaceChildren();
    if (active && view?.queue)
      for (const item of view.queue) {
        const row = document.createElement("li"),
          label = document.createElement("span"),
          status = document.createElement("span");
        row.dataset.state = item.state;
        label.textContent = item.label;
        status.textContent =
          item.state === "running" && item.fraction !== null
            ? `${Math.round(item.fraction * 100)}%`
            : {
                waiting: "Waiting",
                running: "",
                done: "Done",
                failed: "Failed",
                cancelled: "Cancelled",
              }[item.state];
        row.append(label, status);
        queueList.append(row);
      }
    for (const card of cards) {
      card.setAttribute(
        "aria-checked",
        String(card.dataset.profile === profileSelect.value),
      );
      card.disabled = pending;
    }
    if (active && view?.fraction !== null && view?.fraction !== undefined)
      progress.value = Math.round(view.fraction * 1000);
    phase.textContent =
      state === "cancelling"
        ? "Cancelling…"
        : view?.phase === "verifying"
          ? "Verifying the exported file…"
          : "Rendering…";
    cancelButton.disabled = pending || state === "cancelling";
    if (state === "completed" && view?.result) {
      const exported = view.result;
      result.textContent = `${exported.fileName} · ${clock(exported.durationUs)} · ${size(exported.outputBytes)}${
        exported.profile === "lossless_master" ? " · verified lossless" : ""
      }${exported.loudnessLufs !== null ? ` · ${exported.loudnessLufs} LUFS` : exported.audioCleaned ? " · audio cleaned" : ""}${
        view.queue
          ? ` · ${view.queue.filter((item) => item.kind === "short" && item.state === "done").length} of ${view.queue.length - 1} clips saved`
          : ""
      }${exported.captionsBurnedIn ? " · captions burned in" : ""}${exported.captionsFileName ? ` · captions in ${exported.captionsFileName}` : ""}`;
    }
    const message =
      localError ??
      (state === "failed" || state === "completed"
        ? (view?.message ?? null)
        : null);
    errorText.textContent = message ?? "";
    errorText.hidden = !message;
    paintQueue();
  }

  const queueIcons: Record<QueueIcon, string | null> = {
    running: null,
    waiting: "clock",
    done: "check",
    warning: "warning",
    stopped: "close",
  };

  /** The queue's rows: one per job, from main's real state. */
  function paintQueue(): void {
    queueSection.hidden = !queue.jobs.length;
    cancelAllButton.hidden = !hasActive(queue.jobs);
    clearButton.hidden = !hasFinished(queue.jobs);
    cancelAllButton.disabled = clearButton.disabled = pending;
    queueRowsList.replaceChildren();
    const rows = queueRows(queue.jobs);
    for (const row of rows) {
      const item = document.createElement("li");
      item.dataset.state = row.state;
      item.dataset.id = row.id;
      const icon = document.createElement("span");
      icon.className = "queue-icon";
      const name = queueIcons[row.icon];
      if (name) icon.append(iconElement(name));
      const label = document.createElement("span");
      label.className = "queue-label";
      label.textContent = row.label;
      label.title = row.label;
      const status = document.createElement("span");
      status.className = "queue-status";
      if (row.percent !== null) {
        const bar = document.createElement("progress");
        bar.max = 100;
        bar.value = row.percent;
        bar.setAttribute("aria-label", `${row.label} progress`);
        const percent = document.createElement("span");
        percent.textContent = `${row.percent}%`;
        status.append(bar, percent);
      } else status.textContent = row.status;
      item.append(icon, label, status);
      if (row.action) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "link-button";
        button.dataset.action = row.action;
        button.disabled = pending;
        button.textContent = {
          cancel: "Cancel",
          show: "Show",
          again: "Add again",
        }[row.action];
        button.setAttribute(
          "aria-label",
          `${{ cancel: "Cancel", show: "Show in folder", again: "Add again" }[row.action]}: ${row.label}`,
        );
        item.append(button);
      }
      queueRowsList.append(item);
    }
  }

  function setQueue(next: RenderQueueView): void {
    queue = next;
    paintQueue();
  }

  async function loadQueue(): Promise<void> {
    const reply = await window.desktop.getRenderQueue({
      schema_version: "1.0",
    });
    if (reply.ok) setQueue(reply.value);
  }

  async function loadShorts(): Promise<void> {
    if (!project) return;
    const id = project.id;
    const reply = await window.desktop
      .getShortClips({ schema_version: "1.0", project_id: id })
      .catch(() => null);
    if (project?.id !== id) return;
    shorts = reply?.ok ? reply.value : null;
    paint();
  }

  /** Runs one queue call; main answers with the whole list. */
  async function queueAct(
    work: () => Promise<
      { ok: true; value: RenderQueueView } | { ok: false; message?: string }
    >,
  ): Promise<void> {
    if (pending) return;
    pending = true;
    localError = null;
    paint();
    try {
      const reply = await work();
      if (reply.ok) queue = reply.value;
      else localError = reply.message ?? "The export could not be added.";
    } finally {
      pending = false;
      paint();
    }
  }

  function schedule(): void {
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (!visible || !project) return;
    if (view?.status === "running" || view?.status === "cancelling")
      timer = setTimeout(() => void refresh(), 400);
  }

  async function refresh(): Promise<void> {
    if (!visible || !project) return;
    const id = project.id;
    const reply = await window.desktop.getExport(request());
    if (project?.id !== id) return;
    if (reply.ok) setView(reply.value);
    paint();
    schedule();
  }

  async function act(
    work: () => Promise<{ ok: boolean; value?: unknown; message?: string }>,
  ): Promise<void> {
    if (pending || !project) return;
    pending = true;
    localError = null;
    paint();
    try {
      const reply = await work();
      if (!reply.ok)
        localError = reply.message ?? "The export could not start.";
      else if (reply.value && typeof reply.value === "object")
        setView(reply.value as ExportView);
    } finally {
      pending = false;
      paint();
      schedule();
    }
  }

  profileSelect.addEventListener("change", paint);
  for (const card of cards)
    card.addEventListener("click", () => {
      profileSelect.value = card.dataset.profile!;
      paint();
    });
  for (const chip of chips)
    chip.addEventListener("click", () => {
      const profile = chip.dataset.chip as YoutubeProfile;
      // One size always stays chosen.
      if (!chosen.has(profile)) chosen.add(profile);
      else if (chosen.size > 1) chosen.delete(profile);
      paint();
    });
  enqueueButton.addEventListener(
    "click",
    () =>
      void queueAct(() => {
        const profiles = presetsToQueue(
          profileSelect.value as ExportProfileChoice,
          chosen,
        );
        const withShorts = withClips.checked && hasKeptShorts(shorts);
        return window.desktop.enqueueRenders({
          schema_version: "1.0",
          jobs: profiles.map((profile, index) => ({
            ...request(),
            profile,
            loudness: loudness.value as ExportLoudnessChoice,
            // The clips are rendered once, after the first video.
            shorts: withShorts && index === 0 ? clipOptions() : null,
          })),
        });
      }),
  );
  cancelAllButton.addEventListener(
    "click",
    () =>
      void queueAct(() =>
        window.desktop.cancelAllRenders({ schema_version: "1.0" }),
      ),
  );
  clearButton.addEventListener(
    "click",
    () =>
      void queueAct(() =>
        window.desktop.clearFinishedRenders({ schema_version: "1.0" }),
      ),
  );
  queueRowsList.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "button[data-action]",
    );
    const id = button?.closest<HTMLElement>("li")?.dataset.id;
    const job = queue.jobs.find((item) => item.id === id);
    if (!button || !job) return;
    const base = { schema_version: "1.0" as const, job_id: job.id };
    if (button.dataset.action === "cancel")
      void queueAct(() => window.desktop.cancelRender(base));
    else if (button.dataset.action === "show")
      void queueAct(() => window.desktop.revealRender(base));
    else if (button.dataset.action === "again")
      void queueAct(() =>
        window.desktop.enqueueRenders({
          schema_version: "1.0",
          jobs: [
            {
              schema_version: "1.0",
              project_id: job.projectId,
              profile: job.profile,
              loudness: job.loudness,
              shorts: job.withClips ? clipOptions() : null,
            },
          ],
        }),
      );
  });
  window.desktop.onRenderQueueChanged((reply) => {
    if (reply.ok) setQueue(reply.value);
  });
  void loadQueue();
  startButton.addEventListener(
    "click",
    () =>
      void act(() =>
        window.desktop.startExport({
          ...request(),
          profile: profileSelect.value as ExportProfileChoice,
          loudness: loudness.value as ExportLoudnessChoice,
          // The clips are made with the options chosen in Clips.
          shorts:
            withClips.checked && hasKeptShorts(shorts) ? clipOptions() : null,
        }),
      ),
  );
  cancelButton.addEventListener(
    "click",
    () => void act(() => window.desktop.cancelExport(request())),
  );
  element("export-again").addEventListener(
    "click",
    () => void act(() => window.desktop.resetExport(request())),
  );
  element("export-open").addEventListener(
    "click",
    () => void act(() => window.desktop.openExport(request())),
  );
  element("export-reveal").addEventListener(
    "click",
    () => void act(() => window.desktop.revealExport(request())),
  );

  return {
    render(next, show) {
      const changed = next?.id !== viewProject;
      const shown = !visible;
      project = next;
      visible = show && !!next;
      if (changed) {
        viewProject = next?.id;
        view = undefined;
        shorts = null;
        localError = null;
        if (visible) {
          void refresh();
          void loadShorts();
        }
      } else if (visible && (!view || shown)) {
        if (!view) void refresh();
        // The clips may have changed in the Clips step.
        void loadShorts();
      }
      paint();
      schedule();
    },
  };
}
