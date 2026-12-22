import type { ExportProfileChoice } from "../../../packages/domain/src/export-view.ts";
import type {
  RenderQueueJobView,
  RenderQueueState,
} from "../../../packages/domain/src/render-queue-view.ts";
import type { ShortClipsView } from "../../../packages/domain/src/short-clips-view.ts";

/** The YouTube sizes offered as toggle chips, in the order they are shown. */
export const youtubeChips = [
  { profile: "youtube_1080p", label: "1080p" },
  { profile: "youtube_1440p", label: "1440p" },
  { profile: "youtube_4k", label: "4K" },
] as const;
export type YoutubeProfile = (typeof youtubeChips)[number]["profile"];

const presetNames: Record<ExportProfileChoice, string> = {
  lossless_master: "Lossless master",
  smaller_mp4: "Smaller file",
  youtube_1080p: "YouTube 1080p",
  youtube_1440p: "YouTube 1440p",
  youtube_4k: "YouTube 4K",
};

/** The chip first selected: the profile already chosen, or 1080p. */
export function defaultChip(profile: ExportProfileChoice): YoutubeProfile {
  return youtubeChips.some((chip) => chip.profile === profile)
    ? (profile as YoutubeProfile)
    : "youtube_1080p";
}

/**
 * The presets one "Add to queue" press adds: the single lossless master, or
 * one per chosen chip (never none) in the chips' order.
 */
export function presetsToQueue(
  profile: ExportProfileChoice,
  chosen: ReadonlySet<YoutubeProfile>,
): ExportProfileChoice[] {
  if (profile !== "smaller_mp4") return [profile];
  const picked = youtubeChips
    .map((chip) => chip.profile)
    .filter((item) => chosen.has(item));
  return picked.length ? picked : [defaultChip(profile)];
}

/**
 * Clips that were found, not discarded and still match the draft can be
 * exported with a video; a stale set is refused by main, so it is not offered.
 */
export function hasKeptShorts(
  view: ShortClipsView | null | undefined,
): boolean {
  return !!view && view.status === "ready" && view.candidates.length > 0;
}

/**
 * What the primary Export does: the lossless master, or with one chip chosen
 * that YouTube preset. Several chips are `blocked` as one export: the panel
 * puts the sizes in the queue instead.
 */
export function exportChoice(
  profile: ExportProfileChoice,
  chosen: ReadonlySet<YoutubeProfile>,
): { profile: ExportProfileChoice; blocked: boolean } {
  if (profile !== "smaller_mp4") return { profile, blocked: false };
  const presets = presetsToQueue(profile, chosen);
  return presets.length === 1
    ? { profile: presets[0]!, blocked: false }
    : { profile, blocked: true };
}

/** Whether a row's Add again may include the clips. */
export function againWithShorts(
  job: Pick<RenderQueueJobView, "withClips" | "projectId">,
  openProjectId: string | undefined,
  view: ShortClipsView | null | undefined,
): boolean {
  return (
    job.withClips && job.projectId === openProjectId && hasKeptShorts(view)
  );
}

export type QueueIcon = "running" | "waiting" | "done" | "warning" | "stopped";
export type QueueAction = "cancel" | "show" | "again" | null;

export interface QueueRow {
  id: string;
  icon: QueueIcon;
  label: string;
  /** Percent while running, otherwise null. */
  percent: number | null;
  status: string;
  action: QueueAction;
  state: RenderQueueState;
}

const icons: Record<RenderQueueState, QueueIcon> = {
  queued: "waiting",
  running: "running",
  done: "done",
  failed: "warning",
  interrupted: "warning",
  cancelled: "stopped",
};
const statuses: Record<RenderQueueState, string> = {
  queued: "Waiting",
  running: "",
  done: "Done",
  failed: "Failed",
  interrupted: "Interrupted",
  cancelled: "Cancelled",
};
const actions: Record<RenderQueueState, QueueAction> = {
  queued: "cancel",
  running: "cancel",
  done: "show",
  failed: "again",
  interrupted: "again",
  cancelled: null,
};

/** One list line per job, from the queue's real state. */
export function queueRows(jobs: readonly RenderQueueJobView[]): QueueRow[] {
  return jobs.map((job) => ({
    id: job.id,
    icon: icons[job.state],
    label: `${job.label} · ${presetNames[job.profile]}`,
    percent:
      job.state === "running" && job.fraction !== null
        ? Math.round(job.fraction * 100)
        : null,
    status: statuses[job.state],
    action: actions[job.state],
    state: job.state,
  }));
}

/** True when there is something finished the list can drop. */
export const hasFinished = (jobs: readonly RenderQueueJobView[]): boolean =>
  jobs.some((job) => job.state !== "queued" && job.state !== "running");

/** True when something is waiting or running that can be cancelled. */
export const hasActive = (jobs: readonly RenderQueueJobView[]): boolean =>
  jobs.some((job) => job.state === "queued" || job.state === "running");
