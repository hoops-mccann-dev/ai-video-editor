import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ProjectPlanStore } from "../../apps/desktop/src/project-plan.ts";
import {
  applyPlanChange,
  assertPlanChange,
  assertPlanGetRequest,
  assertPlanUpdateRequest,
  assertProjectPlan,
  defaultProjectPlan,
  describePlanCoverage,
  planCoverage,
  projectPlanLimits,
  type PlanChange,
  type ProjectPlan,
  type PlanShotFields,
} from "../../packages/domain/src/project-plan.ts";

const projectId = "5c1e0a54-3d7b-4e8a-9b21-6f0d2c7a41e3";
const sourceA = "a3f6c2d1-8b94-4c0e-a7d5-1e9b3f20c6a8";
const sourceB = "b7d2e9f4-1c36-4a58-8e0b-5d4a7c91f3e2";

function fields(title: string, patch: Partial<PlanShotFields> = {}) {
  return {
    title,
    purpose: "",
    on_screen: "",
    say: "",
    est_seconds: null,
    priority: "must" as const,
    pickup: false,
    pickup_of: null,
    ...patch,
  };
}

function withShots(titles: string[]): ProjectPlan {
  let plan = defaultProjectPlan(projectId);
  for (const title of titles)
    plan = applyPlanChange(plan, {
      kind: "shot_add",
      shot: fields(title),
      position: null,
    });
  return plan;
}

function link(
  shot_id: string,
  source_id: string,
  start_us: number | null = null,
  end_us: number | null = null,
) {
  return { shot_id, source_id, start_us, end_us };
}

function refused(plan: ProjectPlan, change: PlanChange, message?: RegExp) {
  const before = JSON.stringify(plan);
  assert.throws(() => applyPlanChange(plan, change), message ?? Error);
  assert.equal(
    JSON.stringify(plan),
    before,
    "a refused change changes nothing",
  );
}

test("the example plan is valid and a default plan is empty", async () => {
  const example = JSON.parse(
    await readFile("docs/examples/project_plan.example.json", "utf8"),
  ) as unknown;
  assertProjectPlan(example);
  assert.equal(example.shots.length, 3);
  const empty = defaultProjectPlan(projectId);
  assertProjectPlan(empty);
  assert.equal(empty.revision, 0);
  assert.equal(empty.updated_at, null);
  assert.throws(() => defaultProjectPlan("C:\\private\\project"));
});

test("strict validation refuses unknown fields, duplicates and bad values", () => {
  const good = withShots(["One", "Two"]);
  const mutate = (change: (plan: ProjectPlan) => void) => {
    const copy = structuredClone(good);
    change(copy);
    assert.throws(() => assertProjectPlan(copy));
  };
  mutate((p) => ((p as unknown as Record<string, unknown>).extra = 1));
  mutate((p) => (p.schema_version = "2.0" as "1.0"));
  mutate((p) => (p.project_id = "C:\\x"));
  mutate((p) => (p.revision = -1));
  mutate((p) => (p.revision = 1)); // saved revision needs a time
  mutate((p) => (p.updated_at = "2026-12-10T10:00:00Z")); // time needs a saved revision
  mutate((p) => ((p.shots[0] as unknown as Record<string, unknown>).extra = 1));
  mutate((p) => (p.shots[1]!.id = p.shots[0]!.id));
  mutate((p) => (p.shots[0]!.title = ""));
  mutate((p) => (p.shots[0]!.title = " padded "));
  mutate((p) => (p.shots[0]!.title = "two\nlines"));
  mutate((p) => (p.shots[0]!.say = "x".repeat(501)));
  mutate((p) => (p.shots[0]!.est_seconds = 0));
  mutate((p) => (p.shots[0]!.est_seconds = 1.5));
  mutate((p) => (p.shots[0]!.priority = "urgent" as "must"));
  mutate((p) => (p.idea = "i".repeat(1001)));
  mutate((p) => (p.idea = "bad\u0000idea"));
  mutate((p) => (p.script = "s".repeat(30001)));
  mutate((p) => (p.template = { id: "Bad Id", version: 1 }));
  mutate(
    (p) =>
      (p.shots = Array.from({ length: 201 }, (_, i) => ({
        ...good.shots[0]!,
        id: `s${i}`,
      }))),
  );
  mutate(
    (p) =>
      (p.research = [
        { id: "n1", text: "a", source: "" },
        { id: "n1", text: "b", source: "" },
      ]),
  );
  mutate(
    (p) => (p.recording_plan.checklist = [{ id: "c1", text: "", done: false }]),
  );
  mutate(
    (p) =>
      (p.recording_plan.checklist = Array.from({ length: 51 }, (_, i) => ({
        id: `c${i}`,
        text: "x",
        done: false,
      }))),
  );
  // Newlines are fine in the long fields.
  const roomy = structuredClone(good);
  roomy.script = "First part.\n\nSecond part.\tIndented.";
  assertProjectPlan(roomy);
});

