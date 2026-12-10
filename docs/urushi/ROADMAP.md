# Urushi roadmap

The one roadmap for making Urushi the main application for filming, editing, rendering and distributing videos. Order follows dependencies; work runs in parallel where it is safe. Status is updated in `RESUME.md` after each step and in `READINESS.md` per gate. Baseline: `AUDIT-2026-12-09.md`. Decisions: `DECISIONS.md`. Tests: `TEST-MATRIX.md`.

Principles: extend the existing app (U-001); deterministic local tools first, a model only where judgement is needed; every feature is proven on rendered output, never on a preview or a mock; hardware and account steps are proven only with the owner at a checkpoint.

## Gate A: audit and working build (2026-12-09)

Audit, decision register, test matrix, readiness checklist, this roadmap, a passing `npm run check` and a fresh packaged build passing native smoke tests in the isolated guest.

## Gate B: recording-ready (first priority after A)

Goal: a reliable screen, facecam and audio recording made by the owner on the tutorial PC, played back and recovered. **The tutorial is filmed on the Windows 11 PC (owner decision, 2026-12-09), so gates B and F are proven on Windows and the Windows capture path comes first.**

Windows capture reuses FFmpeg (the pinned LGPL 8.1 build already bundled in the installer) and the Rust engine, not a new capture stack: `gdigrab` for screens and regions today, `dshow` for microphone and camera (camera modes read on Windows), WASAPI loopback through `urushi-engine loopback` for computer and game sound. Added for Windows: `ddagrab` (Desktop Duplication, GPU, in the same FFmpeg 8.1) for full-screen games and 60 fps, and window capture. On the host the recorder's encode, pause/resume and join path already runs in `npm run check` with synthetic sources (Windows evidence for that layer). What has never run on Windows with real devices: screen capture of a real desktop, a real camera, a real microphone, WASAPI loopback. Those are proven only at checkpoint B with the owner.

| Step | Work | Proof | Status |
| --- | --- | --- | --- |
| B0 | **Windows capture path first**: `ddagrab` option with GPU download and 60 fps, window capture (`gdigrab` by title with a window list), device listing and modes hardened for Windows names, a host-side Windows capture harness that records only synthetic sources, and B5's installer. | Unit tests for argument builders; host media tests on Windows with synthetic sources; checkpoint B. || Built (2026-12-09, `2eedba8`): ddagrab with 60 fps, gdigrab window capture with a window list, small hardware preset; argument and synthetic-source tests pass on the Windows host. Real capture only at checkpoint B. |
| B1 | **Recording check** in the New recording dialog: live microphone and computer-sound meters with a clipping warning, camera picture, free disk space against the estimated size of an FFV1 take per minute, the chosen drive, and a 5-second test take that plays back. Blocking problems are named before Record is pressed. | Unit tests for size estimate and level parsing; native `recording` test extended with synthetic devices. | Built (2026-12-09): meters, check, room line, planned length and the **Test 5 seconds** take (`recording:test`, `recording:test-clear`): records 5 seconds with the dialog's exact settings, plays it back in the camera's frame with one measured line, is refused like a real take, is never imported and is deleted when the dialog closes, a new test starts or Start begins. Media tests pass (`tests/media/recording-test-take.test.ts`, `record-dialog.test.ts`, IPC schema); the packaged `recording` native test has a Test 5 seconds step that has not been run yet (guest only). No real device was tested. |
| B2 | **Markers during recording**: a hotkey and a button drop a marker (optional note) into the take; markers appear on the timeline and become chapter candidates in Publish. | Session schema, recovery keeps markers, native test. | Built (2026-12-09): hotkey `record.mark`, `recording:mark`, take.json/session.json, recovery, project markers, Publish chapters, assistant summary. Renderer (2026-12-10, designed from `docs/design/ui-previews/markers.png`): a **Mark** button beside Pause in the recording strip, a marker lane above the timeline ruler, Previous/Next marker in the Full editor rail. Media and unit tests pass (`tests/media/marker-lane.test.ts`); `tests/native/markers.test.ts` is written but not yet run in the guest; no real hotkey run. |
| B3 | **Separate audio tracks**: microphone and computer sound are also kept as their own PCM files beside the mixed track, so the edit can lower game sound under the voice. | Media test that finds each tone in its own file and the sum in the mix. | Built (2026-12-09): both sounds as 48 kHz PCM beside the mix from one FFmpeg process, joined, recovered, linked by library id, in the size estimate. Synthetic media tests pass; no real device or WASAPI run. |
| B4 | **Window capture** on Windows (gdigrab by window title, window list) and a 60 fps option. | Command-line unit tests; real check at the checkpoint. || Built with B0 (`2eedba8`); real check at checkpoint B. |
| B5 | **Windows build** of the current `main` with the Rust engine (installer 0.0.7 preview), Wine smoke, then **checkpoint B** with the owner. | Installer hash; owner's short recording with camera, microphone and game sound, playback, a deliberately interrupted take recovered. |  |
| B6 | **OBS bridge** (optional, U-003): connect to the user's OBS through obs-websocket, start/stop/pause, chapter markers, and import of the finished OBS recording into the project. Decided after checkpoint B shows whether the native recorder meets the bar. | Protocol tests against a local mock server; real check with the owner's OBS. || Backend built (2026-12-10, `docs/urushi/B6-OBS-BRIDGE.md`): obs-websocket v5 client on the built-in WebSocket (no new dependency), loopback only, password through `safeStorage`, start/stop/pause/resume, markers with `CreateRecordChapter` fallback, import on stop, IPC `obs:*`, `record.mark` routed to OBS during an OBS session. 22 protocol tests against a local mock server pass (`tests/media/obs-bridge.test.ts`). No renderer UI yet (needs a design preview); real check with the owner's OBS pending. |

