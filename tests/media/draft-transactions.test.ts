import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";

import type {
  ApplyDraftTransactionRequest,
  DraftState,
  PassCheckpointRequest,
  RedoDraftTransactionRequest,
  UndoDraftTransactionRequest,
} from "../../packages/domain/src/draft-transaction.ts";
import { MediaLibrary } from "../../packages/media-engine/src/library.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import { ProjectStore } from "../../packages/project-store/src/store.ts";
import {
  DraftTransactionError,
  DraftTransactionStore,
  type DraftTransactionDependencies,
} from "../../packages/project-store/src/transactions.ts";

async function fixture() {
  const base = resolve("test-results/draft-transactions");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "fixture-"));
  const source = join(root, "source.mkv");
  await runProcess({
    executable: "ffmpeg",
    args: [
      "-v",
      "error",
      "-nostdin",
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=16x16:rate=30:duration=1",
      "-c:v",
      "ffv1",
      "-pix_fmt",
      "bgra",
      source,
    ],
  });
  const library = new MediaLibrary(join(root, "library"));
  const media = await library.importFile(source);
  const projects = join(root, "projects");
  const projectStore = new ProjectStore(projects, library);
  const baseline = await projectStore.createFromMedia(media.id);
  return { root, source, projects, projectStore, baseline };
}

function dependencies(
  extras: Partial<DraftTransactionDependencies> = {},
): Partial<DraftTransactionDependencies> {
  let next = 0;
  return {
    now: () => "2026-09-12T12:00:00.000Z",
    id: () => `generated-${String(++next).padStart(3, "0")}`,
    ...extras,
  };
}

function trim(
  draft: DraftState,
  patch: Partial<ApplyDraftTransactionRequest> = {},
): ApplyDraftTransactionRequest {
  return {
    schema_version: "1.0",
    request_id: "request-trim-001",
    project_id: draft.project_id,
    draft_id: draft.draft_id,
    base_revision_id: draft.base_revision_id,
    expected_sequence: draft.draft_sequence,
    expected_timeline_sha256: draft.timeline_sha256,
    pass_group: { pass_group_id: "pass-manual-001", kind: "manual" },
    reason: "Trim the false start without changing the source.",
    operations: [
      {
        type: "trim",
        clip_id: draft.timeline.clips[0]!.clip_id,
        edge: "start",
        timeline_position_us: 200_000,
      },
    ],
    ...patch,
  };
}

function split(
  draft: DraftState,
  clipId = draft.timeline.clips[0]!.clip_id,
  positionUs = 400_000,
  requestId = "request-split-001",
): ApplyDraftTransactionRequest {
  return {
    ...trim(draft),
    request_id: requestId,
    reason: "Split the clip at the selected playhead position.",
    operations: [
      { type: "split", clip_id: clipId, timeline_position_us: positionUs },
    ],
  };
}

function rippleDelete(
  draft: DraftState,
  startUs: number,
  endUs: number,
  requestId = "request-ripple-001",
): ApplyDraftTransactionRequest {
  return {
    ...trim(draft),
    request_id: requestId,
    reason: "Remove the selected range and close the gap.",
    operations: [{ type: "ripple_delete", start_us: startUs, end_us: endUs }],
  };
}

function restoreRange(
  draft: DraftState,
  sourceId: string,
  sourceStartUs: number,
  sourceEndUs: number,
  requestId = "request-restore-001",
): ApplyDraftTransactionRequest {
  return {
    ...trim(draft),
    request_id: requestId,
    reason: "Restore the confirmed missing source interval.",
    operations: [
      {
        type: "restore_range",
        source_id: sourceId,
        source_start_us: sourceStartUs,
        source_end_us: sourceEndUs,
      },
    ],
  };
}

async function twoSourceFixture() {
  const base = resolve("test-results/draft-transactions");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "two-source-"));
  const library = new MediaLibrary(join(root, "library"));
  const paths: string[] = [];
  const ids: string[] = [];
  for (const pattern of ["testsrc", "testsrc2"]) {
    const path = join(root, `${pattern}.mp4`);
    await runProcess({
      executable: "ffmpeg",
      args: [
        "-v",
        "error",
        "-nostdin",
        "-f",
        "lavfi",
        "-i",
        `${pattern}=size=16x16:rate=30:duration=1`,
        "-vf",
        "setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709",
        "-c:v",
        "libx264",
        "-qp",
        "0",
        "-pix_fmt",
        "yuv420p",
        "-color_range",
        "tv",
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        path,
      ],
    });
    paths.push(path);
    ids.push((await library.importFile(path)).id);
  }
  const projects = join(root, "projects");
  const projectStore = new ProjectStore(projects, library);
  const baseline = await projectStore.createFromTwoMedia(ids[0]!, ids[1]!);
  return { root, paths, ids, library, projects, projectStore, baseline };
}

function undo(
  draft: DraftState,
  target: string,
  requestId = "request-undo-001",
): UndoDraftTransactionRequest {
  return {
    schema_version: "1.0",
    request_id: requestId,
    project_id: draft.project_id,
    draft_id: draft.draft_id,
    base_revision_id: draft.base_revision_id,
    expected_sequence: draft.draft_sequence,
    expected_timeline_sha256: draft.timeline_sha256,
    target_transaction_id: target,
    reason: "Restore the previous draft state.",
  };
}

function redo(
  draft: DraftState,
  target: string,
  requestId: string,
): RedoDraftTransactionRequest {
  return {
    ...undo(draft, target),
    request_id: requestId,
    reason: "Redo the most recent undone edit.",
    kind: "redo",
  };
}

function checkpoint(
  draft: DraftState,
  transactionId: string,
  patch: Partial<PassCheckpointRequest> = {},
): PassCheckpointRequest {
  return {
    schema_version: "1.0",
    request_id: "request-checkpoint-001",
    project_id: draft.project_id,
    draft_id: draft.draft_id,
    base_revision_id: draft.base_revision_id,
    expected_sequence: draft.draft_sequence,
    expected_timeline_sha256: draft.timeline_sha256,
    pass_group: { pass_group_id: "pass-manual-001", kind: "manual" },
    verified_transaction_ids: [transactionId],
    summary: "Verified the edited join against the persisted draft.",
    checks: [
      {
        check_id: "check-join-001",
        status: "pass",
        method: "Decoded the bounded fixture around the trim boundary.",
        evidence_ids: ["evidence-join-001"],
      },
    ],
    ...patch,
  };
}

function code(expected: DraftTransactionError["code"]) {
  return (error: unknown) =>
    error instanceof DraftTransactionError && error.code === expected;
}

test("one journal orders manual, Magic Wand, Codex and API-provider edits with deterministic undo", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const folder = join(projects, baseline.project.project_id);
  const protectedBefore = await Promise.all([
    readFile(join(folder, "baseline.json")),
    readFile(join(folder, "project.json")),
    readFile(baseline.source.managed_path),
  ]);
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = await store.snapshot(baseline.project.project_id);
  assert.equal(initial.draft.draft_sequence, 0);
  assert.equal(
    initial.draft.timeline_sha256,
    baseline.revision.timeline_sha256,
  );
  assert.equal(initial.undo_transaction_id, null);

  const request = trim(initial.draft);
  const inputCopy = structuredClone(request);
  const applied = await store.applyManual(request);
  assert.deepEqual(request, inputCopy);
  assert.equal(applied.replayed, false);
  assert.equal(applied.transaction.origin, "manual");
  assert.equal(applied.transaction.kind, "apply");
  assert.equal(applied.draft.draft_sequence, 1);
  assert.equal(applied.draft.timeline.duration_us, 800_000);
  assert.equal(applied.draft.timeline.clips[0]!.source_start_us, 200_000);
  assert.equal(applied.transaction.operations[0]!.inverse.type, "restore_clip");
  assert.equal(applied.undo_transaction_id, applied.transaction.transaction_id);

  const verified = await store.recordPassCheckpoint(
    checkpoint(applied.draft, applied.transaction.transaction_id),
  );
  assert.equal(verified.replayed, false);
  assert.equal(verified.checkpoint.draft_sequence, 1);
  assert.equal(verified.checkpoint.status, "verified");
  assert.deepEqual(verified.draft, applied.draft);
  assert.deepEqual(verified.current_pass_checkpoint, verified.checkpoint);

  const reopened = new DraftTransactionStore(projects, projectStore);
  assert.deepEqual(await reopened.snapshot(baseline.project.project_id), {
    draft: applied.draft,
    undo_transaction_id: applied.transaction.transaction_id,
    redo_transaction_id: null,
    current_pass_checkpoint: verified.checkpoint,
  });
  const duplicate = await reopened.applyManual(request);
  assert.equal(duplicate.replayed, true);
  assert.deepEqual(duplicate.draft, applied.draft);
  assert.equal(
    duplicate.transaction.transaction_id,
    applied.transaction.transaction_id,
  );
  assert.deepEqual(duplicate.current_pass_checkpoint, verified.checkpoint);
  await assert.rejects(
    reopened.applyManual({ ...request, reason: "Conflicting retry." }),
    code("conflict"),
  );

  const undone = await reopened.undoCodex(
    undo(applied.draft, applied.transaction.transaction_id),
  );
  assert.equal(undone.transaction.origin, "codex");
  assert.equal(undone.transaction.kind, "undo");
  assert.equal(undone.draft.draft_sequence, 2);
  assert.equal(undone.draft.timeline_sha256, baseline.revision.timeline_sha256);
  assert.deepEqual(undone.draft.timeline, baseline.timeline);
  assert.equal(undone.undo_transaction_id, null);
  assert.equal(undone.redo_transaction_id, undone.transaction.transaction_id);
  assert.equal(undone.current_pass_checkpoint, null);

  const wand = await reopened.applyMagicWand({
    ...trim(undone.draft),
    request_id: "request-trim-002",
    pass_group: { pass_group_id: "pass-spoken-001", kind: "spoken_cut" },
  });
  assert.equal(wand.transaction.origin, "magic_wand");
  assert.equal(wand.draft.draft_sequence, 3);
  assert.equal(
    wand.transaction.previous_transaction_sha256,
    undone.transaction.transaction_sha256,
  );
  const providerUndo = await reopened.undoApiProvider({
    ...undo(wand.draft, wand.transaction.transaction_id),
    request_id: "request-undo-api-001",
  });
  assert.equal(providerUndo.transaction.origin, "api_provider");
  assert.equal(providerUndo.draft.timeline.duration_us, 1_000_000);
  const providerTrim = await reopened.applyApiProvider({
    ...trim(providerUndo.draft),
    request_id: "request-trim-api-001",
    pass_group: { pass_group_id: "pass-api-001", kind: "manual" },
  });
  assert.equal(providerTrim.transaction.origin, "api_provider");
  assert.equal(providerTrim.draft.timeline.duration_us, 800_000);
  assert.equal(
    providerTrim.transaction.previous_transaction_sha256,
    providerUndo.transaction.transaction_sha256,
  );
  // Claude edits share the same journal, hash chain and newest-first Undo.
  const claudeUndo = await reopened.undoClaude({
    ...undo(providerTrim.draft, providerTrim.transaction.transaction_id),
    request_id: "request-undo-claude-001",
  });
  assert.equal(claudeUndo.transaction.origin, "claude");
  assert.equal(claudeUndo.draft.timeline.duration_us, 1_000_000);
  const claudeTrim = await reopened.applyClaude({
    ...trim(claudeUndo.draft),
    request_id: "request-trim-claude-001",
    pass_group: { pass_group_id: "pass-claude-001", kind: "manual" },
  });
  assert.equal(claudeTrim.transaction.origin, "claude");
  assert.equal(
    claudeTrim.transaction.previous_transaction_sha256,
    claudeUndo.transaction.transaction_sha256,
  );
  const manualUndo = await reopened.undoManual({
    ...undo(claudeTrim.draft, claudeTrim.transaction.transaction_id),
    request_id: "request-undo-manual-claude-001",
  });
  assert.equal(manualUndo.transaction.origin, "manual");
  assert.equal(manualUndo.draft.timeline.duration_us, 1_000_000);

  assert.deepEqual(
    await Promise.all([
      readFile(join(folder, "baseline.json")),
      readFile(join(folder, "project.json")),
      readFile(baseline.source.managed_path),
    ]),
    protectedBefore,
  );
});