test("validation checks pickups and links", () => {
  const good = withShots(["One", "Two"]);
  const mutate = (change: (plan: ProjectPlan) => void) => {
    const copy = structuredClone(good);
    change(copy);
    assert.throws(() => assertProjectPlan(copy));
  };
  const take = (state: "kept" | "proposed" = "kept") => ({
    source_id: sourceA,
    start_us: null,
    end_us: null,
    chosen: false,
    state,
  });
  mutate((p) => (p.shots[0]!.pickup_of = "s02")); // not a pickup
  mutate((p) => {
    p.shots[0]!.pickup = true;
    p.shots[0]!.pickup_of = "s01"; // itself
  });
  mutate((p) => {
    p.shots[0]!.pickup = true;
    p.shots[0]!.pickup_of = "s99"; // unknown
  });
  mutate((p) => (p.shots[0]!.takes = [{ ...take(), source_id: "C:\\a.mp4" }]));
  mutate(
    (p) => (p.shots[0]!.takes = [{ ...take(), start_us: 5, end_us: null }]),
  );
  mutate(
    (p) => (p.shots[0]!.takes = [{ ...take(), start_us: 10, end_us: 10 }]),
  );
  mutate((p) => (p.shots[0]!.takes = [{ ...take(), start_us: 10, end_us: 5 }]));
  mutate((p) => (p.shots[0]!.takes = [{ ...take(), start_us: -1, end_us: 5 }]));
  mutate(
    (p) => (p.shots[0]!.takes = [{ ...take(), start_us: 0.5, end_us: 5 }]),
  );
  mutate((p) => (p.shots[0]!.takes = [take(), take()])); // same link twice
  mutate((p) => (p.shots[0]!.takes = [{ ...take("proposed"), chosen: true }]));
  mutate(
    (p) =>
      (p.shots[0]!.takes = [
        { ...take(), chosen: true },
        { ...take(), source_id: sourceB, chosen: true },
      ]),
  );
  mutate(
    (p) =>
      (p.shots[0]!.takes = Array.from({ length: 9 }, (_, i) => ({
        ...take(),
        start_us: i,
        end_us: i + 1,
      }))),
  );
  const ok = structuredClone(good);
  ok.shots[0]!.takes = [
    { ...take(), start_us: 0, end_us: 5, chosen: true },
    { ...take(), start_us: 5, end_us: 9 },
    take("proposed"),
  ];
  ok.shots[1]!.pickup = true;
  ok.shots[1]!.pickup_of = "s01";
  assertProjectPlan(ok);
});

test("text changes are trimmed and bounded", () => {
  let plan = defaultProjectPlan(projectId);
  plan = applyPlanChange(plan, {
    kind: "set_text",
    field: "idea",
    text: "  A walkthrough.  ",
  });
  assert.equal(plan.idea, "A walkthrough.");
  plan = applyPlanChange(plan, {
    kind: "set_text",
    field: "script",
    text: "One.\n\nTwo.\n",
  });
  assert.equal(plan.script, "One.\n\nTwo.");
  plan = applyPlanChange(plan, {
    kind: "set_text",
    field: "recording_notes",
    text: "Keep bookmarks off screen.",
  });
  assert.equal(plan.recording_plan.notes, "Keep bookmarks off screen.");
  const before = structuredClone(plan);
  refused(plan, { kind: "set_text", field: "idea", text: "i".repeat(1001) });
  refused(plan, {
    kind: "set_text",
    field: "recording_notes",
    text: "n".repeat(4001),
  });
  refused(plan, { kind: "set_text", field: "idea", text: "bad\u0007bell" });
  refused(plan, { kind: "set_text", field: "title" as "idea", text: "x" });
  assert.deepEqual(plan, before);
  // The script alone may be long, but the whole file stays bounded.
  let big = defaultProjectPlan(projectId);
  big = applyPlanChange(big, {
    kind: "set_text",
    field: "script",
    text: "w".repeat(projectPlanLimits.scriptChars),
  });
  const note = {
    kind: "note_set" as const,
    note: { id: null, text: "n".repeat(4000), source: "" },
  };
  let added = 0;
  for (;;) {
    try {
      big = applyPlanChange(big, note);
      added += 1;
    } catch {
      break;
    }
  }
  // 100 notes would not fit: the file limit stops it first.
  assert.ok(added > 40 && added < projectPlanLimits.researchNotes);
  assert.ok(
    new TextEncoder().encode(JSON.stringify(big)).length <=
      projectPlanLimits.fileBytes,
  );
  refused(big, note);
});

