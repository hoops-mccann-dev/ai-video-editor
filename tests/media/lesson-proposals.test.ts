import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { CreatorProfileStore } from "../../apps/desktop/src/creator-profile.ts";
import { writeClaudeWorkspace } from "../../apps/desktop/src/claude-workspace.ts";
import { LessonProposals } from "../../apps/desktop/src/lesson-proposals.ts";
import { codexThreadContext } from "../../apps/desktop/src/thread-context.ts";
import {
  creatorProfileLimits,
  renderCreatorProfile,
} from "../../packages/domain/src/creator-profile.ts";
import type {
  DraftOrigin,
  DraftTransactionRecord,
} from "../../packages/domain/src/draft-transaction.ts";
import {
  assertLessonDismissRequest,
  assertLessonKeepRequest,
  assertLessonProposals,
  lessonProposalLimit,
  proposeLessonFromUndone,
} from "../../packages/domain/src/lesson-proposals.ts";

async function directory(): Promise<string> {
  const root = resolve("test-results/lesson-proposals");
  await mkdir(root, { recursive: true });
  return mkdtemp(join(root, "fixture-"));
}

type Undone = Pick<DraftTransactionRecord, "origin" | "operations">;

/** A transaction record reduced to what the proposal reads. */
function zoomRecord(origin: DraftOrigin, startUs = 42_000_000): Undone {
  return {
    origin,
    operations: [
      {
        operation_type: "zoom",
        action: "set",
        zoom_id: "zoom-1",
        zoom: { zoom_id: "zoom-1", source_start_us: startUs },
        before: [],
        after: [],
      },
    ],
  } as unknown as Undone;
}

async function setup(onProposal?: (value: unknown) => void) {
  const root = await directory();
  const store = new CreatorProfileStore(join(root, "profile"));
  const proposals = new LessonProposals(store, {
    now: () => new Date(2026, 11, 10, 12),
    ...(onProposal ? { onProposal } : {}),
  });
  return { root, store, proposals };
}