test("redo replays in stack order, survives reopen, and clears after a new edit", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const first = await store.applyManual(trim(initial));
  const secondRequest = trim(first.draft, {
    request_id: "request-trim-second",
    operations: [
      {
        type: "trim",
        clip_id: first.draft.timeline.clips[0]!.clip_id,
        edge: "start",
        timeline_position_us: 400_000,
      },
    ],
  });
  const second = await store.applyManual(secondRequest);
  const undoSecond = await store.undoManual(
    undo(second.draft, second.transaction.transaction_id),
  );
  const undoFirst = await store.undoManual({
    ...undo(
      undoSecond.draft,
      first.transaction.transaction_id,
      "request-undo-first",
    ),
  });
  assert.deepEqual(undoFirst.draft.timeline, initial.timeline);
  assert.equal(
    undoFirst.redo_transaction_id,
    undoFirst.transaction.transaction_id,
  );

  const redoFirstRequest = redo(
    undoFirst.draft,
    undoFirst.transaction.transaction_id,
    "request-redo-first",
  );
  const redoFirst = await store.redoManual(redoFirstRequest);
  assert.deepEqual(redoFirst.draft.timeline, first.draft.timeline);
  assert.equal(redoFirst.undo_transaction_id, first.transaction.transaction_id);
  assert.equal(
    redoFirst.redo_transaction_id,
    undoSecond.transaction.transaction_id,
  );
  const retriedRedo = await new DraftTransactionStore(
    projects,
    projectStore,
  ).redoManual(redoFirstRequest);
  assert.equal(retriedRedo.replayed, true);
  assert.equal(
    retriedRedo.transaction.transaction_id,
    redoFirst.transaction.transaction_id,
  );
  assert.deepEqual(retriedRedo.draft, redoFirst.draft);

  const reopened = new DraftTransactionStore(projects, projectStore);
  const redoSecond = await reopened.redoManual(
    redo(
      redoFirst.draft,
      undoSecond.transaction.transaction_id,
      "request-redo-second",
    ),
  );
  assert.deepEqual(redoSecond.draft.timeline, second.draft.timeline);
  assert.equal(
    redoSecond.undo_transaction_id,
    second.transaction.transaction_id,
  );
  assert.equal(redoSecond.redo_transaction_id, null);
  assert.equal(redoSecond.draft.draft_sequence, 6);
  assert.deepEqual(
    (
      await new DraftTransactionStore(projects, projectStore).snapshot(
        baseline.project.project_id,
      )
    ).draft,
    redoSecond.draft,
  );

  const undoAgain = await reopened.undoManual(
    undo(
      redoSecond.draft,
      second.transaction.transaction_id,
      "request-undo-again",
    ),
  );
  const newEdit = await reopened.applyManual(
    trim(undoAgain.draft, {
      request_id: "request-trim-after-undo",
      operations: [
        {
          type: "trim",
          clip_id: undoAgain.draft.timeline.clips[0]!.clip_id,
          edge: "start",
          timeline_position_us: 500_000,
        },
      ],
    }),
  );
  assert.equal(newEdit.redo_transaction_id, null);
  await assert.rejects(
    reopened.redoManual(
      redo(
        newEdit.draft,
        undoAgain.transaction.transaction_id,
        "request-redo-stale",
      ),
    ),
    code("conflict"),
  );
  assert.equal(
    (await reopened.snapshot(baseline.project.project_id)).draft
      .timeline_sha256,
    newEdit.draft.timeline_sha256,
  );
});

test("freshness and batch validation reject without a committed journal entry", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  await assert.rejects(
    store.applyManual(trim(initial, { expected_sequence: 1 })),
    (error: unknown) => {
      assert.ok(error instanceof DraftTransactionError);
      assert.equal(error.code, "stale");
      assert.deepEqual(error.current, {
        project_id: initial.project_id,
        draft_id: initial.draft_id,
        base_revision_id: initial.base_revision_id,
        draft_sequence: 0,
        timeline_sha256: initial.timeline_sha256,
      });
      return true;
    },
  );
  await assert.rejects(
    store.applyManual(
      trim(initial, { expected_timeline_sha256: "0".repeat(64) }),
    ),
    code("stale"),
  );
  assert.throws(
    () =>
      store.applyManual({
        ...trim(initial),
        operations: [
          ...trim(initial).operations,
          { ...trim(initial).operations[0]!, edge: "end" },
        ],
      }),
    code("invalid"),
  );
  assert.throws(
    () => store.applyCodex({ ...trim(initial), origin: "codex" }),
    code("invalid"),
  );
  assert.deepEqual(
    await readdir(
      join(projects, baseline.project.project_id, "draft", "journal"),
    ),
    [],
  );
});

test("start and end trims use exact timeline boundaries and reject empty clips", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const clipId = initial.timeline.clips[0]!.clip_id;
  const endTrim = await store.applyManual(
    trim(initial, {
      request_id: "request-end-trim-001",
      operations: [
        {
          type: "trim",
          clip_id: clipId,
          edge: "end",
          timeline_position_us: 750_000,
        },
      ],
    }),
  );
  assert.equal(endTrim.draft.timeline.duration_us, 750_000);
  assert.equal(endTrim.draft.timeline.clips[0]!.source_start_us, 0);
  assert.equal(endTrim.draft.timeline.clips[0]!.source_end_us, 750_000);

  const startTrim = await store.applyManual(
    trim(endTrim.draft, {
      request_id: "request-start-after-end-001",
      operations: [
        {
          type: "trim",
          clip_id: clipId,
          edge: "start",
          timeline_position_us: 250_000,
        },
      ],
    }),
  );
  assert.equal(startTrim.draft.timeline.duration_us, 500_000);
  assert.equal(startTrim.draft.timeline.clips[0]!.source_start_us, 250_000);
  assert.equal(startTrim.draft.timeline.clips[0]!.source_end_us, 750_000);
  assert.equal(startTrim.draft.timeline.clips[0]!.timeline_start_us, 0);
  assert.equal(startTrim.draft.timeline.clips[0]!.timeline_end_us, 500_000);

  for (const [requestId, edge, position] of [
    ["request-boundary-zero", "start", 0],
    ["request-boundary-current-end", "end", 500_000],
    ["request-boundary-empty-start", "start", 500_000],
  ] as const) {
    const request = trim(startTrim.draft, {
      request_id: requestId,
      operations: [
        {
          type: "trim",
          clip_id: clipId,
          edge,
          timeline_position_us: position,
        },
      ],
    });
    if (position === 0) {
      assert.throws(() => store.applyManual(request), code("invalid"));
    } else {
      await assert.rejects(store.applyManual(request), code("conflict"));
    }
  }
  assert.equal(
    (await store.snapshot(baseline.project.project_id)).draft.draft_sequence,
    2,
  );
});