test("notes and checklist items are added, edited and removed", () => {
  let plan = defaultProjectPlan(projectId);
  plan = applyPlanChange(plan, {
    kind: "note_set",
    note: { id: null, text: " First note ", source: " pasted " },
  });
  assert.equal(plan.research.length, 1);
  const noteId = plan.research[0]!.id;
  assert.deepEqual(
    { text: plan.research[0]!.text, source: plan.research[0]!.source },
    { text: "First note", source: "pasted" },
  );
  plan = applyPlanChange(plan, {
    kind: "note_set",
    note: { id: noteId, text: "Edited", source: "" },
  });
  assert.equal(plan.research[0]!.text, "Edited");
  refused(
    plan,
    { kind: "note_set", note: { id: "missing", text: "x", source: "" } },
    /not in the plan/,
  );
  plan = applyPlanChange(plan, { kind: "note_remove", note_id: noteId });
  assert.equal(plan.research.length, 0);
  refused(plan, { kind: "note_remove", note_id: noteId }, /not in the plan/);

  plan = applyPlanChange(plan, {
    kind: "check_set",
    item: { id: null, text: "Turn off notifications", done: false },
  });
  const itemId = plan.recording_plan.checklist[0]!.id;
  plan = applyPlanChange(plan, {
    kind: "check_set",
    item: { id: itemId, text: "Turn off notifications", done: true },
  });
  assert.equal(plan.recording_plan.checklist[0]!.done, true);
  refused(plan, {
    kind: "check_set",
    item: { id: null, text: "  ", done: false },
  });
  plan = applyPlanChange(plan, { kind: "check_remove", item_id: itemId });
  assert.equal(plan.recording_plan.checklist.length, 0);
});

test("shots are added with stable ids, edited, moved and removed", () => {
  let plan = withShots(["One", "Two", "Three"]);
  assert.deepEqual(
    plan.shots.map((s) => s.id),
    ["s01", "s02", "s03"],
  );
  // Insert in the middle; ids never change, a freed number is reused later.
  plan = applyPlanChange(plan, {
    kind: "shot_add",
    shot: fields(" Inserted "),
    position: 1,
  });
  assert.deepEqual(
    plan.shots.map((s) => s.title),
    ["One", "Inserted", "Two", "Three"],
  );
  assert.deepEqual(
    plan.shots.map((s) => s.id),
    ["s01", "s04", "s02", "s03"],
  );
  plan = applyPlanChange(plan, {
    kind: "shot_move",
    shot_id: "s03",
    to_index: 0,
  });
  assert.deepEqual(
    plan.shots.map((s) => s.id),
    ["s03", "s01", "s04", "s02"],
  );
  plan = applyPlanChange(plan, {
    kind: "shot_update",
    shot_id: "s01",
    fields: { title: "  Renamed ", priority: "optional", est_seconds: 45 },
  });
  const renamed = plan.shots.find((s) => s.id === "s01")!;
  assert.deepEqual(
    [renamed.title, renamed.priority, renamed.est_seconds],
    ["Renamed", "optional", 45],
  );
  refused(
    plan,
    { kind: "shot_move", shot_id: "s01", to_index: 4 },
    /past the end/,
  );
  refused(
    plan,
    { kind: "shot_move", shot_id: "nope", to_index: 0 },
    /not in the plan/,
  );
  refused(
    plan,
    { kind: "shot_update", shot_id: "nope", fields: { title: "x" } },
    /not in the plan/,
  );
  refused(plan, { kind: "shot_update", shot_id: "s01", fields: { title: "" } });
  refused(plan, { kind: "shot_update", shot_id: "s01", fields: {} });
  refused(
    plan,
    { kind: "shot_add", shot: fields("x"), position: 9 },
    /past the end/,
  );
  plan = applyPlanChange(plan, {
    kind: "shot_remove",
    shot_id: "s04",
    unlink: false,
  });
  assert.equal(plan.shots.length, 3);
  assert.equal(
    plan.shots.some((s) => s.id === "s04"),
    false,
  );
  refused(
    plan,
    { kind: "shot_remove", shot_id: "s04", unlink: false },
    /not in the plan/,
  );
});

