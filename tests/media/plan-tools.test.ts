import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DesktopPlanAssistant } from "../../apps/desktop/src/plan-assistant.ts";
import { ProjectPlanStore } from "../../apps/desktop/src/project-plan.ts";
import { claudeOnlyMcpTools } from "../../packages/codex-tools/src/mcp-tools.ts";
import {
  type CodexVideoEditToolError,
  CodexVideoEditToolService,
  claudeEditorToolNames,
  codexVideoEditToolNames,
  planToolNames,
  type PlanAssistantTake,
} from "../../packages/codex-tools/src/service.ts";

const projectId = "5c1e0a54-3d7b-4e8a-9b21-6f0d2c7a41e3";
const takeA = "a3f6c2d1-8b94-4c0e-a7d5-1e9b3f20c6a8";
const takeB = "b7d2e9f4-1c36-4a58-8e0b-5d4a7c91f3e2";
const takes: PlanAssistantTake[] = [
  {
    source_id: takeA,
    name: "recording 1",
    duration_us: 10_000_000,
    markers: [{ time_us: 2_000_000, note: "install" }],
  },
];

/** The plan tools must never reach the draft: any use of it fails the test. */
const untouchedDrafts = new Proxy(
  {},
  {
    get(_target, property) {
      throw new Error(`plan tools touched the draft (${String(property)})`);
    },
  },
);

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "plan-tools-"));
  await mkdir(join(root, projectId));
  const store = new ProjectPlanStore(root);
  const assistant = new DesktopPlanAssistant(store, async () => takes);
  const service = (origin: "claude" | "codex" = "claude") =>
    new CodexVideoEditToolService(
      projectId,
      untouchedDrafts as never,
      origin,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      origin === "claude" ? assistant : undefined,
    );
  const call = (name: string, input: object, origin?: "claude" | "codex") =>
    service(origin).invoke(name, {
      schema_version: "1.0",
      project_id: projectId,
      ...input,
      // Replies are checked field by field below.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as Promise<Record<string, any>>;
  return { root, store, assistant, call };
}

async function refused(work: Promise<unknown>, reason: RegExp) {
  await assert.rejects(work, (error: Error) => {
    assert.equal((error as CodexVideoEditToolError).code, "plan_rejected");
    assert.match(error.message, reason);
    return true;
  });
}

test("the plan tools belong to Claude's list only", () => {
  const names = [...planToolNames].sort();
  assert.deepEqual(names, [
    "plan.get",
    "plan.link_take",
    "plan.note",
    "plan.set_text",
    "plan.shot_move",
    "plan.shot_remove",
    "plan.shot_set",
  ]);
  for (const name of names) {
    assert.ok((claudeEditorToolNames as readonly string[]).includes(name));
    assert.equal(
      (codexVideoEditToolNames as readonly string[]).includes(name),
      false,
    );
  }
  assert.equal(
    claudeEditorToolNames.length,
    codexVideoEditToolNames.length + 18,
  );
});

test("every constant and choice in the plan tool schemas declares a string type", () => {
  const walk = (node: unknown, path: string) => {
    if (!node || typeof node !== "object") return;
    const value = node as Record<string, unknown>;
    if ("const" in value || "enum" in value)
      assert.equal(value.type, "string", path);
    for (const [key, child] of Object.entries(value))
      walk(child, `${path}.${key}`);
  };
  const plan = claudeOnlyMcpTools.filter((tool) =>
    planToolNames.has(tool.name),
  );
  assert.equal(plan.length, 7);
  for (const tool of plan) {
    walk(tool.inputSchema, tool.name);
    assert.equal(tool.inputSchema.additionalProperties, false);
  }
  // Only plan.get is read-only; none of the others is destructive.
  assert.deepEqual(
    plan.filter((tool) => tool.annotations.readOnlyHint).map((t) => t.name),
    ["plan.get"],
  );
});

test("Codex and API origins have no plan tools", async () => {
  const { root, call } = await fixture();
  try {
    await assert.rejects(
      call("plan.get", {}, "codex"),
      (error: Error) =>
        (error as CodexVideoEditToolError).code === "tool_not_available",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Claude writes the plan revision by revision and the draft is never touched", async () => {
  const { root, store, call } = await fixture();
  try {
    const empty = await call("plan.get", {});
    assert.equal(empty.revision, 0);
    assert.deepEqual(empty.takes, takes);
    assert.equal(empty.coverage.text, "");
    // Text into an empty field needs no earlier read beyond the base revision.
    const text = await call("plan.set_text", {
      base_revision: 0,
      field: "idea",
      text: "  A video about installing the tool.  ",
    });
    assert.equal(text.revision, 1);
    const first = await call("plan.shot_set", {
      base_revision: 1,
      title: "Install",
      priority: "must",
      say: "Run the installer",
      est_seconds: 30,
    });
    assert.equal(first.revision, 2);
    assert.match(first.shot_id, /^s\d\d$/u);
    const second = await call("plan.shot_set", {
      base_revision: 2,
      title: "Fix the install line",
      priority: "optional",
      pickup_of: first.shot_id,
      position: 0,
    });
    assert.equal(second.revision, 3);
    const edited = await call("plan.shot_set", {
      base_revision: 3,
      shot_id: first.shot_id,
      purpose: "Show the first run",
    });
    assert.equal(edited.shot_id, first.shot_id);
    const note = await call("plan.note", {
      base_revision: 4,
      action: "set",
      text: "Pasted from the docs.",
      source: "docs page",
    });
    assert.match(note.note_id, /^n/u);
    const noteEdit = await call("plan.note", {
      base_revision: 5,
      action: "set",
      note_id: note.note_id,
      text: "Pasted from the docs, updated.",
    });
    assert.equal(noteEdit.revision, 6);
    let plan = await store.get({
      schema_version: "1.0",
      project_id: projectId,
    });
    assert.equal(plan.research[0]!.source, "docs page");
    await call("plan.note", {
      base_revision: 6,
      action: "remove",
      note_id: note.note_id,
    });
    const moved = await call("plan.shot_move", {
      base_revision: 7,
      shot_id: second.shot_id,
      to_index: 1,
    });
    assert.equal(moved.revision, 8);
    plan = await store.get({ schema_version: "1.0", project_id: projectId });
    assert.equal(plan.idea, "A video about installing the tool.");
    assert.deepEqual(
      plan.shots.map((shot) => shot.title),
      ["Install", "Fix the install line"],
    );
    assert.equal(plan.shots[1]!.pickup, true);
    assert.equal(plan.research.length, 0);
    assert.equal(plan.shots[0]!.purpose, "Show the first run");
    // The unused pickup is not counted.
    const read = await call("plan.get", {});
    assert.equal(read.coverage.total, 1);
    assert.equal(read.shots[1].counted, false);
    assert.equal(
      read.coverage.text,
      "0 of 1 covered; 1 must-have shot missing",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("links the assistant makes stay proposed and the person's choices are not offered", async () => {
  const { root, store, assistant, call } = await fixture();
  try {
    const shot = await call("plan.shot_set", {
      base_revision: 0,
      title: "Install",
      priority: "must",
    });
    const linked = await call("plan.link_take", {
      base_revision: 1,
      shot_id: shot.shot_id,
      source_id: takeA,
      start_us: 1_000_000,
      end_us: 4_000_000,
    });
    assert.equal(linked.revision, 2);
    assert.equal(linked.coverage, "0 of 1 covered");
    const plan = await store.get({
      schema_version: "1.0",
      project_id: projectId,
    });
    assert.deepEqual(plan.shots[0]!.takes, [
      {
        source_id: takeA,
        start_us: 1_000_000,
        end_us: 4_000_000,
        chosen: false,
        state: "proposed",
      },
    ]);
    const read = await call("plan.get", {});
    assert.equal(read.coverage.proposed, 1);
    assert.equal(read.shots[0].coverage, "proposed");
    // Not in the project, past its end, half a range and a repeat are refused.
    await refused(
      call("plan.link_take", {
        base_revision: 2,
        shot_id: shot.shot_id,
        source_id: takeB,
      }),
      /not in this project/u,
    );
    await refused(
      call("plan.link_take", {
        base_revision: 2,
        shot_id: shot.shot_id,
        source_id: takeA,
        start_us: 0,
        end_us: 20_000_000,
      }),
      /past the end/u,
    );
    await assert.rejects(
      call("plan.link_take", {
        base_revision: 2,
        shot_id: shot.shot_id,
        source_id: takeA,
        start_us: 0,
      }),
      (error: Error) =>
        (error as CodexVideoEditToolError).code === "invalid_request",
    );
    await refused(
      call("plan.link_take", {
        base_revision: 2,
        shot_id: shot.shot_id,
        source_id: takeA,
        start_us: 1_000_000,
        end_us: 4_000_000,
      }),
      /already linked/u,
    );
    // The assistant's door never keeps, chooses, unlinks or restores.
    for (const change of [
      { kind: "take_keep" },
      { kind: "take_choose" },
      { kind: "take_unlink" },
    ] as const)
      await assert.rejects(
        assistant.update(projectId, 2, {
          ...change,
          shot_id: shot.shot_id,
          source_id: takeA,
          start_us: 1_000_000,
          end_us: 4_000_000,
        }),
        /for the person/u,
      );
    await assert.rejects(
      assistant.update(projectId, 2, { kind: "restore_version", revision: 1 }),
      /for the person/u,
    );
    await assert.rejects(
      assistant.update(projectId, 2, {
        kind: "template_load",
        template_id: "zero-to-hero",
      }),
      /for the person/u,
    );
    await assert.rejects(
      assistant.update(projectId, 2, {
        kind: "take_link",
        shot_id: shot.shot_id,
        source_id: takeA,
        start_us: null,
        end_us: null,
        state: "kept",
        chosen: true,
      }),
      /for the person/u,
    );
    // Removing a shot with links needs unlink: true.
    await refused(
      call("plan.shot_remove", { base_revision: 2, shot_id: shot.shot_id }),
      /linked takes/u,
    );
    const removed = await call("plan.shot_remove", {
      base_revision: 2,
      shot_id: shot.shot_id,
      unlink: true,
    });
    assert.equal(removed.revision, 3);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a stale call is refused with the current revision and nothing is saved", async () => {
  const { root, store, call } = await fixture();
  try {
    await call("plan.set_text", { base_revision: 0, field: "idea", text: "A" });
    await refused(
      call("plan.set_text", { base_revision: 0, field: "script", text: "B" }),
      /revision 1\b/u,
    );
    // The person edits in the page meanwhile: the assistant's old base fails.
    await store.update({
      schema_version: "1.0",
      project_id: projectId,
      base_revision: 1,
      change: { kind: "set_text", field: "idea", text: "The person's idea" },
    });
    await refused(
      call("plan.set_text", { base_revision: 1, field: "idea", text: "C" }),
      /revision 2\b/u,
    );
    const plan = await store.get({
      schema_version: "1.0",
      project_id: projectId,
    });
    assert.equal(plan.idea, "The person's idea");
    assert.equal(plan.revision, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("replacing text that is not empty needs a plan.get earlier in the same turn", async () => {
  const { root, store, assistant, call } = await fixture();
  try {
    await store.update({
      schema_version: "1.0",
      project_id: projectId,
      base_revision: 0,
      change: {
        kind: "set_text",
        field: "script",
        text: "The person's script",
      },
    });
    await refused(
      call("plan.set_text", { base_revision: 1, field: "script", text: "X" }),
      /plan\.get first/u,
    );
    await call("plan.get", {});
    const done = await call("plan.set_text", {
      base_revision: 1,
      field: "script",
      text: "Improved script",
    });
    assert.equal(done.revision, 2);
    // Its own write keeps it current; a new turn starts unread again.
    await call("plan.set_text", {
      base_revision: 2,
      field: "script",
      text: "Improved again",
    });
    assistant.beginTurn(projectId);
    await refused(
      call("plan.set_text", { base_revision: 3, field: "script", text: "Y" }),
      /plan\.get first/u,
    );
    // An empty field never needs a read.
    await call("plan.set_text", {
      base_revision: 3,
      field: "recording_notes",
      text: "Quiet room",
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("bad plan tool input is refused", async () => {
  const { root, call } = await fixture();
  try {
    for (const [name, input] of [
      ["plan.get", { extra: 1 }],
      ["plan.set_text", { base_revision: 0, field: "title", text: "x" }],
      ["plan.set_text", { base_revision: -1, field: "idea", text: "x" }],
      ["plan.note", { base_revision: 0, action: "set" }],
      ["plan.note", { base_revision: 0, action: "remove" }],
      ["plan.shot_remove", { base_revision: 0 }],
      ["plan.shot_set", { base_revision: 0, title: "t", priority: "high" }],
      ["plan.shot_move", { base_revision: 0, shot_id: "s01" }],
    ] as const)
      await assert.rejects(
        call(name, input),
        (error: Error) =>
          (error as CodexVideoEditToolError).code === "invalid_request",
        name,
      );
    await refused(
      call("plan.shot_set", { base_revision: 0, title: "No priority" }),
      /title and a priority/u,
    );
    await refused(
      call("plan.shot_set", {
        base_revision: 0,
        shot_id: "s01",
        position: 0,
        title: "x",
      }),
      /plan\.shot_move/u,
    );
    await refused(
      call("plan.shot_set", { base_revision: 0, shot_id: "s01" }),
      /at least one field/u,
    );
    await refused(
      call("plan.shot_set", { base_revision: 0, shot_id: "s09", title: "x" }),
      /not in the plan/u,
    );
    await call("plan.shot_set", {
      base_revision: 0,
      title: "One",
      priority: "must",
    });
    await refused(
      call("plan.shot_move", { base_revision: 1, shot_id: "s01", to_index: 5 }),
      /past the end/u,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