test("split preserves source samples, supports fragment trim, and replays and undoes exactly", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const sourceBefore = await readFile(baseline.source.managed_path);
  const baselineBefore = await readFile(
    join(projects, baseline.project.project_id, "baseline.json"),
  );
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const splitResult = await store.applyManual(split(initial));
  const [left, right] = splitResult.draft.timeline.clips;
  assert.ok(left && right);
  assert.equal(left.clip_id, initial.timeline.clips[0]!.clip_id);
  assert.match(right.clip_id, /^clip-[a-f0-9]{32}$/u);
  assert.deepEqual(
    [
      left.source_start_us,
      left.source_end_us,
      right.source_start_us,
      right.source_end_us,
    ],
    [0, 400_000, 400_000, 1_000_000],
  );
  assert.deepEqual(
    [
      left.timeline_start_us,
      left.timeline_end_us,
      right.timeline_start_us,
      right.timeline_end_us,
    ],
    [0, 400_000, 400_000, 1_000_000],
  );
  assert.equal(
    splitResult.draft.timeline.duration_us,
    initial.timeline.duration_us,
  );
  assert.equal(splitResult.transaction.operations[0]!.operation_type, "split");
  assert.equal(
    splitResult.transaction.operations[0]!.inverse.type,
    "merge_split",
  );
  assert.deepEqual(
    (
      await new DraftTransactionStore(projects, projectStore).snapshot(
        baseline.project.project_id,
      )
    ).draft,
    splitResult.draft,
  );
  const trimmed = await store.applyManual({
    ...trim(splitResult.draft),
    request_id: "request-trim-fragment-001",
    operations: [
      {
        type: "trim",
        clip_id: right.clip_id,
        edge: "start",
        timeline_position_us: 500_000,
      },
    ],
  });
  assert.equal(trimmed.draft.timeline.duration_us, 900_000);
  assert.equal(trimmed.draft.timeline.clips[1]!.source_start_us, 500_000);
  assert.equal(trimmed.draft.timeline.clips[1]!.timeline_start_us, 400_000);
  const undoTrim = await store.undoManual(
    undo(trimmed.draft, trimmed.transaction.transaction_id),
  );
  assert.deepEqual(undoTrim.draft.timeline, splitResult.draft.timeline);
  const undoSplit = await store.undoManual({
    ...undo(undoTrim.draft, splitResult.transaction.transaction_id),
    request_id: "request-undo-split-001",
  });
  assert.deepEqual(undoSplit.draft.timeline, initial.timeline);
  assert.deepEqual(
    (
      await new DraftTransactionStore(projects, projectStore).snapshot(
        baseline.project.project_id,
      )
    ).draft,
    undoSplit.draft,
  );
  assert.deepEqual(await readFile(baseline.source.managed_path), sourceBefore);
  assert.deepEqual(
    await readFile(
      join(projects, baseline.project.project_id, "baseline.json"),
    ),
    baselineBefore,
  );
});

test("split rejects boundaries and stale heads without adding journal entries", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  assert.throws(
    () => store.applyManual(split(initial, undefined, 0)),
    code("invalid"),
  );
  await assert.rejects(
    store.applyManual(split(initial, undefined, 1_000_000)),
    code("conflict"),
  );
  assert.equal(
    (await store.snapshot(baseline.project.project_id)).draft.draft_sequence,
    0,
  );
  const applied = await store.applyManual(split(initial));
  await assert.rejects(
    store.applyManual(
      split(initial, undefined, 600_000, "request-stale-split-001"),
    ),
    code("stale"),
  );
  assert.equal(
    (await store.snapshot(baseline.project.project_id)).draft.draft_sequence,
    1,
  );
  assert.equal(applied.draft.timeline.clips.length, 2);
});

test("split after an earlier trim maps the output cut back to the exact source offset", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const trimmed = await store.applyManual(trim(initial));
  const result = await store.applyManual(
    split(trimmed.draft, undefined, 300_000, "request-split-trimmed-001"),
  );
  assert.deepEqual(
    result.draft.timeline.clips.map((clip) => [
      clip.source_start_us,
      clip.source_end_us,
      clip.timeline_start_us,
      clip.timeline_end_us,
    ]),
    [
      [200_000, 500_000, 0, 300_000],
      [500_000, 1_000_000, 300_000, 800_000],
    ],
  );
  assert.deepEqual(
    (
      await new DraftTransactionStore(projects, projectStore).snapshot(
        baseline.project.project_id,
      )
    ).draft,
    result.draft,
  );
});

test("ripple delete across sources preserves exact source spans, replay, undo, and immutable bytes", async () => {
  const { paths, ids, library, projects, projectStore, baseline } =
    await twoSourceFixture();
  const folder = join(projects, baseline.project.project_id);
  const protectedPaths = [
    ...paths,
    join(folder, "baseline.json"),
    join(folder, "project.json"),
    (await library.verifiedSource(ids[0]!)).managedPath,
    (await library.verifiedSource(ids[1]!)).managedPath,
  ];
  const protectedBefore = await Promise.all(
    protectedPaths.map((path) => readFile(path)),
  );
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const applied = await store.applyManual(
    rippleDelete(initial, 800_000, 1_200_000),
  );
  assert.equal(applied.draft.timeline.duration_us, 1_600_000);
  assert.deepEqual(
    applied.draft.timeline.clips.map((clip) => ({
      id: clip.clip_id,
      source: clip.source_id,
      sourceStart: clip.source_start_us,
      sourceEnd: clip.source_end_us,
      start: clip.timeline_start_us,
      end: clip.timeline_end_us,
    })),
    [
      {
        id: "clip-main",
        source: ids[0],
        sourceStart: 0,
        sourceEnd: 800_000,
        start: 0,
        end: 800_000,
      },
      {
        id: "clip-following",
        source: ids[1],
        sourceStart: 200_000,
        sourceEnd: 1_000_000,
        start: 800_000,
        end: 1_600_000,
      },
    ],
  );
  assert.equal(
    applied.transaction.operations[0]?.operation_type,
    "ripple_delete",
  );
  const operation = applied.transaction.operations[0]!;
  if (operation.operation_type !== "ripple_delete")
    throw new Error("Expected a ripple delete");
  assert.deepEqual(operation.before, initial.timeline.clips);
  assert.deepEqual(operation.after, applied.draft.timeline.clips);
  assert.deepEqual(operation.inverse.clips, initial.timeline.clips);
  const reopened = new DraftTransactionStore(projects, projectStore);
  assert.deepEqual(
    (await reopened.snapshot(baseline.project.project_id)).draft,
    applied.draft,
  );
  const undone = await reopened.undoManual(
    undo(applied.draft, applied.transaction.transaction_id),
  );
  assert.deepEqual(undone.draft.timeline.clips, initial.timeline.clips);
  assert.deepEqual(
    await Promise.all(protectedPaths.map((path) => readFile(path))),
    protectedBefore,
  );
});

test("ripple delete may remove one complete source group and retain the later source", async () => {
  const { projects, projectStore, baseline, ids } = await twoSourceFixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const applied = await store.applyManual(rippleDelete(initial, 0, 1_000_000));
  assert.equal(applied.draft.timeline.duration_us, 1_000_000);
  assert.equal(applied.draft.timeline.clips.length, 1);
  assert.equal(applied.draft.timeline.clips[0]?.source_id, ids[1]);
  assert.equal(applied.draft.timeline.clips[0]?.clip_id, "clip-following");
  assert.equal(applied.draft.timeline.clips[0]?.timeline_start_us, 0);
  assert.deepEqual(
    (
      await new DraftTransactionStore(projects, projectStore).snapshot(
        baseline.project.project_id,
      )
    ).draft,
    applied.draft,
  );
});

test("descending range batch commits once, replays, and undoes both cuts atomically", async () => {
  const { paths, projects, projectStore, baseline } = await twoSourceFixture();
  const originalBytes = await Promise.all(paths.map((path) => readFile(path)));
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const request = {
    ...rippleDelete(initial, 1_400_000, 1_600_000, "request-batch-001"),
    operations: [
      {
        type: "ripple_delete" as const,
        start_us: 1_400_000,
        end_us: 1_600_000,
      },
      { type: "ripple_delete" as const, start_us: 200_000, end_us: 400_000 },
    ],
  };
  const applied = await store.applyManual(request);
  assert.equal(applied.draft.draft_sequence, 1);
  assert.equal(applied.transaction.operations.length, 2);
  assert.equal(applied.draft.timeline.duration_us, 1_600_000);
  assert.deepEqual(
    applied.draft.timeline.clips.map((clip) => [
      clip.source_id,
      clip.source_start_us,
      clip.source_end_us,
    ]),
    [
      [baseline.sources[0].source_id, 0, 200_000],
      [baseline.sources[0].source_id, 400_000, 1_000_000],
      [baseline.sources[1].source_id, 0, 400_000],
      [baseline.sources[1].source_id, 600_000, 1_000_000],
    ],
  );
  const reopened = new DraftTransactionStore(projects, projectStore);
  assert.deepEqual(
    (await reopened.snapshot(initial.project_id)).draft,
    applied.draft,
  );
  const replay = await reopened.applyManual(request);
  assert.equal(replay.replayed, true);
  assert.equal(
    replay.transaction.transaction_id,
    applied.transaction.transaction_id,
  );
  const restored = await reopened.undoManual(
    undo(applied.draft, applied.transaction.transaction_id),
  );
  assert.deepEqual(restored.draft.timeline.clips, initial.timeline.clips);
  assert.deepEqual(
    await Promise.all(paths.map((path) => readFile(path))),
    originalBytes,
  );
});

test("range batch rejects overlap and out-of-bounds cuts without a partial commit", async () => {
  const { projects, projectStore, baseline } = await twoSourceFixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const base = rippleDelete(
    initial,
    1_400_000,
    1_600_000,
    "request-batch-invalid",
  );
  assert.throws(
    () =>
      store.applyManual({
        ...base,
        operations: [
          { type: "ripple_delete", start_us: 1_400_000, end_us: 1_600_000 },
          { type: "ripple_delete", start_us: 1_300_000, end_us: 1_500_000 },
        ],
      }),
    code("invalid"),
  );
  await assert.rejects(
    store.applyManual({
      ...base,
      operations: [
        { type: "ripple_delete", start_us: 2_100_000, end_us: 2_200_000 },
        { type: "ripple_delete", start_us: 0, end_us: 200_000 },
      ],
    }),
    code("conflict"),
  );
  assert.deepEqual((await store.snapshot(initial.project_id)).draft, initial);
});

