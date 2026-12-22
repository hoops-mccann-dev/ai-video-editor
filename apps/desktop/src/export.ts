import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  toAss,
  toSrt,
  type CaptionCue,
  type CaptionSettings,
} from "../../../packages/domain/src/captions.ts";
import {
  defaultAudioSettings,
  type AudioSettings,
} from "../../../packages/domain/src/audio-settings.ts";
import {
  access,
  mkdir,
  mkdtemp,
  open,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  assertExportView,
  exportIssues,
  exportUnsupported,
  idleExportView,
  type ExportProfileChoice,
  type ExportQueueItem,
  type ExportStartRequest,
  type ExportView,
} from "../../../packages/domain/src/export-view.ts";
import type { ShortExportOptions } from "../../../packages/domain/src/short-clips-view.ts";
import { MediaError } from "../../../packages/media-engine/src/process.ts";
import { recordExportFolder, redactPaths } from "./private-notes.ts";
import {
  effectiveClips,
  effectiveDurationUs,
  type EffectiveClip,
} from "../../../packages/domain/src/cold-open.ts";
import { draftWindowClips } from "../../../packages/domain/src/short-clips.ts";
import {
  windowZoomIntervals,
  zoomFilter,
  zoomIntervals,
  type ZoomInterval,
} from "../../../packages/domain/src/zoom.ts";
import {
  gainIntervals,
  windowGainIntervals,
  type GainInterval,
} from "../../../packages/domain/src/gain.ts";
import {
  graphicIntervals,
  type GraphicInterval,
} from "../../../packages/domain/src/graphics.ts";
import { transitionGraphicIntervals } from "../../../packages/domain/src/transitions.ts";
import {
  layoutIntervals,
  windowLayoutIntervals,
  type LayoutInterval,
} from "../../../packages/domain/src/layouts.ts";
import {
  renderCameraTrack,
  type CameraSource,
} from "../../../packages/media-engine/src/camera-layer.ts";
import type { GraphicsRenderRequest, GraphicsTrack } from "./graphics-track.ts";
import {
  soundIntervals,
  type SoundInterval,
} from "../../../packages/domain/src/sounds.ts";
import type { SoundMixLayer } from "../../../packages/media-engine/src/sound-mix.ts";
import type {
  StemMixRequest,
  StemSource,
} from "../../../packages/media-engine/src/stem-mix.ts";
import { probePresentationTiming } from "../../../packages/media-engine/src/presentation-timing.ts";
import {
  exportDraft,
  planExport,
  type ExportComposition,
  type ExportEvidence,
  type ExportSource,
} from "../../../packages/media-engine/src/render.ts";
import type { DraftProjectReadResult } from "../../../packages/project-store/src/transactions.ts";

export type DraftReader = {
  snapshotWithProject(projectId: string): Promise<DraftProjectReadResult>;
};

/** An error, its private detail and its causes, for the failure note. */
function describe(error: unknown, depth = 0): string {
  if (!(error instanceof Error)) return String(error);
  const detail =
    error instanceof MediaError && error.detail ? `\n${error.detail}` : "";
  const cause =
    error.cause !== undefined && depth < 4
      ? `\ncaused by: ${describe(error.cause, depth + 1)}`
      : "";
  return `${error.name}: ${error.message}${detail}\n${error.stack ?? ""}${cause}`;
}

/** A clip a queued export renders after the video. */
export interface QueuedClip {
  id: string;
  title: string;
  outputPath: string;
}

/** The project's clips, rendered one by one for an export queue. */
export interface QueuedClips {
  /** The current clips and where each is written; throws when there are none. */
  targets(
    projectId: string,
    folder: string,
    options: ShortExportOptions,
  ): Promise<QueuedClip[]>;
  render(
    projectId: string,
    clip: QueuedClip,
    options: ShortExportOptions,
    signal: AbortSignal,
    onProgress: (fraction: number) => void,
  ): Promise<void>;
  /** True while a clip is being exported outside the queue. */
  busy(): boolean;
}

