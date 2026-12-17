import assert from "node:assert/strict";
import test from "node:test";
import {
  firstSentence,
  isNewProposal,
  moreTitles,
  offersField,
  proposalStale,
} from "../../apps/desktop/renderer/publish-proposal-ui.ts";
import type { PublishKit } from "../../packages/domain/src/publish.ts";
import type { PublishProposal } from "../../packages/domain/src/publish-proposal.ts";

const proposal: PublishProposal = {
  schema_version: "1.0",
  id: "p1",
  created_at: "2026-12-10T10:00:00.000Z",
  duration_us: 400_000_000,
  titles: ["First", "Second", "Third"],
  description: "About it.",
  chapters: [
    { start_us: 0, title: "A" },
    { start_us: 60_000_000, title: "B" },
    { start_us: 120_000_000, title: "C" },
  ],
  tags: ["skyforge"],
  posts: {},
  thumbnails: [
    { frame_time_us: 5_000_000, overlay_text: "WOW", idea: "Face" },
    { frame_time_us: 90_000_000, overlay_text: "Look", idea: "Map" },
  ],
  accepted: [],
};

function kit(over: Partial<PublishKit["youtube"]> = {}): PublishKit {
  return {
    youtube: {
      title: "First",
      intro: "Mine.",
      chapters: [],
      tags: [],
      titleIdeas: [],
      ...over,
    },
  } as unknown as PublishKit;
}

test("a proposal for an edit of another length is stale", () => {
  assert.equal(proposalStale(proposal, 400_000_000), false);
  assert.equal(proposalStale(proposal, 399_000_000), true);
});

test("more title ideas leave out the title in the field and keep proposal positions", () => {
  assert.deepEqual(moreTitles(proposal, " First "), [
    { index: 1, title: "Second" },
    { index: 2, title: "Third" },
  ]);
  assert.equal(moreTitles(proposal, "Other").length, 3);
});

test("a field is offered only when it differs from the publish text", () => {
  assert.equal(offersField(null, kit(), "tags"), false);
  assert.equal(offersField(proposal, null, "tags"), false);
  assert.equal(offersField(proposal, kit(), "description"), true);
  assert.equal(
    offersField(proposal, kit({ intro: " About it. " }), "description"),
    false,
  );
  assert.equal(offersField(proposal, kit(), "chapters"), true);
  assert.equal(
    offersField(
      proposal,
      kit({
        chapters: proposal.chapters.map((c) => ({
          startUs: c.start_us,
          title: c.title,
        })),
      }),
      "chapters",
    ),
    false,
  );
  assert.equal(
    offersField(proposal, kit({ tags: ["skyforge"] }), "tags"),
    false,
  );
  assert.equal(
    offersField({ ...proposal, chapters: [] }, kit(), "chapters"),
    false,
  );
});

test("first sentence keeps one quiet line", () => {
  assert.equal(
    firstSentence("Chapter 2 starts too late.\nTry again."),
    "Chapter 2 starts too late.",
  );
  assert.equal(firstSentence("No full stop"), "No full stop");
});

test("only a different proposal id counts as new", () => {
  assert.equal(isNewProposal(null, null), false);
  assert.equal(isNewProposal(null, proposal), true);
  assert.equal(isNewProposal(proposal, proposal), false);
  assert.equal(isNewProposal(proposal, { ...proposal, id: "p2" }), true);
});