test("interior ripple delete retains the left ID and derives the right ID, then replays", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const applied = await store.applyManual(
    rippleDelete(initial, 250_000, 750_000),
  );
  const [left, right] = applied.draft.timeline.clips;
  assert.equal(applied.draft.timeline.duration_us, 500_000);
  assert.equal(left?.clip_id, initial.timeline.clips[0]?.clip_id);
  assert.equal(left?.source_end_us, 250_000);
  assert.match(right?.clip_id ?? "", /^clip-[a-f0-9]{32}$/u);
  assert.notEqual(right?.clip_id, left?.clip_id);
  assert.equal(right?.source_start_us, 750_000);
  assert.equal(right?.timeline_start_us, 250_000);
  assert.deepEqual(
    (
      await new DraftTransactionStore(projects, projectStore).snapshot(
        baseline.project.project_id,
      )
    ).draft,
    applied.draft,
  );
  const removedLeft = await store.applyManual(
    rippleDelete(applied.draft, 0, 250_000, "request-ripple-remove-left"),
  );
  assert.equal(removedLeft.draft.timeline.clips.length, 1);
  assert.equal(removedLeft.draft.timeline.clips[0]?.clip_id, right?.clip_id);
  assert.equal(removedLeft.draft.timeline.clips[0]?.source_start_us, 750_000);
  assert.equal(removedLeft.draft.timeline.clips[0]?.timeline_start_us, 0);
  assert.deepEqual(
    (
      await new DraftTransactionStore(projects, projectStore).snapshot(
        baseline.project.project_id,
      )
    ).draft,
    removedLeft.draft,
  );
});

test("restore range inserts missing source time after later edits and is undoable across reopen", async () => {
  const { projects, projectStore, baseline, source } = await fixture();
  const protectedBefore = await Promise.all([
    readFile(source),
    readFile(join(projects, baseline.project.project_id, "baseline.json")),
    readFile(join(projects, baseline.project.project_id, "project.json")),
  ]);
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const cut = await store.applyManual(rippleDelete(initial, 200_000, 400_000));
  const trimRequest = trim(cut.draft, {
    request_id: "request-trim-after-cut-001",
    operations: [
      {
        type: "trim",
        clip_id: cut.draft.timeline.clips[0]!.clip_id,
        edge: "start",
        timeline_position_us: 100_000,
      },
    ],
  });
  const trimmed = await store.applyCodex(trimRequest);
  const invalidBounds = restoreRange(
    trimmed.draft,
    initial.timeline.clips[0]!.source_id,
    1_000_000,
    1_100_000,
    "request-restore-outside-source-001",
  );
  await assert.rejects(store.applyCodex(invalidBounds), code("invalid"));
  const mixed = restoreRange(
    trimmed.draft,
    initial.timeline.clips[0]!.source_id,
    200_000,
    400_000,
    "request-restore-mixed-001",
  );
  mixed.operations.push({
    type: "split",
    clip_id: "clip-mixed-restore-001",
    timeline_position_us: 100_000,
  });
  assert.throws(() => store.applyCodex(mixed), code("invalid"));
  assert.equal(
    (await store.snapshot(baseline.project.project_id)).draft.draft_sequence,
    trimmed.draft.draft_sequence,
  );
  const restored = await store.applyMagicWand(
    restoreRange(
      trimmed.draft,
      initial.timeline.clips[0]!.source_id,
      200_000,
      400_000,
    ),
  );
  assert.equal(restored.draft.timeline.duration_us, 900_000);
  assert.deepEqual(
    restored.draft.timeline.clips.map((clip) => [
      clip.source_start_us,
      clip.source_end_us,
      clip.timeline_start_us,
      clip.timeline_end_us,
    ]),
    [
      [100_000, 200_000, 0, 100_000],
      [200_000, 400_000, 100_000, 300_000],
      [400_000, 1_000_000, 300_000, 900_000],
    ],
  );
  const operation = restored.transaction.operations[0]!;
  assert.equal(operation.operation_type, "restore");
  if (operation.operation_type !== "restore")
    throw new Error("Expected a source-range restore");
  assert.equal(operation.source_start_us, 200_000);
  assert.equal(operation.source_end_us, 400_000);
  assert.deepEqual(operation.before, trimmed.draft.timeline.clips);
  assert.deepEqual(operation.after, restored.draft.timeline.clips);

  const reopened = new DraftTransactionStore(projects, projectStore);
  assert.deepEqual(
    (await reopened.snapshot(baseline.project.project_id)).draft,
    restored.draft,
  );
  const undone = await reopened.undoManual(
    undo(restored.draft, restored.transaction.transaction_id),
  );
  assert.deepEqual(undone.draft.timeline.clips, trimmed.draft.timeline.clips);
  const redone = await reopened.redoManual(
    redo(
      undone.draft,
      undone.transaction.transaction_id,
      "request-restore-redo-001",
    ),
  );
  assert.deepEqual(redone.draft.timeline.clips, restored.draft.timeline.clips);
  assert.deepEqual(
    await Promise.all([
      readFile(source),
      readFile(join(projects, baseline.project.project_id, "baseline.json")),
      readFile(join(projects, baseline.project.project_id, "project.json")),
    ]),
    protectedBefore,
  );
});

test("restore range preserves baseline source order and rejects overlap or ambiguity", async () => {
  const { projects, projectStore, baseline, ids } = await twoSourceFixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const withoutFirstSource = await store.applyManual(
    rippleDelete(initial, 0, 1_000_000),
  );
  const restored = await store.applyManual(
    restoreRange(withoutFirstSource.draft, ids[0]!, 0, 1_000_000),
  );
  assert.deepEqual(
    restored.draft.timeline.clips.map((clip) => clip.source_id),
    [ids[0], ids[1]],
  );
  const beforeInvalidCalls = restored.draft.draft_sequence;
  await assert.rejects(
    store.applyManual(
      restoreRange(
        restored.draft,
        ids[0]!,
        100_000,
        200_000,
        "restore-overlap-001",
      ),
    ),
    code("conflict"),
  );
  await assert.rejects(
    store.applyManual(
      restoreRange(
        restored.draft,
        "missing-source",
        100_000,
        200_000,
        "restore-unknown-001",
      ),
    ),
    code("conflict"),
  );
  assert.equal(
    (await store.snapshot(baseline.project.project_id)).draft.draft_sequence,
    beforeInvalidCalls,
  );
});

test("ripple delete rejects zero, whole, over-end, malformed, and stale ranges", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  assert.throws(
    () => store.applyManual(rippleDelete(initial, 0, 0)),
    code("invalid"),
  );
  assert.throws(
    () => store.applyManual(rippleDelete(initial, -1, 100_000)),
    code("invalid"),
  );
  assert.throws(
    () => store.applyManual(rippleDelete(initial, 500_000, 400_000)),
    code("invalid"),
  );
  assert.throws(
    () =>
      store.applyManual({
        ...rippleDelete(initial, 100_000, 200_000),
        operations: [
          { type: "ripple_delete", start_us: 100_000, end_us: 200_000 },
          { type: "ripple_delete", start_us: 300_000, end_us: 400_000 },
        ],
      }),
    code("invalid"),
  );
  await assert.rejects(
    store.applyManual(rippleDelete(initial, 0, 1_000_000)),
    code("conflict"),
  );
  await assert.rejects(
    store.applyManual(rippleDelete(initial, 0, 1_000_001)),
    code("conflict"),
  );
  const applied = await store.applyManual(rippleDelete(initial, 0, 100_000));
  assert.equal(applied.draft.timeline.clips[0]?.source_start_us, 100_000);
  await assert.rejects(
    store.applyManual(
      rippleDelete(initial, 100_000, 200_000, "request-stale-001"),
    ),
    code("stale"),
  );
  assert.equal(
    (await store.snapshot(baseline.project.project_id)).draft.draft_sequence,
    1,
  );
});

test("checkpoints bind passed verification to the exact current pass and reject invented scope", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const applied = await store.applyCodex({
    ...trim(initial),
    pass_group: { pass_group_id: "pass-spoken-001", kind: "spoken_cut" },
  });
  await assert.rejects(
    store.recordPassCheckpoint(
      checkpoint(applied.draft, applied.transaction.transaction_id, {
        pass_group: { pass_group_id: "pass-layout-001", kind: "layout" },
      }),
    ),
    code("conflict"),
  );
  await assert.rejects(
    store.recordPassCheckpoint(
      checkpoint(applied.draft, "transaction-not-applied", {
        pass_group: { pass_group_id: "pass-spoken-001", kind: "spoken_cut" },
      }),
    ),
    code("conflict"),
  );
  assert.throws(
    () =>
      store.recordPassCheckpoint(
        checkpoint(applied.draft, applied.transaction.transaction_id, {
          request_id: "request-checkpoint-no-evidence",
          checks: [
            {
              check_id: "check-empty-evidence",
              status: "pass",
              method: "A passed check requires evidence.",
              evidence_ids: [],
            },
          ],
        }),
      ),
    code("invalid"),
  );
  assert.throws(
    () =>
      store.recordPassCheckpoint({
        ...checkpoint(applied.draft, applied.transaction.transaction_id),
        checks: [
          {
            check_id: "check-join-001",
            status: "failed",
            method: "The rendered join was not verified.",
            evidence_ids: [],
          },
        ],
      }),
    code("invalid"),
  );
  assert.deepEqual(
    await readdir(
      join(projects, baseline.project.project_id, "draft", "checkpoints"),
    ),
    [],
  );
});