export interface DesktopExportOptions {
  drafts: DraftReader;
  /** Directory for delivery manifests (never shown to the renderer). */
  recordRoot: string;
  /** Default folder offered by the save dialog. */
  /** Where a project's video is proposed to be saved (its own tidy folder). */
  defaultDirectory: (projectName: string) => string;
  /** Main-owned save dialog; null when the user cancels. */
  chooseDestination: (options: {
    defaultPath: string;
    profile: ExportProfileChoice;
  }) => Promise<string | null>;
  /** Main-owned folder dialog for a queued export; null when cancelled. */
  chooseFolder?: (options: {
    defaultPath: string;
    profile: ExportProfileChoice;
  }) => Promise<string | null>;
  /** The clips an export queue renders after the video. */
  clips?: QueuedClips;
  showInFolder: (file: string) => void;
  openFile: (file: string) => Promise<void>;
  ffmpeg?: string;
  ffprobe?: string;
  /** Captions for the project's current draft, or null when off. */
  captions?: (
    projectId: string,
  ) => Promise<{ cues: CaptionCue[]; settings: CaptionSettings } | null>;
  /** Audio cleanup chosen for the project. */
  audio?: (projectId: string) => Promise<AudioSettings>;
  /**
   * The verified file of a project's audio asset (its bytes still match the
   * hash a sound layer names); throws when it is missing or changed.
   */
  soundFile?: (
    projectId: string,
    assetId: string,
    sha256: string,
  ) => Promise<string>;
  /**
   * The separate microphone and computer sound files of a recording of the
   * project (verified against what was recorded), or null when it has none or
   * a file changed; then the recording's own mixed audio is used.
   */
  stems?: (projectId: string, sourceId: string) => Promise<StemSource | null>;
  /**
   * Renders motion graphics into a lossless track (Electron offscreen
   * rendering in the app). Without it, drafts with graphics cannot export.
   */
  renderGraphics?: (
    request: GraphicsRenderRequest,
  ) => Promise<GraphicsTrack | null>;
  /**
   * The camera recording that goes with a recording of the project (its
   * verified file, size and sync offset), or null when there is none.
   */
  camera?: (
    projectId: string,
    sourceId: string,
  ) => Promise<CameraSource | null>;
}

interface Job {
  projectId: string;
  profile: ExportProfileChoice;
  controller: AbortController;
  outputPath: string;
  draftSequence: number;
  captions: { cues: CaptionCue[]; settings: CaptionSettings } | null;
  audio: AudioSettings;
  zooms: ZoomInterval[];
  /** Louder or quieter parts of the recording audio, in output time. */
  gains: GainInterval[];
  graphics: GraphicInterval[];
  /** Camera and screen arrangements in the exported output's own time. */
  layouts: LayoutInterval[];
  /** Each recording's linked camera file, by recording; null when none has one. */
  cameras: Record<string, CameraSource> | null;
  /** Music and effects with their verified files, ready to mix. */
  sounds: SoundMixLayer[];
  /** The recordings' separate sound files and the computer sound level. */
  stems: StemMixRequest | null;
  /** A loudness chosen for this export, overriding the project's setting. */
  loudnessLufs: -16 | -14 | null;
  /** The video followed by the clips of a queued export. */
  queue: {
    items: ExportQueueItem[];
    clips: QueuedClip[];
    options: ShortExportOptions;
  } | null;
}

/** A file name that is free in the folder: "name.ext", then "name (2).ext". */
async function freeName(
  folder: string,
  base: string,
  extension: string,
): Promise<string> {
  for (let n = 1; ; n++) {
    const name = `${base}${n === 1 ? "" : ` (${n})`}${extension}`;
    try {
      await access(path.join(folder, name), constants.F_OK);
    } catch {
      return name;
    }
  }
}

const profileSuffix: Record<ExportProfileChoice, string> = {
  lossless_master: "master",
  smaller_mp4: "share",
  youtube_1080p: "YouTube 1080p",
  youtube_1440p: "YouTube 1440p",
  youtube_4k: "YouTube 4K",
};

const unsupportedSet = new Set<string>(exportUnsupported);
function messageKnown(message: string): boolean {
  return (
    unsupportedSet.has(message) ||
    (Object.values(exportIssues) as string[]).includes(message)
  );
}
const queueMessage = {
  some: exportIssues.queueIncomplete,
  cancelled: exportIssues.queueCancelled,
} as const;

function safeName(name: string): string {
  const base = name
    .replace(/\.[A-Za-z0-9]{1,5}$/u, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 120);
  return base || "Video";
}

/**
 * Plans the export of the active draft, or of output time [startUs, endUs)
 * of it when a window is given. A window may play `speed` times faster (a
 * whole number the render supports for every part in it); zooms and
 * graphics then move with it. Throws `MediaError` with a fixed message.
 */
