# D2: Plan step before recording

## What it is

An optional step where the person works out a video before filming it, with the assistant. It keeps five things in the project: the idea, research notes, the script or talking points, a shot list and a recording plan. Each shot can be linked to the take that covers it, so the person always sees what is filmed and what is still missing.

It is a plan, not an edit. It never changes the draft timeline and has no timeline Undo; it has its own history (see Data model).

## Where it sits

Today the stepper is Import, Magic Edit, Refine, Clips, Export (ADR 0031; stages in `packages/domain/src/project-view.ts`: `record_import`, `auto_edit`, `edit`, `clips`, `export`, `done`).

- Plan is a new first step, before Import. Stage name `plan`, shown as "Plan".
- It is optional. Home keeps "New recording", "Import video" and "Open project"; "New recording" opens the recording dialog as today. Plan is reached from a project's stepper and from a small "Plan a video" link on Home. A person who never opens it sees no change.
- Projects saved before this change open at their saved stage. A project with no plan shows Plan as "not started" and nothing else. No timeline migration.
- Recording stays in the Import step. When a plan has shots, the recording dialog offers "Recording for" with the shot list (see Takes and shots).

## Data model

One file per project: `plan.json` in the project folder, next to the draft, owned and written by main (atomic write, the same pattern as `creator-profile.json`). It is project data and not part of the draft snapshot, so timeline Undo and revision commits do not touch it. It leaves the PC only inside a model turn the person started.

Proposed files: `packages/domain/src/plan.ts` (types, strict validation, limits, derived coverage), `docs/schemas/project_plan.schema.json`, `apps/desktop/src/plan.ts` (the store). The exact project-folder location is checked against `docs/17_PROJECT_DATA_AND_REVISIONS.md` when built.

Shape (text is trimmed; control characters are refused except newline in long fields):

```json
{
  "schema_version": "1.0",
  "project_id": "...",
  "revision": 7,
  "updated_at": "2026-12-10T10:00:00Z",
  "template": { "id": "zero-to-hero", "version": 1 },
  "idea": "One or two sentences: what the video is and who it is for.",
  "research": [
    {
      "id": "n1",
      "text": "A note.",
      "source": "pasted text, a file name or a URL the person typed"
    }
  ],
  "script": "Talking points or full script. Blank lines separate parts.",
  "recording_plan": {
    "notes": "Screen, camera and sound; things to keep off screen.",
    "checklist": [
      { "id": "c1", "text": "Turn off notifications", "done": false }
    ]
  },
  "shots": [
    {
      "id": "s01",
      "title": "Install the tool",
      "purpose": "Show the viewer where to click.",
      "on_screen": "The installer window and the folder it creates.",
      "say": "Optional line or talking point.",
      "est_seconds": 30,
      "priority": "must",
      "pickup": false,
      "pickup_of": null,
      "takes": [
        {
          "source_id": "<library source id>",
          "start_us": null,
          "end_us": null,
          "chosen": true,
          "state": "kept"
        }
      ]
    }
  ]
}
```

Rules:

- `shots` order is the planned order. Ids are stable (`s01`, `s02`, then random suffixes); reordering never changes an id.
- `priority` is `must` or `optional`. `pickup` marks a shot added after filming to fix a gap; `pickup_of` names the shot it repairs.
- `takes` links a shot to library sources (the recordings of the project). `start_us` and `end_us` are media time of that source, the same clock as markers (`docs/06`); both null means the whole take. `state` is `kept` or `proposed` (assistant links start as `proposed`).
- `template` records which template filled the plan, if any (D3).
- Limits (proposed): idea 1,000 characters; 100 research notes of 4,000; script 30,000; 200 shots; shot text fields 500; 50 checklist items; 8 links per shot; the file stays under 256 KB.
- `revision` rises on every save. A save with a stale revision is refused, so the assistant and the person cannot overwrite each other. The store keeps the last 20 revisions for "Restore earlier version"; this is separate from timeline Undo.

Covered or missing is never stored. It is derived each time the plan is read (see Coverage and pickups).

## How the assistant helps

The person asks in the Plan step's own prompt box ("Help me script this", "Turn my notes into shots", "What am I missing?"). It is a text-only turn.

- **Claude (default).** A Plan run is a Claude run kind like the clip-picking run (`shorts.propose`, docs/49): main restricts it to reading, looking and the plan tools; timeline tools are not offered. The turn workspace gets a read-only `plan.md` (the current plan as text), `creator-profile.md` (D1) and any research files the person attached. Web access stays off (ADR 0021), so research notes come from what the person pastes or attaches. The assistant may structure and question them and must say it did not look anything up.
- **Codex and API providers.** The same tools through the shared list, with the plan given as text in the instructions. Codex fixes its instructions when a conversation opens, so a Plan conversation starts fresh. Their existing limits apply.

