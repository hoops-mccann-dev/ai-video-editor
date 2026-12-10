import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { planShotsFor } from "../../apps/desktop/src/plan-recording.ts";
import { ProjectPlanStore } from "../../apps/desktop/src/project-plan.ts";
import { DesktopRecorder } from "../../apps/desktop/src/recording.ts";
import {
  assertPlanLinkSuggestions,
  suggestMarkerLinks,
  type ProjectPlan,
} from "../../packages/domain/src/project-plan.ts";
import {
  assertRecordingStartRequest,
  recordingIssues,
} from "../../packages/domain/src/recording-view.ts";
import { noHardwareEncoders } from "../../packages/recorder/src/encoders.ts";
import { killProcessTree } from "../../packages/recorder/src/process-tree.ts";
import { MediaLibrary } from "../../packages/media-engine/src/library.ts";

const second = 1_000_000;
const sourceA = "3f0c1d2e-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const sourceB = "4a1c2d3e-6b7c-4d8e-9fa0-1b2c3d4e5f60";
const env = { AI_VIDEO_EDITOR_TEST_CAPTURE: "1" };

interface Fixture {
  root: string;
  projectId: string;
  store: ProjectPlanStore;
  shotId: string;
  library: MediaLibrary;
}

async function fixture(): Promise<Fixture> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "plan-rec-")));
  const projectId = randomUUID();
  await mkdir(join(root, "project-store", projectId), { recursive: true });
  const store = new ProjectPlanStore(join(root, "project-store"));
  const plan = await store.update({
    schema_version: "1.0",
    project_id: projectId,
    base_revision: 0,
    change: {
      kind: "shot_add",
      position: null,
      shot: {
        title: "The intro",
        purpose: "",
        on_screen: "",
        say: "",
        est_seconds: null,
        priority: "must",
        pickup: false,
        pickup_of: null,
      },
    },
  });
  return {
    root,
    projectId,
    store,
    shotId: plan.shots[0]!.id,
    library: new MediaLibrary(join(root, "library")),
  };
}

function recorder(
  f: Fixture,
  planShots?: ReturnType<typeof planShotsFor>,
): DesktopRecorder {
  return new DesktopRecorder({
    root: join(f.root, "recordings"),
    freeBytes: async () => 1e12,
    platform: "linux",
    env,
    importFile: (file, adopt) =>
      f.library.importFile(file, undefined, adopt ? { adopt } : {}),
    displays: () => [],
    encoders: async () => noHardwareEncoders,
    ...(planShots ? { planShots } : {}),
  });
}

async function startRequest(service: DesktopRecorder, shot?: string) {
  const devices = await service.devices();
  return {
    schema_version: "1.0" as const,
    display_id: devices.displays[0]!.id,
    microphone_id: null,
    ...(shot === undefined ? {} : { plan_shot_id: shot }),
  };
}

const planOf = (f: Fixture) =>
  f.store.get({ schema_version: "1.0", project_id: f.projectId });

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("the start request accepts one plan shot id and nothing odd", () => {
  const base = {
    schema_version: "1.0",
    display_id: "display-1",
    microphone_id: null,
  };
  assertRecordingStartRequest(base);
  assertRecordingStartRequest({ ...base, plan_shot_id: "s01" });
  for (const bad of ["", "../s01", "s 01", "x".repeat(65), 7, null])
    assert.throws(() =>
      assertRecordingStartRequest({ ...base, plan_shot_id: bad }),
    );
});

