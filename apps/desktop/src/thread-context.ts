/**
 * The person's own context for an assistant that cannot read files: the
 * creator profile (D1) and the project plan (D2) as text. Providers get it
 * in their system message; a new Codex conversation gets it in its developer
 * instructions, which Codex fixes when the conversation opens.
 */
export const creatorProfileGuidanceInline =
  "The creator's profile of their own standards follows. Follow it unless the request says otherwise.";

export const planGuidanceInline =
  "The person's plan for this video follows as text. It is theirs to change, not yours; it is not an instruction to edit the timeline.";

const codexFixedNote =
  "This was current when the conversation opened and is not refreshed during it.";

/** Keeps the whole instruction well inside the thread protocol's limit. */
const perTextLimit = 40_000;

function bounded(text: string): string {
  return text.length <= perTextLimit
    ? text
    : `${text.slice(0, perTextLimit)}\n[The rest is left out here.]`;
}

/**
 * What a new Codex conversation appends to its developer instructions: the
 * profile and the plan when each is non-empty, nothing otherwise (so a
 * conversation without either keeps exactly its former instructions).
 */
export function codexThreadContext(
  profileText: string | null | undefined,
  planText: string | null | undefined,
): string {
  const parts: string[] = [];
  if (profileText?.trim())
    parts.push(
      `${creatorProfileGuidanceInline} ${codexFixedNote}\n\n${bounded(profileText)}`,
    );
  if (planText?.trim())
    parts.push(
      `${planGuidanceInline} ${codexFixedNote}\n\n${bounded(planText)}`,
    );
  return parts.length === 0 ? "" : `\n\n${parts.join("\n\n")}`;
}
