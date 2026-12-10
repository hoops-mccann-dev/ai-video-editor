# D1: Creator profile (U-007)

## What it is

One editable local profile of the creator's standards. Magic Edit and the assistant read it on every run. It lives in the app's user data (`creator-profile.json`), never in a project folder and never in Git. Projects record only which profile revision a run used.

## Contents

Short fields, each optional, each with a plain default that equals today's behaviour:

| Area            | Fields                                                                                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pacing          | rough-cut preset (Natural, Balanced, Tight); longest pause kept; keep or cut retakes                                                                              |
| Captions        | on or off by default; style name; words per line; position                                                                                                        |
| Type            | display font and text font (Fontsource names); accent colour; brand colours                                                                                       |
| Music and sound | music under speech level; computer sound under voice level (B3 stems); sound effects on or off                                                                    |
| Motion          | zooms (none, gentle, punchy); transitions allowed; graphics density (few, normal, many)                                                                           |
| Voice           | target loudness (-14 or -16 LUFS); noise reduction strength                                                                                                       |
| Notes           | free text, up to 2,000 characters: standards that fit no field                                                                                                    |
| Lessons         | a list of short corrections, each with the date and where it came from (for example "Undo of a Claude zoom at 0:42"); the person keeps, edits or deletes each one |

## How it is used

- Magic Edit starts from the profile's preset and audio levels instead of the built-in defaults. A choice made in the run still wins for that run.
- Claude turns get the profile as a read-only `creator-profile.md` in the turn workspace and one line in the system guidance: follow it unless the person's request says otherwise. Codex and API providers get the same text in their instructions.
- Lessons are proposed, never added silently. When the person undoes an AI change or rewrites AI text, the app may offer one sentence to keep as a lesson; it is stored only on Keep.

## Where it is edited

Settings, a "Creator profile" section: the fields above as plain controls, the notes box and the lessons list. Export and import as a JSON file for moving to another PC. A UI preview comes first (project rule) before the section is built.

## Privacy

The profile is the owner's private preference data. It is never committed, never quoted in public docs, and leaves the PC only inside a model turn the person started (the same rule as project text).

## Built so far (backend)

- `packages/domain/src/creator-profile.ts`, `docs/schemas/creator_profile.schema.json`: the profile, strict validation, size limits, a revision.
- `apps/desktop/src/creator-profile.ts`: the store (`userData/creator-profile/creator-profile.json`, atomic write, stale-revision saves refused, export and import through native dialogs).
- IPC `creator-profile:get`, `:save`, `:export`, `:import`.
- Used now: the rough-cut preset when a run names none ("Edit my video"; a preset named in a run, button or tool call wins), a read-only `creator-profile.md` plus one guidance line for Claude turns, the same text in the API providers' system message.
- Stored but not applied by the app: loudness target (Magic Edit has no loudness target; only a per-project on/off and a per-export choice), computer sound under voice (B3 stems), pause length, retakes, captions, type, music level, zooms, transitions, graphics density, noise reduction. Claude and the API providers see them as text.
- The renderer's rough-cut select starts from the profile's preset (`initialRoughCutPreset`) unless the person chose one for that project; a missing or invalid profile leaves Balanced.
- Codex: a newly opened Codex conversation gets the profile text (and the plan text, D2) appended to its developer instructions, with a note that it was current when the conversation opened (`apps/desktop/src/thread-context.ts`, `DesktopCodex.openThread`). Codex fixes its instructions when a conversation opens, so only new threads get them: an already open conversation keeps the profile it opened with until it is closed and opened again. No profile (or one equal to the defaults) adds nothing.
- Lesson proposals (backend): when the person undoes an edit made by Claude, Codex or an API assistant (a direct Undo, `projects:manual-undo`; not manual or Magic Edit edits, and not the "Undo all" of a full edit or an undo of a whole kind), main keeps one pending proposal in memory (at most ten, oldest dropped, never persisted): a description such as "Undo of a Claude zoom at 0:42" and one sentence generated from the kind of change without a model ("Avoid zooms like the one at 0:42 unless asked."). Times are the change's own source or timeline moment. Nothing is stored until Keep: `creator-profile:lesson-keep` (id, optional edited text of at most 300 characters) appends it with today's date and the description as its source, through the profile store's limits (at most 50 lessons, one retry on a stale revision); `:lesson-dismiss` drops it; `:lesson-proposals` lists pending ones; `creator-profile:lesson-proposed` is pushed when one appears (`apps/desktop/src/lesson-proposals.ts`, `packages/domain/src/lesson-proposals.ts`). Kept lessons reach Claude (`creator-profile.md`), the API providers and new Codex conversations through the profile text. Rewrites of AI-written text are not detected yet.
- Pending: the Settings section and the offer to keep a lesson in the renderer (both need UI previews).

## Tests

- Domain: schema validation, defaults equal today's behaviour, size limits.
- Magic Edit: a profile preset changes the rough-cut plan; a run choice overrides it.
- Claude turn: the workspace holds `creator-profile.md`; no profile means no file and unchanged guidance.
- Lessons: an undo offers a lesson; nothing is stored without Keep.
- Native: Settings section edits persist across a restart.