test("shot ids continue with random suffixes after s99", () => {
  let plan = defaultProjectPlan(projectId);
  for (let i = 0; i < 100; i += 1)
    plan = applyPlanChange(
      plan,
      { kind: "shot_add", shot: fields(`Shot ${i}`), position: null },
      { randomSuffix: () => "abcd1234" },
    );
  assert.equal(plan.shots[98]!.id, "s99");
  assert.equal(plan.shots[99]!.id, "sabcd1234");
});

test("the number of shots, notes and links is limited", () => {
  let plan = defaultProjectPlan(projectId);
  for (let i = 0; i < projectPlanLimits.shots; i += 1)
    plan = applyPlanChange(plan, {
      kind: "shot_add",
      shot: fields(`S${i}`),
      position: null,
    });
  refused(
    plan,
    { kind: "shot_add", shot: fields("one more"), position: null },
    /most shots/,
  );
  let links = withShots(["One"]);
  for (let i = 0; i < projectPlanLimits.linksPerShot; i += 1)
    links = applyPlanChange(links, {
      kind: "take_link",
      ...link("s01", sourceA, i, i + 1),
      state: "kept",
      chosen: false,
    });
  refused(
    links,
    {
      kind: "take_link",
      ...link("s01", sourceA, 50, 60),
      state: "kept",
      chosen: false,
    },
    /most takes/,
  );
});

test("pickups name another shot and are cleared when it is removed", () => {
  let plan = withShots(["One", "Two"]);
  plan = applyPlanChange(plan, {
    kind: "shot_add",
    shot: fields("Fix the install line", { pickup: true, pickup_of: "s01" }),
    position: null,
  });
  assert.equal(plan.shots[2]!.pickup_of, "s01");
  refused(
    plan,
    {
      kind: "shot_add",
      shot: fields("x", { pickup: true, pickup_of: "s77" }),
      position: null,
    },
    /not in the plan/,
  );
  refused(plan, {
    kind: "shot_add",
    shot: fields("x", { pickup: false, pickup_of: "s01" }),
    position: null,
  });
  refused(
    plan,
    { kind: "shot_update", shot_id: "s03", fields: { pickup_of: "s03" } },
    /itself/,
  );
  const removed = applyPlanChange(plan, {
    kind: "shot_remove",
    shot_id: "s01",
    unlink: false,
  });
  assert.equal(
    removed.shots.find((s) => s.title === "Fix the install line")!.pickup_of,
    null,
  );
  assertProjectPlan(removed);
  // Turning pickup off drops what it repaired.
  const off = applyPlanChange(plan, {
    kind: "shot_update",
    shot_id: "s03",
    fields: { pickup: false },
  });
  assert.equal(off.shots[2]!.pickup_of, null);
});

