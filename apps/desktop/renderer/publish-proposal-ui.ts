import type { PublishKit } from "../../../packages/domain/src/publish.ts";
import type {
  PublishProposal,
  PublishProposalField,
} from "../../../packages/domain/src/publish-proposal.ts";

/**
 * Pure rules for the Publish dialog's parts that show Claude's proposed
 * package (docs/59). Nothing here touches the page or the publish text.
 */

/** A proposal made for an edit of another length can no longer be taken. */
export function proposalStale(
  proposal: PublishProposal,
  durationUs: number,
): boolean {
  return proposal.duration_us !== durationUs;
}

/** The proposal's titles other than the one in the field, with their place in the proposal. */
export function moreTitles(
  proposal: PublishProposal,
  currentTitle: string,
): { index: number; title: string }[] {
  const current = currentTitle.trim();
  return proposal.titles
    .map((title, index) => ({ index, title }))
    .filter((entry) => entry.title !== current);
}

/**
 * Whether a "Use Claude's" action is worth offering for a text field: the
 * proposal carries it and it differs from what is in the publish text now.
 */
export function offersField(
  proposal: PublishProposal | null,
  kit: PublishKit | null,
  field: Extract<PublishProposalField, "description" | "chapters" | "tags">,
): boolean {
  if (!proposal || !kit) return false;
  if (field === "description")
    return proposal.description.trim() !== kit.youtube.intro.trim();
  if (field === "chapters")
    return (
      proposal.chapters.length > 0 &&
      JSON.stringify(proposal.chapters.map((c) => [c.start_us, c.title])) !==
        JSON.stringify(kit.youtube.chapters.map((c) => [c.startUs, c.title]))
    );
  return (
    proposal.tags.length > 0 &&
    JSON.stringify(proposal.tags) !== JSON.stringify(kit.youtube.tags)
  );
}

/** The first sentence of a message, for a single quiet line. */
export function firstSentence(text: string): string {
  const flat = text.replace(/\s+/gu, " ").trim();
  const end = /[.!?](?:\s|$)/u.exec(flat);
  return end ? flat.slice(0, end.index + 1) : flat;
}

/** The concepts that can be drawn: the proposal's, at most three, as indexes. */
export function conceptIndexes(proposal: PublishProposal | null): number[] {
  return proposal ? proposal.thumbnails.map((_, index) => index) : [];
}

/** The caption under a concept's picture: its overlay words. */
export function conceptLabel(proposal: PublishProposal, index: number): string {
  return proposal.thumbnails[index]?.overlay_text ?? "";
}

/** Which of two views of the same project carries a newer proposal. */
export function isNewProposal(
  before: PublishProposal | null,
  after: PublishProposal | null,
): boolean {
  return !!after && after.id !== before?.id;
}
