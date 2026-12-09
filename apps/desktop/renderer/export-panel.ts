import type {
  ExportLoudnessChoice,
  ExportProfileChoice,
  ExportView,
} from "../../../packages/domain/src/export-view.ts";
import type { ProjectView } from "../../../packages/domain/src/project-view.ts";
import type {
  ShortFormat,
  ShortFraming,
  ShortSpeed,
} from "../../../packages/domain/src/short-clips.ts";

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
  startButton.addEventListener(
    "click",
    () =>
      void act(() =>
        window.desktop.startExport({
          ...request(),
          profile: profileSelect.value as ExportProfileChoice,
          loudness: loudness.value as ExportLoudnessChoice,
          // The clips are made with the options chosen in Clips.
          shorts: withClips.checked ? clipOptions() : null,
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
      project = next;
      visible = show && !!next;
      if (changed) {
        viewProject = next?.id;
        view = undefined;
        localError = null;
        if (visible) void refresh();
      } else if (visible && !view) void refresh();
      paint();
      schedule();
    },
  };
}
