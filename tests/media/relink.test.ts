import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { MediaLibrary } from "../../packages/media-engine/src/library.ts";
import {
  MediaError,
  runProcess,
} from "../../packages/media-engine/src/process.ts";
import { ProjectStore } from "../../packages/project-store/src/store.ts";
import { DraftTransactionStore } from "../../packages/project-store/src/transactions.ts";
import type { ApplyDraftTransactionRequest } from "../../packages/domain/src/draft-transaction.ts";
import {
  assertProjectRelinkRequest,
  assertProjectSourceIssues,
} from "../../packages/domain/src/project-view.ts";

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** Every file under a folder (recursively) with its hash. */
async function tree(folder: string, prefix = ""): Promise<string[][]> {
  const found: string[][] = [];
  for (const entry of (await readdir(folder, { withFileTypes: true })).sort(
    (a, b) => a.name.localeCompare(b.name),
  )) {
    const name = prefix + entry.name;
    if (entry.isDirectory())
      found.push(...(await tree(join(folder, entry.name), name + "/")));
    else found.push([name, sha(await readFile(join(folder, entry.name)))]);
  }
  return found;
}

async function fixture() {
  const base = resolve("test-results/relink");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "fixture-"));
  const incoming = join(root, "incoming");
  await mkdir(incoming);
  const source = join(incoming, "tutorial part 1.mkv");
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
  const managed = join(root, "library", "assets", `${media.id}.media`);
  return { root, incoming, source, library, media, managed };
}

test("a source whose managed file is gone is reported, found by hash and put back", async () => {
  const { root, incoming, source, library, media, managed } = await fixture();
  const bytes = await readFile(source);
  assert.equal((await library.sourceHealth(media.id)).state, "ok");

  // The managed copy disappears (moved, deleted or renamed by a cleanup).
  await rename(managed, join(root, "elsewhere.bin"));
  const health = await library.sourceHealth(media.id);
  assert.deepEqual(health, {
    state: "missing",
    name: "tutorial part 1.mkv",
    sizeBytes: bytes.length,
  });
  await assert.rejects(
    new MediaLibrary(join(root, "library")).verifiedSource(media.id),
    (error: unknown) =>
      error instanceof MediaError && error.code === "SOURCE_MISSING",
  );

  // The original is still where it was imported from: found by content.
  assert.equal(await library.findRelinkCandidate(media.id), source);

  // Renamed in its own folder: found by size and hash, not by name.
  const renamed = join(incoming, "final cut.mkv");
  await rename(source, renamed);
  // A decoy of the same size and a different name must never be offered.
  const decoy = Buffer.from(bytes);
  decoy[decoy.length - 1] = decoy[decoy.length - 1]! ^ 0xff;
  await writeFile(join(incoming, "a decoy.mkv"), decoy);
  assert.equal(await library.findRelinkCandidate(media.id), renamed);

  // A same-size file with different content is refused and leaves nothing.
  await assert.rejects(
    library.relinkSource(media.id, join(incoming, "a decoy.mkv")),
    (error: unknown) =>
      error instanceof MediaError && error.code === "FIDELITY_MISMATCH",
  );
  await assert.rejects(
    library.relinkSource(media.id, join(root, "missing.mkv")),
    (error: unknown) =>
      error instanceof MediaError && error.code === "INVALID_INPUT",
  );
  // A refused file leaves no partial copy behind.
  assert.ok(
    !(await readdir(join(root, "library", "assets"))).some(
      (name) => name.endsWith(".relink-stage") || name.endsWith(".media"),
    ),
  );
  assert.equal((await library.sourceHealth(media.id)).state, "missing");

  // The right file is accepted from wherever it is; it stays untouched.
  const before = sha(await readFile(renamed));
  await library.relinkSource(media.id, renamed);
  assert.equal(sha(await readFile(renamed)), before);
  assert.equal(sha(await readFile(managed)), sha(bytes));
  assert.ok(
    !(await readdir(join(root, "library", "assets"))).some((name) =>
      name.endsWith(".relink-stage"),
    ),
  );
  assert.equal((await library.sourceHealth(media.id)).state, "ok");
  assert.equal(
    (await library.verifiedSource(media.id)).sha256,
    sha(bytes),
    "the placed copy verifies against the recorded hash",
  );
});

