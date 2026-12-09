# Urushi coordinator RESUME

## Status (2026-12-09 16:53)

- **Branch / build:** `main` at the merge of gate E (not pushed). Guest packaged build of 2026-11-13 still the newest; no guest rebuild while C: is under 30 GB.
- **Gate A reached 16:36** (host check 760/773 with fixes, 9/10 native smoke in the guest; `playback` cut-flash defect open, assigned to the gate C worker).
- **Merged today:** B1 recording check backend (`recording:check`, `recording:levels`; 21 focused tests pass, recorder timing tests 15/15 on a quieter run); gate E YouTube upload against a mock Google server plus Reddit hand-post packages and research (`docs/research/PUBLISHING_APIS.md`, U-008; 38 focused tests pass). Native runs of both are pending a guest run.
- **Running:** B0 Windows capture backend (ddagrab, window capture, 60 fps, hardware H.264 "High quality, smaller" option on the AMD GPU); gate C worker (relink, YouTube presets, render queue, playback cut-flash fix) in its own worktree.
- **Measured sizes (2026-12-09, his footage, app settings):** lossless 1440p30 screen 0.8 GB/min (UI) to 3.9 GB/min (busy game); lossless 720p camera 0.2 to 1.2 GB/min; AMD H.264 QP16 1440p60 0.31 GB/min; AMD HEVC QP18 0.16 GB/min.

## Needs the owner (one list)

1. **Recording space:** lossless needs a drive with at least 250 GB for an hour, or he uses the new high-quality option on C: (about 20 GB per hour; free about 40 GB). Asked through the main coordinator.
2. **Claude sign-in in the test guest:** his host CLI is signed in to a new account (17:18). The guest's app profile needs its own sign-in that he completes himself in the waiting, unmodified CLI (about 2 minutes, steps prepared when the guest is back). A token file offered through the main coordinator was declined: the project never handles Claude credentials, and the app drops inherited credential variables anyway. No API key.
3. **Image tool sign-in is gone for every session** (401 invalid_refresh_token, confirmed from the main coordinator's session too); he has the command to sign in again. Meanwhile UI is built from the existing design language and judged by a fresh reviewer on a real guest screenshot; the generated preview (`local-data/urushi-coordinator/preview-request-record-check.md`) is a later optional step. Do not retry until the main coordinator says it is back.
4. **Checkpoint E (later):** his own Google Cloud project and Desktop OAuth client (`docs/guide/youtube-upload.md`), then one private test upload.

## Decisions taken tonight

- U-001 to U-007 in `DECISIONS.md`.
- Workers run as background subagents in their own worktrees, because sessions cannot be started from a relayed message.

## Next

1. Guest smoke result, then report gate A to the main coordinator.
2. Review and merge B1 backend; then B2/B3/B4 in the recorder (same files, so sequential).
3. Build the Rust engine on the host and a Windows installer of `main` (heavy slot), then prepare checkpoint B steps.
