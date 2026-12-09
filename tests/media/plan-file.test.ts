import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { writeClaudeWorkspace } from "../../apps/desktop/src/claude-workspace.ts";
import {
  planPlaybook,
  planRunTools,
} from "../../apps/desktop/src/plan-playbook.ts";
import { shortsPickTools } from "../../apps/desktop/src/shorts-pick-playbook.ts";
import { claudeEditorToolNames } from "../../packages/codex-tools/src/service.ts";
import { planToolNames } from "../../packages/codex-tools/src/service.ts";
import {
  defaultProjectPlan,
  planFileGuidance,
  renderProjectPlan,
  type ProjectPlan,
} from "../../packages/domain/src/project-plan.ts";

const projectId = "5c1e0a54-3d7b-4e8a-9b21-6f0d2c7a41e3";
const takeA = "a3f6c2d1-8b94-4c0e-a7d5-1e9b3f20c6a8";
const takeGone = "b7d2e9f4-1c36-4a58-8e0b-5d4a7c91f3e2";
const sources = [{ id: takeA, name: "recording 1", duration_us: 10_000_000 }];

function samplePlan(): ProjectPlan {
  const plan = defaultProjectPlan(projectId);
  plan.idea = "A short tour of the installer.";
  plan.research = [
    { id: "n1", text: "Installer is one file.", source: "my notes" },
  ];
  plan.script = "First, open the installer.\n\nThen pick a folder.";
  plan.recording_plan.notes = "Hide the desktop icons.";
  plan.recording_plan.checklist = [
    { id: "c1", text: "Turn off notifications", done: true },
    { id: "c2", text: "Close chat apps", done: false },
  ];
  plan.shots = [
    {
      id: "s01",
      title: "Install the tool",
      purpose: "Show where to click.",
      on_screen: "The installer window.",
      say: "Click Install.",
      est_seconds: 30,
      priority: "must",
      pickup: false,
      pickup_of: null,
      takes: [
        {
          source_id: takeA,
          start_us: 1_000_000,
          end_us: 4_000_000,
          chosen: true,
          state: "kept",
        },
      ],
    },
    {
      id: "s02",
      title: "Pick a folder",
      purpose: "",
      on_screen: "",
      say: "",
      est_seconds: null,
      priority: "optional",
      pickup: false,
      pickup_of: null,
      takes: [
        {
          source_id: takeGone,
          start_us: null,
          end_us: null,
          chosen: true,
          state: "kept",
        },
      ],
    },
  ];
  return plan;
}

test("an empty plan renders to nothing", () => {
  assert.equal(renderProjectPlan(defaultProjectPlan(projectId), sources), null);
  assert.equal(renderProjectPlan(defaultProjectPlan(projectId), []), null);
});

test("the plan text holds the person's text and coverage, and no ids or paths", () => {
  const text = renderProjectPlan(samplePlan(), sources)!;
  assert.match(text, /^# Plan/u);
  assert.match(text, /## Idea\n\nA short tour of the installer\./u);
  assert.match(text, /- Installer is one file\. \(source: my notes\)/u);
  assert.match(text, /First, open the installer\.\n\nThen pick a folder\./u);
  assert.match(text, /1 of 2 covered/u);
  assert.match(text, /1\. Install the tool \(must have, 30 s\): covered/u);
  assert.match(text, /Take: recording 1, 1 s to 4 s, kept/u);
  assert.match(text, /2\. Pick a folder \(optional\): missing/u);
  assert.match(
    text,
    /Take: a removed take, whole take, kept \(take removed\)/u,
  );
  assert.match(text, /- \[x\] Turn off notifications/u);
  assert.match(text, /- \[ \] Close chat apps/u);
  assert.match(text, /## Recording notes\n\nHide the desktop icons\./u);
  assert.doesNotMatch(
    text,
    new RegExp(`${takeA}|${takeGone}|${projectId}`, "u"),
  );
  assert.doesNotMatch(text, /[A-Za-z]:\\|\/home\/|\/Users\/|undefined|null/u);
  // A plan with only a checklist is still a plan.
  const small = defaultProjectPlan(projectId);
  small.recording_plan.checklist = [{ id: "c1", text: "Mic", done: false }];
  assert.match(renderProjectPlan(small, [])!, /- \[ \] Mic/u);
});

test("an unused pickup is marked and the guidance names the file", () => {
  const plan = samplePlan();
  plan.shots.push({
    ...plan.shots[1]!,
    id: "s03",
    title: "Fix the stumble",
    pickup: true,
    pickup_of: "s01",
    takes: [],
  });
  assert.match(
    renderProjectPlan(plan, sources)!,
    /Fix the stumble \(optional, pickup\): pickup, not counted until filmed/u,
  );
  assert.match(planFileGuidance, /plan\.md in your workspace/u);
});

test("the Claude workspace gets plan.md only for a plan with content", async () => {
  const root = await mkdtemp(join(tmpdir(), "plan-file-"));
  const base = {
    timeline: { duration_us: 1, draft_sequence: 0, clips: [] },
    project: { name: "Demo" },
    transcripts: [],
    sourceNames: new Map<string, string>(),
    guides: {},
  };
  try {
    const file = join(root, "plan.md");
    await writeClaudeWorkspace(root, base);
    assert.ok(!(await readdir(root)).includes("plan.md"));
    await writeClaudeWorkspace(root, {
      ...base,
      plan: renderProjectPlan(defaultProjectPlan(projectId), sources),
    });
    assert.ok(!(await readdir(root)).includes("plan.md"));

    const text = renderProjectPlan(samplePlan(), sources)!;
    await writeClaudeWorkspace(root, { ...base, plan: text });
    assert.equal(await readFile(file, "utf8"), text);
    assert.equal((await stat(file)).mode & 0o222, 0, "read-only");

    // Refreshed when the plan changes, though the old copy is read-only.
    const changed = renderProjectPlan(
      { ...samplePlan(), idea: "A different idea." },
      sources,
    )!;
    await writeClaudeWorkspace(root, { ...base, plan: changed });
    assert.match(await readFile(file, "utf8"), /A different idea\./u);

    // The plan is emptied: the stale copy goes.
    await writeClaudeWorkspace(root, { ...base, plan: null });
    assert.ok(!(await readdir(root)).includes("plan.md"));
    assert.ok(!(await readdir(root)).some((name) => name.endsWith(".tmp")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a Plan run allows reading, looking and the plan tools, and nothing that edits", () => {
  for (const name of planToolNames) assert.ok(planRunTools.has(name), name);
  assert.equal(planToolNames.size, 7);
  for (const name of [
    "project.get_summary",
    "timeline.get_summary",
    "transcript.get_range",
    "media.get_frames",
  ])
    assert.ok(planRunTools.has(name), name);
  // Every other tool, including each timeline edit, the app actions and clip
  // picking, is refused.
  const refused = claudeEditorToolNames.filter(
    (name) => !planRunTools.has(name),
  );
  assert.ok(refused.includes("timeline.undo"));
  assert.ok(refused.includes("cut.split"));
  assert.ok(refused.includes("shorts.propose"));
  assert.ok(refused.includes("app.start_magic_edit"));
  assert.equal(
    refused.length + planRunTools.size,
    claudeEditorToolNames.length,
  );
  // The playbook names only tools the run may call.
  for (const [, name] of planPlaybook.matchAll(/\b(plan_[a-z_]+)\b/gu))
    assert.ok(planRunTools.has(name!.replace("_", ".")), name);
  // The clip-picking run never gets the plan tools.
  for (const name of planToolNames) assert.ok(!shortsPickTools.has(name));
});
