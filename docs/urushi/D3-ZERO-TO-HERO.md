# D3: Zero-to-Hero recording template

## What it is

A ready-made plan (D2 shot list) for one kind of video: a person goes from nothing to a working result using an agentic setup tool and a broad prompt. The template covers installation through the tool's guided setup ("Agentic Setup"), a mod made from one broad prompt, previews, validation in the game, and the results. It also lists the pickups most often needed.

It is a file the plan step loads. It does not record, edit or fake anything. Every shot is real footage of the real tool and the real game; nothing is mocked up, re-created or generated.

The template is generic. It names no person, path, account or machine. "The tool", "the game" and "the mod" are filled in by the creator in the idea field after loading.

## The template file

- Proposed file: `apps/desktop/resources/plan-templates/zero-to-hero.json`, shipped with the app, read-only.
- Format: the D2 plan shape (`docs/urushi/D2-PLAN-STEP.md`) with the project-specific fields left out. It has no `project_id`, `revision`, `updated_at`, research notes or take links, and each shot has no `takes`.
- Extra top-level fields: `template.id` (`zero-to-hero`), `template.version` (integer), `template.name`, and per shot `part` (a short group name shown in the list).
- It is checked by a schema, `docs/schemas/plan_template.schema.json` (proposed), which shares the shot definition with `project_plan.schema.json`.
- Loading ("Load template" in the Shots view): main copies the shots, the recording checklist and the script outline into the project's plan. The plan records `template: { id, version }`. Shot ids are kept (`z01` and so on) so a later template version can be compared.
- Loading never overwrites a plan that has content. With an existing plan, the person chooses "Add the missing shots" (shots whose id is absent are appended) or cancels. Nothing is deleted or reordered.
- The assistant can load it too, only when the person asks, through the D2 `plan.shot_set` calls; there is no separate template tool.

## Shots

Length is a rough estimate of finished screen time, not a recording limit. M is must-have; O is optional. "Voice" means the creator talks over live screen recording; the screen and sound are the real session.

### Part 1: Setup

| Id  | Purpose                                  | On screen                                                                                                                 | Length | M/O |
| --- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------ | --- |
| z01 | Say what the viewer will have at the end | The creator's face or the first frame of the result (the final result footage, recorded last and placed here in the edit) | 20 s   | M   |
| z02 | What is needed before starting           | The tool's requirements page, the game's version, free disk space                                                         | 25 s   | M   |
| z03 | Get the tool                             | The official download page and the downloaded file                                                                        | 20 s   | M   |
| z04 | Install it                               | The installer from first click to finish                                                                                  | 40 s   | M   |
| z05 | First launch                             | The tool opens; any first-run prompts                                                                                     | 20 s   | M   |
| z06 | Open Agentic Setup                       | The tool's menu to the Agentic Setup entry                                                                                | 15 s   | M   |
| z07 | Connect an account if the tool needs one | The sign-in step only; secrets, codes and account names off screen (see Privacy)                                          | 20 s   | O   |
| z08 | Agentic Setup runs its checks            | Each check and its result, including a failing one and how it is fixed, if one really happens                             | 45 s   | M   |
| z09 | Setup done                               | The final success state and what the tool now offers                                                                      | 15 s   | M   |

### Part 2: The broad prompt

| Id  | Purpose                                | On screen                                                                               | Length | M/O |
| --- | -------------------------------------- | --------------------------------------------------------------------------------------- | ------ | --- |
| z10 | Say the idea in one broad sentence     | The empty prompt box; the creator reads the prompt aloud                                | 20 s   | M   |
| z11 | Send it                                | The prompt typed and sent, in one real take                                             | 15 s   | M   |
| z12 | The assistant plans                    | Its first plan or questions; long waits are sped up in the edit and labelled as sped up | 40 s   | M   |
| z13 | It builds the mod                      | The files being created or changed, as the tool shows them; waits sped up and labelled  | 60 s   | M   |
| z14 | A problem and its fix                  | A real error the tool reports and how it is resolved; recorded only if it happens       | 40 s   | O   |
| z15 | The finished mod in the project folder | The folder and the mod's file list, without private path parts                          | 20 s   | M   |

### Part 3: Previews

| Id  | Purpose                               | On screen                                                                       | Length | M/O |
| --- | ------------------------------------- | ------------------------------------------------------------------------------- | ------ | --- |
| z16 | Preview what was made                 | The tool's preview of the mod's content (text, pictures, data)                  | 30 s   | M   |
| z17 | Change one thing with a second prompt | A short follow-up prompt and the updated preview                                | 40 s   | O   |
| z18 | Compare before and after              | The preview before and after the second prompt, side by side if the tool allows | 20 s   | O   |

### Part 4: Gameplay validation

| Id  | Purpose                        | On screen                                                       | Length | M/O |
| --- | ------------------------------ | --------------------------------------------------------------- | ------ | --- |
| z19 | Turn the mod on                | The game launcher or mod list with the mod enabled              | 20 s   | M   |
| z20 | Start the game                 | The game loading with the mod, any warning shown as it appears  | 30 s   | M   |
| z21 | Check for errors               | The game's error log or the tool's validator showing the result | 25 s   | M   |
| z22 | Play and see the first change  | Gameplay with the first visible change from the mod             | 45 s   | M   |
| z23 | Play and see the second change | A second, different change                                      | 45 s   | M   |
| z24 | Play and see the third change  | A third change, or the mod's effect over time                   | 45 s   | O   |

### Part 5: Results