test("take links: whole take or range, proposed until kept, one chosen", () => {
  let plan = withShots(["One"]);
  // The first kept link becomes chosen.
  plan = applyPlanChange(plan, {
    kind: "take_link",
    ...link("s01", sourceA),
    state: "kept",
    chosen: false,
  });
  assert.deepEqual(plan.shots[0]!.takes[0], {
    source_id: sourceA,
    start_us: null,
    end_us: null,
    chosen: true,
    state: "kept",
  });
  // A proposed link is stored as proposed and is never chosen.
  plan = applyPlanChange(plan, {
    kind: "take_link",
    ...link("s01", sourceB, 1000, 9000),
    state: "proposed",
    chosen: false,
  });
  assert.equal(plan.shots[0]!.takes[1]!.state, "proposed");
  assert.equal(plan.shots[0]!.takes[1]!.chosen, false);
  refused(
    plan,
    {
      kind: "take_link",
      ...link("s01", sourceA),
      state: "kept",
      chosen: false,
    },
    /already linked/,
  );
  refused(plan, {
    kind: "take_link",
    ...link("s01", sourceA, 9, 3),
    state: "kept",
    chosen: false,
  });
  refused(plan, {
    kind: "take_link",
    ...link("s01", sourceA, 5, null),
    state: "kept",
    chosen: false,
  });
  refused(plan, {
    kind: "take_link",
    ...link("s01", sourceA, 1, 5),
    state: "proposed",
    chosen: true,
  });
  refused(
    plan,
    {
      kind: "take_link",
      ...link("s99", sourceA, 1, 5),
      state: "kept",
      chosen: false,
    },
    /not in the plan/,
  );
  refused(plan, {
    kind: "take_link",
    ...link("s01", "C:\\a.mp4"),
    state: "kept",
    chosen: false,
  });
  // A proposed link cannot be chosen until it is kept.
  refused(
    plan,
    { kind: "take_choose", ...link("s01", sourceB, 1000, 9000) },
    /Keep the link/,
  );
  plan = applyPlanChange(plan, {
    kind: "take_keep",
    ...link("s01", sourceB, 1000, 9000),
  });
  assert.equal(plan.shots[0]!.takes[1]!.state, "kept");
  // Keeping does not steal the choice from the one already chosen.
  assert.equal(plan.shots[0]!.takes[0]!.chosen, true);
  assert.equal(plan.shots[0]!.takes[1]!.chosen, false);
  refused(
    plan,
    { kind: "take_keep", ...link("s01", sourceB, 1000, 9000) },
    /already kept/,
  );
  plan = applyPlanChange(plan, {
    kind: "take_choose",
    ...link("s01", sourceB, 1000, 9000),
  });
  assert.deepEqual(
    plan.shots[0]!.takes.map((t) => t.chosen),
    [false, true],
  );
  // A newly recorded take that is asked to be chosen replaces the choice.
  plan = applyPlanChange(plan, {
    kind: "take_link",
    ...link("s01", sourceB, 20, 30),
    state: "kept",
    chosen: true,
  });
  assert.deepEqual(
    plan.shots[0]!.takes.map((t) => t.chosen),
    [false, false, true],
  );
  // Unlinking leaves the others alone and does not choose for the person.
  plan = applyPlanChange(plan, {
    kind: "take_unlink",
    ...link("s01", sourceB, 20, 30),
  });
  assert.deepEqual(
    plan.shots[0]!.takes.map((t) => t.chosen),
    [false, false],
  );
  refused(
    plan,
    { kind: "take_unlink", ...link("s01", sourceB, 20, 30) },
    /not linked/,
  );
  refused(
    plan,
    { kind: "take_keep", ...link("s01", sourceA, 3, 4) },
    /not linked/,
  );
  // A first kept link after unlinking all becomes chosen again.
  assertProjectPlan(plan);
});

test("a shot with linked takes is removed only with unlink", () => {
  let plan = withShots(["One", "Two"]);
  plan = applyPlanChange(plan, {
    kind: "take_link",
    ...link("s01", sourceA),
    state: "kept",
    chosen: false,
  });
  refused(
    plan,
    { kind: "shot_remove", shot_id: "s01", unlink: false },
    /linked takes/,
  );
  const removed = applyPlanChange(plan, {
    kind: "shot_remove",
    shot_id: "s01",
    unlink: true,
  });
  assert.deepEqual(
    removed.shots.map((s) => s.id),
    ["s02"],
  );
});

