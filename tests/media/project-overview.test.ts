import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  ProjectOverview,
  type ProjectOverviewReaders,
} from "../../apps/desktop/src/project-overview.ts";
import type { DraftTransactionRecord } from "../../packages/domain/src/draft-transaction.ts";
import {
  assembleProjectOverview,
  assertProjectOverviewRequest,
  assertProjectOverviewView,
  overviewFileName,
  overviewText,
  type OverviewInput,
} from "../../packages/domain/src/project-overview.ts";
import type { ProjectPlan } from "../../packages/domain/src/project-plan.ts";

const examplePlan = JSON.parse(
  await readFile("docs/examples/project_plan.example.json", "utf8"),
) as ProjectPlan;
const projectId = "project-1";
const takeA = "a3f6c2d1-8b94-4c0e-a7d5-1e9b3f20c6a8";
const takeB = "b7d2e9f4-1c36-4a58-8e0b-5d4a7c91f3e2";

const base = (): OverviewInput => ({
  project_id: projectId,
  name: "Trailer",
  plan: null,
  sources: [],
  records: [],
  lessons_pending: 0,
  export_result: null,
  queue_jobs: [],
  shorts: [],
  thumbnails: [],
  publish_kit: null,
  youtube_receipt: null,
});

const source = (id: string, extra: object = {}) => ({
  id,
  name: "take.mp4",
  duration_us: 60_000_000,
  created_at: "2026-12-10T10:00:00Z",
  health: "ok" as const,
  markers: 0,
  ...extra,
});

const record = (
  id: string,
  origin: DraftTransactionRecord["origin"],
  group: string | null,
  at: string,
  reason: string,
  operations = 1,
  kind: DraftTransactionRecord["kind"] = "apply",
) =>
  ({
    transaction_id: id,
    kind,
    origin,
    pass_group: group ? { pass_group_id: group, kind: "manual" } : null,
    reason,
    created_at: at,
    operations: new Array(operations).fill({}),
  }) as unknown as DraftTransactionRecord;

const clone = <T>(value: T): T => structuredClone(value);

test("an empty project has only the export task and empty sections", () => {
  const view = assembleProjectOverview(base());
  assert.deepEqual(view.tasks, []);
  assert.deepEqual(view.takes, []);
  assert.deepEqual(view.versions, []);
  assert.deepEqual(view.deliverables, []);
  assertProjectOverviewView(view);
});

test("tasks come from the plan, sources, lessons, exports and publishing", () => {
  const plan = clone(examplePlan);
  // s01 is covered; add an uncovered must shot and a proposed-only shot.
  plan.shots[1]!.priority = "optional";
  plan.shots.push({
    ...clone(plan.shots[0]!),
    id: "s04",
    title: "Needs a take",
    priority: "must",
    takes: [],
  });
  plan.shots.push({
    ...clone(plan.shots[0]!),
    id: "s05",
    title: "Only proposed",
    priority: "optional",
    takes: [
      {
        source_id: takeB,
        start_us: 1_000_000,
        end_us: 2_000_000,
        chosen: false,
        state: "proposed",
      },
    ],
  });
  const view = assembleProjectOverview({
    ...base(),
    plan,
    sources: [
      source(takeA),
      source(takeB, { health: "missing", name: "gone.mp4" }),
    ],
    lessons_pending: 2,
    queue_jobs: [
      {
        id: "j1",
        projectId,
        label: "Trailer",
        profile: "lossless_master",
        loudness: "project",
        withClips: false,
        state: "failed",
        phase: null,
        fraction: null,
        fileName: null,
        folderName: "Videos",
        message: "x",
      } as never,
    ],
  });
  const kinds = view.tasks.map((task) => `${task.step}:${task.kind}`);
  assert.deepEqual(kinds, [
    "plan:plan_must_missing",
    "plan:plan_missing",
    "plan:plan_proposed",
    "record_import:source_missing",
    "edit:lessons_pending",
    "export:export_failed",
    "export:export_not_done",
  ]);
  const must = view.tasks.find((t) => t.kind === "plan_must_missing")!;
  assert.equal(must.count, 1);
  assert.equal(must.label, "1 must-have shot has no take");
  // s02 has no take; s05 has only a proposed one; the pickup s03 is not counted.
  assert.equal(view.tasks.find((t) => t.kind === "plan_missing")!.count, 1);
  assert.equal(view.tasks.find((t) => t.kind === "plan_proposed")!.count, 1);
  assert.equal(
    view.tasks.find((t) => t.kind === "lessons_pending")!.label,
    "2 lessons to keep or dismiss",
  );
  for (const task of view.tasks) assert.ok(task.label.length > 0);
});

