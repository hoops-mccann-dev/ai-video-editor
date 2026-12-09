# Urushi coordinator RESUME

## Status (2026-12-09 21:29)

- **Branch / build:** `main` at `cbd529c` (not pushed). Last full `npm run check` green on `813ac8f` (854/864, 0 fail); focused tests green on every later merge. Guest build `desktop-build-QroGxT` of `b474fd1`.
- **Gate A reached 16:36.**
- **On main since:** B0 Windows capture (AMD H.264/HEVC small preset default per U-009, lossless by choice, ddagrab/gdigrab, window capture, 60 fps, recordings folder, start refuses when the take cannot fit, stop peak 2x); B1 recording check and meters; B2 markers (Ctrl+Shift+F8, travel to timeline data, Publish chapters, assistant summary); B3 separate microphone and computer-sound files; recording dialog UI (quality, fps, window tile, meters, room line, folder, planned length, size per hour per U-010); gate C (relink, YouTube presets, -14/-16 LUFS, render queue, playback cut-flash fix); gate E (YouTube upload against a mock, Reddit hand-post packages, research).
- **Guest evidence 21:04:** 7 of 9 native tests pass on `b474fd1`; **`playback` passes** (fix confirmed). `recording` failed on its own text pattern (fixed); `short-clips` failed at "Show in folder reveals the Publish folder" (to diagnose).
- **Claude in the guest:** signed in by the owner (21:30); a one-turn check answered "ok" (21:33).
- **Waiting for the memory hold to end (ZIN "applied" or 22:30):** staged guest script `urushi-c.sh`: Linux build of current main, rerun `recording`, `short-clips`, `playback`, signed-in `claude-connection` and `one-click-edit`, then Windows installer 0.0.7 with the engine (SHA-256 28830e61...38d74) and Wine smoke.
- **Not built yet:** Mark button and timeline drawing of markers, using the separate sound files in the mix (game sound under voice), "Test 5 seconds" take, gate D (creator profile, plan step), layout audit of the taller dialog.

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
