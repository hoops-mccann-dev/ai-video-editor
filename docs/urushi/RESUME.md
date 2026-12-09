# Urushi coordinator RESUME

## Status (2026-12-09 17:59)

- **Branch / build:** `main` at `813ac8f` plus docs (not pushed). `npm run check` on merged main passes: 864 tests, 854 pass, 0 fail, 10 skipped, foundation 73 OK, contracts OK. Rust engine for Windows built on the host (`urushi-engine.exe`, SHA-256 28830e61...38d74, copy in local-data). Docker/WSL are down for the owner's disk compaction; the guest stays stopped.
- **Gate A reached 16:36.**
- **Merged since:** B1 recording check backend; B0 Windows capture backend (AMD hardware H.264/HEVC "High quality, smaller" as default per U-009, lossless by choice, ddagrab with gdigrab fallback, window capture, 60 fps, recordings folder setting, start refuses when the take cannot fit, stop now peaks at about 2x instead of 3x); gate C slice (media relink, YouTube 1080p/1440p/4K presets, -14/-16 LUFS choice, render queue for video plus clips, playback cut-flash fix); gate E slice (YouTube upload against a mock Google server, Reddit hand-post packages, `docs/research/PUBLISHING_APIS.md`).
- **Running:** recording dialog UI (meters, quality, 30/60 fps, window tile, room line, folder) in a worktree.
- **Pending guest run (when Docker is back):** fresh guest build; native `playback`, `recording`, relink, export queue, YouTube upload with the mock; real-footage regression; Windows installer 0.0.7 with the engine; screenshot review of the new dialog.
- **Measured sizes:** lossless 1440p30 screen 0.8 to 3.9 GB/min; AMD H.264 QP16 1440p60 0.31 GB/min; AMD HEVC QP18 0.16 GB/min.

## Needs the owner (one list)

1. **Recording space:** lossless needs a drive with at least 250 GB for an hour, or he uses the new high-quality option on C: (about 20 GB per hour; free about 40 GB). Asked through the main coordinator.
2. **Claude sign-in in the test guest:** his host CLI is signed in to a new account (17:18). The guest's app profile needs its own sign-in that he completes himself in the waiting, unmodified CLI (about 2 minutes, steps prepared when the guest is back). A token file offered through the main coordinator was declined: the project never handles Claude credentials, and the app drops inherited credential variables anyway. No API key.
3. **Image tool sign-in is gone for every session** (401 invalid_refresh_token, confirmed from the main coordinator's session too); he has the command to sign in again. Meanwhile UI is built from the existing design language and judged by a fresh reviewer on a real guest screenshot; the generated preview (`local-data/urushi-coordinator/preview-request-record-check.md`) is a later optional step. Do not retry until the main coordinator says it is back.
4. **Checkpoint E (later):** his own Google Cloud project and Desktop OAuth client (`docs/guide/youtube-upload.md`), then one private test upload.

## Portfolio lines (D-312, 2026-12-09)

U-1 gates B to F with Windows recording first (gate B done with one short real recording with the owner); U-2 dress rehearsal aligned with the tutorial rehearsal by milestone; U-3 take standards, assets and defects from the video coordinator; U-4 after the 13 December playtest: name Urushi in the GitHub repository description.

## Decisions taken tonight

- U-001 to U-007 in `DECISIONS.md`.
- Workers run as background subagents in their own worktrees, because sessions cannot be started from a relayed message.

## Next

1. Guest smoke result, then report gate A to the main coordinator.
2. Review and merge B1 backend; then B2/B3/B4 in the recorder (same files, so sequential).
3. Build the Rust engine on the host and a Windows installer of `main` (heavy slot), then prepare checkpoint B steps.