test("a proposed take, a changed source and a finished export", () => {
  const plan = clone(examplePlan);
  const view = assembleProjectOverview({
    ...base(),
    plan,
    sources: [source(takeA, { health: "changed" }), source(takeB)],
    export_result: { file_name: "trailer.mp4", size_bytes: 10 },
  });
  const kinds = view.tasks.map((task) => task.kind);
  assert.ok(kinds.includes("source_changed"));
  assert.ok(kinds.includes("publish_text_not_saved"));
  assert.ok(!kinds.includes("export_not_done"));
  const done = assembleProjectOverview({
    ...base(),
    sources: [source(takeA)],
    export_result: { file_name: "trailer.mp4", size_bytes: 10 },
    publish_kit: { updated_at: "2026-12-10T12:00:00Z" },
  });
  assert.deepEqual(done.tasks, []);
});

test("takes list duration, date, markers, health and linked shots", () => {
  const view = assembleProjectOverview({
    ...base(),
    plan: clone(examplePlan),
    sources: [
      source(takeA, { markers: 3 }),
      source(takeB, { name: "C:\\Users\\me\\Videos\\other.mp4" }),
    ],
  });
  assert.equal(view.takes.length, 2);
  const [first, second] = view.takes;
  assert.equal(first!.markers, 3);
  assert.equal(first!.created_at, "2026-12-10T10:00:00Z");
  assert.equal(first!.duration_us, 60_000_000);
  assert.deepEqual(
    first!.shots.map((s) => [s.shot_id, s.state, s.chosen, s.usable]),
    [["s01", "kept", true, true]],
  );
  assert.deepEqual(
    second!.shots.map((s) => [s.shot_id, s.state, s.chosen]),
    [["s01", "proposed", false]],
  );
  assert.equal(second!.name, "other.mp4");
  assert.equal(second!.shots[0]!.title.length > 0, true);
});

test("a link past the end of its take is not usable", () => {
  const view = assembleProjectOverview({
    ...base(),
    plan: clone(examplePlan),
    sources: [source(takeA), source(takeB, { duration_us: 10_000_000 })],
  });
  assert.equal(view.takes[1]!.shots[0]!.usable, false);
});

test("versions group one pass by one origin, newest first, applied only", () => {
  const view = assembleProjectOverview({
    ...base(),
    records: [
      record("t1", "manual", null, "2026-12-10T10:00:00Z", "Trim."),
      record("t2", "claude", "g1", "2026-12-10T10:01:00Z", "Cut pauses.", 2),
      record("t3", "claude", "g1", "2026-12-10T10:02:00Z", "Cut more.", 3),
      record("t4", "magic_wand", "g2", "2026-12-10T10:03:00Z", "Tighten."),
      record("t5", "api_provider", "g3", "2026-12-10T10:04:00Z", "x"),
      record("u1", "manual", null, "2026-12-10T10:05:00Z", "Undo.", 1, "undo"),
    ],
  });
  assert.deepEqual(
    view.versions.map((v) => [v.id, v.origin, v.changes]),
    [
      ["t5", "api", 1],
      ["t4", "magic", 1],
      ["t2", "claude", 5],
      ["t1", "manual", 1],
    ],
  );
  assert.equal(view.versions[2]!.at, "2026-12-10T10:02:00Z");
  assert.equal(view.versions[2]!.summary, "Cut pauses.");
});

