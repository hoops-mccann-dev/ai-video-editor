# Urushi test matrix

What proves each capability, where it runs, and the latest result. Native tests run only in the isolated Docker guest (`ai-video-editor-desktop`, Xvfb), never on the owner's desktop. "Owner" rows are checkpoints he performs; they are never marked passed by an agent.

## Automated

| Area | Test | Where | Latest result |
| --- | --- | --- | --- |
| Types, lint, format, contracts | `npm run check` | host | 2026-12-09: 773 tests, 760 pass, 3 fail, 10 skipped. Two failures were stale tests from the last commit (camera mode probes counted as device listings), fixed in `tests/media/recording-start.test.ts` (3/3 pass). The third, `recording-service` synthetic take "missed 37" frames, is the known load-timing flake and passed alone. |
| App start, identity, step screens | `desktop`, `app-identity`, `step-screens` | guest | 2026-12-09: pass (build of 2026-11-13 20:34, after the last app commit 2c88589) |
| Recording, recovery, camera file | `recording`, `recording-recovery`, `camera-recording` | guest (synthetic devices) | 2026-12-09: pass |
| Playback, Magic Edit, captions | `playback`, `magic-edit`, `captions` | guest | 2026-12-09: `magic-edit`, `captions` pass. `playback` FAILS twice: crossing a cut, one sampled frame showed the removed part (green at 0.9 s), another run showed one black frame at play start. Real defect, assigned to the gate C worker. |
| Export (lossless verified, MP4), short clips | `export`, `short-clips` | guest | 2026-12-09: `export` pass; `short-clips` not rerun |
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
