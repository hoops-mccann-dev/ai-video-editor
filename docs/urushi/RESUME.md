# Urushi coordinator RESUME

## Status (2026-12-09 16:36)

- **Branch / build:** `main` at `aadf2f8` plus docs (8 commits ahead of `origin`). Guest packaged build of 2026-11-13 20:34 matches the last app commit; no fresh guest build tonight (C: under 30 GB, Docker disk only grows).
- **Gate A reached:** audit, roadmap, decisions, test matrix and readiness written (`docs/urushi/`). `npm run check` on the host: 760 of 773 pass; two stale tests fixed (3/3), one load flake passes alone. Native smoke in the guest: 9 of 10 pass (desktop, app-identity, step-screens, recording, recording-recovery, camera-recording, export, magic-edit, captions). `playback` fails: a frame of a removed part or a black frame can show when playback crosses a cut (assigned to the gate C worker).
- **Running:** B1 recording check backend (meter, clipping, disk estimate; worker in the main checkout); gate C editing and export path (relink, YouTube presets, render queue, real-footage regression; worktree worker); gate E publishing API research and YouTube upload against a mock server (worktree worker).
- **Open:** B1 dialog UI (needs previews), B2 markers, B3 separate audio tracks, B4 window capture and 60 fps, B5 Windows installer and checkpoint B.

## Needs the owner (one list)

1. **Image tool sign-in has lapsed** (401 on refresh). Every visible UI change needs generated previews first, so the recording check dialog waits for this sign-in.
2. **Claude in the app:** the account signed in to the guest's Claude Code is in an organization that has turned off Claude Code for subscriptions (`oauth_org_not_allowed`, since 2026-11-06). Real-footage AI edits need either a personal Claude account signed in to that CLI (he types the code himself) or an API provider of his choice.
3. **Recording drive:** lossless FFV1 takes are large. C: has about 40 GB free. Which drive should tutorial recordings go to?

## Decisions taken tonight

- U-001 to U-007 in `DECISIONS.md`.
- Workers run as background subagents in their own worktrees, because sessions cannot be started from a relayed message.

## Next

1. Guest smoke result, then report gate A to the main coordinator.
2. Review and merge B1 backend; then B2/B3/B4 in the recorder (same files, so sequential).
3. Build the Rust engine on the host and a Windows installer of `main` (heavy slot), then prepare checkpoint B steps.