test(
  "recording for a shot: a bad shot is refused, Stop links a kept whole take, a retake keeps the chosen one",
  { timeout: 120_000 },
  async () => {
    const f = await fixture();
    try {
      const service = recorder(
        f,
        planShotsFor(f.store, () => f.projectId),
      );
      // No such shot, or no plan support at all: refused before anything records.
      await assert.rejects(service.start(await startRequest(service, "s77")), {
        message: recordingIssues.planShot,
      });
      const bare = recorder(f);
      await assert.rejects(bare.start(await startRequest(bare, f.shotId)), {
        message: recordingIssues.planShot,
      });
      assert.deepEqual(
        await readdir(join(f.root, "recordings")).catch(() => []),
        [],
      );
      assert.equal((await planOf(f)).shots[0]!.takes.length, 0);

      // Without a shot nothing is linked.
      await service.cancel();
      await service.start(await startRequest(service));
      await wait(800);
      assert.equal((await service.stop()).status, "finished");
      assert.equal((await planOf(f)).shots[0]!.takes.length, 0);
      await service.cancel();

      // With a valid shot: whole take, kept, chosen.
      await service.start(await startRequest(service, f.shotId));
      await wait(800);
      const first = await service.stop();
      assert.equal(first.status, "finished");
      assert.equal(first.message, null);
      assert.deepEqual((await planOf(f)).shots[0]!.takes, [
        {
          source_id: first.media!.id,
          start_us: null,
          end_us: null,
          chosen: true,
          state: "kept",
        },
      ]);
      await service.cancel();

      // A retake adds a kept link and leaves the chosen one where it was.
      await service.start(await startRequest(service, f.shotId));
      await wait(800);
      const retake = await service.stop();
      const takes = (await planOf(f)).shots[0]!.takes;
      assert.equal(takes.length, 2);
      assert.equal(takes[0]!.source_id, first.media!.id);
      assert.equal(takes[0]!.chosen, true);
      assert.equal(takes[1]!.source_id, retake.media!.id);
      assert.equal(takes[1]!.chosen, false);
      assert.equal(takes[1]!.state, "kept");
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  },
);

test(
  "a plan that cannot be written never loses the recording",
  { timeout: 120_000 },
  async () => {
    const f = await fixture();
    try {
      const real = planShotsFor(f.store, () => f.projectId);
      const service = recorder(f, {
        resolve: real.resolve,
        link: async () => {
          throw new Error("disk full");
        },
      });
      await service.start(await startRequest(service, f.shotId));
      await wait(800);
      const view = await service.stop();
      assert.equal(view.status, "finished");
      assert.equal(view.message, recordingIssues.planLink);
      assert.ok(view.media && view.media.durationUs > 0);
      assert.equal(
        (await f.library.list()).some((item) => item.id === view.media!.id),
        true,
      );
      assert.equal((await planOf(f)).shots[0]!.takes.length, 0);
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  },
);

test(
  "a recovered interrupted take is linked to the shot it was recorded for",
  { timeout: 120_000 },
  async () => {
    const f = await fixture();
    try {
      const crashed = recorder(
        f,
        planShotsFor(f.store, () => f.projectId),
      );
      await crashed.start(await startRequest(crashed, f.shotId));
      await wait(800);
      await crashed.pause();
      await crashed.resume();
      await wait(1200);
      // The "crash": the capture dies and the app never reaches Stop.
      const running = (
        (crashed as unknown as { session: unknown }).session as {
          current: { child: ChildProcess; done: Promise<void> };
        }
      ).current;
      killProcessTree(running.child);
      await running.done;

      // A restarted app has no active project; the take's own record is used.
      const restarted = recorder(
        f,
        planShotsFor(f.store, () => null),
      );
      const { takes } = await restarted.interrupted();
      assert.equal(takes.length, 1);
      const recovered = await restarted.recover(takes[0]!.id);
      assert.equal(recovered.status, "finished");
      assert.equal(recovered.message, null);
      assert.deepEqual((await planOf(f)).shots[0]!.takes, [
        {
          source_id: recovered.media!.id,
          start_us: null,
          end_us: null,
          chosen: true,
          state: "kept",
        },
      ]);
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  },
);

function planWith(
  shots: {
    id: string;
    title: string;
    takes?: ProjectPlan["shots"][number]["takes"];
  }[],
): ProjectPlan {
  return {
    schema_version: "1.0",
    project_id: randomUUID(),
    revision: 1,
    updated_at: null,
    template: null,
    idea: "",
    research: [],
    script: "",
    recording_plan: { notes: "", checklist: [] },
    shots: shots.map((shot) => ({
      id: shot.id,
      title: shot.title,
      purpose: "",
      on_screen: "",
      say: "",
      est_seconds: null,
      priority: "must",
      pickup: false,
      pickup_of: null,
      takes: shot.takes ?? [],
    })),
  };
}

test("a marker note naming a shot id or title is suggested, never linked", () => {
  const plan = planWith([
    { id: "s01", title: "The intro" },
    { id: "s02", title: "Show the settings" },
  ]);
  const before = JSON.stringify(plan);
  const suggestions = suggestMarkerLinks(plan, [
    {
      source_id: sourceA,
      duration_us: 60 * second,
      markers: [
        { time_us: 30 * second, note: "  show   the SETTINGS " },
        { time_us: 5 * second, note: "s01" },
        { time_us: 12 * second, note: "a mistake" },
        { time_us: 20 * second, note: null },
        { time_us: 40 * second, note: "the intro" },
      ],
    },
  ]);
  assert.equal(JSON.stringify(plan), before);
  // Time order; each range runs to the next marker of any kind, or the end.
  assert.deepEqual(suggestions, [
    {
      shot_id: "s01",
      source_id: sourceA,
      start_us: 5 * second,
      end_us: 12 * second,
    },
    {
      shot_id: "s02",
      source_id: sourceA,
      start_us: 30 * second,
      end_us: 40 * second,
    },
    {
      shot_id: "s01",
      source_id: sourceA,
      start_us: 40 * second,
      end_us: 60 * second,
    },
  ]);
  assertPlanLinkSuggestions({ suggestions });
});

test("marker suggestions skip existing links, empty notes and markers past the end", () => {
  const plan = planWith([
    {
      id: "s01",
      title: "Intro",
      takes: [
        {
          source_id: sourceA,
          start_us: 5 * second,
          end_us: 20 * second,
          chosen: true,
          state: "kept",
        },
      ],
    },
    { id: "s02", title: "Outro" },
  ]);
  assert.deepEqual(
    suggestMarkerLinks(plan, [
      {
        source_id: sourceA,
        duration_us: 30 * second,
        markers: [
          { time_us: 5 * second, note: "s01" },
          { time_us: 20 * second, note: "outro" },
          { time_us: 30 * second, note: "outro" },
          { time_us: 31 * second, note: "s02" },
          { time_us: 5 * second, note: "   " },
        ],
      },
      { source_id: sourceB, duration_us: second, markers: [] },
    ]),
    // s01 over 5..20 of the first take is linked already; only s02 is offered.
    [
      {
        shot_id: "s02",
        source_id: sourceA,
        start_us: 20 * second,
        end_us: 30 * second,
      },
    ],
  );
  // The same title on another take is a new suggestion; two markers at one
  // time give one range.
  assert.deepEqual(
    suggestMarkerLinks(plan, [
      {
        source_id: sourceB,
        duration_us: 10 * second,
        markers: [
          { time_us: second, note: "Intro" },
          { time_us: second, note: "x" },
        ],
      },
    ]),
    [
      {
        shot_id: "s01",
        source_id: sourceB,
        start_us: second,
        end_us: 10 * second,
      },
    ],
  );
  assert.deepEqual(
    suggestMarkerLinks(planWith([]), [
      {
        source_id: sourceA,
        duration_us: second,
        markers: [{ time_us: 0, note: "s01" }],
      },
    ]),
    [],
  );
});
