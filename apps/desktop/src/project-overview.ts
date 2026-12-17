import type { DraftTransactionRecord } from "../../../packages/domain/src/draft-transaction.ts";
import {
  assembleProjectOverview,
  type OverviewHealth,
  type OverviewInput,
  type ProjectOverviewView,
} from "../../../packages/domain/src/project-overview.ts";
import type { ProjectPlan } from "../../../packages/domain/src/project-plan.ts";
import type { RenderQueueJobView } from "../../../packages/domain/src/render-queue-view.ts";
import type { ShortLibraryItem } from "../../../packages/domain/src/short-clips-view.ts";
import type { YoutubeReceipt } from "../../../packages/domain/src/youtube-upload.ts";

/** The project's recordings as the baseline names them. */
export interface OverviewProjectSources {
  name: string;
  sources: { id: string; duration_us: number; created_at: string | null }[];
}

/**
 * Small readers over the stores main already owns. Each one returns plain,
 * path-free values; a reader that fails costs its own section only, so one
 * unreadable store never blanks the whole overview.
 */
export interface ProjectOverviewReaders {
  project(projectId: string): Promise<OverviewProjectSources>;
  /** File name and health of a recording; unknown ones count as missing. */
  source(sourceId: string): Promise<{ name: string; health: OverviewHealth }>;
  markerCounts(sourceIds: string[]): Promise<Map<string, number>>;
  /** Wall-clock start and end of recorded takes, by source id (read only). */
  timings?(
    sourceIds: string[],
  ): Promise<Map<string, { startedAt: string | null; endedAt: string | null }>>;
  plan(projectId: string): Promise<ProjectPlan | null>;
  records(projectId: string): Promise<readonly DraftTransactionRecord[]>;
  lessonsPending(): number;
  exportResult(
    projectId: string,
  ): { fileName: string; outputBytes: number } | null;
  queueJobs(projectId: string): readonly RenderQueueJobView[];
  shorts(projectId: string): Promise<readonly ShortLibraryItem[]>;
  thumbnails(
    projectId: string,
  ): Promise<{ name: string; size_bytes: number; at: string | null }[]>;
  publishKit(projectId: string): Promise<{ updated_at: string } | null>;
  youtubeReceipt(projectId: string): Promise<YoutubeReceipt | null>;
}

async function orElse<T>(work: () => Promise<T> | T, fallback: T): Promise<T> {
  try {
    return await work();
  } catch {
    return fallback;
  }
}

export class ProjectOverview {
  private readonly readers: ProjectOverviewReaders;

  constructor(readers: ProjectOverviewReaders) {
    this.readers = readers;
  }

  async view(projectId: string): Promise<ProjectOverviewView> {
    const r = this.readers;
    const project = await r.project(projectId);
    const ids = project.sources.map((source) => source.id);
    const [sources, markers, timings] = await Promise.all([
      Promise.all(
        project.sources.map(async (source, index) => {
          const found = await orElse(() => r.source(source.id), {
            name: `Recording ${index + 1}`,
            health: "missing" as OverviewHealth,
          });
          return { source, ...found };
        }),
      ),
      orElse(() => r.markerCounts(ids), new Map<string, number>()),
      orElse(
        () => r.timings?.(ids) ?? new Map(),
        new Map<string, { startedAt: string | null; endedAt: string | null }>(),
      ),
    ]);
    const [plan, records, shorts, thumbnails, publishKit, youtubeReceipt] =
      await Promise.all([
        orElse(() => r.plan(projectId), null),
        orElse(() => r.records(projectId), []),
        orElse(() => r.shorts(projectId), []),
        orElse(() => r.thumbnails(projectId), []),
        orElse(() => r.publishKit(projectId), null),
        orElse(() => r.youtubeReceipt(projectId), null),
      ]);
    const exported = orElse(() => r.exportResult(projectId), null);
    const input: OverviewInput = {
      project_id: projectId,
      name: project.name,
      plan,
      sources: sources.map(({ source, name, health }) => ({
        id: source.id,
        name,
        duration_us: source.duration_us,
        created_at: source.created_at,
        health,
        markers: markers.get(source.id) ?? 0,
        started_at: timings.get(source.id)?.startedAt ?? null,
        ended_at: timings.get(source.id)?.endedAt ?? null,
      })),
      records,
      lessons_pending: await orElse(() => r.lessonsPending(), 0),
      export_result: await exported.then((value) =>
        value
          ? { file_name: value.fileName, size_bytes: value.outputBytes }
          : null,
      ),
      queue_jobs: await orElse(() => r.queueJobs(projectId), []),
      shorts,
      thumbnails,
      publish_kit: publishKit,
      youtube_receipt: youtubeReceipt,
    };
    return assembleProjectOverview(input);
  }
}