test("manual structural checkpoint derives evidence from the validated current draft", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  assert.equal(
    await store.recordLatestManualStructureCheckpoint(
      baseline.project.project_id,
    ),
    null,
  );
  const applied = await store.applyManual(trim(initial));
  assert.ok(applied.transaction.pass_group);

  const checkpoint = await store.recordManualStructureCheckpoint(
    baseline.project.project_id,
    applied.transaction.pass_group.pass_group_id,
  );
  assert.equal(checkpoint.replayed, false);
  assert.equal(checkpoint.checkpoint.status, "verified");
  assert.deepEqual(checkpoint.checkpoint.verified_transaction_ids, [
    applied.transaction.transaction_id,
  ]);
  assert.deepEqual(
    checkpoint.checkpoint.checks.map((check) => check.check_id),
    [
      "draft-timeline-structure",
      "draft-journal-integrity",
      "draft-managed-source-integrity",
    ],
  );
  assert.deepEqual(
    checkpoint.checkpoint.checks.map((check) => check.evidence_ids.length),
    [1, 1, 1],
  );
  assert.deepEqual(checkpoint.checkpoint.checks[0]?.evidence_ids, [
    checkpoint.draft.timeline_sha256,
  ]);
  assert.deepEqual(checkpoint.checkpoint.checks[1]?.evidence_ids, [
    checkpoint.draft.head_transaction_sha256,
  ]);
  assert.deepEqual(checkpoint.checkpoint.checks[2]?.evidence_ids, [
    baseline.source.sha256,
  ]);
  assert.match(
    checkpoint.checkpoint.summary,
    /audio\/video review were not performed/u,
  );

  const replay = await store.recordManualStructureCheckpoint(
    baseline.project.project_id,
    applied.transaction.pass_group.pass_group_id,
  );
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.checkpoint, checkpoint.checkpoint);
  const latestGroupReplay = await store.recordLatestManualStructureCheckpoint(
    baseline.project.project_id,
  );
  assert.equal(latestGroupReplay?.replayed, true);
  assert.deepEqual(latestGroupReplay?.checkpoint, checkpoint.checkpoint);
  assert.deepEqual(
    (
      await new DraftTransactionStore(projects, projectStore).snapshot(
        baseline.project.project_id,
      )
    ).current_pass_checkpoint,
    checkpoint.checkpoint,
  );
});

test("structural checkpoint cannot attest a semantic editing pass", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const applied = await store.applyMagicWand({
    ...trim(initial),
    pass_group: {
      pass_group_id: "pass-spoken-structural-001",
      kind: "spoken_cut",
    },
  });
  await assert.rejects(
    store.recordManualStructureCheckpoint(
      baseline.project.project_id,
      "pass-spoken-structural-001",
    ),
    code("conflict"),
  );
  assert.equal(
    (await store.snapshot(baseline.project.project_id)).current_pass_checkpoint,
    null,
  );
  assert.equal(applied.transaction.pass_group?.kind, "spoken_cut");

  const codexClaimedManual = await store.applyCodex({
    ...trim((await store.snapshot(baseline.project.project_id)).draft),
    request_id: "request-codex-claims-manual-pass",
    pass_group: {
      pass_group_id: "pass-codex-claims-manual-001",
      kind: "manual",
    },
  });
  assert.equal(codexClaimedManual.transaction.origin, "codex");
  await assert.rejects(
    store.recordManualStructureCheckpoint(
      baseline.project.project_id,
      "pass-codex-claims-manual-001",
    ),
    code("conflict"),
  );
  assert.equal(
    await store.recordLatestManualStructureCheckpoint(
      baseline.project.project_id,
    ),
    null,
  );
});

test("a checkpoint committed before an uncertain response is recovered and deduplicated", async () => {
  const setup = await fixture();
  let crash = true;
  const store = new DraftTransactionStore(
    setup.projects,
    setup.projectStore,
    dependencies({
      afterCheckpointCommit: async () => {
        if (crash) {
          crash = false;
          throw new Error("synthetic checkpoint postcommit crash");
        }
      },
    }),
  );
  const initial = (await store.snapshot(setup.baseline.project.project_id))
    .draft;
  const applied = await store.applyManual(trim(initial));
  const request = checkpoint(applied.draft, applied.transaction.transaction_id);
  await assert.rejects(
    store.recordPassCheckpoint(request),
    code("outcome_unknown"),
  );

  const reopened = new DraftTransactionStore(
    setup.projects,
    setup.projectStore,
  );
  const recovered = await reopened.snapshot(setup.baseline.project.project_id);
  assert.equal(
    recovered.current_pass_checkpoint?.request_id,
    request.request_id,
  );
  const retry = await reopened.recordPassCheckpoint(request);
  assert.equal(retry.replayed, true);
  assert.deepEqual(
    retry.current_pass_checkpoint,
    recovered.current_pass_checkpoint,
  );
});

test("reopen fails closed when a committed transaction is altered", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  await store.applyManual(trim(initial));
  const journal = join(
      projects,
      baseline.project.project_id,
      "draft",
      "journal",
    ),
    entries = await readdir(journal),
    committed = entries.find((entry) => /^\d{12}\..+\.json$/u.test(entry));
  assert.ok(committed);
  const path = join(journal, committed),
    record = JSON.parse(await readFile(path, "utf8")) as Record<
      string,
      unknown
    >;
  record.reason = "Altered after commit.";
  await writeFile(path, JSON.stringify(record), "utf8");
  await assert.rejects(
    new DraftTransactionStore(projects, projectStore).snapshot(
      baseline.project.project_id,
    ),
    code("storage"),
  );
});

test("pending writes are ignored while a post-rename crash replays exactly once", async () => {
  const before = await fixture();
  let beforeCrash = true;
  const pendingStore = new DraftTransactionStore(
    before.projects,
    before.projectStore,
    dependencies({
      afterPendingWrite: async () => {
        if (beforeCrash) {
          beforeCrash = false;
          throw new Error("synthetic precommit crash");
        }
      },
    }),
  );
  const pendingInitial = (
    await pendingStore.snapshot(before.baseline.project.project_id)
  ).draft;
  await assert.rejects(
    pendingStore.applyManual(trim(pendingInitial)),
    code("storage"),
  );
  assert.equal(
    (
      await new DraftTransactionStore(
        before.projects,
        before.projectStore,
      ).snapshot(before.baseline.project.project_id)
    ).draft.draft_sequence,
    0,
  );

  const after = await fixture();
  let afterCrash = true;
  const committedStore = new DraftTransactionStore(
    after.projects,
    after.projectStore,
    dependencies({
      afterJournalCommit: async () => {
        if (afterCrash) {
          afterCrash = false;
          throw new Error("synthetic postcommit crash");
        }
      },
    }),
  );
  const committedInitial = (
    await committedStore.snapshot(after.baseline.project.project_id)
  ).draft;
  const request = trim(committedInitial);
  await assert.rejects(
    committedStore.applyManual(request),
    code("outcome_unknown"),
  );
  const recoveredStore = new DraftTransactionStore(
    after.projects,
    after.projectStore,
  );
  const recovered = await recoveredStore.snapshot(
    after.baseline.project.project_id,
  );
  assert.equal(recovered.draft.draft_sequence, 1);
  const retry = await recoveredStore.applyManual(request);
  assert.equal(retry.replayed, true);
  assert.equal(retry.draft.draft_sequence, 1);
});

test("concurrent edit and navigation share one root queue and preserve both commits", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const [navigation, edit] = await Promise.all([
    projectStore.navigate(baseline.project.project_id, "edit"),
    store.applyManual(trim(initial)),
  ]);
  assert.equal(navigation.project.workflow_step, "edit");
  assert.equal(edit.draft.draft_sequence, 1);
  assert.equal(
    (await projectStore.open(baseline.project.project_id)).project
      .workflow_step,
    "edit",
  );
  assert.deepEqual(
    (await store.snapshot(baseline.project.project_id)).draft,
    edit.draft,
  );
});

test("two writes from one head produce one commit and one stale rejection", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const [first, second] = await Promise.allSettled([
    store.applyManual(trim(initial)),
    store.applyCodex({ ...trim(initial), request_id: "request-trim-002" }),
  ]);
  assert.equal(first.status, "fulfilled");
  assert.equal(second.status, "rejected");
  if (second.status === "rejected") assert.ok(code("stale")(second.reason));
  assert.equal(
    (await store.snapshot(baseline.project.project_id)).draft.draft_sequence,
    1,
  );
});

test("transcript text corrections use the shared journal, Undo, Redo, and reopen", async () => {
  const { projects, projectStore, baseline, source } = await fixture();
  const sourceBytes = await readFile(source);
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const word = {
    source_id: baseline.source.source_id,
    transcript_id: "transcript-local-001",
    word_id: "word-local-000001",
    original_text: "helo",
    expected_text: "helo",
    replacement_text: "hello",
  };
  const corrected = await store.applyManual(
    trim(initial, {
      request_id: "request-transcript-correction-001",
      reason: "Correct transcript text; recorded audio is unchanged.",
      operations: [{ type: "transcript_edit", ...word }],
    }),
  );
  assert.equal(
    corrected.transaction.operations[0]?.operation_type,
    "transcript_edit",
  );
  assert.deepEqual(corrected.draft.timeline.transcript_edits, [
    {
      source_id: word.source_id,
      transcript_id: word.transcript_id,
      word_id: word.word_id,
      original_text: word.original_text,
      replacement_text: word.replacement_text,
    },
  ]);
  await assert.rejects(
    store.applyManual(
      trim(corrected.draft, {
        request_id: "request-transcript-correction-stale-001",
        operations: [
          {
            type: "transcript_edit",
            ...word,
            expected_text: "stale wording",
            replacement_text: "different",
          },
        ],
      }),
    ),
    code("conflict"),
  );
  const undone = await store.undoManual(
    undo(corrected.draft, corrected.transaction.transaction_id),
  );
  assert.equal(undone.draft.draft_sequence, 2);
  assert.equal(undone.draft.timeline.transcript_edits, undefined);
  const redone = await store.redoManual(
    redo(
      undone.draft,
      undone.transaction.transaction_id,
      "request-transcript-correction-redo-001",
    ),
  );
  assert.equal(redone.draft.draft_sequence, 3);
  assert.equal(
    redone.draft.timeline.transcript_edits?.[0]?.replacement_text,
    "hello",
  );
  const reopened = await new DraftTransactionStore(
    projects,
    projectStore,
  ).snapshot(baseline.project.project_id);
  assert.deepEqual(reopened.draft, redone.draft);
  assert.deepEqual(await readFile(source), sourceBytes);
});

