# Urushi test matrix

What proves each capability, where it runs, and the latest result. Native tests run only in the isolated Docker guest (`ai-video-editor-desktop`, Xvfb), never on the owner's desktop. "Owner" rows are checkpoints he performs; they are never marked passed by an agent.

## Automated

| Area | Test | Where | Latest result |
| --- | --- | --- | --- |
| Types, lint, format, contracts | `npm run check` | host | 2026-12-09: 773 tests, 760 pass, 3 fail, 10 skipped. Two failures were stale tests from the last commit (camera mode probes counted as device listings), fixed in `tests/media/recording-start.test.ts` (3/3 pass). The third, `recording-service` synthetic take "missed 37" frames, is the known load-timing flake and passed alone. |
| Media relink, YouTube presets, loudness, render queue, playback hand-over (gate C slice) | `relink`, `youtube-presets`, `export-queue`, `export-view`, `done-panel`, `playback-boundary`, `desktop-short-clips` media tests; `test_desktop_ipc` | host | 2026-12-09: typecheck, lint, format:check clean; focused media tests 118 run, 112 pass, 0 fail (rest skipped by their own conditions); `youtube-presets` 10/10 (1080p, 1440p, 4K MP4s probed, RGB colour intact, -16 and -14 LUFS measured within 1 dB); `export-queue` 4/4; `playback-boundary` 4/4; `test_desktop_ipc` 37 pass. Full `npm run check` deliberately not run (disk and load limits tonight). |
| Relink native test (Home card, Find, reopen with edits and Undo intact) | not yet written (needs the guest to develop against) | guest | pending guest run; only the host `relink` media test exists |
| Playback across a cut: no removed frame, no blank at start | `playback` | guest | failed twice on the build before 2026-12-09 (one green frame of the removed second; one blank frame at start). Fix made in `playback.ts` (hand-over two frames early, new video overlays the old and shows only after it paints, transparent video background); the test now reads the topmost video that has painted. Host unit test `playback-boundary` passes; native rerun pending guest run |
| Real-footage regression: two parts, tightening, manual cut and Undo, captions, sound, master and YouTube 1080p export, three frames, ebur128, reopen | not yet written | guest, private footage | pending guest run (no guest work tonight: disk) |
| Queue and YouTube export through the Export step, new controls | `export` (extend) | guest | pending guest run; UI controls need preview review |
| App start, identity, step screens | `desktop`, `app-identity`, `step-screens` | guest | see RESUME |
| Recording, recovery, camera file | `recording`, `recording-recovery`, `camera-recording` | guest (synthetic devices) | see RESUME |
| Playback, Magic Edit, captions | `playback`, `magic-edit`, `captions` | guest | see RESUME |
| Export (lossless verified, MP4), short clips | `export`, `short-clips` | guest | see RESUME |
| Full native suite (75 files) | `run-natives.sh` | guest | last full round 2026-11-06/08 (`docs/52`) |
| Layout audit, 5 themes x 5 sizes | `layout.test.ts --enforce` | guest | 938 screens, 0 findings (2026-11-08) |
| Signed-in Claude (edit, Undo, Stop, restart; one-click edit) | `claude-connection --require-signed-in`, `one-click-edit` | guest, signed-in profile | blocked since 2026-11-06: account organization disallows Claude Code subscription use |
| Windows installer | Wine smoke | guest | 0.0.6 preview passes (2026-11-08); not Windows evidence |

## Owner checkpoints

| Checkpoint | Gate | State |
| --- | --- | --- |
| Device selection and permissions on the tutorial PC | B | not ready |
| Short real recording with camera, microphone, game sound; playback; interrupted take recovered | B | not ready |
| Real sample edited automatically and by hand | C | not ready |
| Representative video and shorts package | D | not ready |
| Account connection and private test upload | E | not ready |
| Zero-to-Hero dress rehearsal | F | not ready |
