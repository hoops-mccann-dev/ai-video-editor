# D5: Project view (tasks, takes, versions, deliverables)

Status: backend built (2026-12-10); the screen is pending a design preview.

## What it is

A read-only overview of one open project in four sections. Nothing is stored for it: main assembles the view each time from stores that already exist, so it cannot disagree with them. No control in this view changes the project; each row only names the step or item it belongs to so a later screen can link there.

Typed IPC `project:overview`, request `{ schema_version: "1.0", project_id }`, response `ProjectOverviewView` (schema `projectOverviewView` in `docs/schemas/desktop_ipc.schema.json`). Only the open project can be read. The pure assembly is `packages/domain/src/project-overview.ts`; main's small readers are `apps/desktop/src/project-overview.ts`; the registration is one block in `main.ts`. A reader that fails costs only its own section (an unreadable plan means no plan tasks), never the whole view.

## Sections and their sources

Tasks: derived open items, each with a short plain sentence, the step it belongs to and a count.

| Task                                 | Step          | Source                                                 |
| ------------------------------------ | ------------- | ------------------------------------------------------ |
| Must-have shots with no take         | plan          | `planCoverage` over the plan and the project's takes   |
| Optional shots with no take          | plan          | same (pickup shots with no take are not counted)       |
| Takes waiting to be kept             | plan          | same (proposed links)                                  |
| Recording files missing or changed   | record_import | `MediaLibrary.sourceHealth`                            |
| Lessons to keep or dismiss           | edit          | `LessonProposals.list()`                               |
| Exports that failed                  | export        | render queue jobs                                      |
| The video is not exported yet        | export        | no completed export or finished queue job              |
| The publishing text is not saved yet | publish       | only after an export exists; the publisher's saved kit |

Not derived, because the state does not exist in the app: "captions not reviewed" (no review state is stored; the Review step was removed in ADR 0031). It would need new stored data and is left out on purpose.

Takes: one row per recording or import of the project: file name, duration, when it was made or imported, marker count, health (ok, missing, changed) and the plan shots linked to it (title, kept or proposed, chosen, and whether the link is still usable: source present, range inside the take).

Versions: the draft's applied transactions (Undo history in effect), newest first. Consecutive transactions of one pass group by one origin are one version: time of the newest, origin (manual, claude, codex, api, magic), the reason given (shortened, paths hidden) and the number of operations. Undone changes are absent. The project's committed baseline is not listed; the app creates no other committed revision snapshots yet (docs/17), so "versions" are the edit's history, not saved snapshots.

Deliverables, newest first where a time is known:

- video: the last single export (name, size) and finished render queue jobs (name only; the queue records no size or time);
- short: exported clips from the clip library (title, time, whether the file still exists);
- thumbnail: JPEG files in the project's Thumbnails folder (name, size, time);
- publish_text: the saved YouTube and post text (time). Reddit posts are part of this kit; there is no separate Reddit package record yet, so a Reddit channel (built elsewhere) is not shown here until one exists;
- youtube_upload: the latest receipt (title, size, time, the public watch URL).

## Privacy

The view holds file names, sizes, times and counts only. Main never puts a folder or full path in it: names are reduced to the file name, free text (version reasons, titles) has drive, UNC and rooted paths replaced by "a file", and the assertion in `assertProjectOverviewView` and the JSON schema both reject path-shaped text and unknown fields. The only address is a `https://www.youtube.com/watch?v=...` upload URL.

## What the UI preview should depict

A calm single page opened from the project (not a log or status footer), only the sections that have content:

1. "To do": a short list, each row one sentence with a small step label and a button that goes to that step (Plan, Import, Magic Edit, Review, Clips, Export, Publish). Empty means the section is hidden, not "all clear" text.
2. "Takes": a compact list of rows with name, length, date, a marker count, a warning dot for missing or changed files (with the relink action that already exists) and chips for the shots each take covers.
3. "Versions": a time-ordered list with an origin badge (You, Claude, Codex, Provider, Magic Edit), the reason line and the change count; no restore control until real revision snapshots exist.
4. "Made": the deliverables as rows with a kind icon, name, size and time; the upload row opens its watch address; a missing file is shown dimmed.

The design preview must be approved before any screen is built (project rule: every visible UI change needs gptimage previews first).

## Tests

`tests/media/project-overview.test.ts` (pure assembly per section, empty project, missing and changed sources, paths never present, validators, adapter isolation) and `tests/foundation/test_desktop_ipc.py::test_project_overview_is_read_only_and_path_free`.