test("transcript cuts retain exact word evidence in the shared reversible journal", async () => {
  const { projects, projectStore, baseline, source } = await fixture();
  const sourceBytes = await readFile(source);
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const cut = await store.applyManual(
    trim(initial, {
      request_id: "request-transcript-cut-001",
      pass_group: { pass_group_id: "pass-spoken-001", kind: "spoken_cut" },
      reason: "Remove the explicitly selected transcript words from the draft.",
      operations: [
        {
          type: "transcript_cut",
          source_id: baseline.source.source_id,
          transcript_id: "transcript-local-001",
          start_word_id: "word-local-000001",
          end_word_id: "word-local-000002",
          source_start_us: 200_000,
          source_end_us: 400_000,
          start_us: 200_000,
          end_us: 400_000,
        },
      ],
    }),
  );
  assert.equal(cut.draft.timeline.duration_us, 800_000);
  const operation = cut.transaction.operations[0];
  assert.ok(operation && operation.operation_type === "transcript_cut");
  assert.equal(operation.source_start_us, 200_000);
  assert.equal(operation.start_word_id, "word-local-000001");
  await assert.rejects(
    store.applyManual(
      trim(cut.draft, {
        request_id: "request-transcript-cut-bad-map-001",
        operations: [
          {
            type: "transcript_cut",
            source_id: baseline.source.source_id,
            transcript_id: "transcript-local-001",
            start_word_id: "word-local-000001",
            end_word_id: "word-local-000002",
            source_start_us: 200_000,
            source_end_us: 400_000,
            start_us: 201_000,
            end_us: 401_000,
          },
        ],
      }),
    ),
    code("conflict"),
  );
  const undone = await store.undoManual(
    undo(cut.draft, cut.transaction.transaction_id),
  );
  assert.equal(undone.draft.timeline.duration_us, 1_000_000);
  assert.deepEqual(undone.draft.timeline.clips, baseline.timeline.clips);
  const redone = await store.redoManual(
    redo(
      undone.draft,
      undone.transaction.transaction_id,
      "request-transcript-cut-redo-001",
    ),
  );
  assert.equal(redone.draft.timeline.duration_us, 800_000);
  assert.deepEqual(redone.draft.timeline.clips, cut.draft.timeline.clips);
  const reopenedAfterRedo = await new DraftTransactionStore(
    projects,
    projectStore,
  ).snapshot(baseline.project.project_id);
  assert.deepEqual(reopenedAfterRedo.draft, redone.draft);
  const restoredAgain = await new DraftTransactionStore(
    projects,
    projectStore,
  ).undoManual(
    undo(
      reopenedAfterRedo.draft,
      cut.transaction.transaction_id,
      "request-transcript-cut-final-undo-001",
    ),
  );
  assert.equal(restoredAgain.draft.timeline.duration_us, 1_000_000);
  const reopenedAfterRestore = await new DraftTransactionStore(
    projects,
    projectStore,
  ).snapshot(baseline.project.project_id);
  assert.deepEqual(reopenedAfterRestore.draft, restoredAgain.draft);
  assert.deepEqual(await readFile(source), sourceBytes);
});

test("zooms are reversible draft edits that survive reopen", async () => {
  const { projects, projectStore, baseline, source } = await fixture();
  const sourceBytes = await readFile(source);
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const zoom = {
    zoom_id: "zoom-001",
    source_id: baseline.source.source_id,
    source_start_us: 100_000,
    source_end_us: 700_000,
    center_x: 0.25,
    center_y: 0.75,
    scale: 2,
  };
  const pass = { pass_group_id: "pass-zoom-001", kind: "zoom" as const };
  const added = await store.applyManual(
    trim(initial, {
      request_id: "request-zoom-add-001",
      pass_group: pass,
      reason: "Zoom in on the settings button.",
      operations: [{ type: "set_zoom", zoom }],
    }),
  );
  assert.equal(added.transaction.operations[0]?.operation_type, "zoom");
  assert.deepEqual(added.draft.timeline.zooms, [zoom]);
  // A second zoom may not overlap the first in source time.
  await assert.rejects(
    store.applyManual(
      trim(added.draft, {
        request_id: "request-zoom-overlap-001",
        pass_group: pass,
        operations: [
          {
            type: "set_zoom",
            zoom: {
              ...zoom,
              zoom_id: "zoom-002",
              source_start_us: 400_000,
              source_end_us: 950_000,
            },
          },
        ],
      }),
    ),
    code("conflict"),
  );
  const changed = await store.applyManual(
    trim(added.draft, {
      request_id: "request-zoom-change-001",
      pass_group: pass,
      reason: "Zoom in further.",
      operations: [{ type: "set_zoom", zoom: { ...zoom, scale: 3 } }],
    }),
  );
  assert.equal(changed.draft.timeline.zooms?.[0]?.scale, 3);
  const removed = await store.applyManual(
    trim(changed.draft, {
      request_id: "request-zoom-remove-001",
      pass_group: pass,
      reason: "Remove the zoom.",
      operations: [{ type: "remove_zoom", zoom_id: "zoom-001" }],
    }),
  );
  assert.equal(removed.draft.timeline.zooms, undefined);
  await assert.rejects(
    store.applyManual(
      trim(removed.draft, {
        request_id: "request-zoom-remove-002",
        pass_group: pass,
        operations: [{ type: "remove_zoom", zoom_id: "zoom-001" }],
      }),
    ),
    code("conflict"),
  );
  const undone = await store.undoManual(
    undo(
      removed.draft,
      removed.transaction.transaction_id,
      "request-zoom-undo-001",
    ),
  );
  assert.equal(undone.draft.timeline.zooms?.[0]?.scale, 3);
  const redone = await store.redoManual(
    redo(
      undone.draft,
      undone.transaction.transaction_id,
      "request-zoom-redo-001",
    ),
  );
  assert.equal(redone.draft.timeline.zooms, undefined);
  const reopened = await new DraftTransactionStore(
    projects,
    projectStore,
  ).snapshot(baseline.project.project_id);
  assert.deepEqual(reopened.draft, redone.draft);
  assert.deepEqual(await readFile(source), sourceBytes);
});

test("speed-ups are exact, reversible clip-map edits that survive reopen", async () => {
  const { projects, projectStore, baseline, source } = await fixture();
  const sourceBytes = await readFile(source);
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const pass = { pass_group_id: "pass-speed-001", kind: "speed" as const };
  const sped = await store.applyManual(
    trim(initial, {
      request_id: "request-speed-001",
      pass_group: pass,
      reason: "Speed up the typing.",
      operations: [
        { type: "set_speed", start_us: 200_000, end_us: 600_000, speed: 2 },
      ],
    }),
  );
  assert.equal(sped.transaction.operations[0]?.operation_type, "speed");
  const spans = (draft: typeof sped.draft) =>
    draft.timeline.clips.map((clip) => [
      clip.source_start_us,
      clip.source_end_us,
      clip.timeline_start_us,
      clip.timeline_end_us,
      clip.speed ?? 1,
    ]);
  assert.deepEqual(spans(sped.draft), [
    [0, 200_000, 0, 200_000, 1],
    [200_000, 600_000, 200_000, 400_000, 2],
    [600_000, 1_000_000, 400_000, 800_000, 1],
  ]);
  assert.equal(sped.draft.timeline.duration_us, 800_000);
  // The same speed again is not an edit.
  await assert.rejects(
    store.applyManual(
      trim(sped.draft, {
        request_id: "request-speed-002",
        pass_group: pass,
        operations: [
          { type: "set_speed", start_us: 250_000, end_us: 350_000, speed: 2 },
        ],
      }),
    ),
    code("conflict"),
  );
  // Splitting and cutting inside the sped-up clip map output time exactly.
  const fast = sped.draft.timeline.clips[1]!;
  const split = await store.applyManual(
    trim(sped.draft, {
      request_id: "request-speed-split-001",
      pass_group: { pass_group_id: "pass-manual-001", kind: "manual" },
      operations: [
        { type: "split", clip_id: fast.clip_id, timeline_position_us: 300_000 },
      ],
    }),
  );
  assert.deepEqual(spans(split.draft).slice(1, 3), [
    [200_000, 400_000, 200_000, 300_000, 2],
    [400_000, 600_000, 300_000, 400_000, 2],
  ]);
  const cut = await store.applyManual(
    trim(split.draft, {
      request_id: "request-speed-cut-001",
      pass_group: { pass_group_id: "pass-manual-002", kind: "manual" },
      operations: [
        { type: "ripple_delete", start_us: 250_000, end_us: 350_000 },
      ],
    }),
  );
  assert.deepEqual(spans(cut.draft), [
    [0, 200_000, 0, 200_000, 1],
    [200_000, 300_000, 200_000, 250_000, 2],
    [500_000, 600_000, 250_000, 300_000, 2],
    [600_000, 1_000_000, 300_000, 700_000, 1],
  ]);
  // Back to normal speed over everything; an odd length at 3× rounds up.
  const normal = await store.applyManual(
    trim(cut.draft, {
      request_id: "request-speed-normal-001",
      pass_group: pass,
      operations: [
        { type: "set_speed", start_us: 0, end_us: 700_000, speed: 1 },
      ],
    }),
  );
  assert.ok(
    normal.draft.timeline.clips.every((clip) => clip.speed === undefined),
  );
  assert.equal(normal.draft.timeline.duration_us, 800_000);
  const triple = await store.applyManual(
    trim(normal.draft, {
      request_id: "request-speed-003",
      pass_group: pass,
      operations: [
        { type: "set_speed", start_us: 0, end_us: 800_000, speed: 3 },
      ],
    }),
  );
  assert.deepEqual(
    spans(triple.draft).map((span) => span[3]! - span[2]!),
    [66_667, 33_334, 33_334, 133_334],
  );
  const undone = await store.undoManual(
    undo(
      triple.draft,
      triple.transaction.transaction_id,
      "request-speed-undo-001",
    ),
  );
  assert.deepEqual(undone.draft.timeline, normal.draft.timeline);
  const reopened = await new DraftTransactionStore(
    projects,
    projectStore,
  ).snapshot(baseline.project.project_id);
  assert.deepEqual(reopened.draft, undone.draft);
  assert.deepEqual(await readFile(source), sourceBytes);
});