New tools. All are added to the shared tool list, so the init check, the allowlist and the Codex and API catalogs derive from it (as for `transition.set`, ADR 0025). When built, the counts are updated in `docs/30_CODEX_TOOL_CATALOG.md`, `docs/48_CLAUDE_CONNECTION.md` and ADR 0018's inventory addenda.

| Tool               | Effect                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------- |
| `plan.get`         | Read the plan, its derived coverage and the project's takes (id, length, markers). Read-only. |
| `plan.set_text`    | Replace one of `idea`, `script` or `recording_plan.notes`, with the base revision.            |
| `plan.note`        | Add, edit or remove one research note.                                                        |
| `plan.shot_set`    | Add or edit one shot (every field except `takes`) at a position.                              |
| `plan.shot_remove` | Remove a shot; refused when it has linked takes unless `unlink: true`.                        |
| `plan.shot_move`   | Reorder shots.                                                                                |
| `plan.link_take`   | Propose a link between a shot and a take or a range of it. Stored as `proposed`.              |

Rules for these tools:

- Every call carries the base revision; a stale call is refused with the current revision.
- Each call is one plan revision. The step shows a short line for the assistant's changes ("Added 4 shots") with Undo (restore the previous plan revision) and Keep.
- `plan.set_text` on a non-empty field needs a `plan.get` earlier in the same turn, so the assistant does not overwrite text it has not seen.
- No tool records, controls the recorder, edits the timeline or reads outside the plan and the project's take list.
- Take links use only evidence the assistant can read: the take's transcript, its markers, and the shot's `say` and `on_screen`. It names the evidence in one line.

## Takes and shots

- **Recording for a shot.** When a plan has shots, the recording dialog shows "Recording for": a shot, or "Nothing in particular" (the default). The chosen shot id is sent with the start request. At Stop the finished take is linked to that shot (whole take; `chosen` if the shot had none). Afterwards the dialog offers the next uncovered shot. Nothing is selected for the person.
- **Linking later.** A shot row has "Link a take": pick a take of the project, then optionally a range (from its markers, or by playing it and setting start and end). A marker whose note equals a shot id or title may be offered as that shot's start; it is a suggestion only.
- **Several takes.** A shot may have several links (retakes). Exactly one is `chosen`. A new link from recording becomes chosen only when the shot had none; otherwise the existing chosen take stays chosen (a retake is not assumed to be better) and the new one is listed beside it. The person can change the chosen one or remove a link.
- **Deleting a take.** Links are not deleted with the take. A link whose source is gone from the library or project is shown as "Take removed" and counts as missing. If the delete is undone or the source is relinked (C4), the link works again unchanged. The person can remove a stale link by hand. A shot is never removed because its take was.
- **Re-recording.** Recording again for a shot adds a link; the person picks which one is chosen. Old takes stay in place; cleanup remains an explicit action.
- **Edit steps.** The plan does not decide the timeline. Magic Edit and the assistant may read `plan.get` as a hint about intended order and which shot a clip covers, like markers. Enforcing the order is out of scope.

## Coverage and pickups

Derived per shot:

| State    | Meaning                                                                                       |
| -------- | --------------------------------------------------------------------------------------------- |
| Covered  | At least one `kept` link whose source exists and whose range, if set, lies inside the source. |
| Proposed | Only `proposed` links.                                                                        |
| Missing  | No link, or every link is a removed take or an invalid range.                                 |

Plan summary: "9 of 12 covered; 2 must-have shots missing". Optional shots do not count against "ready to edit".

Pickups: after filming, "What am I missing?" lists missing must-have shots first, then optional ones. "Add a pickup" creates a shot with `pickup: true`, optional `pickup_of` and a one-line reason. Pickups appear under their own heading in "Recording for" and are covered like any shot. The assistant may suggest pickups from a transcript (a stumbled line, a skipped step) as proposed shots; the person keeps or removes each.

## What the UI shows

Needs a generated preview image first. Project rule: every visible UI change gets previews before it is built, and the screen is built to match them. No screen in this spec is to be implemented before then.

Intended content only, one step at a time:

- One section at a time with a small switcher: Idea, Notes, Script, Shots, Recording. No hero title, no explanatory text.
- Shots is the main view: one row per shot (number, title, length, must or optional, covered or missing mark). A row opens inline to its fields and links. Buttons: Add shot, Add a pickup, Load template.
- A compact count above the list ("9 of 12 covered") and nothing else while all is fine.
- The assistant prompt box at the bottom with the usual Stop. Its changes show as the short line with Undo and Keep.
- Messages only when something happens: a stale save ("The plan changed. Reload."), a failed write, a refused assistant call.
- Real buttons with labels for keyboard and screen readers (`docs/22`). Nothing decorative.