export async function planDraft(
  drafts: DraftReader,
  ffprobe: string,
  projectId: string,
  window?: { startUs: number; endUs: number; speed?: number },
): Promise<{
  plan: ReturnType<typeof planExport>;
  snapshot: DraftProjectReadResult;
  /** The draft's zooms in the exported output's own time. */
  zooms: ZoomInterval[];
  /** The draft's part gains in the exported output's own time. */
  gains: GainInterval[];
  /** The draft's graphics in the exported output's own time. */
  graphics: GraphicInterval[];
  /** The draft's camera layouts in the exported output's own time. */
  layouts: LayoutInterval[];
  /** The draft's music and sound effects in the exported output's own time. */
  sounds: SoundInterval[];
}> {
  const snapshot = await drafts.snapshotWithProject(projectId);
  const project = snapshot.project;
  const sources =
    project.schema_version === "1.1" ? project.sources : [project.source];
  const probes =
    project.schema_version === "1.1"
      ? project.source_probes
      : [project.source_probe];
  // The video plays the cold open first (ADR 0033). A short clip is a window
  // of the draft's own timeline and is unaffected.
  const timeline = snapshot.draft.timeline;
  const durationUs = window
    ? timeline.duration_us
    : effectiveDurationUs(timeline);
  const ordered = (
    window ? (timeline.clips as EffectiveClip[]) : effectiveClips(timeline)
  )
    .filter((clip) => clip.enabled)
    .sort((a, b) => a.timeline_start_us - b.timeline_start_us);
  const mapped = ordered.map((clip) => ({
    sourceId: clip.source_id,
    timelineStartUs: clip.timeline_start_us,
    timelineEndUs: clip.timeline_end_us,
    sourceStartUs: clip.source_start_us,
    sourceEndUs: clip.source_end_us,
    ...(clip.speed ? { speed: clip.speed } : {}),
    ...(clip.cold_open ? { coldOpen: true as const } : {}),
  }));
  const factor = window?.speed ?? 1;
  const allZooms = zoomIntervals(snapshot.draft.timeline.zooms ?? [], mapped);
  const zooms = window
    ? windowZoomIntervals(allZooms, window.startUs, window.endUs).map(
        (interval) => ({
          ...interval,
          startUs: Math.floor(interval.startUs / factor),
          endUs: Math.floor(interval.endUs / factor),
        }),
      )
    : allZooms;
  // Transitions are drawn like graphics, on top of them.
  const allGraphics = [
    ...graphicIntervals(
      snapshot.draft.timeline.graphics ?? [],
      mapped,
      durationUs,
    ),
    ...transitionGraphicIntervals(
      snapshot.draft.timeline.transitions ?? [],
      mapped,
      durationUs,
    ),
  ].sort((a, b) => a.startUs - b.startUs || a.layer - b.layer);
  const graphics = window
    ? allGraphics
        .filter(
          (item) => item.endUs > window.startUs && item.startUs < window.endUs,
        )
        .map((item) => {
          const startUs = Math.floor((item.startUs - window.startUs) / factor);
          const endUs = Math.floor((item.endUs - window.startUs) / factor);
          // A transition follows the cut it hides; a graphic keeps the time
          // it is on screen, so its animation is not cut short.
          return {
            ...item,
            startUs,
            endUs: item.graphicId.startsWith("transition-")
              ? endUs
              : Math.min(
                  Math.floor((window.endUs - window.startUs) / factor),
                  startUs + (item.endUs - item.startUs),
                ),
          };
        })
    : allGraphics;
  const allLayouts = layoutIntervals(
    snapshot.draft.timeline.layouts ?? [],
    mapped,
  );
  const layouts = window
    ? windowLayoutIntervals(allLayouts, window.startUs, window.endUs).map(
        (interval) => ({
          ...interval,
          startUs: Math.floor(interval.startUs / factor),
          moveUs: Math.floor(interval.moveUs / factor),
        }),
      )
    : allLayouts;
  const clips = window
    ? draftWindowClips(mapped, window.startUs, window.endUs).map((clip) =>
        factor === 1 ? clip : { ...clip, speed: (clip.speed ?? 1) * factor },
      )
    : ordered.map((clip) => ({
        sourceId: clip.source_id,
        sourceStartUs: clip.source_start_us,
        sourceEndUs: clip.source_end_us,
        ...(clip.speed ? { speed: clip.speed } : {}),
      }));
  const used = new Set(clips.map((clip) => clip.sourceId));
  const exportSources: ExportSource[] = [];
  for (const [index, source] of sources.entries()) {
    if (!used.has(source.source_id)) continue;
    const probe = probes[index]! as Record<string, unknown>;
    const video = (
      probe.streams as Record<string, unknown>[] | undefined
    )?.find((stream) => stream.codec_type === "video");
    if (!video)
      throw new MediaError("UNSUPPORTED_PROFILE", exportUnsupported[15]);
    exportSources.push({
      sourceId: source.source_id,
      path: source.managed_path,
      sha256: source.sha256,
      probe,
      timing: await probePresentationTiming(
        ffprobe,
        source.managed_path,
        video,
      ),
    });
  }
  const allGains = gainIntervals(snapshot.draft.timeline.gains ?? [], mapped);
  const gains = window
    ? windowGainIntervals(allGains, window.startUs, window.endUs).map(
        (interval) => ({
          ...interval,
          startUs: Math.floor(interval.startUs / factor),
          endUs: Math.floor(interval.endUs / factor),
        }),
      )
    : allGains;
  // Sound layers are mixed into whole-draft exports; a picture or a short
  // clip of a window of the draft carries none.
  const sounds = window
    ? []
    : soundIntervals(snapshot.draft.timeline.sounds ?? [], mapped, durationUs);
  return {
    plan: planExport(clips, exportSources),
    snapshot,
    zooms,
    gains,
    graphics,
    layouts,
    sounds,
  };
}

