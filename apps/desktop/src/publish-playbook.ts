/**
 * How Claude writes the publishing package (roadmap D4, docs/59): a text run
 * that reads the edit and ends in one call of `publish.propose`. Main
 * enforces the tool set, checks the proposal itself, and the person accepts it
 * field by field; the run publishes and uploads nothing.
 */
export const publishPlaybook = `# Writing the publishing package

You write the YouTube publishing package for this finished edit: title options, a description, chapters, tags, posts and thumbnail concepts. You only read and propose; you do not change the edit, export, publish or upload anything.

1. Read edit.md in the workspace: the whole edit as spoken, each passage with its edit time in seconds in square brackets. Use those edit times; the other times in parentheses are recording times. Use project_get_summary and timeline_get_summary for the length. If creator-profile.md or plan.md exist, read them: the person's voice, audience and intent come from there, not from guessing. Do not look anything up; you cannot browse.
2. The request lists chapter candidates: the starts of sentences in the edit and the markers the person dropped while recording, with their notes. Chapters start where a thought starts, preferably at a candidate, and use the person's own marker notes when they have one.
3. Look before you choose thumbnails: call media_get_frames for the moments you are considering, and propose only frames you have seen: a clear face or subject, readable at small size, not mid-blink or mid-transition. Each concept gives the frame time (edit microseconds), at most six words of overlay text that add to the title instead of repeating it, and one sentence about the picture.
4. Titles: up to five options, your recommendation first, honest to what the video delivers, at most 100 characters. Description: an intro of a few sentences without hype, without chapters (the app adds them). Tags: at most 15, specific, no commas. Posts: only for the platforms where the video has something to say, each in the person's voice and within its limit: X 280, Reddit title and body together, LinkedIn, Discord.
5. Chapters: the first at 0 (start_us 0), each at least 10 seconds after the one before, the last at least 10 seconds before the end, at least three or none for a very short edit. Titles at most 80 characters, plain, no numbering.
6. Call publish_propose once with everything. If the answer lists problems, fix those and call again with the full package.
7. Reply with two or three sentences saying what you propose and which thumbnail frame you like best. Do not say anything is published or saved to YouTube; the person reviews and accepts each part.`;

/** Tools a publishing run may call: reading, looking and proposing. */
export const publishRunTools: ReadonlySet<string> = new Set([
  "project.get_summary",
  "timeline.get_summary",
  "transcript.get_range",
  "media.get_frames",
  "publish.propose",
]);

export const publishRunLabel = "Write the publishing package with Claude";
export const publishRunMaxTurns = 40;

/** The user message that starts the run, with the chapter candidates main found. */
export function publishRunRequest(candidates: string): string {
  return `Write the publishing package for this edit and propose it with publish_propose.\n\n${candidates}`;
}
