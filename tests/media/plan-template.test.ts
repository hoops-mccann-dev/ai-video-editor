import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ProjectPlanStore } from "../../apps/desktop/src/project-plan.ts";
import {
  applyPlanChange,
  assertPlanTemplate,
  assertProjectPlan,
  defaultProjectPlan,
  loadPlanTemplate,
  planCoverage,
  type PlanTemplate,
  type ProjectPlan,
} from "../../packages/domain/src/project-plan.ts";

const projectId = "5c1e0a54-3d7b-4e8a-9b21-6f0d2c7a41e3";
const templateDirectory = join(
  import.meta.dirname,
  "../../apps/desktop/resources/plan-templates",
);
const templateText = await readFile(
  join(templateDirectory, "zero-to-hero.json"),
  "utf8",
);
const template = JSON.parse(templateText) as PlanTemplate;

test("the shipped template is valid and matches the spec counts", () => {
  assertPlanTemplate(template);
  assert.equal(template.template.id, "zero-to-hero");
  const main = template.shots.filter((shot) => !shot.pickup);
  const pickups = template.shots.filter((shot) => shot.pickup);
  assert.equal(main.length, 28);
  assert.equal(pickups.length, 7);
  assert.equal(main.filter((shot) => shot.priority === "must").length, 22);
  assert.equal(main.filter((shot) => shot.priority === "optional").length, 6);
  assert.equal(new Set(template.shots.map((shot) => shot.id)).size, 35);
  for (const shot of pickups) assert.ok(shot.pickup_of);
  // About ten minutes of must-have footage, about thirteen in all.
  const seconds = (list: typeof main) =>
    list.reduce((sum, shot) => sum + (shot.est_seconds ?? 0), 0);
  assert.equal(seconds(main.filter((shot) => shot.priority === "must")), 610);
  assert.equal(seconds(main), 805);
  assert.equal(template.checklist.length, 6);
  assert.equal(template.outline.length, 5);
});

test("a template that breaks a rule is refused", () => {
  const broken = (patch: (copy: PlanTemplate) => void) => {
    const copy = structuredClone(template);
    patch(copy);
    assert.throws(() => assertPlanTemplate(copy));
  };
  broken((c) => {
    c.shots[1]!.id = c.shots[0]!.id;
  });
  broken((c) => {
    c.shots[28]!.pickup_of = "nope";
  });
  broken((c) => {
    c.shots[0]!.pickup_of = "z02";
  });
  broken((c) => {
    (c.shots[0] as unknown as Record<string, unknown>).takes = [];
  });
  broken((c) => {
    (c as unknown as Record<string, unknown>).project_id = projectId;
  });
  broken((c) => {
    c.template.id = "Zero To Hero";
  });
});