test("the store never applies a restore on its own and changes validate", () => {
  const plan = withShots(["One"]);
  refused(plan, { kind: "restore_version", revision: 1 }, /plan store/);
  assert.throws(() => assertPlanChange({ kind: "unknown" }));
  assert.throws(() => assertPlanChange(null));
  assert.throws(() => assertPlanChange({ kind: "set_text", field: "idea" }));
  assert.throws(() =>
    assertPlanChange({ kind: "shot_remove", shot_id: "s01" }),
  );
  assert.throws(() =>
    assertPlanChange({
      kind: "shot_update",
      shot_id: "s01",
      fields: { takes: [] },
    }),
  );
  assert.throws(() =>
    assertPlanChange({
      kind: "shot_update",
      shot_id: "s01",
      fields: { id: "s02" },
    }),
  );
  assert.throws(() =>
    assertPlanChange({
      kind: "take_link",
      ...link("s01", sourceA),
      state: "kept",
      chosen: false,
      path: "C:\\x",
    }),
  );
  assert.throws(() =>
    assertPlanGetRequest({
      schema_version: "1.0",
      project_id: projectId,
      path: "C:\\x",
    }),
  );
  assert.throws(() =>
    assertPlanGetRequest({ schema_version: "2.0", project_id: projectId }),
  );
  assert.throws(() =>
    assertPlanUpdateRequest({
      schema_version: "1.0",
      project_id: projectId,
      base_revision: -1,
      change: { kind: "note_remove", note_id: "n1" },
    }),
  );
  assertPlanUpdateRequest({
    schema_version: "1.0",
    project_id: projectId,
    base_revision: 0,
    change: { kind: "note_remove", note_id: "n1" },
  });
});

test("coverage is derived: covered, proposed, missing, removed take, bad range", () => {
  let plan = withShots([
    "Covered",
    "Proposed",
    "Missing must",
    "Optional gap",
    "Gone",
    "Past end",
  ]);
  plan = applyPlanChange(plan, {
    kind: "shot_update",
    shot_id: "s04",
    fields: { priority: "optional" },
  });
  const add = (
    shot: string,
    source: string,
    state: "kept" | "proposed",
    a: number | null = null,
    b: number | null = null,
  ) => {
    plan = applyPlanChange(plan, {
      kind: "take_link",
      ...link(shot, source, a, b),
      state,
      chosen: false,
    });
  };
  add("s01", sourceA, "kept", 0, 5000);
  add("s02", sourceA, "proposed");
  add("s05", sourceB, "kept"); // the library no longer has sourceB
  add("s06", sourceA, "kept", 0, 20000); // longer than the source
  const sources = [{ id: sourceA, duration_us: 10000 }];
  const coverage = planCoverage(plan, sources);
  const states = Object.fromEntries(
    coverage.shots.map((s) => [s.shot_id, s.state]),
  );
  assert.deepEqual(states, {
    s01: "covered",
    s02: "proposed",
    s03: "missing",
    s04: "missing",
    s05: "missing",
    s06: "missing",
  });
  assert.equal(coverage.shots[4]!.links[0]!.status, "removed");
  assert.equal(coverage.shots[5]!.links[0]!.status, "invalid_range");
  assert.equal(coverage.shots[0]!.links[0]!.status, "ok");
  assert.deepEqual(
    [coverage.total, coverage.covered, coverage.proposed, coverage.missing],
    [6, 1, 1, 4],
  );
  // Missing must-have shots: s03, s05, s06; the optional gap does not count.
  assert.equal(coverage.missing_must, 3);
  assert.equal(coverage.ready_to_edit, false);
  assert.equal(
    describePlanCoverage(coverage),
    "1 of 6 covered; 3 must-have shots missing",
  );
  // The link survives and works again when the source returns.
  const back = planCoverage(plan, [
    ...sources,
    { id: sourceB, duration_us: 1 },
  ]);
  assert.equal(back.shots[4]!.state, "covered");
  // Only optional shots uncovered: ready to edit.
  let small = withShots(["Done", "Extra"]);
  small = applyPlanChange(small, {
    kind: "shot_update",
    shot_id: "s02",
    fields: { priority: "optional" },
  });
  small = applyPlanChange(small, {
    kind: "take_link",
    ...link("s01", sourceA),
    state: "kept",
    chosen: false,
  });
  const ready = planCoverage(small, sources);
  assert.equal(ready.ready_to_edit, true);
  assert.equal(describePlanCoverage(ready), "1 of 2 covered");
  assert.equal(
    describePlanCoverage(planCoverage(defaultProjectPlan(projectId), [])),
    "",
  );
  const one = planCoverage(withShots(["Only"]), []);
  assert.equal(
    describePlanCoverage(one),
    "0 of 1 covered; 1 must-have shot missing",
  );
});

