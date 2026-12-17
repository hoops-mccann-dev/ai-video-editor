import type {
  DraftOrigin,
  DraftTransactionRecord,
} from "./draft-transaction.ts";
import { planCoverage, type ProjectPlan } from "./project-plan.ts";
import type { RenderQueueJobView } from "./render-queue-view.ts";
import type { ShortLibraryItem } from "./short-clips-view.ts";
import type { YoutubeReceipt } from "./youtube-upload.ts";

/**
 * The project overview (docs/urushi/D5-PROJECT-VIEW.md): what is left to do,
 * the takes, the versions of the edit and what has been produced, in one
 * read-only view. Nothing here is stored; main gathers small path-free inputs
 * from the stores that already exist and this module assembles them. No file
 * path ever enters the view.
 */

export const overviewSteps = [
  "plan",
  "record_import",
  "auto_edit",
  "edit",
  "clips",
  "export",
  "publish",
] as const;
export type OverviewStep = (typeof overviewSteps)[number];

export const overviewTaskKinds = [
  "plan_must_missing",
  "plan_missing",
  "plan_proposed",
  "source_missing",
  "source_changed",
  "lessons_pending",
  "export_failed",
  "export_not_done",
  "publish_text_not_saved",
] as const;
export type OverviewTaskKind = (typeof overviewTaskKinds)[number];

export const overviewOrigins = [
  "manual",
  "claude",
  "codex",
  "api",
  "magic",
] as const;
export type OverviewOrigin = (typeof overviewOrigins)[number];

export const overviewDeliverableKinds = [
  "video",
  "short",
  "thumbnail",
  "publish_text",
  "youtube_upload",
] as const;
export type OverviewDeliverableKind = (typeof overviewDeliverableKinds)[number];

export const overviewHealth = ["ok", "missing", "changed"] as const;
export type OverviewHealth = (typeof overviewHealth)[number];

export const overviewLimits = Object.freeze({
  tasks: 40,
  takes: 100,
  shotsPerTake: 50,
  versions: 50,
  deliverables: 300,
  label: 160,
  name: 200,
});

export interface OverviewTask {
  kind: OverviewTaskKind;
  step: OverviewStep;
  /** One short plain sentence. */
  label: string;
  /** How many items the sentence counts; null when it counts none. */
  count: number | null;
}

export interface OverviewTakeShot {
  shot_id: string;
  title: string;
  state: "kept" | "proposed";
  chosen: boolean;
  /** False when the link's source is gone or its range is past the take's end. */
  usable: boolean;
}

export interface OverviewTake {
  source_id: string;
  /** The file's name, never a path. */
  name: string;
  duration_us: number;
  /** When the recording was made or imported; null when unknown. */
  created_at: string | null;
  /**
   * Wall-clock start and end of a recorded take (ISO 8601 UTC); null for an
   * import or a take recorded before these were kept.
   */
  started_at: string | null;
  ended_at: string | null;
  markers: number;
  health: OverviewHealth;
  shots: OverviewTakeShot[];
}

export interface OverviewVersion {
  /** The first transaction of the group. */
  id: string;
  /** When the newest change of the group was made. */
  at: string;
  origin: OverviewOrigin;
  /** The reason the change was made, shortened; empty when none was given. */
  summary: string;
  /** How many operations the group holds. */
  changes: number;
}

export interface OverviewDeliverable {
  kind: OverviewDeliverableKind;
  /** A file or item name, never a path. */
  name: string;
  size_bytes: number | null;
  at: string | null;
  /** False when the file is no longer where it was saved. */
  exists: boolean;
  /** A web address for an upload; null for everything else. */
  url: string | null;
}

export interface ProjectOverviewView {
  schema_version: "1.0";
  project_id: string;
  name: string;
  tasks: OverviewTask[];
  takes: OverviewTake[];
  /** Newest first. */
  versions: OverviewVersion[];
  /** Newest first where a time is known. */
  deliverables: OverviewDeliverable[];
}