/**
 * Zooms and burned-in captions drawn into the frames at the draft's own size
 * and pixel format. Frames neither touches stay bit-identical.
 */
function composition(
  job: Job,
  video: { width: number; height: number; pixelFormat: string },
  graphics: GraphicsTrack | null,
): { compose: ExportComposition } | Record<string, never> {
  const filter = zoomFilter(job.zooms, video.width, video.height);
  const ass = job.captions?.settings.burnIn
    ? toAss(job.captions.cues, job.captions.settings, video.width, video.height)
    : undefined;
  if (filter === null && ass === undefined && !graphics) return {};
  return {
    compose: {
      filter: filter ?? "",
      ...(graphics ? { graphics } : {}),
      ...(ass !== undefined ? { ass } : {}),
      width: video.width,
      height: video.height,
      pixelFormat: video.pixelFormat,
    },
  };
}

/** The folder's own name for the Done screen, never its path. */
export function folderLabel(file: string): string {
  // Split on either separator, so a Windows path reads the same everywhere.
  const folders = file.split(/[\\/]+/u).slice(0, -1);
  return folders.at(-1) || "this computer";
}

/**
 * Main-owned export: one job at a time, destination chosen through the
 * system save dialog, verified render before the file appears.
 */
export class DesktopExports {
  private readonly options: DesktopExportOptions;
  private view: ExportView = idleExportView();
  private job: Job | null = null;
  private readonly listeners = new Set<(view: ExportView) => void>();
  private lastOutput: string | null = null;

  constructor(options: DesktopExportOptions) {
    this.options = options;
  }

  get(projectId: string): ExportView {
    const value =
      this.view.projectId === projectId
        ? structuredClone(this.view)
        : idleExportView();
    assertExportView(value);
    return value;
  }

  busy(projectId?: string): boolean {
    return Boolean(
      this.job && (!projectId || this.job.projectId === projectId),
    );
  }

  private set(next: ExportView): void {
    assertExportView(next);
    this.view = next;
    for (const listener of [...this.listeners]) listener(next);
  }