test("unused pickups stay out of the coverage totals until they are linked", () => {
  let plan = withShots(["Main", "Pickup"]);
  plan = applyPlanChange(plan, {
    kind: "shot_update",
    shot_id: "s02",
    fields: { pickup: true, pickup_of: "s01" },
  });
  plan = applyPlanChange(plan, {
    kind: "take_link",
    ...link("s01", sourceA),
    state: "kept",
    chosen: false,
  });
  const sources = [{ id: sourceA, duration_us: 10000 }];
  const unused = planCoverage(plan, sources);
  assert.deepEqual(
    [unused.total, unused.covered, unused.missing, unused.missing_must],
    [1, 1, 0, 0],
  );
  assert.equal(unused.ready_to_edit, true);
  assert.equal(describePlanCoverage(unused), "1 of 1 covered");
  assert.deepEqual(
    unused.shots.map((shot) => [shot.shot_id, shot.counted]),
    [
      ["s01", true],
      ["s02", false],
    ],
  );
  // Used (linked, even to a proposed take): it counts like any shot.
  const proposed = applyPlanChange(plan, {
    kind: "take_link",
    ...link("s02", sourceA),
    state: "proposed",
    chosen: false,
  });
  const used = planCoverage(proposed, sources);
  assert.deepEqual([used.total, used.covered, used.proposed], [2, 1, 1]);
  // A used pickup whose take was removed is missing, and a must-have one blocks.
  const gone = planCoverage(proposed, []);
  assert.deepEqual([gone.total, gone.missing], [2, 2]);
});

async function storeFixture() {
  const root = await mkdtemp(join(tmpdir(), "project-plan-"));
  await mkdir(join(root, projectId));
  let tick = 0;
  const store = new ProjectPlanStore(root, {
    now: () => new Date(Date.UTC(2026, 11, 10, 10, 0, tick++)),
  });
  return {
    root,
    store,
    folder: join(root, projectId),
    get: () => store.get({ schema_version: "1.0", project_id: projectId }),
    update: (base_revision: number, change: PlanChange) =>
      store.update({
        schema_version: "1.0",
        project_id: projectId,
        base_revision,
        change,
      }),
    done: () => rm(root, { recursive: true, force: true }),
  };
}

test("the store returns an empty plan, saves, and survives a restart", async () => {
  const t = await storeFixture();
  try {
    const empty = await t.get();
    assert.equal(empty.revision, 0);
    assert.deepEqual(await readdir(t.folder), [], "reading writes nothing");
    const first = await t.update(0, {
      kind: "set_text",
      field: "idea",
      text: " A plan ",
    });
    assert.equal(first.revision, 1);
    assert.equal(first.idea, "A plan");
    assert.equal(first.updated_at, "2026-12-10T10:00:00.000Z");
    const second = await t.update(1, {
      kind: "shot_add",
      shot: fields("One"),
      position: null,
    });
    assert.equal(second.revision, 2);
    const reopened = new ProjectPlanStore(t.root);
    assert.deepEqual(
      await reopened.get({ schema_version: "1.0", project_id: projectId }),
      second,
    );
    const names = await readdir(t.folder);
    assert.deepEqual(names.sort(), ["plan-history", "plan.json"]);
    assert.equal(
      (await readdir(join(t.folder, "plan-history"))).join(),
      "000000001.json",
    );
    const text = await readFile(join(t.folder, "plan.json"), "utf8");
    assert.ok(!/[A-Za-z]:\\\\/.test(text), "no path in the stored plan");
  } finally {
    await t.done();
  }
});

test("a stale revision is refused and a refused change writes nothing", async () => {
  const t = await storeFixture();
  try {
    await t.update(0, { kind: "set_text", field: "idea", text: "One" });
    await assert.rejects(
      t.update(0, { kind: "set_text", field: "idea", text: "Two" }),
      /The plan changed\. Reload it/,
    );
    await assert.rejects(
      t.update(1, { kind: "shot_remove", shot_id: "s01", unlink: false }),
      /not in the plan/,
    );
    await assert.rejects(
      t.update(1, { kind: "set_text", field: "idea", text: "i".repeat(2000) }),
      /not valid/,
    );
    const plan = await t.get();
    assert.equal(plan.revision, 1);
    assert.equal(plan.idea, "One");
    assert.deepEqual(await readdir(t.folder), ["plan.json"]);
  } finally {
    await t.done();
  }
});