export interface ProjectOverviewRequest {
  schema_version: "1.0";
  project_id: string;
}

/** What main reads for one recording or import of the project. */
export interface OverviewSourceInput {
  id: string;
  name: string;
  duration_us: number;
  created_at: string | null;
  health: OverviewHealth;
  markers: number;
  started_at?: string | null;
  ended_at?: string | null;
}

export interface OverviewInput {
  project_id: string;
  name: string;
  plan: ProjectPlan | null;
  sources: readonly OverviewSourceInput[];
  /** The transaction records in effect, oldest first. */
  records: readonly DraftTransactionRecord[];
  lessons_pending: number;
  /** The last single export of this project, if one completed. */
  export_result: {
    file_name: string;
    size_bytes: number;
  } | null;
  queue_jobs: readonly RenderQueueJobView[];
  shorts: readonly ShortLibraryItem[];
  thumbnails: readonly {
    name: string;
    size_bytes: number;
    at: string | null;
  }[];
  publish_kit: { updated_at: string } | null;
  youtube_receipt: YoutubeReceipt | null;
}

const originNames: Record<DraftOrigin, OverviewOrigin> = {
  manual: "manual",
  claude: "claude",
  codex: "codex",
  api_provider: "api",
  magic_wand: "magic",
};

// Drive paths, UNC paths and rooted multi-segment paths; the last allows a
// leading folder-like segment so "/home/x/y" is caught but "and/or" is not.
const pathText =
  /(?:[A-Za-z]:[\\/][^\s"'<>|]*|\\\\[^\s"'<>|]+|(?:^|[\s("'])\/(?:[\w.~-]+\/)+[\w.~-]*)/gu;
const controlCharacters = /[\u0000-\u001f\u007f]/gu;
const hasPath = new RegExp(pathText.source, "u");

