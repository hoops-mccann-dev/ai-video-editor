import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { Publisher } from "../../apps/desktop/src/publish.ts";
import {
  publishPlaybook,
  publishRunRequest,
  publishRunTools,
} from "../../apps/desktop/src/publish-playbook.ts";
import {
  claudeEditorMcpTools,
  claudeOnlyMcpTools,
} from "../../packages/codex-tools/src/mcp-tools.ts";
import {
  type CodexVideoEditToolError,
  CodexVideoEditToolService,
  claudeEditorToolNames,
  codexVideoEditToolNames,
} from "../../packages/codex-tools/src/service.ts";
import {
  assertPublishProposalAcceptRequest,
  assertPublishProposalRequest,
  assertPublishProposalView,
  proposalProblems,
} from "../../packages/domain/src/publish-proposal.ts";
import type { CaptionWord } from "../../packages/domain/src/captions.ts";
import type { PublishRequest } from "../../packages/domain/src/publish.ts";

const second = 1_000_000;
const projectId = "project-1";
const video: PublishRequest = {
  schema_version: "1.0",
  project_id: projectId,
  kind: "video",
  subject_id: projectId,
};

function talk(seconds: number): CaptionWord[] {
  const words: CaptionWord[] = [];
  const sentence = ["The", "focus", "tree", "needs", "balance."];
  for (let at = 0; at + 3 <= seconds; at += 3)
    sentence.forEach((text, index) =>
      words.push({
        text,
        startUs: at * second + index * 500_000,
        endUs: at * second + index * 500_000 + 400_000,
      }),
    );
  return words;
}

/** A proposal that holds for a 400 second edit; tests break one part at a time. */
function good() {
  return {
    titles: ["Why your focus tree feels unbalanced", "Balancing a focus tree"],
    description: "A walk through how I rebalanced the tree.",
    chapters: [
      { start_us: 0, title: "The problem" },
      { start_us: 90 * second, title: "The fix" },
      { start_us: 200 * second, title: "Testing it" },
    ],
    tags: ["skyforge", "mod", "focus tree"],
    posts: {
      x: "Rebalanced my focus tree.",
      reddit_title: "How I rebalanced a focus tree",
      reddit_body: "Notes on what changed.",
    },
    thumbnails: [
      { frame_time_us: 12 * second, overlay_text: "BROKEN?", idea: "The tree" },
      {
        frame_time_us: 250 * second,
        overlay_text: "FIXED",
        idea: "The result",
      },
    ],
  };
}

async function fixture(durationUs = 400 * second) {
  const base = resolve("test-results/publish-proposal");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "fixture-"));
  const videos = join(root, "Videos");
  const copied: string[] = [];
  const pages: string[] = [];
  const shown: string[] = [];
  let duration = durationUs;
  const publisher = new Publisher({
    root: join(root, "app"),
    videos: () => videos,
    context: async () => ({
      projectName: "Lantern Valley trailer",
      name: "Lantern Valley trailer",
      durationUs: duration,
      words: talk(400),
      markers: [{ timeUs: 50 * second, note: "the reveal" }],
    }),
    now: () => "2026-12-10T10:00:00.000Z",
    copy: (text) => copied.push(text),
    openPage: async (url) => {
      pages.push(url);
    },
    reveal: (target) => shown.push(target),
  });
  return {
    root,
    videos,
    publisher,
    copied,
    pages,
    shown,
    resize: (next: number) => {
      duration = next;
    },
  };
}

test("publish.propose is a Claude-only tool and raises Claude's inventory to forty-one", () => {
  assert.equal(claudeEditorToolNames.length, 41);
  assert.equal(codexVideoEditToolNames.length, 22);
  assert.ok(
    (claudeEditorToolNames as readonly string[]).includes("publish.propose"),
  );
  assert.equal(
    (codexVideoEditToolNames as readonly string[]).includes("publish.propose"),
    false,
  );
  assert.equal(
    claudeEditorMcpTools.filter((tool) => tool.name === "publish.propose")
      .length,
    1,
  );
});