test("graphics are reversible draft edits that survive reopen", async () => {
  const { projects, projectStore, baseline, source } = await fixture();
  const sourceBytes = await readFile(source);
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const graphic = {
    graphic_id: "graphic-001",
    name: "Title card",
    source_id: baseline.source.source_id,
    source_us: 100_000,
    duration_us: 500_000,
    layer: 0,
    html: '<h1 class="t">Hello</h1>',
    css: ".t { color: white; animation: in 400ms ease-out both } @keyframes in { from { opacity: 0 } }",
  };
  const pass = {
    pass_group_id: "pass-graphics-001",
    kind: "graphics" as const,
  };
  const added = await store.applyManual(
    trim(initial, {
      request_id: "request-graphic-add-001",
      pass_group: pass,
      reason: "Add a title card.",
      operations: [{ type: "set_graphic", graphic }],
    }),
  );
  assert.equal(added.transaction.operations[0]?.operation_type, "graphic");
  assert.deepEqual(added.draft.timeline.graphics, [graphic]);
  // Unsafe content and moments outside the source are refused.
  for (const bad of [
    { ...graphic, html: "<script>1</script>" },
    { ...graphic, source_us: 5_000_000 },
  ])
    await assert.rejects(async () =>
      store.applyManual(
        trim(added.draft, {
          request_id: `request-graphic-bad-${bad.source_us}-${bad.html.length}`,
          pass_group: pass,
          operations: [{ type: "set_graphic", graphic: bad }],
        }),
      ),
    );
  const changed = await store.applyManual(
    trim(added.draft, {
      request_id: "request-graphic-change-001",
      pass_group: pass,
      reason: "Longer title.",
      operations: [
        { type: "set_graphic", graphic: { ...graphic, duration_us: 800_000 } },
      ],
    }),
  );
  assert.equal(changed.draft.timeline.graphics?.[0]?.duration_us, 800_000);
  const removed = await store.applyManual(
    trim(changed.draft, {
      request_id: "request-graphic-remove-001",
      pass_group: pass,
      reason: "Remove the title.",
      operations: [{ type: "remove_graphic", graphic_id: "graphic-001" }],
    }),
  );
  assert.equal(removed.draft.timeline.graphics, undefined);
  const undone = await store.undoManual(
    undo(
      removed.draft,
      removed.transaction.transaction_id,
      "request-graphic-undo-001",
    ),
  );
  assert.equal(undone.draft.timeline.graphics?.[0]?.duration_us, 800_000);
  const reopened = await new DraftTransactionStore(
    projects,
    projectStore,
  ).snapshot(baseline.project.project_id);
  assert.deepEqual(reopened.draft, undone.draft);
  assert.deepEqual(await readFile(source), sourceBytes);
});

test("transitions are reversible draft edits tied to a cut and survive reopen", async () => {
  const { projects, projectStore, baseline, source } = await fixture();
  const sourceBytes = await readFile(source);
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const pass = {
    pass_group_id: "pass-transition-001",
    kind: "graphics" as const,
  };
  // Cutting 0.3 to 0.5 s leaves a real cut at 0.3 s of the output; the
  // incoming clip starts at 0.5 s of the source.
  const cut = await store.applyManual(
    trim(initial, {
      request_id: "request-transition-cut-001",
      pass_group: { pass_group_id: "pass-manual-001", kind: "manual" },
      operations: [
        { type: "ripple_delete", start_us: 300_000, end_us: 500_000 },
      ],
    }),
  );
  const transition = {
    transition_id: "transition-001",
    source_id: baseline.source.source_id,
    source_us: 500_000,
    kind: "dip" as const,
    duration_us: 400_000,
    color: "#000000",
  };
  const added = await store.applyManual(
    trim(cut.draft, {
      request_id: "request-transition-add-001",
      pass_group: pass,
      reason: "Dip through black at the cut.",
      operations: [{ type: "set_transition", transition }],
    }),
  );
  assert.equal(added.transaction.operations[0]?.operation_type, "transition");
  assert.deepEqual(added.draft.timeline.transitions, [transition]);
  // A second transition at the same cut replaces the first.
  const replaced = await store.applyManual(
    trim(added.draft, {
      request_id: "request-transition-replace-001",
      pass_group: pass,
      operations: [
        {
          type: "set_transition",
          transition: {
            ...transition,
            transition_id: "transition-002",
            kind: "iris" as const,
          },
        },
      ],
    }),
  );
  assert.deepEqual(
    replaced.draft.timeline.transitions?.map((item) => item.transition_id),
    ["transition-002"],
  );
  // Setting exactly the same thing again, a moment outside the source and
  // removing one that does not exist are refused.
  for (const bad of [
    {
      type: "set_transition" as const,
      transition: replaced.draft.timeline.transitions![0]!,
    },
    {
      type: "set_transition" as const,
      transition: { ...transition, source_us: 5_000_000 },
    },
    { type: "remove_transition" as const, transition_id: "transition-404" },
  ])
    await assert.rejects(async () =>
      store.applyManual(
        trim(replaced.draft, {
          request_id: `request-transition-bad-${bad.type}-${JSON.stringify(bad).length}`,
          pass_group: pass,
          operations: [bad],
        }),
      ),
    );
  const removed = await store.applyManual(
    trim(replaced.draft, {
      request_id: "request-transition-remove-001",
      pass_group: pass,
      operations: [
        { type: "remove_transition", transition_id: "transition-002" },
      ],
    }),
  );
  assert.equal(removed.draft.timeline.transitions, undefined);
  const undone = await store.undoManual(
    undo(
      removed.draft,
      removed.transaction.transaction_id,
      "request-transition-undo-001",
    ),
  );
  assert.deepEqual(undone.draft.timeline.transitions, [
    { ...transition, transition_id: "transition-002", kind: "iris" },
  ]);
  const reopened = await new DraftTransactionStore(
    projects,
    projectStore,
  ).snapshot(baseline.project.project_id);
  assert.deepEqual(reopened.draft, undone.draft);
  assert.deepEqual(await readFile(source), sourceBytes);
});

test("sound layers are reversible draft edits that survive reopen", async () => {
  const { projects, projectStore, baseline, source } = await fixture();
  const sourceBytes = await readFile(source);
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const music = {
    sound_id: "sound-music-001",
    name: "Intro music",
    kind: "music" as const,
    asset_id: "asset-music-001",
    asset_sha256: "a".repeat(64),
    asset_start_us: 0,
    duration_us: 900_000,
    start: { type: "output" as const, start_us: 0 },
    gain_db: -18,
    fade_in_us: 100_000,
    fade_out_us: 200_000,
    duck_db: 12,
    loop: true,
  };
  const effect = {
    ...music,
    sound_id: "sound-effect-001",
    name: "Whoosh",
    kind: "effect" as const,
    asset_id: "asset-effect-001",
    asset_sha256: "b".repeat(64),
    duration_us: 300_000,
    start: {
      type: "source" as const,
      source_id: baseline.source.source_id,
      source_us: 400_000,
    },
    gain_db: -6,
    fade_in_us: 0,
    fade_out_us: 0,
    duck_db: 0,
    loop: false,
  };
  const pass = { pass_group_id: "pass-sounds-001", kind: "audio" as const };
  const added = await store.applyManual(
    trim(initial, {
      request_id: "request-sound-add-001",
      pass_group: pass,
      reason: "Add a music bed.",
      operations: [{ type: "set_sound", sound: music }],
    }),
  );
  assert.equal(added.transaction.operations[0]?.operation_type, "sound");
  assert.deepEqual(added.draft.timeline.sounds, [music]);
  const second = await store.applyManual(
    trim(added.draft, {
      request_id: "request-sound-add-002",
      pass_group: pass,
      reason: "Add a whoosh.",
      operations: [{ type: "set_sound", sound: effect }],
    }),
  );
  // Layers are kept in a stable order by id.
  assert.deepEqual(
    second.draft.timeline.sounds?.map((sound) => sound.sound_id),
    ["sound-effect-001", "sound-music-001"],
  );
  // Malformed layers, a source moment outside its source, fades longer than
  // the layer, a repeat of the same layer and an unknown removal are refused.
  let attempt = 0;
  for (const operation of [
    { type: "set_sound" as const, sound: { ...music, gain_db: 13 } },
    { type: "set_sound" as const, sound: { ...music, duration_us: 10 } },
    {
      type: "set_sound" as const,
      sound: { ...music, fade_in_us: 800_000, fade_out_us: 800_000 },
    },
    {
      type: "set_sound" as const,
      sound: {
        ...effect,
        start: { ...effect.start, source_us: 5_000_000 },
      },
    },
    { type: "set_sound" as const, sound: { ...music, extra: true } as never },
    { type: "set_sound" as const, sound: music },
    { type: "remove_sound" as const, sound_id: "sound-missing-001" },
  ])
    await assert.rejects(async () =>
      store.applyManual(
        trim(second.draft, {
          request_id: `request-sound-bad-${++attempt}`,
          pass_group: pass,
          operations: [operation],
        }),
      ),
    );
  const changed = await store.applyManual(
    trim(second.draft, {
      request_id: "request-sound-change-001",
      pass_group: pass,
      reason: "Quieter music.",
      operations: [{ type: "set_sound", sound: { ...music, gain_db: -24 } }],
    }),
  );
  assert.equal(
    changed.draft.timeline.sounds?.find(
      (sound) => sound.sound_id === "sound-music-001",
    )?.gain_db,
    -24,
  );
  const removed = await store.applyManual(
    trim(changed.draft, {
      request_id: "request-sound-remove-001",
      pass_group: pass,
      reason: "Remove the whoosh.",
      operations: [{ type: "remove_sound", sound_id: "sound-effect-001" }],
    }),
  );
  assert.deepEqual(
    removed.draft.timeline.sounds?.map((sound) => sound.sound_id),
    ["sound-music-001"],
  );
  const undone = await store.undoManual(
    undo(
      removed.draft,
      removed.transaction.transaction_id,
      "request-sound-undo-001",
    ),
  );
  assert.equal(undone.draft.timeline.sounds?.length, 2);
  const redone = await store.redoManual(
    redo(
      undone.draft,
      undone.transaction.transaction_id,
      "request-sound-redo-001",
    ),
  );
  assert.equal(redone.draft.timeline.sounds?.length, 1);
  const reopened = await new DraftTransactionStore(
    projects,
    projectStore,
  ).snapshot(baseline.project.project_id);
  assert.deepEqual(reopened.draft, redone.draft);
  assert.deepEqual(await readFile(source), sourceBytes);
});