test("an undo of an AI route's change proposes one plain lesson, with its time", async () => {
  const { root, proposals } = await setup();
  try {
    const claude = proposals.recordUndo(zoomRecord("claude"));
    assert.ok(claude);
    assert.equal(claude.description, "Undo of a Claude zoom at 0:42");
    assert.equal(claude.text, "Avoid zooms like the one at 0:42 unless asked.");
    assert.equal(claude.source, claude.description);
    assert.equal(
      proposals.recordUndo(zoomRecord("codex"))?.description,
      "Undo of a Codex zoom at 0:42",
    );
    assert.equal(
      proposals.recordUndo(zoomRecord("api_provider"))?.description,
      "Undo of an assistant zoom at 0:42",
    );
    assert.equal(proposals.list().length, 3);
    const removal = proposeLessonFromUndone({
      origin: "claude",
      operations: [
        {
          operation_type: "graphic",
          action: "remove",
          graphic_id: "g1",
          graphic: null,
          before: [{ graphic_id: "g1", source_us: 75_000_000 }],
          after: [],
        },
      ],
    } as unknown as Undone);
    assert.equal(
      removal?.description,
      "Undo of a Claude removal of a graphic at 1:15",
    );
    assert.equal(
      removal?.text,
      "Do not remove graphics like the one at 1:15 unless asked.",
    );
    assertLessonProposals(proposals.list());
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("manual and Magic Edit undos propose nothing", async () => {
  const { root, proposals } = await setup();
  try {
    assert.equal(proposals.recordUndo(zoomRecord("manual")), null);
    assert.equal(proposals.recordUndo(zoomRecord("magic_wand")), null);
    assert.deepEqual(proposals.list(), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("proposals are bounded, notify, and are never stored by appearing", async () => {
  const seen: unknown[] = [];
  const { root, store, proposals } = await setup((value) => seen.push(value));
  try {
    for (let index = 0; index < lessonProposalLimit + 3; index++)
      proposals.recordUndo(zoomRecord("claude", index * 1_000_000));
    assert.equal(proposals.list().length, lessonProposalLimit);
    assert.equal(seen.length, lessonProposalLimit + 3);
    // The oldest were dropped.
    assert.ok(proposals.list()[0]!.description.endsWith("0:03"));
    assert.equal((await store.read()).lessons.length, 0);
    assert.equal((await store.read()).revision, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a listener failure does not break the undo", async () => {
  const { root, store } = await setup();
  try {
    const proposals = new LessonProposals(store, {
      onProposal: () => {
        throw new Error("window gone");
      },
    });
    assert.ok(proposals.recordUndo(zoomRecord("claude")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Keep stores the lesson with today's date and its source; edited text is used", async () => {
  const { root, store, proposals } = await setup();
  try {
    const first = proposals.recordUndo(zoomRecord("claude"))!;
    const saved = await proposals.keep(first.id);
    assert.equal(saved.revision, 1);
    assert.equal(saved.lessons.length, 1);
    assert.equal(saved.lessons[0]!.text, first.text);
    assert.equal(saved.lessons[0]!.date, "2026-12-10");
    assert.equal(saved.lessons[0]!.source, "Undo of a Claude zoom at 0:42");
    assert.deepEqual(proposals.list(), []);
    const second = proposals.recordUndo(zoomRecord("codex"))!;
    const edited = await proposals.keep(
      second.id,
      "  No zooms on screen text.  ",
    );
    assert.equal(edited.lessons[1]!.text, "No zooms on screen text.");
    assert.deepEqual((await store.read()).lessons, edited.lessons);
    // A kept proposal cannot be kept twice.
    await assert.rejects(
      () => proposals.keep(second.id),
      /no longer available/u,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("edited text is validated and a failed Keep leaves the proposal pending", async () => {
  const { root, store, proposals } = await setup();
  try {
    const item = proposals.recordUndo(zoomRecord("claude"))!;
    for (const bad of [
      "",
      "   ",
      "x".repeat(creatorProfileLimits.lessonChars + 1),
      "two\nlines",
    ]) {
      await assert.rejects(() => proposals.keep(item.id, bad), /one line/u);
      assert.throws(() => assertLessonKeepRequest({ id: item.id, text: bad }));
    }
    assert.equal(proposals.list().length, 1);
    assert.equal((await store.read()).lessons.length, 0);
    // The longest allowed text is accepted.
    await proposals.keep(item.id, "y".repeat(creatorProfileLimits.lessonChars));
    assert.equal((await store.read()).lessons.length, 1);
    assert.throws(() => assertLessonKeepRequest({ id: "a", extra: 1 }));
    assert.throws(() => assertLessonKeepRequest({ id: "../x" }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Keep respects the profile's lessons limit", async () => {
  const { root, store, proposals } = await setup();
  try {
    let profile = await store.read();
    profile = {
      ...profile,
      lessons: Array.from({ length: creatorProfileLimits.lessons }, (_, i) => ({
        id: `lesson-${i}`,
        text: `Lesson ${i}.`,
        date: "2026-01-01",
        source: "Earlier",
      })),
    };
    await store.save(profile);
    const item = proposals.recordUndo(zoomRecord("claude"))!;
    await assert.rejects(() => proposals.keep(item.id), /most lessons/u);
    assert.equal(proposals.list().length, 1);
    assert.equal(
      (await store.read()).lessons.length,
      creatorProfileLimits.lessons,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Dismiss drops a proposal without storing it", async () => {
  const { root, store, proposals } = await setup();
  try {
    const a = proposals.recordUndo(zoomRecord("claude", 1_000_000))!;
    const b = proposals.recordUndo(zoomRecord("claude", 2_000_000))!;
    const rest = proposals.dismiss(a.id);
    assert.deepEqual(
      rest.map((item) => item.id),
      [b.id],
    );
    assert.throws(() => proposals.dismiss(a.id), /no longer available/u);
    assert.equal((await store.read()).revision, 0);
    assert.doesNotThrow(() => assertLessonDismissRequest({ id: b.id }));
    assert.throws(() => assertLessonDismissRequest({}));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a kept lesson reaches Claude's workspace file and a new Codex thread through the profile text", async () => {
  const { root, store, proposals } = await setup();
  try {
    const item = proposals.recordUndo(zoomRecord("claude"))!;
    await proposals.keep(item.id);
    const profile = await store.readIfAny();
    assert.ok(profile);
    const text = renderCreatorProfile(profile)!;
    assert.match(text, /Lessons from earlier corrections/u);
    assert.match(text, /Avoid zooms like the one at 0:42 unless asked\./u);
    assert.match(text, /Undo of a Claude zoom at 0:42, 2026-12-10/u);
    const workspace = join(root, "workspace");
    await mkdir(workspace);
    await writeClaudeWorkspace(workspace, {
      timeline: { duration_us: 1, draft_sequence: 0, clips: [] },
      project: { name: "Demo" },
      transcripts: [],
      sourceNames: new Map<string, string>(),
      guides: {},
      creatorProfile: text,
    } as never);
    assert.equal(
      await readFile(join(workspace, "creator-profile.md"), "utf8"),
      text,
    );
    // The API providers append the same text to their system message and a
    // new Codex thread appends it to its developer instructions.
    assert.ok(codexThreadContext(text, null).includes("Avoid zooms like"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