test("every constant and choice in the publish.propose schema declares a string type", () => {
  const tool = claudeOnlyMcpTools.find((t) => t.name === "publish.propose")!;
  const walk = (node: unknown, path: string) => {
    if (!node || typeof node !== "object") return;
    const value = node as Record<string, unknown>;
    if ("const" in value || "enum" in value)
      assert.equal(value.type, "string", path);
    for (const [key, child] of Object.entries(value))
      walk(child, `${path}.${key}`);
  };
  walk(tool.inputSchema, tool.name);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.equal(tool.annotations.readOnlyHint, false);
  assert.equal(tool.annotations.openWorldHint, false);
});

test("a publishing run may only read, look and propose; every other tool is refused", () => {
  assert.deepEqual(
    [...publishRunTools].sort(),
    [
      "media.get_frames",
      "project.get_summary",
      "publish.propose",
      "timeline.get_summary",
      "transcript.get_range",
    ].sort(),
  );
  const writers = claudeEditorMcpTools
    .filter((tool) => !tool.annotations.readOnlyHint)
    .map((tool) => tool.name);
  // The only write tool the run keeps is the proposal, which edits nothing.
  assert.deepEqual(
    writers.filter((name) => publishRunTools.has(name)),
    ["publish.propose"],
  );
  for (const refused of [
    "cut.split",
    "cut.delete_range",
    "timeline.undo",
    "graphics.set",
    "captions.configure",
    "plan.set_text",
    "shorts.propose",
    "app.start_magic_edit",
    "app.go_to_step",
    "sound.set",
  ])
    assert.equal(publishRunTools.has(refused), false, refused);
  assert.match(publishPlaybook, /publish_propose/u);
  assert.match(publishPlaybook, /media_get_frames/u);
  assert.match(publishRunRequest("candidates"), /candidates/u);
});

test("a good proposal passes and keeps its parts", () => {
  const result = proposalProblems(good(), 400 * second);
  assert.deepEqual(result.problems, []);
  assert.equal(result.proposal?.chapters.length, 3);
  assert.equal(result.proposal?.thumbnails[1]?.frame_time_us, 250 * second);
  // Chapters are never moved to fit.
  assert.equal(result.proposal?.chapters[1]?.start_us, 90 * second);
  // A short edit may carry no chapters at all.
  const none = { ...good(), chapters: [] };
  assert.match(
    proposalProblems(none, 20 * second).problems.join(" "),
    /Thumbnail 2/u,
  );
  assert.deepEqual(
    proposalProblems(
      {
        ...none,
        thumbnails: good()
          .thumbnails.slice(0, 2)
          .map((t, i) => ({ ...t, frame_time_us: (i + 1) * 5 * second })),
      },
      20 * second,
    ).problems,
    [],
  );
});

test("bad chapter times are refused with a sentence the model can act on", () => {
  const withChapters = (chapters: { start_us: number; title: string }[]) =>
    proposalProblems({ ...good(), chapters }, 400 * second).problems.join(" ");
  // The first chapter is not at 0:00.
  assert.match(
    withChapters([
      { start_us: 5 * second, title: "A" },
      { start_us: 90 * second, title: "B" },
      { start_us: 200 * second, title: "C" },
    ]),
    /first chapter must start at 0:00/u,
  );
  // Not ascending.
  assert.match(
    withChapters([
      { start_us: 0, title: "A" },
      { start_us: 200 * second, title: "B" },
      { start_us: 90 * second, title: "C" },
    ]),
    /after the one before/u,
  );
  // Past the end of the edit.
  assert.match(
    withChapters([
      { start_us: 0, title: "A" },
      { start_us: 90 * second, title: "B" },
      { start_us: 500 * second, title: "C" },
    ]),
    /inside it/u,
  );
  // Closer than ten seconds.
  assert.match(
    withChapters([
      { start_us: 0, title: "A" },
      { start_us: 5 * second, title: "B" },
      { start_us: 200 * second, title: "C" },
    ]),
    /at least 10 seconds after/u,
  );
  // Too close to the end.
  assert.match(
    withChapters([
      { start_us: 0, title: "A" },
      { start_us: 90 * second, title: "B" },
      { start_us: 395 * second, title: "C" },
    ]),
    /10 seconds before the end/u,
  );
  // Fewer than three.
  assert.match(
    withChapters([
      { start_us: 0, title: "A" },
      { start_us: 90 * second, title: "B" },
    ]),
    /at least 3 chapters or none/u,
  );
  // A fractional time and an overlong chapter title.
  assert.ok(
    proposalProblems(
      { ...good(), chapters: [{ start_us: 0.5, title: "A" }] },
      400 * second,
    ).problems.length > 0,
  );
  assert.match(
    withChapters([
      { start_us: 0, title: "x".repeat(81) },
      { start_us: 90 * second, title: "B" },
      { start_us: 200 * second, title: "C" },
    ]),
    /title of 1 to 80/u,
  );
});