  /** Called with every state change; returns a function that unsubscribes. */
  subscribe(listener: (view: ExportView) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Renders one export into a folder chosen earlier (the render queue's
   * explicit enqueue was the user's action), without a dialog, and settles
   * when it is finished. A busy exporter is waited for; aborting the signal
   * cancels the waiting or the running export. Never throws.
   */
  async renderInFolder(
    projectId: string,
    request: Pick<ExportStartRequest, "profile" | "loudness" | "shorts">,
    folder: string,
    signal: AbortSignal,
    onProgress: (view: ExportView) => void,
  ): Promise<ExportView> {
    const aborted = () =>
      ({
        ...idleExportView(),
        status: "failed",
        projectId,
        profile: request.profile,
        message: exportIssues.cancelled,
      }) satisfies ExportView;
    while (this.job || this.options.clips?.busy()) {
      if (signal.aborted) return aborted();
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (signal.aborted) return aborted();
    const settled = new Promise<ExportView>((resolve) => {
      const unsubscribe = this.subscribe((view) => {
        if (view.projectId !== projectId) return;
        if (view.status === "completed" || view.status === "failed") {
          unsubscribe();
          resolve(view);
        } else onProgress(view);
      });
      signal.addEventListener("abort", () => this.cancel(projectId), {
        once: true,
      });
    });
    let first: ExportView;
    try {
      first = await this.start(projectId, request, { folder });
    } catch (error) {
      return {
        ...aborted(),
        message:
          error instanceof MediaError && messageKnown(error.message)
            ? error.message
            : exportIssues.failed,
      };
    }
    // A cancel that arrived while the export was being planned.
    if (signal.aborted) this.cancel(projectId);
    // start() settles at once when the draft cannot be planned.
    const result =
      first.status === "completed" || first.status === "failed"
        ? first
        : await settled;
    this.reset(projectId);
    return result;
  }

  async start(
    projectId: string,
    request: Pick<ExportStartRequest, "profile" | "loudness" | "shorts">,
    /** A folder chosen earlier replaces the save and folder dialogs. */
    target?: { folder: string },
  ): Promise<ExportView> {
    const { profile } = request;
    if (this.job) {
      if (this.job.projectId === projectId) return this.get(projectId);
      throw new MediaError("INVALID_INPUT", exportIssues.busy);
    }
    let draft: Awaited<ReturnType<typeof planDraft>>;
    try {
      draft = await planDraft(
        this.options.drafts,
        this.options.ffprobe ?? "ffprobe",
        projectId,
      );
    } catch (error) {
      this.fail(projectId, profile, error);
      return this.get(projectId);
    }
    const { plan, snapshot, zooms, gains, graphics, layouts, sounds } = draft;
    // The camera of every recording the output uses (each stretch shows its
    // own recording's), found before the save dialog so a missing camera file
    // stops the export early.
    let cameras: Job["cameras"] = null;
    if (layouts.length && this.options.camera) {
      try {
        const found: Record<string, CameraSource> = {};
        for (const sourceId of new Set(
          plan.clips.map((clip) => clip.sourceId),
        )) {
          const source = await this.options.camera(projectId, sourceId);
          if (source) found[sourceId] = source;
        }
        if (Object.keys(found).length) cameras = found;
      } catch (error) {
        this.fail(projectId, profile, error);
        return this.get(projectId);
      }
    }
    const project = snapshot.project;
    const extension = profile === "lossless_master" ? ".mkv" : ".mp4";
    const suffix = profileSuffix[profile];
    let outputPath: string;
    let replace = false;
    let queue: Job["queue"] = null;
    if (request.shorts) {
      // A queue asks for one folder: the video and its clips go there, and no
      // existing file is replaced.
      const clips = this.options.clips;
      if (!clips || (!target && !this.options.chooseFolder) || clips.busy()) {
        this.fail(
          projectId,
          profile,
          new MediaError("INVALID_INPUT", exportIssues.busy),
        );
        return this.get(projectId);
      }
      const folder =
        target?.folder ??
        (await this.options.chooseFolder!({
          defaultPath: this.options.defaultDirectory(project.project.name),
          profile,
        }));
      if (!folder) return this.get(projectId);
      let targets: QueuedClip[];
      try {
        targets = await clips.targets(projectId, folder, request.shorts);
        if (targets.length === 0) throw new Error("no clips");
      } catch {
        this.fail(
          projectId,
          profile,
          new MediaError("INVALID_INPUT", exportIssues.noClips),
        );
        return this.get(projectId);
      }
      outputPath = path.join(
        folder,
        await freeName(
          folder,
          `${safeName(project.project.name)} ${suffix}`,
          extension,
        ),
      );
      queue = {
        items: [
          {
            kind: "video",
            label: "Video",
            state: "waiting",
            fraction: null,
            fileName: null,
          },
          ...targets.map((target): ExportQueueItem => ({
            kind: "short",
            label: target.title.slice(0, 120) || "Clip",
            state: "waiting",
            fraction: null,
            fileName: null,
          })),
        ],
        clips: targets,
        options: request.shorts,
      };
    } else if (target) {
      outputPath = path.join(
        target.folder,
        await freeName(
          target.folder,
          `${safeName(project.project.name)} ${suffix}`,
          extension,
        ),
      );
    } else {
      const chosen = await this.options.chooseDestination({
        defaultPath: path.join(
          this.options.defaultDirectory(project.project.name),
          `${safeName(project.project.name)} ${suffix}${extension}`,
        ),
        profile,
      });
      if (!chosen) return this.get(projectId);
      outputPath =
        path.extname(chosen).toLowerCase() === extension
          ? chosen
          : `${chosen}${extension}`;
      try {
        await access(outputPath, constants.F_OK);
        // The system dialog asked the user to confirm replacing this file.
        replace = path.resolve(outputPath) === path.resolve(chosen);
        if (!replace)
          throw new MediaError("INVALID_INPUT", exportIssues.failed);
      } catch (error) {
        if (error instanceof MediaError) {
          this.fail(projectId, profile, error);
          return this.get(projectId);
        }
      }
    }
    // Captions are fixed when the export starts, like the draft itself.
    const captions = await this.options.captions?.(projectId).catch(() => null);
    const projectAudio =
      (await this.options.audio?.(projectId).catch(() => null)) ??
      defaultAudioSettings;
    // A loudness chosen for this export normalises to that target whatever
    // the project's Volume setting says; "project" leaves the setting alone.
    const loudnessLufs =
      request.loudness === "project"
        ? null
        : (Number(request.loudness) as -16 | -14);
    const audio: AudioSettings =
      loudnessLufs === null
        ? projectAudio
        : { ...projectAudio, normalize: true };
    // Music and effects are fixed when the export starts too; each file is
    // checked against the hash its layer names before anything is rendered.
    const soundLayers: SoundMixLayer[] = [];
    try {
      for (const sound of sounds) {
        if (!this.options.soundFile)
          throw new MediaError("UNSUPPORTED_PROFILE", exportUnsupported[19]);
        soundLayers.push({
          path: await this.options.soundFile(
            projectId,
            sound.assetId,
            sound.assetSha256,
          ),
          startUs: sound.startUs,
          endUs: sound.endUs,
          assetStartUs: sound.assetStartUs,
          gainDb: sound.gainDb,
          fadeInUs: sound.fadeInUs,
          fadeOutUs: sound.fadeOutUs,
          duckDb: sound.duckDb,
          loop: sound.loop,
        });
      }
    } catch (error) {
      this.fail(
        projectId,
        profile,
        error instanceof MediaError
          ? error
          : new MediaError("UNSUPPORTED_PROFILE", exportUnsupported[19], {
              cause: error,
            }),
      );
      return this.get(projectId);
    }
    // Recordings with separate microphone and computer sound files mix them
    // (voice on top, computer sound lowered under it); the files are checked
    // before anything is rendered, and a changed file means the recording's
    // own mixed audio is used instead.
    let stems: StemMixRequest | null = null;
    if (plan.format.audio && this.options.stems) {
      const found: Record<string, StemSource> = {};
      for (const sourceId of new Set(plan.clips.map((c) => c.sourceId))) {
        const files = await this.options
          .stems(projectId, sourceId)
          .catch(() => null);
        if (files) found[sourceId] = files;
      }
      if (Object.keys(found).length)
        stems = { sources: found, computerSoundDb: audio.computerSoundDb ?? 0 };
    }
    const controller = new AbortController();
    const job: Job = {
      audio,
      captions: captions && captions.cues.length ? captions : null,
      zooms,
      gains,
      graphics,
      layouts,
      cameras,
      sounds: soundLayers,
      stems,
      projectId,
      profile,
      controller,
      outputPath,
      draftSequence: snapshot.draft.draft_sequence,
      loudnessLufs,
      queue,
    };
    this.job = job;
    if (queue) {
      queue.items[0]!.state = "running";
      queue.items[0]!.fraction = 0;
    }
    this.set({
      status: "running",
      projectId,
      profile,
      phase: "rendering",
      fraction: 0,
      result: null,
      message: null,
      queue: queue ? structuredClone(queue.items) : null,
    });
    // Remember where the export writes, so staging folders an interrupted
    // export leaves behind can be swept at the next start.
    void recordExportFolder(
      this.options.recordRoot,
      path.dirname(job.outputPath),
    ).catch(() => undefined);
    void this.run(job, plan, replace);
    return this.get(projectId);
  }

  private async run(
    job: Job,
    plan: ReturnType<typeof planExport>,
    replace: boolean,
  ): Promise<void> {
    let evidence: ExportEvidence;
    let scratch: string | null = null;
    try {
      // Graphics and the camera are rendered first, then composed over the
      // frames: the camera goes under the graphics.
      let graphics: GraphicsTrack | null = null;
      if (job.cameras || job.graphics.length)
        scratch = await mkdtemp(
          path.join(tmpdir(), "ai-video-editor-graphics-"),
        );
      let cameraTrack: GraphicsTrack | null = null;
      if (job.cameras && scratch) {
        const cameraScratch = scratch;
        cameraTrack = await renderCameraTrack({
          ffmpeg: this.options.ffmpeg ?? "ffmpeg",
          directory: cameraScratch,
          signal: job.controller.signal,
          cameras: job.cameras,
          canvas: {
            width: plan.format.video.width,
            height: plan.format.video.height,
          },
          frameRate: plan.format.video.frameRate,
          clips: plan.clips,
          frameCount: plan.frameCount,
          intervals: job.layouts,
          onProgress: (fraction) =>
            this.report(job, "rendering", Math.round(fraction * 250) / 1000),
        });
      }
      if (job.graphics.length) {
        if (!this.options.renderGraphics || !scratch)
          throw new MediaError("UNSUPPORTED_PROFILE", exportIssues.failed);
        graphics = await this.options.renderGraphics({
          intervals: job.graphics,
          width: plan.format.video.width,
          height: plan.format.video.height,
          frameRate: plan.format.video.frameRate,
          frameCount: plan.frameCount,
          directory: scratch,
          ffmpeg: this.options.ffmpeg ?? "ffmpeg",
          signal: job.controller.signal,
          onProgress: (fraction) =>
            this.report(job, "rendering", Math.round(fraction * 250) / 1000),
        });
      }
      if (cameraTrack && cameraTrack.segments.length)
        graphics = {
          segments: [...cameraTrack.segments, ...(graphics?.segments ?? [])],
        };
      const share = graphics ? 0.75 : 1;
      evidence = await exportDraft({
        plan,
        profile: job.profile,
        outputPath: job.outputPath,
        replace,
        executables: {
          ffmpeg: this.options.ffmpeg ?? "ffmpeg",
          ffprobe: this.options.ffprobe ?? "ffprobe",
        },
        signal: job.controller.signal,
        audioCleanup: {
          ...job.audio,
          ...(job.loudnessLufs !== null
            ? { loudnessLufs: job.loudnessLufs }
            : {}),
        },
        joinFadeMs: 8,
        ...(job.sounds.length ? { sounds: { layers: job.sounds } } : {}),
        ...(job.stems ? { stems: job.stems } : {}),
        ...(job.gains.length ? { gains: job.gains } : {}),
        ...composition(job, plan.format.video, graphics),
        onProgress: (progress) =>
          this.report(
            job,
            progress.phase,
            Math.round((1 - share + progress.fraction * share) * 1000) / 1000,
          ),
      });
    } catch (error) {
      if (this.job === job) {
        this.job = null;
        this.fail(job.projectId, job.profile, error, job.queue?.items);
      }
      return;
    } finally {
      if (scratch) await rm(scratch, { recursive: true, force: true });
    }
    let message: string | null = null;
    try {
      await this.record(job, evidence);
    } catch {
      message = exportIssues.storage;
    }
    // Captions are a sidecar beside the video; a failure never loses the
    // verified video, and an unrelated existing file is not replaced.
    let captionsFileName: string | null = null;
    try {
      const text = job.captions ? toSrt(job.captions.cues) : null;
      if (text) {
        const file = job.outputPath.replace(/\.[^.\\/]+$/u, "") + ".srt";
        await writeFile(file, text, { flag: replace ? "w" : "wx" });
        captionsFileName = path.basename(file);
      }
    } catch {
      captionsFileName = null;
    }
    if (this.job !== job) return;
    this.lastOutput = job.outputPath;
    // A success replaces the note of an earlier failure.
    void rm(path.join(this.options.recordRoot, "last-failure.json"), {
      force: true,
    }).catch(() => undefined);
    // A queued export goes on with the clips; the job stays active so
    // nothing else can start meanwhile.
    if (job.queue) {
      job.queue.items[0]!.state = "done";
      job.queue.items[0]!.fraction = null;
      job.queue.items[0]!.fileName = path.basename(job.outputPath);
      const rendered = await this.runClips(job);
      if (this.job !== job) return;
      if (message === null && rendered !== "all")
        message = queueMessage[rendered];
    }
    this.job = null;
    this.set({
      status: "completed",
      projectId: job.projectId,
      profile: job.profile,
      phase: null,
      fraction: null,
      queue: job.queue ? structuredClone(job.queue.items) : null,
      result: {
        fileName: path.basename(job.outputPath),
        folderName: folderLabel(job.outputPath),
        profile: job.profile,
        durationUs: evidence.durationUs,
        frameCount: evidence.frameCount,
        outputBytes: evidence.outputBytes,
        samplesEqual: evidence.samplesEqual,
        draftSequence: job.draftSequence,
        captionsFileName,
        captionsBurnedIn: job.captions?.settings.burnIn === true,
        audioCleaned:
          plan.format.audio !== null &&
          (job.audio.normalize || job.audio.denoise),
        loudnessLufs:
          plan.format.audio !== null && job.audio.normalize
            ? (job.loudnessLufs ?? -16)
            : null,
      },
      message,
    });
  }

  /** Publishes the running state with the current item's progress. */
  private report(
    job: Job,
    phase: "rendering" | "verifying",
    fraction: number,
    itemIndex = 0,
  ): void {
    if (this.job !== job || this.view.status !== "running") return;
    const item = job.queue?.items[itemIndex];
    if (item) {
      item.state = "running";
      item.fraction = fraction;
    }
    this.set({
      ...this.view,
      phase,
      fraction,
      queue: job.queue ? structuredClone(job.queue.items) : null,
    });
  }

  /**
   * Renders the queue's clips one after another. A clip that fails does not
   * stop the others; a cancel ends the clip and marks the rest cancelled.
   */
  private async runClips(job: Job): Promise<"all" | "some" | "cancelled"> {
    const queue = job.queue!;
    const clips = this.options.clips!;
    let outcome: "all" | "some" | "cancelled" = "all";
    for (const [index, clip] of queue.clips.entries()) {
      const item = queue.items[index + 1]!;
      if (job.controller.signal.aborted) {
        for (const rest of queue.items.slice(index + 1))
          rest.state = "cancelled";
        return "cancelled";
      }
      this.report(job, "rendering", 0, index + 1);
      try {
        await clips.render(
          job.projectId,
          clip,
          queue.options,
          job.controller.signal,
          (fraction) => this.report(job, "rendering", fraction, index + 1),
        );
        item.state = "done";
        item.fileName = path.basename(clip.outputPath);
      } catch {
        item.state = job.controller.signal.aborted ? "cancelled" : "failed";
        if (!job.controller.signal.aborted) outcome = "some";
        else outcome = "cancelled";
      }
      item.fraction = null;
    }
    return outcome;
  }

  /** Delivery manifest: the exact render, its verification and the draft. */
  private async record(job: Job, evidence: ExportEvidence): Promise<void> {
    const directory = path.join(this.options.recordRoot, job.projectId);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const exportId = `export-${Date.now()}-${randomUUID().slice(0, 8)}`;
    const target = path.join(directory, `${exportId}.json`);
    const temporary = `${target}.${randomUUID()}.tmp`;
    const file = await open(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
      0o600,
    );
    try {
      await file.writeFile(
        JSON.stringify(
          {
            schema_version: "1.0",
            export_id: exportId,
            project_id: job.projectId,
            draft_sequence: job.draftSequence,
            created_at: new Date().toISOString(),
            output_path: job.outputPath,
            evidence,
          },
          null,
          2,
        ),
      );
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, target).catch(async (error: unknown) => {
      await rm(temporary, { force: true });
      throw error;
    });
  }

  private fail(
    projectId: string,
    profile: ExportProfileChoice,
    error: unknown,
    queueItems?: ExportQueueItem[],
  ): void {
    const message =
      error instanceof MediaError
        ? error.code === "CANCELLED"
          ? exportIssues.cancelled
          : error.code === "FIDELITY_MISMATCH"
            ? exportIssues.verification
            : error.code === "PROCESS_UNAVAILABLE"
              ? exportIssues.tools
              : error.code === "SOURCE_MISSING"
                ? exportIssues.sourceMissing
                : unsupportedSet.has(error.message) ||
                    Object.values(exportIssues).includes(
                      error.message as (typeof exportIssues)[keyof typeof exportIssues],
                    )
                  ? error.message
                  : exportIssues.failed
        : exportIssues.failed;
    // The technical reason stays private (never shown to the renderer), for
    // diagnosing a failure the user only sees as a plain message.
    if (message !== exportIssues.cancelled)
      void mkdir(this.options.recordRoot, { recursive: true, mode: 0o700 })
        .then(() =>
          writeFile(
            path.join(this.options.recordRoot, "last-failure.json"),
            JSON.stringify({
              at: new Date().toISOString(),
              profile,
              name: error instanceof Error ? error.name : typeof error,
              code: error instanceof MediaError ? error.code : null,
              detail: redactPaths(describe(error), [
                {
                  path: path.dirname(this.options.recordRoot),
                  as: "<app data>",
                },
              ]).slice(0, 12_000),
            }),
            { mode: 0o600 },
          ),
        )
        .catch(() => undefined);
    // A queue whose video did not finish renders nothing after it.
    const queue = queueItems
      ? queueItems.map((item, index): ExportQueueItem => ({
          ...item,
          state:
            index === 0 && message !== exportIssues.cancelled
              ? "failed"
              : "cancelled",
          fraction: null,
          fileName: null,
        }))
      : null;
    this.set({
      status: "failed",
      projectId,
      profile,
      phase: null,
      fraction: null,
      result: null,
      message,
      queue,
    });
  }

  cancel(projectId: string): ExportView {
    if (this.job?.projectId === projectId && this.view.status === "running") {
      this.set({ ...this.view, status: "cancelling", phase: null });
      this.job.controller.abort();
    }
    return this.get(projectId);
  }

  /** Clears a finished or failed export so the panel offers a new one. */
  reset(projectId: string): ExportView {
    if (!this.job && this.view.projectId === projectId)
      this.view = idleExportView();
    return this.get(projectId);
  }

  reveal(projectId: string): void {
    if (
      this.view.status === "completed" &&
      this.view.projectId === projectId &&
      this.lastOutput
    )
      this.options.showInFolder(this.lastOutput);
  }

  async openResult(projectId: string): Promise<void> {
    if (
      this.view.status === "completed" &&
      this.view.projectId === projectId &&
      this.lastOutput
    )
      await this.options.openFile(this.lastOutput);
  }

  async close(): Promise<void> {
    this.job?.controller.abort();
  }
}