test("the template holds no path, email, credential URL or key-like text", () => {
  const strings: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === "string") strings.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object")
      Object.values(value).forEach(walk);
  };
  walk(template);
  assert.ok(strings.length > 100);
  const rules: [string, RegExp][] = [
    ["drive path", /\b[A-Za-z]:[\\/]/u],
    ["unix home", /(?:^|[\s"'(])\/(?:home|Users|root|var|etc|tmp)\b/u],
    ["backslash path", /\\\\|\\[A-Za-z]/u],
    ["email", /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/u],
    ["url", /[a-z][a-z0-9+.-]*:\/\//iu],
    ["credential url", /\/\/[^\s/@]+:[^\s/@]*@/u],
    [
      "key prefix",
      /\b(?:sk-|sk_|pk_|ghp_|gho_|github_pat_|AKIA|xox[abprs]-|AIza|eyJ)[A-Za-z0-9_-]{6,}/u,
    ],
    ["long token", /[A-Za-z0-9+/=_-]{32,}/u],
  ];
  for (const text of strings)
    for (const [name, rule] of rules)
      assert.ok(!rule.test(text), `${name} in template text: ${text}`);
  // The scanner catches what it should.
  assert.ok(rules[0]![1].test("C:\\Users\\someone\\mod"));
  assert.ok(rules[3]![1].test("a.b@example.com"));
  assert.ok(rules[5]![1].test("https://user:pass@host/x"));
  assert.ok(rules[7]![1].test("a".repeat(40)));
});

test("loading into an empty plan fills shots, checklist, outline and the record", () => {
  const plan = loadPlanTemplate(defaultProjectPlan(projectId), template);
  assertProjectPlan(plan);
  assert.deepEqual(plan.template, { id: "zero-to-hero", version: 1 });
  assert.equal(plan.shots.length, 35);
  assert.deepEqual(
    plan.shots.map((shot) => shot.id),
    template.shots.map((shot) => shot.id),
  );
  for (const shot of plan.shots) {
    assert.deepEqual(shot.takes, []);
    assert.equal("part" in shot, false);
  }
  assert.equal(plan.recording_plan.checklist.length, 6);
  assert.ok(plan.recording_plan.checklist.every((item) => !item.done));
  assert.match(plan.script, /^Setup\n- /u);
  assert.equal(plan.idea, "");
  // Every must-have shot is missing; pickups are optional, so never gate readiness.
  const coverage = planCoverage(plan, []);
  assert.equal(coverage.missing_must, 22);
  assert.equal(coverage.ready_to_edit, false);
  // The 7 unused pickups do not count until they are linked.
  assert.equal(coverage.total, 28);
  assert.equal(coverage.missing, 28);
});

test("loading into a plan with content only appends the missing ids", () => {
  let plan = defaultProjectPlan(projectId);
  plan = applyPlanChange(plan, {
    kind: "set_text",
    field: "idea",
    text: "My own idea.",
  });
  plan = applyPlanChange(plan, {
    kind: "shot_add",
    shot: {
      title: "My own opener",
      purpose: "",
      on_screen: "",
      say: "",
      est_seconds: 10,
      priority: "must",
      pickup: false,
      pickup_of: null,
    },
    position: null,
  });
  // The person already has z05 under that id, edited.
  plan = loadPlanTemplate(plan, {
    ...template,
    shots: template.shots.filter((shot) => shot.id === "z05"),
    checklist: [],
  });
  plan = applyPlanChange(plan, {
    kind: "shot_update",
    shot_id: "z05",
    fields: { title: "Edited first launch" },
  });
  const before = structuredClone(plan);
  const after = loadPlanTemplate(plan, template);
  assert.deepEqual(plan, before, "the input plan is not changed");
  assert.equal(after.shots.length, 35 + 1);
  // Existing shots keep their place and content, new ones follow in order.
  assert.deepEqual(after.shots.slice(0, before.shots.length), before.shots);
  assert.equal(
    after.shots.find((s) => s.id === "z05")!.title,
    "Edited first launch",
  );
  assert.equal(after.idea, "My own idea.");
  assert.equal(after.script, "");
  assert.deepEqual(after.recording_plan, before.recording_plan);
  assert.deepEqual(
    after.shots.slice(before.shots.length).map((shot) => shot.id),
    template.shots.filter((s) => s.id !== "z05").map((s) => s.id),
  );
  assert.deepEqual(after.template, { id: "zero-to-hero", version: 1 });
});

test("a second load changes nothing", () => {
  const once = loadPlanTemplate(defaultProjectPlan(projectId), template);
  assert.deepEqual(loadPlanTemplate(once, template), once);
  // A shot the person deleted comes back only through the explicit load.
  const fewer: ProjectPlan = {
    ...once,
    shots: once.shots.filter((shot) => shot.id !== "z28"),
  };
  assert.equal(loadPlanTemplate(fewer, template).shots.length, 35);
});

test("the store loads a template by id only, saves one revision and ignores a repeat", async () => {
  const root = await mkdtemp(join(tmpdir(), "plan-template-"));
  try {
    await mkdir(join(root, projectId));
    const store = new ProjectPlanStore(root, { templateDirectory });
    const request = (base: number, id: string) => ({
      schema_version: "1.0" as const,
      project_id: projectId,
      base_revision: base,
      change: { kind: "template_load" as const, template_id: id },
    });
    const first = await store.update(request(0, "zero-to-hero"));
    assert.equal(first.revision, 1);
    assert.equal(first.shots.length, 35);
    const second = await store.update(request(1, "zero-to-hero"));
    assert.equal(second.revision, 1, "nothing to add: no new revision");
    await assert.rejects(
      store.update(request(1, "no-such-template")),
      /not available/u,
    );
    await assert.rejects(store.update(request(1, "../zero-to-hero")));
    await assert.rejects(
      new ProjectPlanStore(root).update(request(1, "zero-to-hero")),
      /not available/u,
    );
    assert.throws(
      () =>
        applyPlanChange(defaultProjectPlan(projectId), {
          kind: "template_load",
          template_id: "zero-to-hero",
        }),
      /plan store/u,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