test("overlong or malformed text is refused against YouTube's limits", () => {
  const problems = (change: object) =>
    proposalProblems({ ...good(), ...change }, 400 * second).problems.join(" ");
  assert.match(problems({ titles: ["t".repeat(101)] }), /Title option 1/u);
  assert.match(problems({ titles: [] }), /1 to 5 title options/u);
  assert.match(problems({ description: "d".repeat(4801) }), /description/u);
  assert.match(problems({ tags: ["a,b"] }), /Tags must/u);
  assert.match(problems({ tags: Array(16).fill("tag") }), /Tags must/u);
  assert.match(problems({ posts: { x: "x".repeat(281) } }), /Post x/u);
  assert.match(
    problems({ posts: { reddit_title: "only a title" } }),
    /both reddit_title and reddit_body/u,
  );
  assert.match(problems({ posts: { facebook: "no" } }), /Posts may hold/u);
  assert.match(problems({ extra: 1 }), /Unknown field extra/u);
  assert.match(problems({ chapters: undefined }), /Chapters must be a list/u);
  // The description and its chapter list must fit together.
  assert.match(
    problems({ description: "d".repeat(4790) }),
    /together must be at most/u,
  );
});

test("thumbnail concepts must point at real frames of the edit", () => {
  const thumbs = (thumbnails: object[]) =>
    proposalProblems({ ...good(), thumbnails }, 400 * second).problems.join(
      " ",
    );
  const frame = { overlay_text: "X", idea: "y" };
  assert.match(
    thumbs([
      { ...frame, frame_time_us: 10 * second },
      { ...frame, frame_time_us: 400 * second },
    ]),
    /outside the edit/u,
  );
  assert.match(
    thumbs([
      { ...frame, frame_time_us: 10 * second },
      { ...frame, frame_time_us: 10 * second + 200_000 },
    ]),
    /within a second/u,
  );
  assert.match(
    thumbs([{ ...frame, frame_time_us: 10 * second }]),
    /2 or 3 thumbnail concepts/u,
  );
  assert.match(
    thumbs([
      { frame_time_us: 1 * second, overlay_text: "x".repeat(41), idea: "y" },
      { ...frame, frame_time_us: 90 * second },
    ]),
    /overlay_text of 1 to 40/u,
  );
});