test("deliverables gather exports, clips, thumbnails, text and uploads", () => {
  const view = assembleProjectOverview({
    ...base(),
    export_result: { file_name: "trailer.mp4", size_bytes: 500 },
    queue_jobs: [
      {
        id: "j1",
        projectId,
        label: "Trailer",
        profile: "lossless_master",
        loudness: "project",
        withClips: false,
        state: "done",
        phase: null,
        fraction: null,
        fileName: "trailer.mp4",
        folderName: "Videos",
        message: null,
      },
      {
        id: "j2",
        projectId,
        label: "Trailer",
        profile: "lossless_master",
        loudness: "project",
        withClips: false,
        state: "done",
        phase: null,
        fraction: null,
        fileName: "trailer-2.mp4",
        folderName: "Videos",
        message: null,
      },
      {
        id: "j3",
        projectId,
        label: "Trailer",
        profile: "lossless_master",
        loudness: "project",
        withClips: false,
        state: "queued",
        phase: null,
        fraction: null,
        fileName: null,
        folderName: "Videos",
        message: null,
      },
    ],
    shorts: [
      {
        id: "c1",
        title: "Hook",
        fileName: "hook.mp4",
        format: "vertical",
        speed: 1,
        durationUs: 1,
        createdAt: "2026-12-10T10:00:00Z",
        exists: false,
      } as never,
    ],
    thumbnails: [
      { name: "thumbnail.jpg", size_bytes: 9, at: "2026-12-10T09:00:00Z" },
    ],
    publish_kit: { updated_at: "2026-12-10T11:00:00Z" },
    youtube_receipt: {
      video_id: "abcdef12",
      url: "https://www.youtube.com/watch?v=abcdef12",
      title: "Trailer",
      privacy: "private",
      publish_at: null,
      thumbnail_set: false,
      uploaded_at: "2026-12-10T12:00:00Z",
      file_name: "C:\\x\\trailer.mp4",
      size_bytes: 500,
    },
  });
  assert.deepEqual(
    view.deliverables.map((d) => d.kind),
    ["youtube_upload", "publish_text", "short", "thumbnail", "video", "video"],
  );
  assert.deepEqual(
    view.deliverables.filter((d) => d.kind === "video").map((d) => d.name),
    ["trailer.mp4", "trailer-2.mp4"],
  );
  assert.equal(
    view.deliverables.find((d) => d.kind === "short")!.exists,
    false,
  );
  assert.equal(
    view.deliverables.find((d) => d.kind === "youtube_upload")!.url,
    "https://www.youtube.com/watch?v=abcdef12",
  );
});

test("no path reaches the view whatever the inputs hold", () => {
  const view = assembleProjectOverview({
    ...base(),
    name: "D:\\Projects\\Trailer",
    sources: [source(takeA, { name: "/home/me/videos/take.mp4" })],
    records: [
      record(
        "t1",
        "claude",
        "g",
        "2026-12-10T10:00:00Z",
        "Used C:\\Users\\me\\a.mp4 and /home/me/b/c.mp4 and \\\\srv\\share\\x",
      ),
    ],
    export_result: { file_name: "C:\\out\\final.mp4", size_bytes: 1 },
    thumbnails: [{ name: "/tmp/x/thumb.jpg", size_bytes: 1, at: null }],
  });
  const json = JSON.stringify(view);
  assert.doesNotMatch(json, /[A-Za-z]:\\\\/u);
  assert.doesNotMatch(json, /\/home|\/tmp|srv/u);
  assert.equal(view.takes[0]!.name, "take.mp4");
  assert.equal(
    view.deliverables.find((d) => d.kind === "video")!.name,
    "final.mp4",
  );
  assertProjectOverviewView(view);
  assert.equal(overviewFileName("a\\b\\c.mp4"), "c.mp4");
  assert.equal(overviewText("x\u0000y", 10), "x y");
  assert.equal(overviewText("and/or fine", 20), "and/or fine");
});