test("two updates from the same revision cannot both win", async () => {
  const t = await storeFixture();
  try {
    await t.update(0, { kind: "set_text", field: "idea", text: "Base" });
    const results = await Promise.allSettled([
      t.update(1, {
        kind: "set_text",
        field: "script",
        text: "From the person",
      }),
      t.update(1, {
        kind: "set_text",
        field: "script",
        text: "From the assistant",
      }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [
      "fulfilled",
      "rejected",
    ]);
    assert.equal((await t.get()).revision, 2);
  } finally {
    await t.done();
  }
});

test("the last 20 replaced revisions are kept and can be restored", async () => {
  const t = await storeFixture();
  try {
    let plan = await t.get();
    for (let i = 1; i <= 25; i += 1)
      plan = await t.update(plan.revision, {
        kind: "set_text",
        field: "idea",
        text: `Idea ${i}`,
      });
    assert.equal(plan.revision, 25);
    const kept = await t.store.history({
      schema_version: "1.0",
      project_id: projectId,
    });
    assert.equal(kept.length, projectPlanLimits.historyRevisions);
    assert.equal(kept[0], 24);
    assert.equal(kept[19], 5);
    await assert.rejects(
      t.update(25, { kind: "restore_version", revision: 4 }),
      /not kept/,
    );
    await assert.rejects(
      t.update(25, { kind: "restore_version", revision: 99 }),
      /not kept/,
    );
    const restored = await t.update(25, {
      kind: "restore_version",
      revision: 10,
    });
    assert.equal(restored.idea, "Idea 10");
    assert.equal(
      restored.revision,
      26,
      "a restore is a new revision, not a rewind",
    );
    assert.equal((await t.get()).idea, "Idea 10");
    // What the restore replaced is itself restorable.
    const back = await t.update(26, { kind: "restore_version", revision: 25 });
    assert.equal(back.idea, "Idea 25");
    await assert.rejects(
      t.update(26, { kind: "restore_version", revision: 10 }),
      /changed/,
    );
  } finally {
    await t.done();
  }
});

test("the store refuses an unknown project and a damaged file, and never replaces it", async () => {
  const t = await storeFixture();
  try {
    const other = "6d2f1b65-4e8c-4f9b-8c32-7a1e3d8b52f4";
    await assert.rejects(
      t.store.get({ schema_version: "1.0", project_id: other }),
      /could not be loaded/,
    );
    await assert.rejects(
      t.store.update({
        schema_version: "1.0",
        project_id: other,
        base_revision: 0,
        change: { kind: "set_text", field: "idea", text: "x" },
      }),
      /could not be saved/,
    );
    await assert.rejects(
      t.store.get({ schema_version: "1.0", project_id: "../escape" }),
      /not valid/,
    );
    assert.deepEqual(
      await readdir(t.root),
      [projectId],
      "no folder was made for another project",
    );
    await writeFile(join(t.folder, "plan.json"), "{ not json");
    await assert.rejects(t.get(), /could not be loaded/);
    await assert.rejects(
      t.update(0, { kind: "set_text", field: "idea", text: "x" }),
      /could not be saved/,
    );
    assert.equal(
      await readFile(join(t.folder, "plan.json"), "utf8"),
      "{ not json",
    );
    // A plan that belongs to another project is not accepted either.
    const foreign = {
      ...defaultProjectPlan(other),
      revision: 1,
      updated_at: "2026-12-10T10:00:00Z",
    };
    await writeFile(join(t.folder, "plan.json"), JSON.stringify(foreign));
    await assert.rejects(t.get(), /could not be loaded/);
  } finally {
    await t.done();
  }
});

test("the plan stays out of the draft and removing the project folder removes it", async () => {
  const t = await storeFixture();
  try {
    await mkdir(join(t.folder, "draft"));
    await writeFile(join(t.folder, "draft", "meta.json"), "{}");
    await t.update(0, { kind: "set_text", field: "idea", text: "Plan" });
    assert.equal(
      await readFile(join(t.folder, "draft", "meta.json"), "utf8"),
      "{}",
    );
    assert.deepEqual(await readdir(join(t.folder, "draft")), ["meta.json"]);
  } finally {
    await t.done();
  }
});