test("the tool answers problems instead of failing so the run can correct them", async () => {
  const { root, publisher } = await fixture();
  try {
    const service = new CodexVideoEditToolService(
      projectId,
      {} as never,
      "claude",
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
      undefined,
      publisher,
    );
    const call = (extra: object) =>
      service.invoke("publish.propose", {
        schema_version: "1.0",
        project_id: projectId,
        ...good(),
        ...extra,
      }) as Promise<{ accepted: boolean; problems: string[]; summary: string }>;
    const refused = await call({
      chapters: [
        { start_us: 10 * second, title: "A" },
        { start_us: 90 * second, title: "B" },
        { start_us: 200 * second, title: "C" },
      ],
    });
    assert.equal(refused.accepted, false);
    assert.match(refused.problems.join(" "), /0:00/u);
    assert.match(refused.summary, /Fix the problems/u);
    // Nothing was stored by the refusal.
    assert.equal((await publisher.proposalView(video, false)).proposal, null);
    const kept = await call({});
    assert.equal(kept.accepted, true);
    assert.match(kept.summary, /nothing was published/u);
    // The call changes no publish text and publishes nothing.
    const view = await publisher.proposalView(video, false);
    assert.equal(view.kit, null);
    assert.equal(view.proposal?.titles[0], good().titles[0]);
    assert.deepEqual(view.proposal?.accepted, []);
    // Unknown keys and a wrong project are rejected outright.
    await assert.rejects(
      call({ upload: true }),
      (error: Error) =>
        (error as CodexVideoEditToolError).code === "invalid_request",
    );
    await assert.rejects(
      service.invoke("publish.propose", {
        ...good(),
        schema_version: "1.0",
        project_id: "other-project",
      }),
    );
    // Without a proposer (Codex, API providers) the tool is not offered.
    await assert.rejects(
      new CodexVideoEditToolService(projectId, {} as never, "codex").invoke(
        "publish.propose",
        { schema_version: "1.0", project_id: projectId, ...good() },
      ),
      (error: Error) =>
        (error as CodexVideoEditToolError).code === "tool_not_available",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("accepting writes only the chosen fields into the existing publish text", async () => {
  const { root, videos, publisher, copied, pages, shown } = await fixture();
  try {
    assert.deepEqual(await publisher.propose(projectId, good()), {
      accepted: true,
      problems: [],
    });
    const before = await publisher.proposalView(video, false);
    const proposal = before.proposal!;
    assert.equal(before.kit, null);
    // Title and tags only: the plain draft's other parts stay.
    const first = await publisher.acceptProposal({
      ...video,
      proposal_id: proposal.id,
      fields: ["title", "tags"],
      title_index: 1,
    });
    assert.equal(first.kit?.youtube.title, "Balancing a focus tree");
    assert.deepEqual(first.kit?.youtube.titleIdeas, [
      "Why your focus tree feels unbalanced",
    ]);
    assert.deepEqual(first.kit?.youtube.tags, [
      "skyforge",
      "mod",
      "focus tree",
    ]);
    assert.notEqual(first.kit?.youtube.intro, good().description);
    assert.notEqual(first.kit?.posts.x, good().posts.x);
    assert.deepEqual(first.proposal?.accepted, ["title", "tags"]);
    // More fields later.
    const second2 = await publisher.acceptProposal({
      ...video,
      proposal_id: proposal.id,
      fields: [
        "description",
        "chapters",
        "post_x",
        "post_reddit",
        "thumbnails",
      ],
    });
    assert.equal(second2.kit?.youtube.intro, good().description);
    assert.deepEqual(
      second2.kit?.youtube.chapters.map((c) => [c.startUs, c.title]),
      good().chapters.map((c) => [c.start_us, c.title]),
    );
    assert.equal(second2.kit?.posts.x, good().posts.x);
    assert.equal(second2.kit?.posts.redditTitle, good().posts.reddit_title);
    assert.equal(second2.kit?.posts.redditBody, good().posts.reddit_body);
    // Not chosen: LinkedIn and Discord keep the plain draft.
    assert.notEqual(second2.kit?.posts.linkedin, "");
    assert.equal(second2.kit?.youtube.title, "Balancing a focus tree");
    assert.equal(second2.kit?.writtenBy, "provider");
    assert.equal(second2.proposal?.accepted.length, 7);
    assertPublishProposalView(second2);
    // The saved publish files followed, and the stored text reads back.
    const folder = join(videos, "Urushi", "Lantern Valley trailer", "Publish");
    assert.deepEqual((await readdir(folder)).sort(), [
      "youtube.json",
      "youtube.md",
    ]);
    assert.equal(
      (await publisher.view(video)).kit?.youtube.title,
      "Balancing a focus tree",
    );
    // Nothing was uploaded, copied, opened or shown by any of this.
    assert.deepEqual([copied, pages, shown], [[], [], []]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("accepting refuses a missing field, a stale proposal and a changed edit", async () => {
  const { root, publisher, resize } = await fixture();
  try {
    await publisher.propose(projectId, {
      ...good(),
      posts: { x: "Only an X post." },
    });
    const proposal = (await publisher.proposalView(video, false)).proposal!;
    const accept = (fields: string[], id = proposal.id, index?: number) =>
      publisher.acceptProposal({
        ...video,
        proposal_id: id,
        fields: fields as never,
        ...(index === undefined ? {} : { title_index: index }),
      });
    await assert.rejects(accept(["post_linkedin"]), /no LinkedIn post/u);
    await assert.rejects(accept(["post_reddit"]), /no Reddit post/u);
    await assert.rejects(accept(["title"], proposal.id, 4), /Choose one/u);
    await assert.rejects(accept(["title"], "someone-else"), /no longer there/u);
    // A refused accept leaves the publish text unwritten.
    assert.equal((await publisher.view(video)).kit, null);
    // The edit got shorter: the chapters could now point past its end.
    resize(100 * second);
    await assert.rejects(accept(["chapters"]), /edit changed/u);
    assert.equal((await publisher.view(video)).kit, null);
    // A new proposal replaces the old one.
    resize(400 * second);
    await publisher.propose(projectId, good());
    const next = (await publisher.proposalView(video, true)).proposal!;
    assert.notEqual(next.id, proposal.id);
    assert.equal((await publisher.proposalView(video, true)).running, true);
    await assert.rejects(accept(["title"]), /no longer there/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the chapter candidates name sentence starts and the person's markers", async () => {
  const { root, publisher } = await fixture();
  try {
    const text = await publisher.runRequest(projectId);
    assert.match(text, /400000000 microseconds long/u);
    assert.match(text, /- 0:00 \(start_us 0\)/u);
    assert.match(text, /the reveal/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("typed IPC accepts only a video request and known fields", () => {
  assertPublishProposalRequest(video);
  assert.throws(() =>
    assertPublishProposalRequest({ ...video, kind: "short" }),
  );
  assert.throws(() =>
    assertPublishProposalRequest({ ...video, subject_id: "other" }),
  );
  assert.throws(() => assertPublishProposalRequest({ ...video, extra: 1 }));
  const accept = {
    ...video,
    proposal_id: "abc123",
    fields: ["title", "thumbnails"],
    title_index: 2,
  };
  assertPublishProposalAcceptRequest(accept);
  for (const wrong of [
    { ...accept, fields: [] },
    { ...accept, fields: ["title", "title"] },
    { ...accept, fields: ["upload"] },
    { ...accept, title_index: 9 },
    { ...accept, title_index: -1 },
    { ...accept, proposal_id: "../x" },
    { ...accept, path: "C:/x" },
  ])
    assert.throws(() => assertPublishProposalAcceptRequest(wrong));
});

test("a rendered concept becomes the upload thumbnail and nothing else does", async () => {
  const { root, videos, publisher, resize } = await fixture();
  try {
    const use = (index: number, id = "whatever") =>
      publisher.useConcept({ ...video, concept_index: index, proposal_id: id });
    await assert.rejects(use(0), /no longer there/u);
    await publisher.propose(projectId, good());
    const id = (await publisher.proposalView(video, false)).proposal!.id;
    await assert.rejects(use(0, id), /not been drawn/u);
    await assert.rejects(use(2, id), /no such thumbnail concept/u);
    await assert.rejects(use(0), /no longer there/u);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const concept = await publisher.conceptFile(video, 1);
    await mkdir(join(concept, ".."), { recursive: true });
    await writeFile(concept, jpeg);
    // A picture without its proposal's stamp is not used.
    await assert.rejects(use(1, id), /not been drawn/u);
    await writeFile(`${concept}.proposal`, id);
    const view = await use(1, id);
    // No path goes back to the window.
    assert.deepEqual(view.folder, null);
    assert.equal(view.message, "Thumbnail saved.");
    const saved = join(concept, "..", "thumbnail.jpg");
    assert.deepEqual(await readFile(saved), jpeg);
    assert.ok(saved.startsWith(videos));
    // A new proposal makes the old picture stale: it is neither served nor used.
    await publisher.propose(projectId, {
      ...good(),
      titles: ["A different title"],
    });
    const next = (await publisher.proposalView(video, false)).proposal!.id;
    assert.notEqual(next, id);
    await assert.rejects(use(1, id), /no longer there/u);
    await assert.rejects(use(1, next), /not been drawn/u);
    assert.equal(await publisher.drawnConceptFile(video, 1), null);
    // A changed edit makes the concept stale.
    resize(100 * second);
    await assert.rejects(use(1, next), /edit changed/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
