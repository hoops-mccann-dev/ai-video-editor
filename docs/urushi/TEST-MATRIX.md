# Urushi test matrix

What proves each capability, where it runs, and the latest result. Native tests run only in the isolated Docker guest (`ai-video-editor-desktop`, Xvfb), never on the owner's desktop. "Owner" rows are checkpoints he performs; they are never marked passed by an agent.

## Automated

| Area | Test | Where | Latest result |
| --- | --- | --- | --- |
| Types, lint, format, contracts | `npm run check` | host | 2026-12-10 09:28 (`f7bdb16`): 1,029 tests, 1,015 pass, 4 fail, 10 skipped; the four are claude-bridge fake-CLI turn timeouts while the PC was under load, each passes alone; waits widened (`e9c66b5`). Earlier: 2026-12-09: 773 tests, 760 pass, 3 fail, 10 skipped. Two failures were stale tests from the last commit (camera mode probes counted as device listings), fixed in `tests/media/recording-start.test.ts` (3/3 pass). The third, `recording-service` synthetic take "missed 37" frames, is the known load-timing flake and passed alone. |
| App start, identity, step screens | `desktop`, `app-identity`, `step-screens` | guest | 2026-12-09: pass (build of 2026-11-13 20:34, after the last app commit 2c88589) |
| Recording, recovery, camera file | `recording`, `recording-recovery`, `camera-recording` | guest (synthetic devices) | 2026-12-09: pass |
| Recording check, meters, folder, hardware preset, ddagrab/window capture arguments, 60 fps, start refusal (B0/B1) | `recording-check`, `audio-level`, `recorder-hardware`, `recording-windows`, `recording-folder`, `recorder`, `recording-service`, `preferences` media tests; `test_desktop_ipc` | host (Windows, synthetic lavfi inputs; AMD AMF encodes real) | 2026-12-09: 71 focused tests pass; IPC 40 pass. Real desktop, window, camera, microphone and loopback capture only at checkpoint B. |
| Playback, Magic Edit, captions | `playback`, `magic-edit`, `captions` | guest | 2026-12-09: `magic-edit`, `captions` pass. `playback` FAILS twice: crossing a cut, one sampled frame showed the removed part (green at 0.9 s), another run showed one black frame at play start. Real defect, assigned to the gate C worker. |
| Export (lossless verified, MP4), short clips | `export`, `short-clips` | guest | 2026-12-09: `export` pass; `short-clips` not rerun |
| Media relink, YouTube presets, loudness, render queue, playback hand-over (gate C slice) | `relink`, `youtube-presets`, `export-queue`, `export-view`, `done-panel`, `playback-boundary`, `desktop-short-clips` media tests; `test_desktop_ipc` | host | 2026-12-09: typecheck, lint, format:check clean; focused media tests 118 run, 112 pass, 0 fail (rest skipped by their own conditions); `youtube-presets` 10/10 (1080p, 1440p, 4K MP4s probed, RGB colour intact, -16 and -14 LUFS measured within 1 dB); `export-queue` 4/4; `playback-boundary` 4/4; `test_desktop_ipc` 37 pass. Full `npm run check` deliberately not run (disk and load limits tonight). |
| Relink native test (Home card, Find, reopen with edits and Undo intact) | not yet written (needs the guest to develop against) | guest | pending guest run; only the host `relink` media test exists |
| Playback across a cut: no removed frame, no blank at start | `playback` | guest | failed twice on the build before 2026-12-09 (one green frame of the removed second; one blank frame at start). Fix made in `playback.ts` (hand-over two frames early, new video overlays the old and shows only after it paints, transparent video background); the test now reads the topmost video that has painted. Host unit test `playback-boundary` passes; native rerun pending guest run |
| Real-footage regression: two parts, tightening, manual cut and Undo, captions, sound, master and YouTube 1080p export, three frames, ebur128, reopen | not yet written | guest, private footage | pending guest run (no guest work tonight: disk) |
| Queue and YouTube export through the Export step, new controls | `export` (extend) | guest | pending guest run; UI controls need preview review |
| Fresh guest build of `b474fd1` (2026-12-09 21:04), native run | `desktop`, `step-screens`, `recording`, `recording-recovery`, `camera-recording`, `playback`, `export`, `magic-edit`, `short-clips` | guest | 7 of 9 pass. **`playback` now passes** (cut-flash fix confirmed). `recording` failed only on its own room-line pattern (Linux says "Room for more than 99 h on this device"; test fixed in c947dc8, rerun pending). `short-clips` failed at "Show in folder reveals the Publish folder" (not yet diagnosed; rerun pending). |
| Full native suite (75 files) | `run-natives.sh` | guest | last full round 2026-11-06/08 (`docs/52`) |
| Layout audit, 5 themes x 5 sizes | `layout.test.ts --enforce` | guest | 938 screens, 0 findings (2026-11-08) |
| Signed-in Claude (edit, Undo, Stop, restart; one-click edit) | `claude-connection --require-signed-in`, `one-click-edit` | guest, signed-in profile (owner signed in 2026-12-09 21:30) | 2026-12-09 on `c280af6`, Claude Code 2.1.302: `claude-connection` passes (Claude edit committed during the turn with origin `claude`, shared Undo, Stop without draft change, history after restart, source unchanged); `one-click-edit` failed on an outdated step expecting the Rough cut card hidden (visible by design since f6aeae3), test fixed in `43063f8`; rerun passes 2026-12-09 (real Claude, 4 changes: audio, captions, graphic, transition, 89 s) |
| Recording, short-clips, playback natives | `run-natives.sh` | guest, build `desktop-build-AcX8xg` of `c280af6` | 2026-12-09: all three pass (short-clips after its reveal-wait fix `6d9bb27`) |
| Windows installer | Wine smoke | guest | 0.0.6 preview passes (2026-11-08); not Windows evidence. 2026-12-09 build of `635565c`-era source (`43063f8` tree): `ai-video-editor-0.0.1-win32-x64-setup.exe`, 261 MB, SHA-256 70b4f8ba...cd3031, with the engine; Wine smoke stopped for the game hold, rerun pending |
| Test 5 seconds take, stem mix and ducking in edit/export, stem preview copy | `recording-test-take`, `stem-mix`, `audio-settings`, `stem-preview` media tests | host | 2026-12-10: pass (preview level follows the setting within 1 dB, ducking 11 dB, export hash unchanged). Native `recording` Test 5 seconds step and `stem-audio` not run yet. |
| Creator profile (D1) and rough-cut default | `creator-profile`, `claude-workspace`, `api-thread` media tests; `test_desktop_ipc` | host | 2026-12-10: creator-profile 18/18, IPC OK. No native test yet. |
| Markers UI (B2): lane, previous/next, Mark button | `marker-lane`, `timeline-strip`, `record-dialog` media tests; native `markers` | host; guest | 2026-12-10: host 31/31; native `markers.test.ts` written, not run. |
| Relink folder search (C4), render queue (C5) | `relink`, `render-queue` (real tiny FFmpeg encodes, ffprobe), `youtube-presets`, `test_desktop_ipc` | host | 2026-12-10: relink 5/5, render-queue 7/7, IPC OK. No UI or native test yet. |
| Recording for a plan shot, marker suggestions, Codex thread text | `plan-recording`, `desktop-codex` | host (synthetic capture) | 2026-12-10: 6/6 and 29/29. |
| Lesson proposals (D1), Claude publishing package (D4) | `lesson-proposals`, `publish-proposal`, `claude-bridge`, `test_desktop_ipc` | host | 2026-12-10: 9/9, 12/12, inventory tests at 41; IPC OK. Real-CLI init with 41 tools and a real publish run not yet. |
| Thumbnail concepts (D4), stacked shorts (D6) | `thumbnail-render`, `short-camera` (synthetic sources, real FFmpeg) | host | 2026-12-10: 6/6 and 6/6. No real footage, packaged app or native run. |
| Reddit packages (E3), OBS bridge (B6), project overview (D5), per-part gain and waveforms (C3) | `reddit-communities`, `obs-bridge` (local mock obs-websocket), `project-overview`, `gain`, `draft-transactions`; `test_desktop_ipc` | host | 2026-12-10 on merged `2d98179`: 81/81; foundation OK. No real OBS, no UI, no native run. |
| Plan step backend, template and assistant tools (D2, D3) | `project-plan`, `plan-template`, `plan-tools` media tests; `test_desktop_ipc`, `test_workflow_contracts` (schema and example) | host | 2026-12-10: plan, template and plan-tools tests 87/87 with the tool suites; 80 foundation tests OK. Real-CLI init with 40 Claude tools, UI and native test not yet. |

## Owner checkpoints

| Checkpoint | Gate | State |
| --- | --- | --- |
| Device selection and permissions on the tutorial PC | B | not ready |
| Short real recording with camera, microphone, game sound; playback; interrupted take recovered | B | not ready |
| Real sample edited automatically and by hand | C | not ready |
| Representative video and shorts package | D | not ready |
| Account connection and private test upload | E | not ready |
| Zero-to-Hero dress rehearsal | F | not ready |
