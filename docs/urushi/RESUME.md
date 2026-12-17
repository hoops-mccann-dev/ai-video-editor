# Urushi coordinator RESUME

## Finish list (17 Dec, plan PLAN-ZERO-TO-HERO "urushi-coordinator"; coordinator `local_1006fbba-c993-4327-bd67-67dc520dd231`)

Filming Zero-to-Hero from 19 Dec with his face on camera. Earlier park (D-325) is lifted.

1. **Windows test build + one-page steps** (camera, microphone, computer sound, screen, and the cursor as its own track). Check: installer SHA-256 and a passing Wine install check written in `local-data/urushi-coordinator/checkpoint-b-steps.md`; then his real-device test result. Verdict on recording reliability by 18 Dec evening; if not reliable he records in OBS and Urushi edits.
2. **Separate-track import works either way** (OBS multi-audio-track MKV, separate camera file aligned by audio). Check: media test with a three-track MKV and an offset camera file.
3. **Face camera placement by what is on screen** (never covers what matters), shown on a sample recording. Check: rendered frames of the sample with the camera moved off the busy region.
4. **Zero-to-Hero template with his editing standards** (zooms, cursor emphasis, titles, sound, music, loudness, dead time, chapters, Shorts, thumbnail, description, export). Check: the template applied to a sample project with a frame and loudness report.
Queued (agreed with the video coordinator `local_9a250cdc-1f32-42fd-9960-8d2a0bd48d4b`, tell them when each is in): **cold open** ("move a part to the start" as an undoable draft change, for storyboard z01) before the 19th; **per-recording cameras** (built 2026-12-17, ADR 0029 addendum; the Camera tool still links only the first recording's camera). Start each as soon as a worker slot frees (max three at once).
Before 0.0.9 (coordinator, 17 Dec evening): (a) disk watch + safe stop + lean default (screen 1080p 12 Mbit/s, camera 1080p30 6 Mbit/s) — worker running; (b) NEXT worker (17 Dec late: no external drive, C: target 160 GB on 22 Dec): store each take once on C: (same drive = moved, already true), keep display copies minimal (measure size per hour), finish a take without a second full copy (peak = take + about one segment: join in place or append-and-delete segments, or record in the final container so Stop only renames), and a screen-only "Waiting" preset (5 fps, no camera, ~0.6 GB/h) if the video coordinator's flow accepts switching takes. The other-drive fix below drops behind and 0.0.9 does not wait for it. Former (b): the library copies a take into app data on C: when the recording folder is on another drive (`packages/media-engine/src/library.ts` importFile adopt: EXDEV falls back to copy, then recording.ts deletes the working file). Keep such media in place on its own drive (index records path + hash, verified on use, relink rules unchanged) so an external recording folder never fills C:; same for the OBS import only if small (else leave, it copies); (c) steps page: one line on choosing the external drive with **Change** in the New recording dialog; (d) 0.0.9 build only with C: at 32 GB or more and a slot, then Wine check and fresh-reader pass. 0.0.8 stays unreleased. Disk for 28 Dec sent: ~10 GB per recorded hour, 7.5-12 h, 500 GB external SSD advised.
**Architecture page (due 18 Dec evening, at most two pages, D-362/U-014):** start from docs/research (DEPENDENCY_SELECTION, COMPETITOR_FEATURE_MATRIX, SOURCE_REGISTER), research only the gaps. One table: part, what we have, best existing project, keep/connect/replace, effort, date, for recording (OBS via obs-websocket vs ours), timeline and render (FilmCraft, MLT), exchange (OpenTimelineIO), scene detection, face tracking, cursor/screen emphasis, speech, audio cleanup and loudness, graphics, agentic editing frameworks, publishing. What stays ours (one place, the intelligent first cut for screen tutorials, learned taste, safe undo across tools). The tutorial editing list (face camera position, deliberate zooms, emphasis, cursor, transitions, graphics, sound, pacing): what works on real footage today and what FilmCraft gives. Recoverable takes, non-destructive edits, sync over 75 min: record or "not proven". Learning from accepted/rejected edits: smallest version after the film. FilmCraft: CLI/MCP direct vs `jhonsu01/filmcraft-mcp-server`; one source of truth for an edit and Undo; safety (pinned release, hash, read scripts, container without network, licences). ADR 0032 on hold (f248885). Runs after the 0.0.9 workers, one subagent at a time.
5. **Finish-and-publish backend merged only with its three must-fixes fixed** (no upload without his approval), then one full `npm run check` before pushing `main`. Check: green full check log and the pushed commit on GitHub.

## PARKED 2026-12-10 (D-325, usage) until the weekly reset 17 Dec 10:00 or the owner's word

Resume from this section on one message from the main coordinator (`local_c48afbf0-2921-49eb-b4ce-91617601ad1f`). Container `ai-video-editor-desktop` stopped (not removed); no slot held. `main` is not pushed (112 commits ahead of origin): the 09:09 order was "not pushed stays not pushed", and the latest merges have no full `npm run check` yet. Push only after a green full check and the coordinator's word.

**Finish list (U-013 order):**
1. **C2 real-footage run** in the guest: his two recordings as one project, import, Claude edit by instruction, captions, separate-sound mix, lossless master and MP4 export, frames and loudness checked. Waits for `C:\zlog\zb_applied.marker` and a free slot. Needs a fresh Linux build first (`latest-exe.txt` points at a deleted build).
2. **AI-path screens:**
   - done: export queue (`749caf7`, Opus-reviewed, fixes `d093b8b`); Publish dialog with Claude proposal and footage thumbnails (`bbad697`, Opus-reviewed, fixes `662145e`). Native tests written, not run.
   - waiting review: per-part volume, branch `worktree-agent-a03b35ed6e4f258e1` at `df6192e` (worktree `.claude/worktrees/agent-a03b35ed6e4f258e1`); Opus review done (no serious defects), fixes to make before merging:
     1. setting a change to its current level gives a false "cannot overlap" error: disable Set when the slider equals the selected change's level (`gain-panel.ts` renderState) or give no-change its own message (`main.ts` ~4519 maps every conflict to overlap);
     2. slider stale after Undo/Redo of a level change: resync when the target change's gainDb differs from the last synced level;
     3. default 2 s part crossing a join between recordings fails: clamp to the end of the clip under the playhead (`waveform-lane.ts` gainPart);
     4. a marked part A→B→A changes only A: `zoomSourceRange` checks first and last clip only; refuse unless every clip in range is one source;
     5. audio lane redrawn on every frame request: cache columns per clips/duration/width and bands per gains (`timeline-strip.ts` drawAudio);
     6. a failed `waveform:get` is never retried and the cache is not refreshed when separate sound is added;
     7. Volume card stale during playback (same as Zoom): re-render on playback position or disable Set while playing.
     Tests: native part-volume covers only one source without cuts; add cut, speed, two sources, same level, slider after Undo. Local `gainRange` schema def should `$ref` the timeline schema's `gain_range`.
3. **Finish-and-publish backend:** branch `worktree-agent-a9af99e62dde91cb3` at `1aa7322` (worktree `.claude/worktrees/agent-a9af99e62dde91cb3`), 20 tests pass (worker's run). Opus security review done: no path starts an upload without `finish:approve`, and approve/second approve/other project/cancel race are closed. Must fix before merging:
     1. approve can resume an earlier upload session opened as public or unlisted (session reuse in `youtube-publisher.ts` `run`; settings are sent only when a new session opens): the finish upload must refuse or discard any pending session it did not create;
     2. text the person edits while Claude runs (up to 20 min) is overwritten: `finish.ts` ~588 reads `before` too early; re-read right before `untouchedProposalFields`, better make `acceptProposal` re-check each field against the plain draft; Claude's title also replaces `titleIdeas`;
     3. Cancel during `upload.start` misses it and the upload carries on while the run says "Cancelled. Nothing was uploaded.": call `upload.cancel` again after `start` returns with the signal aborted (`finish.ts` ~385, ~802);
     smaller: quitting mid-upload reports "nothing was uploaded" wrongly; a Publish-screen upload already running for the project gets adopted and labelled private; hashing can't be cancelled (`new AbortController().signal` in main) and runs three times; a Claude run can be left running on cancel-while-starting or the 20-min timeout; a failed runs-file write is dropped silently.
     Tests to add: edit during the Claude run, cancel during upload start, a pending public session. The reviewer's own tsc and test runs hit time limits, so rerun both before merging. Then its screen (needs a generated preview first).

**Exact next step on resume:** read the two review results (if lost, start fresh Opus medium reviews of the two branches with `git diff main...<branch>`), have the original worker or a new Sonnet worker fix them, merge both, remove the worktrees, then run the full `npm run check` in one slot.

**Also kept:** checkpoint B on hold (U-012), installer 0.0.7 and `local-data/urushi-coordinator/checkpoint-b-steps.md` ready. Previews made today: `export-queue.png` (`8e88f1a`), `part-volume.png` (`9a1546f`).

## Status (2026-12-10 10:05)

- **Branch:** `main` at the latest commit (not pushed). Merged since 00:31: rough-cut select starts from the creator profile (`4fe39aa`); preview playback plays the separate-sound mix at the computer sound level (`92dd076`); D2 and D3 specs (`0398e60`) with their defaults (U-011); D2 plan backend: domain, `plan.json` store with 20-revision history, IPC `plan:get`/`plan:update` (`c86a485`); D3 Zero-to-Hero template and `template_load` (`c8e931f`); seven Claude-only `plan.*` tools, Claude inventory 33 to 40, unused pickups out of coverage (`c7c87a0`); `plan.md` in the Claude workspace, the Plan run kind (no UI entry yet) and plan text for API providers (`a2bfe6a`); `MANIFEST.sha256` regenerated (`983dad2`); C4 folder search for relink (`35d84cd`); recording for a plan shot, marker-to-shot suggestions, Codex gets profile and plan text on new threads (`0cd6ca0`); C5 persisted render queue in main (`e3b5158`, presets already existed); B2 marker lane, previous/next marker and Mark button from `markers.png` (`57900cb`); stale Codex instructions test fixed (`a1261dd`). D1 lesson proposals from undone AI changes, kept on Keep (`7bd8b50`); D4 Claude publishing package: Claude-only `publish.propose`, publish run kind, per-field accept, Claude inventory 40 to 41 (`3334114`). D4 thumbnail concepts rendered to 1280x720 JPEGs (`c27a29c`); D6 "Screen above, camera below" vertical shorts with motion-tracked camera crop, not face detection (`f96286a`). After the 04:31 Windows Update restart: E3 Reddit post packages (hand posting only), B6 OBS bridge over obs-websocket v5 (loopback, mock-server tests), D5 project overview (`project:overview`), C3 per-part gain and waveform peaks (merges `b2e5cfd`..`2d98179`); B0/B4 roadmap status; claude-bridge test waits on a time budget (`e9c66b5`). build script `--app-version` (`97ebaef`). Earlier: Test 5 seconds take (`7ccba38`), stem mix in edit and export (`407080a`), D1 backend (`a4f4232`). Type check and focused host tests green after each merge; full `npm run check` 2026-12-10 09:28 on `f7bdb16`: 1,029 tests, 1,015 pass, 4 fail (claude-bridge fake-CLI timeouts under load; pass alone, waits widened in `e9c66b5`), 10 skipped.
- **Guest evidence 2026-12-09 (Claude Code 2.1.302, signed in):** recording, short-clips, playback pass; signed-in `claude-connection` passes (real edit, shared Undo, Stop, restart); `one-click-edit` passes (4 real Claude changes, 89 s).
- **Windows installer:** built with the engine (0.0.1, 261 MB, SHA-256 70b4f8ba...cd3031); Wine smoke stopped for the game hold. For checkpoint B rebuild with `--app-version 0.0.7` if a guest window allows, otherwise ship the 0.0.1 build.
- **Guest run 2026-12-10 09:28, stopped at 09:40 on the main coordinator's disk order (C: at 13 GB):** `step-screens` pass, `desktop` exit 1 (log in the container, not yet read); the rest and the Windows 0.0.7 build did not run. The new Linux build was deleted; container stopped. No container or build until the main coordinator says the disk is clear.
- **Next, guest (when free and nobody waits, never after 06:15):** Wine smoke; native recording (Test 5 seconds step), `stem-audio`; screenshot of the dialog against `record-check.png`; new native `markers.test.ts`; signed-in real-CLI init with the 41-tool inventory (`claude-connection --require-signed-in`); full `npm run check`.
- **Not built yet:** render-queue list, relink folder-search control, lesson proposal card, Publish proposal view (each needs a preview); thumbnail concept view; D6 engine path for stacked shorts; D1 Settings section and D2 Plan screen (each needs a preview); native tests for D1, D2 and the preview mix.

## Reporting (2026-12-10 afternoon)

Report finished deliverables with their record, real blockers or questions for the maintainer to the new main coordinator `local_c48afbf0-2921-49eb-b4ce-91617601ad1f` (replaces `local_a1bd9d4b`). Machine matters (memory, disk, slots, holds) go to the machine-watch session `local_4cb4f8ad-1adb-4d94-bc8d-712f488e5b16`. No guest run before `C:\zlog\zb_applied.marker` exists. Next three (U-013): C2 real-footage guest run; screens for the AI path from previews (Opus reviewers, D-318); one-step finish-and-publish backend waiting for his single approval.

## Owner direction (2026-12-10, U-012 and U-013)

- Checkpoint B is on hold until he says he is ready; do not raise it or prepare builds for it. The 0.0.7 installer and `checkpoint-b-steps.md` stay ready in `local-data/urushi-coordinator/`.
- Urushi is an AI video editor first. Order: gates C and D (import, edit by instruction, captions, mix, export, a representative video with Shorts and metadata), then gate E publishing (official connections, safe test uploads, nothing to a live account until he says so), before more recording polish. Still last in line for slots and memory.

## Machine priority (owner, 2026-12-09 22:46)

Urushi is last in line for this PC's resources and the owner's attention.
1. A heavy job or the guest container runs only while no HOI4 or ZIN take waits for a slot or memory; check `heavy-slot.sh status` before each take and give way when one starts to wait.
2. The container is stopped (never removed) whenever no test runs in it.
3. Nothing goes to the owner unless unavoidable: defaults are decided here, questions are collected; checkpoint B stays at "when it suits him".
4. Image requests come last; the markers preview is made only if a gap opens.
Code, tests and specs continue as usual.

## Needs the owner (one list)

1. **Recording drive and format for the real filming:** his choice on the filming day (U-010); tests use the small preset.
2. ~~Claude sign-in in the test guest~~ done by the owner 21:30 (a token-file shortcut was declined: the project never handles Claude credentials).
3. **Image tool sign-in is gone for every session** (401 invalid_refresh_token, confirmed from the main coordinator's session too); he has the command to sign in again. Meanwhile UI is built from the existing design language and judged by a fresh reviewer on a real guest screenshot; the generated preview (`local-data/urushi-coordinator/preview-request-record-check.md`) is a later optional step. Do not retry until the main coordinator says it is back.
4. **Guest sign-in storage:** the guest's Claude sign-in sits in the container's writable layer (survives stop, lost on remove or rebuild). Moving it into a volume would mean copying the sign-in files, which the project rule forbids without his own word. Plan: never remove or rebuild `ai-video-editor-desktop` (source goes in by archive, no image rebuild needed); if a rebuild ever becomes necessary, the new container mounts a named volume at the profile path and he signs in once more into it. A copy only with his explicit go-ahead.
5. **Checkpoint E (later):** his own Google Cloud project and Desktop OAuth client (`docs/guide/youtube-upload.md`), then one private test upload.

## Portfolio lines (D-312, 2026-12-09)

U-1 gates B to F with Windows recording first (gate B done with one short real recording with the owner); U-2 dress rehearsal aligned with the tutorial rehearsal by milestone; U-3 take standards, assets and defects from the video coordinator; U-4 after the 13 December playtest: name Urushi in the GitHub repository description.

## Decisions taken tonight

- Checkpoint B (owner, 21:57): tomorrow afternoon or later, with the microphone; installer checked and numbered steps (full paths, what he sees at each step) to the main coordinator by noon on 10 December.

- U-001 to U-007 in `DECISIONS.md`.
- Workers run as background subagents in their own worktrees, because sessions cannot be started from a relayed message.

## Next

1. Guest smoke result, then report gate A to the main coordinator.
2. Review and merge B1 backend; then B2/B3/B4 in the recorder (same files, so sequential).
3. Build the Rust engine on the host and a Windows installer of `main` (heavy slot), then prepare checkpoint B steps.