/** One line of plain text: controls dropped, paths hidden, length bounded. */
export function overviewText(value: string, max: number): string {
  const clean = value
    .replace(pathText, (match) => {
      const lead = /^[\s("']/u.test(match) ? match[0]! : "";
      return `${lead}a file`;
    })
    .replace(controlCharacters, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return clean.length <= max
    ? clean
    : `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** A file name only: any folder part is dropped. */
export function overviewFileName(value: string): string {
  const base = value.split(/[\\/]/u).pop() ?? "";
  return overviewText(base, overviewLimits.name) || "file";
}

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

function planTasks(
  plan: ProjectPlan | null,
  sources: readonly OverviewSourceInput[],
): OverviewTask[] {
  if (!plan || plan.shots.length === 0) return [];
  const coverage = planCoverage(
    plan,
    sources.map((source) => ({
      id: source.id,
      duration_us: source.duration_us,
    })),
  );
  const priority = new Map(plan.shots.map((s) => [s.id, s.priority]));
  const tasks: OverviewTask[] = [];
  const missing = coverage.shots.filter(
    (shot) => shot.counted && shot.state === "missing",
  );
  const mustMissing = missing.filter(
    (shot) => priority.get(shot.shot_id) === "must",
  ).length;
  const otherMissing = missing.length - mustMissing;
  if (mustMissing > 0)
    tasks.push({
      kind: "plan_must_missing",
      step: "plan",
      label: `${plural(mustMissing, "must-have shot has", "must-have shots have")} no take`,
      count: mustMissing,
    });
  if (otherMissing > 0)
    tasks.push({
      kind: "plan_missing",
      step: "plan",
      label: `${plural(otherMissing, "optional shot has", "optional shots have")} no take`,
      count: otherMissing,
    });
  if (coverage.proposed > 0)
    tasks.push({
      kind: "plan_proposed",
      step: "plan",
      label: `${plural(coverage.proposed, "take waits", "takes wait")} for you to keep`,
      count: coverage.proposed,
    });
  return tasks;
}

function takes(
  plan: ProjectPlan | null,
  sources: readonly OverviewSourceInput[],
): OverviewTake[] {
  const coverage = plan
    ? planCoverage(
        plan,
        sources.map((source) => ({
          id: source.id,
          duration_us: source.duration_us,
        })),
      )
    : null;
  const titles = new Map((plan?.shots ?? []).map((s) => [s.id, s.title]));
  return sources.slice(0, overviewLimits.takes).map((source) => ({
    source_id: source.id,
    name: overviewFileName(source.name),
    duration_us: source.duration_us,
    created_at: source.created_at,
    started_at: source.started_at ?? null,
    ended_at: source.ended_at ?? null,
    markers: source.markers,
    health: source.health,
    shots: (coverage?.shots ?? [])
      .flatMap((shot) =>
        shot.links
          .filter((link) => link.source_id === source.id)
          .map((link) => ({
            shot_id: shot.shot_id,
            title: overviewText(
              titles.get(shot.shot_id) ?? "",
              overviewLimits.label,
            ),
            state: link.state,
            chosen:
              plan?.shots
                .find((s) => s.id === shot.shot_id)
                ?.takes.some(
                  (take) =>
                    take.source_id === link.source_id &&
                    take.start_us === link.start_us &&
                    take.end_us === link.end_us &&
                    take.chosen,
                ) ?? false,
            usable: link.status === "ok",
          })),
      )
      .slice(0, overviewLimits.shotsPerTake),
  }));
}

/**
 * Versions of the edit: the applied transactions of one pass group by one
 * origin are one version. Undone changes are not in effect and are absent.
 */
function versions(
  records: readonly DraftTransactionRecord[],
): OverviewVersion[] {
  const groups: {
    key: string;
    record: DraftTransactionRecord;
    last: DraftTransactionRecord;
    changes: number;
  }[] = [];
  for (const record of records) {
    if (record.kind !== "apply") continue;
    const key = `${record.origin}|${record.pass_group?.pass_group_id ?? record.transaction_id}`;
    const open = groups[groups.length - 1];
    if (open && open.key === key) {
      open.last = record;
      open.changes += record.operations.length;
    } else
      groups.push({
        key,
        record,
        last: record,
        changes: record.operations.length,
      });
  }
  return groups
    .reverse()
    .slice(0, overviewLimits.versions)
    .map((group) => ({
      id: group.record.transaction_id,
      at: group.last.created_at,
      origin: originNames[group.record.origin],
      summary: overviewText(group.record.reason, overviewLimits.label),
      changes: group.changes,
    }));
}

function newestFirst<T extends { at: string | null }>(items: T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      if (a.item.at && b.item.at && a.item.at !== b.item.at)
        return a.item.at < b.item.at ? 1 : -1;
      if (a.item.at && !b.item.at) return -1;
      if (!a.item.at && b.item.at) return 1;
      return a.index - b.index;
    })
    .map(({ item }) => item);
}

function deliverables(input: OverviewInput): OverviewDeliverable[] {
  const out: OverviewDeliverable[] = [];
  const videoNames = new Set<string>();
  if (input.export_result) {
    const name = overviewFileName(input.export_result.file_name);
    videoNames.add(name);
    out.push({
      kind: "video",
      name,
      size_bytes: input.export_result.size_bytes,
      at: null,
      exists: true,
      url: null,
    });
  }
  for (const job of input.queue_jobs) {
    if (job.state !== "done" || !job.fileName) continue;
    const name = overviewFileName(job.fileName);
    if (videoNames.has(name)) continue;
    videoNames.add(name);
    out.push({
      kind: "video",
      name,
      size_bytes: null,
      at: null,
      exists: true,
      url: null,
    });
  }
  for (const clip of input.shorts)
    out.push({
      kind: "short",
      name: overviewText(clip.title || clip.fileName, overviewLimits.name),
      size_bytes: null,
      at: clip.createdAt,
      exists: clip.exists,
      url: null,
    });
  for (const thumbnail of input.thumbnails)
    out.push({
      kind: "thumbnail",
      name: overviewFileName(thumbnail.name),
      size_bytes: thumbnail.size_bytes,
      at: thumbnail.at,
      exists: true,
      url: null,
    });
  if (input.publish_kit)
    out.push({
      kind: "publish_text",
      name: "YouTube and post text",
      size_bytes: null,
      at: input.publish_kit.updated_at,
      exists: true,
      url: null,
    });
  if (input.youtube_receipt)
    out.push({
      kind: "youtube_upload",
      name: overviewText(input.youtube_receipt.title, overviewLimits.name),
      size_bytes: input.youtube_receipt.size_bytes,
      at: input.youtube_receipt.uploaded_at,
      exists: true,
      url: input.youtube_receipt.url,
    });
  return newestFirst(out).slice(0, overviewLimits.deliverables);
}

function otherTasks(input: OverviewInput): OverviewTask[] {
  const tasks: OverviewTask[] = [];
  const missing = input.sources.filter((s) => s.health === "missing");
  const changed = input.sources.filter((s) => s.health === "changed");
  if (missing.length > 0)
    tasks.push({
      kind: "source_missing",
      step: "record_import",
      label: `${plural(missing.length, "recording file is", "recording files are")} missing`,
      count: missing.length,
    });
  if (changed.length > 0)
    tasks.push({
      kind: "source_changed",
      step: "record_import",
      label: `${plural(changed.length, "recording file has", "recording files have")} changed`,
      count: changed.length,
    });
  if (input.lessons_pending > 0)
    tasks.push({
      kind: "lessons_pending",
      step: "edit",
      label: `${plural(input.lessons_pending, "lesson", "lessons")} to keep or dismiss`,
      count: input.lessons_pending,
    });
  const failed = input.queue_jobs.filter((job) => job.state === "failed");
  if (failed.length > 0)
    tasks.push({
      kind: "export_failed",
      step: "export",
      label: `${plural(failed.length, "export", "exports")} failed`,
      count: failed.length,
    });
  const exported =
    input.export_result !== null ||
    input.queue_jobs.some((job) => job.state === "done");
  if (!exported && input.sources.length > 0)
    tasks.push({
      kind: "export_not_done",
      step: "export",
      label: "The video is not exported yet",
      count: null,
    });
  if (exported && !input.publish_kit)
    tasks.push({
      kind: "publish_text_not_saved",
      step: "publish",
      label: "The publishing text is not saved yet",
      count: null,
    });
  return tasks;
}

/** Assembles the overview. Pure: the same inputs give the same view. */
export function assembleProjectOverview(
  input: OverviewInput,
): ProjectOverviewView {
  const view: ProjectOverviewView = {
    schema_version: "1.0",
    project_id: input.project_id,
    name: overviewText(input.name, overviewLimits.name),
    tasks: [...otherTasks(input), ...planTasks(input.plan, input.sources)]
      .sort(
        (a, b) => overviewSteps.indexOf(a.step) - overviewSteps.indexOf(b.step),
      )
      .slice(0, overviewLimits.tasks),
    takes: takes(input.plan, input.sources),
    versions: versions(input.records),
    deliverables: deliverables(input),
  };
  assertProjectOverviewView(view);
  return view;
}

// -- validation ------------------------------------------------------------

const projectIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/u;
const sourceIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const shotIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u;
const isoPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u;
const urlPattern =
  /^https:\/\/(?:www\.)?youtube\.com\/watch\?v=[A-Za-z0-9_-]+$/u;

function invalid(): never {
  throw new Error("Invalid project overview exchange.");
}

function exact(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    invalid();
  return value as Record<string, unknown>;
}

function count(value: unknown): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    invalid();
}

function text(value: unknown, max: number, allowEmpty = false): void {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (!allowEmpty && value.length === 0) ||
    /[\u0000-\u001f\u007f]/u.test(value) ||
    hasPath.test(value)
  )
    invalid();
}

function time(value: unknown, nullable: boolean): void {
  if (value === null && nullable) return;
  if (typeof value !== "string" || !isoPattern.test(value)) invalid();
}

function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) invalid();
  return value;
}

export function assertProjectOverviewRequest(
  value: unknown,
): asserts value is ProjectOverviewRequest {
  const request = exact(value, ["schema_version", "project_id"]);
  if (
    request.schema_version !== "1.0" ||
    typeof request.project_id !== "string" ||
    !projectIdPattern.test(request.project_id)
  )
    invalid();
}

export function assertProjectOverviewView(
  value: unknown,
): asserts value is ProjectOverviewView {
  const view = exact(value, [
    "schema_version",
    "project_id",
    "name",
    "tasks",
    "takes",
    "versions",
    "deliverables",
  ]);
  if (
    view.schema_version !== "1.0" ||
    typeof view.project_id !== "string" ||
    !projectIdPattern.test(view.project_id)
  )
    invalid();
  text(view.name, overviewLimits.name, true);
  for (const item of list(view.tasks, overviewLimits.tasks)) {
    const task = exact(item, ["kind", "step", "label", "count"]);
    if (
      !overviewTaskKinds.includes(task.kind as OverviewTaskKind) ||
      !overviewSteps.includes(task.step as OverviewStep)
    )
      invalid();
    text(task.label, overviewLimits.label);
    if (task.count !== null) count(task.count);
  }
  for (const item of list(view.takes, overviewLimits.takes)) {
    const take = exact(item, [
      "source_id",
      "name",
      "duration_us",
      "created_at",
      "started_at",
      "ended_at",
      "markers",
      "health",
      "shots",
    ]);
    if (
      typeof take.source_id !== "string" ||
      !sourceIdPattern.test(take.source_id) ||
      !overviewHealth.includes(take.health as OverviewHealth)
    )
      invalid();
    text(take.name, overviewLimits.name);
    count(take.duration_us);
    count(take.markers);
    time(take.created_at, true);
    time(take.started_at, true);
    time(take.ended_at, true);
    for (const entry of list(take.shots, overviewLimits.shotsPerTake)) {
      const shot = exact(entry, [
        "shot_id",
        "title",
        "state",
        "chosen",
        "usable",
      ]);
      if (
        typeof shot.shot_id !== "string" ||
        !shotIdPattern.test(shot.shot_id) ||
        (shot.state !== "kept" && shot.state !== "proposed") ||
        typeof shot.chosen !== "boolean" ||
        typeof shot.usable !== "boolean"
      )
        invalid();
      text(shot.title, overviewLimits.label, true);
    }
  }
  for (const item of list(view.versions, overviewLimits.versions)) {
    const version = exact(item, ["id", "at", "origin", "summary", "changes"]);
    text(version.id, 200);
    time(version.at, false);
    if (!overviewOrigins.includes(version.origin as OverviewOrigin)) invalid();
    text(version.summary, overviewLimits.label, true);
    count(version.changes);
  }
  for (const item of list(view.deliverables, overviewLimits.deliverables)) {
    const entry = exact(item, [
      "kind",
      "name",
      "size_bytes",
      "at",
      "exists",
      "url",
    ]);
    if (
      !overviewDeliverableKinds.includes(
        entry.kind as OverviewDeliverableKind,
      ) ||
      typeof entry.exists !== "boolean"
    )
      invalid();
    text(entry.name, overviewLimits.name);
    if (entry.size_bytes !== null) count(entry.size_bytes);
    time(entry.at, true);
    if (
      entry.url !== null &&
      (typeof entry.url !== "string" || !urlPattern.test(entry.url))
    )
      invalid();
  }
}