test("a managed file with other content is reported changed and can be replaced", async () => {
  const { root, source, library, media, managed } = await fixture();
  const bytes = await readFile(source);
  const damaged = Buffer.from(bytes);
  damaged[damaged.length - 1] = damaged[damaged.length - 1]! ^ 0xff;
  await writeFile(managed, damaged);
  assert.equal((await library.sourceHealth(media.id)).state, "changed");
  // Shorter content is changed too, without reading it.
  await writeFile(managed, bytes.subarray(0, bytes.length - 1));
  assert.equal((await library.sourceHealth(media.id)).state, "changed");
  await library.relinkSource(media.id, source);
  assert.equal((await library.sourceHealth(media.id)).state, "ok");
  assert.equal(sha(await readFile(managed)), sha(bytes));
  // Pointing at the managed file itself is not a source to copy from.
  await assert.rejects(
    library.relinkSource(media.id, managed),
    (error: unknown) =>
      error instanceof MediaError && error.code === "FIDELITY_MISMATCH",
  );
  await rm(root, { recursive: true, force: true });
});

function split(
  draft: Awaited<ReturnType<DraftTransactionStore["snapshot"]>>["draft"],
): ApplyDraftTransactionRequest {
  return {
    schema_version: "1.0",
    request_id: "request-split-relink",
    project_id: draft.project_id,
    draft_id: draft.draft_id,
    base_revision_id: draft.base_revision_id,
    expected_sequence: draft.draft_sequence,
    expected_timeline_sha256: draft.timeline_sha256,
    pass_group: { pass_group_id: "pass-manual-relink", kind: "manual" },
    reason: "Split the clip before the source goes missing.",
    operations: [
      {
        type: "split",
        clip_id: draft.timeline.clips[0]!.clip_id,
        timeline_position_us: 400_000,
      },
    ],
  };
}

test("a project with a missing video is listed as waiting and keeps its edits and Undo after relinking", async () => {
  const { root, source, library, media, managed } = await fixture();
  const projects = join(root, "projects");
  const store = new ProjectStore(projects, library);
  const created = await store.createFromMedia(media.id);
  const projectId = created.project.project_id;
  const drafts = new DraftTransactionStore(projects, store);
  const first = await drafts.snapshot(projectId);
  const applied = await drafts.applyManual(split(first.draft));
  assert.equal(applied.draft.timeline.clips.length, 2);
  const folder = join(projects, projectId);
  const recordsBefore = await tree(folder);
  assert.deepEqual(await store.unavailable(), []);

  await rename(managed, join(root, "moved-away.bin"));
  // The project no longer opens, but it is not lost: it is listed as waiting.
  assert.deepEqual(await store.list(), []);
  await assert.rejects(store.open(projectId));
  const waiting = await store.unavailable();
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0]!.projectId, projectId);
  assert.deepEqual(waiting[0]!.sources, [
    {
      sourceId: media.id,
      name: "tutorial part 1.mkv",
      state: "missing",
      sizeBytes: (await readFile(source)).length,
    },
  ]);
  // The renderer gets names and sizes only, never paths.
  const view = waiting.map((project) => ({
    id: project.projectId,
    name: project.name,
    sources: project.sources.map((item) => ({
      id: item.sourceId,
      name: item.name,
      state: item.state,
      sizeBytes: item.sizeBytes,
    })),
  }));
  assertProjectSourceIssues(view);
  assert.ok(!JSON.stringify(view).includes(root.replaceAll("\\", "\\\\")));
  assertProjectRelinkRequest({ id: projectId, sourceId: media.id });
  assert.throws(() =>
    assertProjectRelinkRequest({ id: projectId, sourceId: "/etc/passwd" }),
  );

  // A wrong file is refused; the right one restores the project untouched.
  const wrong = join(root, "wrong.mkv");
  await copyFile(source, wrong);
  await writeFile(wrong, Buffer.alloc(4, 7));
  await assert.rejects(library.relinkSource(media.id, wrong));
  assert.equal((await store.unavailable()).length, 1);
  await library.relinkSource(media.id, source);
  assert.deepEqual(await store.unavailable(), []);
  assert.equal((await store.list()).length, 1);

  const recordsAfter = await tree(folder);
  assert.deepEqual(recordsAfter, recordsBefore, "project files are unchanged");

  const reopened = new DraftTransactionStore(projects, store);
  const snapshot = await reopened.snapshot(projectId);
  assert.deepEqual(snapshot.draft, applied.draft);
  assert.equal(
    snapshot.undo_transaction_id,
    applied.transaction.transaction_id,
  );
  const undone = await reopened.undoManual({
    schema_version: "1.0",
    request_id: "request-undo-relink",
    project_id: projectId,
    draft_id: snapshot.draft.draft_id,
    base_revision_id: snapshot.draft.base_revision_id,
    expected_sequence: snapshot.draft.draft_sequence,
    expected_timeline_sha256: snapshot.draft.timeline_sha256,
    target_transaction_id: snapshot.undo_transaction_id!,
    reason: "Undo the split after the video was found again.",
  });
  assert.equal(undone.draft.timeline.clips.length, 1);
  assert.equal(undone.draft.timeline_sha256, created.revision.timeline_sha256);
});

