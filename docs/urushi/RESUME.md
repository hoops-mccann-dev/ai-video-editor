# Urushi coordinator RESUME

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