test("part gains are reversible draft edits that survive reopen", async () => {
  const { projects, projectStore, baseline, source } = await fixture();
  const sourceBytes = await readFile(source);
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const gain = {
    gain_id: "gain-001",
    source_id: baseline.source.source_id,
    source_start_us: 200_000,
    source_end_us: 500_000,
    gain_db: -6,
  };
  const pass = { pass_group_id: "pass-gain-001", kind: "audio" as const };
  const added = await store.applyManual(
    trim(initial, {
      request_id: "request-gain-add-001",
      pass_group: pass,
      reason: "Quieter part.",
      operations: [{ type: "set_gain", gain }],
    }),
  );
  assert.equal(added.transaction.operations[0]?.operation_type, "gain");
  assert.deepEqual(added.draft.timeline.gains, [gain]);
  const second = await store.applyManual(
    trim(added.draft, {
      request_id: "request-gain-add-002",
      pass_group: pass,
      operations: [
        {
          type: "set_gain",
          gain: {
            ...gain,
            gain_id: "gain-002",
            source_start_us: 600_000,
            source_end_us: 900_000,
            gain_db: 4.5,
          },
        },
      ],
    }),
  );
  assert.deepEqual(
    second.draft.timeline.gains?.map((item) => item.gain_id),
    ["gain-001", "gain-002"],
  );
  // 0 dB, out of range, off-step, too short, overlapping, outside the
  // source, unknown fields, an unchanged repeat and an unknown removal fail.
  let attempt = 0;
  for (const operation of [
    { type: "set_gain" as const, gain: { ...gain, gain_db: 0 } },
    { type: "set_gain" as const, gain: { ...gain, gain_db: 12.5 } },
    { type: "set_gain" as const, gain: { ...gain, gain_db: -24.5 } },
    { type: "set_gain" as const, gain: { ...gain, gain_db: 3.25 } },
    {
      type: "set_gain" as const,
      gain: { ...gain, gain_id: "gain-003", source_end_us: 250_000 },
    },
    {
      type: "set_gain" as const,
      gain: { ...gain, gain_id: "gain-003", source_start_us: 400_000 },
    },
    {
      type: "set_gain" as const,
      gain: {
        ...gain,
        gain_id: "gain-003",
        source_start_us: 800_000,
        source_end_us: 9_000_000_000,
      },
    },
    { type: "set_gain" as const, gain: { ...gain, extra: 1 } as never },
    { type: "set_gain" as const, gain },
    { type: "remove_gain" as const, gain_id: "gain-missing" },
  ])
    await assert.rejects(async () =>
      store.applyManual(
        trim(second.draft, {
          request_id: `request-gain-bad-${++attempt}`,
          pass_group: pass,
          operations: [operation],
        }),
      ),
    );
  const changed = await store.applyManual(
    trim(second.draft, {
      request_id: "request-gain-change-001",
      pass_group: pass,
      operations: [{ type: "set_gain", gain: { ...gain, gain_db: -12 } }],
    }),
  );
  assert.equal(changed.draft.timeline.gains?.[0]?.gain_db, -12);
  const removed = await store.applyManual(
    trim(changed.draft, {
      request_id: "request-gain-remove-001",
      pass_group: pass,
      operations: [{ type: "remove_gain", gain_id: "gain-002" }],
    }),
  );
  assert.deepEqual(
    removed.draft.timeline.gains?.map((item) => item.gain_id),
    ["gain-001"],
  );
  const undone = await store.undoManual(
    undo(
      removed.draft,
      removed.transaction.transaction_id,
      "request-gain-undo-001",
    ),
  );
  assert.equal(undone.draft.timeline.gains?.length, 2);
  const redone = await store.redoManual(
    redo(
      undone.draft,
      undone.transaction.transaction_id,
      "request-gain-redo-001",
    ),
  );
  assert.deepEqual(
    redone.draft.timeline.gains?.map((item) => item.gain_id),
    ["gain-001"],
  );
  const reopened = await new DraftTransactionStore(
    projects,
    projectStore,
  ).snapshot(baseline.project.project_id);
  assert.deepEqual(reopened.draft, redone.draft);
  assert.deepEqual(await readFile(source), sourceBytes);
});

test("caption and audio choices are undoable draft edits that survive reopen", async () => {
  const { projects, projectStore, baseline } = await fixture();
  const store = new DraftTransactionStore(
    projects,
    projectStore,
    dependencies(),
  );
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  assert.equal(initial.timeline.captions, undefined);
  const captions = {
    enabled: true,
    style: "highlight" as const,
    size: "large" as const,
    position: "bottom" as const,
    burnIn: true,
  };
  const on = await store.applyClaude(
    trim(initial, {
      request_id: "request-captions-001",
      pass_group: { pass_group_id: "pass-captions-001", kind: "captions" },
      reason: "Turn captions on.",
      operations: [{ type: "set_captions", captions }],
    }),
  );
  assert.equal(on.transaction.origin, "claude");
  assert.deepEqual(on.transaction.operations[0], {
    schema_version: "1.0",
    operation_id: on.transaction.operations[0]!.operation_id,
    operation_type: "captions",
    before: null,
    after: captions,
    inverse: {
      type: "restore_captions",
      captions: null,
      expected_after_sha256: (
        on.transaction.operations[0] as {
          inverse: { expected_after_sha256: string };
        }
      ).inverse.expected_after_sha256,
    },
  });
  assert.deepEqual(on.draft.timeline.captions, captions);
  // Setting the same choice again is a conflict, not an empty edit.
  await assert.rejects(
    async () =>
      store.applyManual(
        trim(on.draft, {
          request_id: "request-captions-002",
          pass_group: { pass_group_id: "pass-captions-002", kind: "captions" },
          operations: [{ type: "set_captions", captions }],
        }),
      ),
    code("conflict"),
  );
  for (const bad of [
    { ...captions, style: "neon" },
    { ...captions, extra: true },
  ])
    await assert.rejects(async () =>
      store.applyManual(
        trim(on.draft, {
          request_id: `request-captions-bad-${JSON.stringify(bad).length}`,
          pass_group: { pass_group_id: "pass-captions-003", kind: "captions" },
          operations: [{ type: "set_captions", captions: bad as never }],
        }),
      ),
    );
  const audio = await store.applyManual(
    trim(on.draft, {
      request_id: "request-audio-001",
      pass_group: { pass_group_id: "pass-audio-001", kind: "audio" },
      reason: "Even out loudness.",
      operations: [
        { type: "set_audio", audio: { normalize: true, denoise: false } },
      ],
    }),
  );
  assert.deepEqual(audio.draft.timeline.audio, {
    normalize: true,
    denoise: false,
  });
  assert.equal(audio.draft.timeline.duration_us, initial.timeline.duration_us);
  assert.deepEqual(audio.draft.timeline.clips, initial.timeline.clips);
  const undoneAudio = await store.undoManual(
    undo(
      audio.draft,
      audio.transaction.transaction_id,
      "request-audio-undo-001",
    ),
  );
  assert.equal(undoneAudio.draft.timeline.audio, undefined);
  const undoneCaptions = await store.undoManual(
    undo(
      undoneAudio.draft,
      on.transaction.transaction_id,
      "request-captions-undo-001",
    ),
  );
  assert.equal(undoneCaptions.draft.timeline.captions, undefined);
  const redone = await store.redoManual(
    redo(
      undoneCaptions.draft,
      undoneCaptions.transaction.transaction_id,
      "request-captions-redo-001",
    ),
  );
  assert.deepEqual(redone.draft.timeline.captions, captions);
  const reopened = await new DraftTransactionStore(
    projects,
    projectStore,
  ).snapshot(baseline.project.project_id);
  assert.deepEqual(reopened.draft, redone.draft);
});