test("a chosen folder is searched by size and hash, within bounds, without touching files", async () => {
  const { root, source, library, media, managed } = await fixture();
  const bytes = await readFile(source);
  await rename(managed, join(root, "elsewhere.bin"));
  const search = join(root, "search");
  const deep = join(search, "a", "b");
  await mkdir(deep, { recursive: true });
  // A same-size decoy and a smaller file are never offered.
  const decoy = Buffer.from(bytes);
  decoy[0] = decoy[0]! ^ 0xff;
  await writeFile(join(search, "decoy.mkv"), decoy);
  await writeFile(join(search, "small.mkv"), bytes.subarray(0, 10));
  assert.equal(await library.searchFolderForSource(media.id, search), null);

  // The right bytes under another name in a subfolder are found.
  const found = join(deep, "renamed take.mkv");
  await copyFile(source, found);
  const before = await tree(search);
  assert.equal(await library.searchFolderForSource(media.id, search), found);
  // Bounds: too shallow, too few entries, no time.
  assert.equal(
    await library.searchFolderForSource(media.id, search, { maxDepth: 1 }),
    null,
  );
  assert.equal(
    await library.searchFolderForSource(media.id, search, { maxEntries: 2 }),
    null,
  );
  assert.equal(
    await library.searchFolderForSource(media.id, search, { maxMs: -1 }),
    null,
  );
  // A relative folder is refused; a missing one finds nothing.
  await assert.rejects(library.searchFolderForSource(media.id, "search"));
  assert.equal(
    await library.searchFolderForSource(media.id, join(root, "nowhere")),
    null,
  );
  // A cancelled search stops.
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    library.searchFolderForSource(media.id, search, {
      signal: controller.signal,
    }),
  );
  // Searching changed nothing; relinking the found file restores the source.
  assert.deepEqual(await tree(search), before);
  await library.relinkSource(media.id, found);
  assert.equal((await library.sourceHealth(media.id)).state, "ok");
  assert.equal(sha(await readFile(found)), sha(bytes));
  assert.equal(sha(await readFile(source)), sha(bytes));
  await rm(root, { recursive: true, force: true });
});

test("the relink request accepts only the folder search switch", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const other = "22222222-2222-4222-8222-222222222222";
  assertProjectRelinkRequest({ id, sourceId: other, search: "folder" });
  assert.throws(() =>
    assertProjectRelinkRequest({ id, sourceId: other, search: "/tmp" }),
  );
  assert.throws(() =>
    assertProjectRelinkRequest({ id, sourceId: other, path: "/tmp" }),
  );
});
