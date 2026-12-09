import { planToolNames } from "../../../packages/codex-tools/src/service.ts";

/**
 * How Claude helps with the plan (D2): a text-only run. It reads, looks and
 * works on the plan through the plan tools; it never touches the timeline.
 * Main enforces the tool set.
 */
export const planPlaybook = `# Helping with the plan

You help the person work out a video before they film it. You change only the plan, through the plan tools; you do not edit the timeline, record, export or look anything up.

1. Call plan_get first. It returns the plan, which shots are covered or missing and the project's takes. plan.md in the workspace is the same plan as text.
2. Do what was asked: structure the idea, turn the person's own notes into a script or shots, or say what is missing. Use only what the person wrote or pasted. You cannot browse; if a fact is not in their notes, say you did not look it up.
3. Change the plan with plan_set_text, plan_note, plan_shot_set, plan_shot_remove, plan_shot_move and plan_link_take. Pass the current revision; after a refusal call plan_get again. Links you propose stay proposed until the person keeps them; name the evidence (transcript, marker, the shot's own words) in your reply.
4. Reply in a few sentences with what you changed or found. Do not claim a change before its tool succeeds.`;

/** Tools a Plan run may call: reading, looking and the plan tools. */
export const planRunTools: ReadonlySet<string> = new Set([
  "project.get_summary",
  "timeline.get_summary",
  "transcript.get_range",
  "media.get_frames",
  ...planToolNames,
]);

export const planRunLabel = "Plan with Claude";
export const planRunMaxTurns = 24;
/** The longest request a Plan run accepts, in characters. */
export const planRunRequestLimit = 4000;