## Out of scope

- Web research by the assistant or fetching sources the person did not paste.
- A teleprompter or live script during recording.
- Automatic recording of shots, scene switching by shot, or any recorder control by the assistant.
- Forcing the timeline to follow the plan.
- Moving plans between PCs beyond a later JSON export (the D1 pattern).
- Collaboration, comments, calendars, and one plan for several videos.
- Changing the meaning of the existing stages or the draft schema.

## Built so far

The backend slice, with the recommended defaults for the open questions (plan outside the draft with its own history; links whole-take by default with an optional range; a removed take keeps its link and shows as missing; assistant links stay proposed until kept). No screen, stage, tool or recording-dialog change exists; the Plan UI needs a generated preview first.

- Domain (`packages/domain/src/project-plan.ts`; the file is named `project-plan.ts`, not `plan.ts`): the plan type, strict validation with the limits above, pure changes (`applyPlanChange`: set text, notes, checklist, shot add, update, remove, move, take link, unlink, keep, choose), and derived coverage (`planCoverage`, `describePlanCoverage`: covered, proposed, missing, removed take, range past the source's end; ready to edit when every must-have shot is covered).
- Store (`apps/desktop/src/project-plan.ts`): `plan.json` in the project's own folder, `<userData>/project-store/<project id>/plan.json`, next to `baseline.json` and `draft/` and outside the draft. Written atomically, serialized on the project store's queue, a stale base revision refused, a damaged file never replaced, the last 20 replaced revisions in `plan-history/` and restorable as a new revision. The store never creates a project folder.
- IPC: `plan:get` and `plan:update`, both with `schema_version` "1.0" and the project id; `plan:update` also carries `base_revision` and one `change`. Replies hold only the plan (no paths). Wired through `bridge.ts`, `preload.ts`, `main.ts` and `docs/schemas/desktop_ipc.schema.json`. Restoring an earlier version is the change kind `restore_version`.
- Schema and example: `docs/schemas/project_plan.schema.json`, `docs/examples/project_plan.example.json`.
- Tests: `tests/media/project-plan.test.ts` and the plan test in `tests/foundation/test_desktop_ipc.py`.

Choices the spec left open: text is stored trimmed (a change is trimmed before it is stored); `updated_at` is null until the first save; the file limit (256 KB) is checked on every change because the field limits alone can exceed it; the plan is whole-file JSON; `plan.shots` ids are `s01` to `s99`, then `s` and eight random hex digits; a pickup must name another shot of the plan and loses `pickup_of` when that shot is removed. Coverage needs the project's source list, so it is a pure function of the plan and `{ id, duration_us }[]`; no IPC channel returns it yet. There is no channel that lists the restorable revisions yet (`ProjectPlanStore.history` exists).

Claude plan tools (2026-12-10): the seven `plan.*` tools are built for Claude only (Claude's inventory thirty-three to forty; Codex and the API providers unchanged): `packages/codex-tools/src/service.ts` (`claudeOnlyToolNames`, `planToolNames`, `PlanAssistant`, error `plan_rejected`), `mcp-tools.ts`, `apps/desktop/src/plan-assistant.ts` (the only door: it allows text, notes, shots and `proposed` links, and refuses keep, choose, unlink, restore and template load), wiring in `main.ts`, `tests/media/plan-tools.test.ts`. Choices the spec left open: `plan.set_text` names its field `recording_notes` (the domain's name); the read-before-overwrite rule is per turn (main clears it when a turn starts, a revision change by the person makes the old read stale through the base revision, and the assistant's own writes keep it current); a new shot needs a `title` and a `priority`; the tool names a take by its project source id with its `recording N` name; no tool loads a template (the person does, with the button) and none edits the checklist; the coverage fix is in the domain (unused pickups, `counted: false`, stay out of every total). Main refuses the tools during a full edit.

Plan run and `plan.md` (2026-12-10): main writes a read-only `plan.md` into the Claude workspace (`renderProjectPlan` in `packages/domain/src/project-plan.ts`, `WorkspaceContent.plan`), refreshed at each turn start and absent for an empty plan; it holds the person's own text, coverage and take names (`recording N`), no source ids or paths; one guidance line follows the file. The Claude run kind `plan` (`DesktopClaude.startPlanRun`, `apps/desktop/src/plan-playbook.ts`) lets main refuse every tool except reading, looking (`project.get_summary`, `timeline.get_summary`, `transcript.get_range`, `media.get_frames`) and the seven plan tools, like the clip-picking run. The API providers get the same plan text in their system message after the creator profile (read-only: they have no plan tools); Codex is unchanged. No IPC channel starts a Plan run yet (the request box is renderer UI); tests: `tests/media/plan-file.test.ts` and `tests/media/claude-bridge.test.ts`.

Recording for a shot, marker suggestions and Codex text (2026-12-10, backend only, no screen):

- `recording:start` takes an optional `plan_shot_id`. Main (`apps/desktop/src/plan-recording.ts`, `planShotsFor`) checks it against the active project's plan at Start; an unknown shot, no active project or no plan support refuses the start with a plain message before anything records. The shot and its project id are kept in `plan-shot.json` in the take's folder, so a take recovered after a crash still links. At Stop, and when an interrupted take is recovered, the finished take is linked as a whole-take, `kept` link through the same `take_link` change and base revision as any plan edit (re-read and retried up to three times if the plan changed). The link is `chosen` only when the shot has no chosen take, so a retake adds a link and keeps the existing chosen one (the domain's rule; the spec line above that says a new recording becomes chosen is superseded by "keeps the existing chosen link", as the owner's integration note asks). A plan that cannot be written never fails or loses the recording: the view stays `finished` with a plain message ("The recording was saved, but it could not be linked to its shot in the plan. Link it from the plan.").
- Marker suggestions: the pure `suggestMarkerLinks` (`packages/domain/src/project-plan.ts`) returns, for each marker whose note equals a shot id or title (case and extra spaces ignored), the shot, take and range from that marker to the next marker or the take's end; a range already linked to that shot is not offered again and markers at or past the take's end are ignored. The read-only IPC `plan:suggest-links` (request as `plan:get`) returns them for a project; it writes nothing and links nothing (U-011).
- Codex: a newly opened Codex conversation gets the creator profile and the plan text in its developer instructions (`thread-context.ts`), like the API providers' system message, and says they were current when the conversation opened. Only new threads get them; an open conversation is not refreshed, and a text that cannot be read is left out without stopping the conversation. Each text is cut at 40,000 characters to stay inside the protocol's instruction limit.
- Tests: `tests/media/plan-recording.test.ts`, `tests/media/desktop-codex.test.ts`, the IPC cases in `tests/foundation/test_desktop_ipc.py`. Limits: the take is linked by its library id; coverage counts a link as present only while that library source is in the project (a fresh recording shows "Take removed" until it is added to the project's sources, which the Plan UI must handle); not run against real devices or in the packaged app.

Not built: the Plan stage and screen and the IPC channel that starts a Plan run, "Recording for" in the recording dialog (the picker; the request field and linking exist), template loading (D3), plan export, any native test.

## Tests (planned)

- Domain: strict validation (unknown fields, limits, duplicate ids, bad ranges), coverage derivation for each state, range checks against a source length, revision handling.
- Store: atomic write, stale-revision save refused, 20-revision history and restore, the plan survives a restart and a project copy.
- Tools: each tool's validation and stale-revision refusal; `plan.shot_remove` with links; the tool names derive from the shared list for Claude, Codex and the API providers; a Plan run offers no timeline tool; the Claude init inventory check includes the new names (real-CLI confirmation stays pending until run in the guest).
- Take links (media test with the synthetic recorder): recording for a shot links at Stop; deleting a linked source marks the link "Take removed" and the shot missing; undoing the delete restores it; re-recording adds a chosen link and keeps the old one.
- Assistant, no model: the plan text given to Claude, Codex and the API providers matches the stored plan; a refused call changes nothing.
- Schema: `docs/schemas/project_plan.schema.json` and its examples pass the Python schema test in `tests/foundation`.
- Native, isolated guest only, after the preview is approved: make a plan, add shots, load a template, record for a shot with fake devices, see it covered, delete the take and see it missing, restart and see the plan unchanged. A real signed-in Claude Plan turn is a separate guest check and is not claimed until run.
- Not provable by these tests: real devices and a real Windows run.

## Open questions and recommended defaults

1. Is Plan a stage or a side panel? Default: a new first stage `plan`, optional, never required to continue.
2. Where is the plan stored? Default: `plan.json` in the project folder, outside the draft, with its own 20-revision history.
3. Does a link point to a whole take or a range? Default: both are allowed; recording for a shot links the whole take, ranges are set by hand.
4. May the assistant research on the web? Default: no; notes come from what the person pastes or attaches.
5. Should Magic Edit follow the plan's order? Default: no; it reads the plan as a hint only.
6. Should a removed take drop its link? Default: keep the link, show "Take removed", count the shot as missing.
7. Are assistant take links applied at once? Default: stored as `proposed` until the person keeps them.
8. Should markers name shots? Default: a marker note equal to a shot id or title is offered as a suggestion, never linked automatically.
9. Plan export or import? Default: later, with a JSON file like D1; not in the first slice.