test("the view validator refuses paths, unknown fields and bad values", () => {
  const view = assembleProjectOverview({
    ...base(),
    sources: [source(takeA)],
  });
  assertProjectOverviewView(view);
  const bad = (change: (v: Record<string, unknown>) => void) => {
    const copy = clone(view) as unknown as Record<string, unknown>;
    change(copy);
    assert.throws(() => assertProjectOverviewView(copy));
  };
  bad((v) => ((v.takes as { name: string }[])[0]!.name = "C:\\x\\y.mp4"));
  bad((v) => ((v as { extra?: number }).extra = 1));
  bad((v) => ((v.takes as { health: string }[])[0]!.health = "gone"));
  bad((v) => (v.project_id = "../x"));
  bad((v) => delete v.versions);
});

test("the request validator takes only a schema version and a project id", () => {
  assertProjectOverviewRequest({
    schema_version: "1.0",
    project_id: projectId,
  });
  for (const value of [
    null,
    {},
    { schema_version: "1.0" },
    { schema_version: "2.0", project_id: projectId },
    { schema_version: "1.0", project_id: "../x" },
    { schema_version: "1.0", project_id: projectId, path: "C:\\x" },
  ])
    assert.throws(() => assertProjectOverviewRequest(value));
});

test("the adapter keeps a section empty when its store fails", async () => {
  const fail = () => Promise.reject(new Error("store down"));
  const overview = new ProjectOverview({
    project: async () => ({
      name: "Trailer",
      sources: [
        { id: takeA, duration_us: 1_000_000, created_at: null },
        { id: takeB, duration_us: 1_000_000, created_at: null },
      ],
    }),
    source: async (id) => {
      if (id === takeB) throw new Error("record gone");
      return { name: "take.mp4", health: "ok" };
    },
    markerCounts: async () => new Map([[takeA, 2]]),
    plan: fail,
    records: async () => [
      record("t1", "manual", null, "2026-12-10T10:00:00Z", "Trim."),
    ],
    lessonsPending: () => {
      throw new Error("x");
    },
    exportResult: () => null,
    queueJobs: () => [],
    shorts: fail,
    thumbnails: fail,
    publishKit: fail,
    youtubeReceipt: fail,
  });
  const view = await overview.view(projectId);
  assert.equal(view.takes[0]!.markers, 2);
  assert.equal(view.takes[1]!.health, "missing");
  assert.equal(view.takes[1]!.name, "Recording 2");
  assert.equal(view.versions.length, 1);
  assert.deepEqual(
    view.tasks.map((t) => t.kind),
    ["source_missing", "export_not_done"],
  );
});

test("a recorded take shows its wall-clock start and end; an import and a failing store show none", async () => {
  const readers = (
    timings: ProjectOverviewReaders["timings"],
  ): ProjectOverviewReaders => ({
    project: async () => ({
      name: "Waiting",
      sources: [
        { id: takeA, duration_us: 3_600_000_000, created_at: null },
        { id: takeB, duration_us: 1_000_000, created_at: null },
      ],
    }),
    source: async () => ({ name: "take.mkv", health: "ok" }),
    markerCounts: async () => new Map(),
    ...(timings ? { timings } : {}),
    plan: async () => null,
    records: async () => [],
    lessonsPending: () => 0,
    exportResult: () => null,
    queueJobs: () => [],
    shorts: async () => [],
    thumbnails: async () => [],
    publishKit: async () => null,
    youtubeReceipt: async () => null,
  });
  const view = await new ProjectOverview(
    readers(
      async () =>
        new Map([
          [
            takeA,
            {
              startedAt: "2026-12-28T08:00:00.000Z",
              endedAt: "2026-12-28T09:00:03.000Z",
            },
          ],
        ]),
    ),
  ).view(projectId);
  assert.equal(view.takes[0]!.started_at, "2026-12-28T08:00:00.000Z");
  assert.equal(view.takes[0]!.ended_at, "2026-12-28T09:00:03.000Z");
  assert.equal(view.takes[1]!.started_at, null);
  assert.doesNotThrow(() => assertProjectOverviewView(view));
  const failed = await new ProjectOverview(
    readers(() => Promise.reject(new Error("down"))),
  ).view(projectId);
  assert.equal(failed.takes[0]!.started_at, null);
  assert.equal(
    (await new ProjectOverview(readers(undefined)).view(projectId)).takes[0]!
      .ended_at,
    null,
  );
});