## Gate C: editing-ready

Goal: a real sample is imported, edited automatically and by hand, captioned, mixed and exported through Urushi, and the project survives a restart.

| Step | Work |
| --- | --- |
| C1 | Restore a working AI route for real-footage tests (the guest's Claude account is blocked by its organization; owner decision). Until then the deterministic Magic Edit tightening and manual tools are tested without a model. |
| C2 | Real-footage regression: the owner's two recordings as one project in the guest, Magic Edit, manual corrections, captions, sound, export to the lossless master and an MP4, frames and loudness checked. |
| C3 | Audio for screen tutorials: use B3's separate tracks (game sound ducked under voice), per-part gain, waveform in the timeline lane. Built so far (2026-12-09): the export and short clips mix the separate files (voice on top, computer sound 11 dB under speech, one Computer sound slider in the Audio card shown only for such recordings, also `audio.configure`); media tests pass. Preview (2026-12-10): a preview-only mixed audio copy follows the level and the ducking (media tests pass). Not built: per-part gain, waveform lane; no native window or real device run. |
| C4 | Media relink for moved or renamed sources (hash-checked). Backend built (2026-12-10): Home lists waiting projects, relink by hash from the original place or a main-owned file dialog, plus a bounded folder search (`search: "folder"`); media tests pass, no Home control for the folder search and no native run yet. |
| C5 | Export presets for YouTube (1080p, 1440p, 4K H.264 high bitrate) and a render queue (main video plus shorts in one go). **Status (2026-12-10): backend done, queue UI pending its design preview.** Presets existed (docs/18); added a persisted main render queue (several presets or projects, one at a time, interrupted on restart, cancel one or all, progress events) and its `render-queue:*` IPC. No GPU encoder; no renderer UI. |
| C6 | **Checkpoint C**: the owner edits a real sample with Magic Edit and by hand, and judges it against his standards. |

## Gate D: production-ready

| Step | Work |
| --- | --- |
| D1 | **Creator profile** (U-007): editable local standards for pacing, type, captions, music, motion and voice, plus learned corrections. Magic Edit and the assistant read it. **Status: backend done, Settings section pending its UI preview.** Done: the profile type, validation and schema, a main-owned `creator-profile.json` store, the four `creator-profile:*` IPC channels, the rough-cut preset for "Edit my video", a read-only `creator-profile.md` for Claude turns, and the same text for API providers. Not done: the Settings section, learned lessons (propose and Keep), Codex instructions, and any use of the loudness, computer-sound and most other fields (stored and shown to the assistant only). |
| D2 | **Plan step before recording**: idea, research notes, script or talking points, shot list and a recording plan, made with the assistant and kept in the project; each shot links to the take that covers it. Spec: [D2-PLAN-STEP.md](D2-PLAN-STEP.md); backend built (domain, store, `plan:get`/`plan:update`, schema); UI, assistant tools and recording link pending. |
| D3 | **Zero-to-Hero recording template**: shot list for installation through Agentic Setup, the broad-prompt mod creation, previews, gameplay validation and results; pickups list. Real footage only. Spec: [D3-ZERO-TO-HERO.md](D3-ZERO-TO-HERO.md); nothing built. |
| D4 | Publishing package written by Claude too (a guarded text run), thumbnail concepts from real frames, 3 titles, description, chapters, tags, pinned comment, SRT, posts. **Status: backend done (2026-12-10), no UI.** Done: the Claude-only `publish.propose` (inventory 41), a `publish` run kind limited to reading, looking and that tool, main-side validation (chapters exact and inside the edit, first at 0:00, YouTube limits, thumbnail frames inside the edit), a stored proposal the person accepts per field into the existing publish text, typed IPC `publish:propose-start`, `publish:proposal`, `publish:proposal-accept`. Nothing is published or uploaded. Thumbnail images (2026-12-10): `publish:thumbnail-render` renders a concept to a 1280x720 JPEG under 2 MB (the real `media.get_frames` frame, FFmpeg drawtext overlay in the creator profile's installed display font and accent colour, saved in the project's Thumbnails folder, served as an app:// URL), tested on a synthetic edit. Pending: the Publish dialog UI (needs a design preview) including showing and choosing the concept images, the pinned comment and SRT; a real signed-in run is unverified. Spec: docs/59. |
| D5 | Project view showing tasks, takes, versions and deliverables. |
| D6 | Shorts with camera and face-aware framing; checkpoint D on a representative video. Backend built 2026-12-10: a third Framing value, "Screen above, camera below" (vertical clips from a recording with a linked camera file), crops the camera along a smoothed movement-following path and stacks it under the screen in 1080x1920 (docs/49, `short-camera.ts`); it is movement tracking, not face detection. No camera, or another format: unchanged. Tested on synthetic sources only; checkpoint D on a representative video, and the engine path for stacked clips, remain the owner's / open. |

## Gate E: publishing-ready (separate from filming and editing)

| Step | Work |
| --- | --- |
| E1 | Research current YouTube Data API, Reddit API access policy and other platforms (terms, scopes, quotas, review). Record the limits. |
| E2 | YouTube: the owner's own OAuth client, resumable private upload, thumbnail, schedule, receipts and history, duplicate guard. |
| E3 | Reddit: official API only if access is granted; otherwise a prepared post package per community with its rules. **Backend built 2026-12-10 (U-008):** the person's community list (`reddit:communities-get`/`-save`), one package per community with the title format, flair, rules checklist and the video link when an upload receipt exists, copy and open-submit-page (the app never posts); `tests/media/reddit-communities.test.ts`. The Publish dialog section awaits a design preview. |
| E4 | **Checkpoint E**: the owner connects the account through the official flow and approves a private test upload. |

## Gate F: Zero-to-Hero readiness

A full dress rehearsal with the owner: plan, record, edit, export, shorts and the publishing package, coordinated with the main coordinator on whether the HOI4 tools are ready. Remaining blockers are listed before he films.

## Cost

All media work is local (FFmpeg, the Rust engine, local speech model). AI turns use the owner's own subscriptions (Claude Code, Codex) or an API key he enters; no paid service is added without his approval.