| Id  | Purpose                 | On screen                                               | Length | M/O |
| --- | ----------------------- | ------------------------------------------------------- | ------ | --- |
| z25 | Show the result summary | The game state or screen that proves what changed       | 25 s   | M   |
| z26 | Say what did not work   | Any real limit or bug found, shown if it was seen       | 30 s   | O   |
| z27 | Say what to do next     | The creator, or the tool's next menu; where to get help | 20 s   | M   |
| z28 | Outro                   | Creator face or the tool's final screen                 | 15 s   | M   |

Must-have shots add up to about 10 minutes of finished footage before cutting; all shots about 13 minutes. These are estimates for planning, not targets for the edit.

### Pickups

Pickups are listed in the template with `pickup: true` and `pickup_of` set. They are not counted as missing until the person marks them needed ("Add a pickup" or "Use this pickup").

| Id   | Repairs    | What it is                                                                     |
| ---- | ---------- | ------------------------------------------------------------------------------ |
| zp01 | z10, z11   | Say the prompt again cleanly, same words, same screen                          |
| zp02 | z04        | A closer take of the one click that was missed or too quick                    |
| zp03 | z08        | The step where a check failed, redone once as a real run if it can be repeated |
| zp04 | z13        | A real wait recorded again with a clearer window layout                        |
| zp05 | z22 to z24 | A longer or closer clip of a change that happened off screen                   |
| zp06 | z25        | The result screen again, if the first take had overlays or private data in it  |
| zp07 | z01, z28   | The opening or the ending line, said again with the final result in mind       |

Rules for pickups: they are real footage too. A pickup shows what really happens; it is not a reconstruction of something that did not happen. If a step cannot be repeated for real, it is cut or explained in voice over, never staged.

## Recording checklist (template)

In `recording_plan.checklist`:

- Close other windows, notifications and chat apps.
- Hide account names, email addresses, API keys, tokens, paths with a user name and sign-in codes before recording a screen that might show them. If one appears, stop and re-record that shot; do not rely on the edit.
- Use the real tool and the real game. Do not use a recording of a previous run.
- Record one shot at a time with "Recording for" set, or the whole run in a few long takes and link the parts later.
- Drop a marker (the Mark shortcut) at each shot start.
- Test five seconds of sound before the first take.

## Privacy and truth

- The template contains no private names, paths, accounts, keys or footage.
- Shots that may show secrets (z07, z15, z25) carry a note: "Check the screen for private data before and after recording."
- A plan loaded from the template is the person's own copy. Edits do not change the shipped file.
- Faked screens, mock-ups and generated footage are not allowed in the shots. Sped-up waits are allowed only when the edit labels them as sped up.

## Built so far

The backend is built on the D2 plan backend (media tests only; no UI, no assistant tool, no native run):

- `apps/desktop/resources/plan-templates/zero-to-hero.json`: 28 shots (22 must-have, 6 optional; about 10 and 13 minutes), 7 pickups, a 6-item checklist and a talking-points outline per part. It ships through `extraResource` in `scripts/build_desktop.mjs` as `resources/plan-templates/`.
- `docs/schemas/plan_template.schema.json`: the file shape; the shot fields are `$ref`s into `project_plan.schema.json` `shotFields`.
- Loading is the plan change `template_load` with a `template_id` only (`plan:update`, so no new channel and no path from the page). `ProjectPlanStore` reads `<resources>/plan-templates/<id>.json` itself and calls the pure `loadPlanTemplate` (`packages/domain/src/project-plan.ts`): an empty plan gets the shots, checklist, outline (as the script) and `template { id, version }`; a plan with content only gains shots whose ids are absent, at the end, with nothing deleted, reordered or overwritten. A repeat load adds nothing and saves no new revision.
- Not built: the "Load template" and "Add the missing shots" UI, hiding unused pickups, a way for the page to list templates, and showing `part` (it stays in the template and is not copied into plan shots, because a plan shot has no such field; the UI can look it up by shot id through `plan.template`). Coverage totals no longer count unused pickups (a pickup with no linked take has `counted: false`, 2026-12-10); once linked, a pickup counts like any shot.
- Tests: `tests/media/plan-template.test.ts` (schema-level checks, content scan, empty/non-empty/repeat loads, store); the template schema and `template_load` IPC cases are in `tests/foundation/test_desktop_ipc.py`.

## Tests (planned)

- Schema: the template file validates against `plan_template.schema.json`; ids are unique; every `pickup_of` names an existing shot; must-have and optional counts match the table in this document.
- Content check: a test fails if the template contains a drive letter, a user-profile path, an email address, a URL with credentials or a key-like string.
- Loader: loading into an empty plan fills the shots, checklist and `template` record; loading into a plan with content appends only missing ids and changes nothing else; loading twice adds nothing the second time.
- Coverage: after loading, every must-have shot is Missing; linking takes to all of them makes the plan "ready to edit"; pickups do not count until used.
- Assistant: with the template loaded, `plan.get` returns the shots; a "What am I missing?" turn on a plan with only z01 to z09 covered lists z10 onward as missing (media test, no model; a real Claude turn is checked separately in the guest).
- Native, isolated guest only, after the D2 preview is approved: load the template, record two shots for z02 and z03 with fake devices, see them covered, restart, see them still linked. No real tool or game is recorded in the guest.
- Not testable here: the real footage itself. A real run of the template on the owner's PC is a user checkpoint and is not claimed.

## Open questions and recommended defaults

1. Is the template shipped in the app or kept in the user's data folder? Default: shipped read-only; a person's own plan templates are a later step.
2. One template or one per game and tool? Default: one generic template; the idea field carries the names.
3. Are the shot counts and lengths right for the owner's videos? Default: keep them as above and let the owner edit the template file or the loaded plan.
4. Should pickups be visible before filming? Default: listed in the template, hidden in the shot list until used, so the first view is not crowded.
5. Does the template include a script outline? Default: only a short list of talking points per part; no scripted words, so the real session is spoken in the creator's own voice.
