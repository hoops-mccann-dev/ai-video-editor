# Recording engine specification

## Sources

Support these independent sources:

- display, window, or region video
- system audio when the platform permits it
- microphone audio
- camera video
- pointer and click telemetry with explicit consent

## Synchronization

- Create one recording session ID and monotonic start time.
- Start each source through a coordinated barrier.
- Record start offset, pause intervals, dropped frames, device changes, and end time.
- Preserve each source as a separate managed file.
- Build an automatic timeline from the shared session clock.
- Do not infer synchronization only from container duration.

## Recording quality

- Default to a verified lossless source-native capture profile under `docs/44_LOSSLESS_MEDIA_POLICY.md`.
- Preserve actual capture timestamps and source precision. Record every dropped or duplicated frame.
- Do not transcode a lossy capture and call it lossless. Add a native frame/audio capture adapter if the basic browser capture path cannot prove fidelity.
- Lower-resolution or compressed capture is an explicit user-selected mode, never a silent fallback.
- Create fixed-rate preview proxies only as separate labelled derivatives when requested. Keep source capture timing authoritative.
- Keep original capture data and all takes unchanged.

## Scene workflow

A project may contain ordered scenes. Each scene can have an outline or script and multiple takes. Stopping a take returns to a simple choice:

- Use take
- Retry
- Keep both and decide later

Prior takes remain available.

## Teleprompter

- Optional and hidden when empty.
- Adjustable text size, width, alignment, speed, and opacity.
- Manual scroll first.
- Voice-following mode may ship only after repeatable accuracy tests.

## Pointer telemetry

Record pointer position and button clicks only when enabled. Never record typed keys or clipboard data. Store telemetry locally in a versioned event file.

## Failure handling

- Detect device removal, permission denial, disk exhaustion, encoder failure, and source loss.
- Preserve valid partial recordings.
- Explain the recoverable result without dumping logs into the main UI.

## Native capture adapter (2026-10-07)

`packages/recorder` captures through FFmpeg in main, never through the browser's lossy MediaRecorder. One process per take segment captures the display (x11grab on Linux/X11, gdigrab on Windows, avfoundation on macOS) and an optional microphone (PulseAudio/ALSA, DirectShow, avfoundation) into Matroska with FFV1 video at a constant frame rate and 16-bit PCM at 48 kHz. FFmpeg's frame, duplicate and drop counters are kept as evidence. Each input's wall-clock start is read from FFmpeg's input headers; on Stop every segment's audio is shifted to its first video frame with exact samples (zero padding or trimming) and cut to exactly one video duration, then segments from Pause/Resume are joined without re-encoding. A `session.json` records segments, offsets, pauses, counters and the output hash; segment files are kept.

Evidence: `tests/media/recorder.test.ts` covers argument construction per platform, progress/device/start parsers, and a real paused-and-resumed take using a labelled test pattern and test tone, which becomes one FFV1/PCM file with exactly 1600 samples per 30 fps frame that the exporter accepts. Built since: the recording screen, computer sound (below), the camera (a second lossless FFV1 `yuv422p` file at the screen's frame rate, aligned frame for frame and linked to the screen recording, with a live picture in the dialog over `recording:camera-preview`) and crash recovery. Not yet available: real microphone/screen/camera hardware tests, macOS runs, separate per-source audio files, pointer telemetry, device-latency compensation and Wayland.

## Recording screen (2026-10-07)

Home offers **New recording**. The dialog lists displays from Electron in physical pixels (Linux X11 and Windows) and microphones (PulseAudio sources on Linux, DirectShow on Windows), plus "No microphone". The renderer sends only opaque ids (`display-1`, `pulse-1`); FFmpeg device names, coordinates and file paths stay in main. Start runs a 3-2-1 countdown that Stop can cancel, then records at 30 fps through the capture adapter. The live view shows elapsed time, Pause/Resume and Stop, and reports missed frames from FFmpeg's duplicate/drop counters only when there are any. Escape does not end a running take.

Stop joins the take, names it `Recording YYYY-MM-DD HH.MM.mkv`, imports it into the media library like any source and opens a new project from it. The working media files are then removed; the take folder keeps `session.json` as sync and dropped-frame evidence. Recordings are FFV1 `bgr0`, full range, tagged sRGB; the still-frame preview shows their B, G, R samples unchanged with opaque alpha.

macOS screen indices and Wayland are not supported yet; the dialog says so instead of offering a broken Start. With `AI_VIDEO_EDITOR_TEST_CAPTURE=1` the only devices are a labelled test pattern and test tone, paced in real time so the counters mean the same as for a screen.

Evidence: `tests/media/recording-service.test.ts` (device projection without FFmpeg names, Wayland/macOS messages, unknown device, a paused and resumed synthetic take imported with exact preview and only `session.json` left), `tests/media/recorder.test.ts` (adapter, alignment, exact preview of the take) and the packaged `tests/native/recording.test.ts` (dialog, countdown, Escape kept, pause holds the clock, stop opens a project whose preview equals an unconverted decode of the managed FFV1 file). These use synthetic devices only; no real screen or microphone run is claimed. Recorded projects play through a display-only H.264/AAC copy (docs/16); the native test plays the take after the copy is ready. Open: window capture, scenes and takes, teleprompter, pointer telemetry, real Windows and macOS hardware runs. (System audio, camera, global shortcuts and crash recovery are built; see the sections below and `apps/desktop/src/shortcuts.ts`.)

## Region recording (2026-10-07)

The dialog's **Area** choice offers Whole screen or Part of the screen. Part of the screen asks main (`recording:pick-region`) to show an area picker over the chosen display: a frameless, always-on-top, transparent window that dims the screen, lets the user drag a rectangle (its size shown in physical pixels), and confirms with Enter or **Record this area**; Escape, **Cancel** or switching away cancels. The overlay loads packaged `region.html` with its own preload that can only send one rectangle as fractions of the display, or a cancellation; main accepts that message only from the overlay's own page. The recorder converts the fractions to the display's physical pixels with even sizes (as capture records them), refuses areas under 64×64 or outside the display, and records the area as a smaller display target (x11grab/gdigrab offsets). The dialog shows the chosen size; changing the screen resets it. macOS keeps whole-display capture and says the choice is unavailable.

Evidence: `tests/media/recording-service.test.ts` (fraction-to-pixel conversion, cancellation, too-small and out-of-display regions, unknown display, unavailable picker, and a synthetic take of half the test pattern imported at 160×90) and the packaged `tests/native/recording-region.test.ts` (Escape cancels; dragging on the real overlay window and pressing Enter records a 160×90 take). These use the labelled synthetic display; no real screen run is claimed.

## Crash safety and recovery (2026-10-07)

FFmpeg ignores a closed pipe, so before this change a capture whose app crashed kept recording the screen with no indicator. Every capture now runs under `capture-supervisor` (`packages/recorder/src/capture-supervisor.ts`, run by the app's own Electron binary in Node mode from packaged resources). It forwards the app's stdin (where `q` finishes a segment) and FFmpeg's output; when its stdin closes or its parent changes, it asks FFmpeg to finish cleanly and kills it after 10 s.

While a take runs, its folder keeps `take.json`: frame rate, whether there is a microphone, and each segment's input start times and pauses, updated when a segment starts and ends. On the next launch, Home shows **A recording from … was interrupted** for a folder with segments and `take.json` but no finished `session.json`. **Recover** aligns and joins the segments exactly as Stop would (a segment cut short is read as far as it was written), imports the take and opens it as a project, leaving only `session.json`. **Discard** asks for confirmation and deletes the folder. A failed recovery keeps the segments so the user can try again or discard them.

Evidence: `tests/media/recorder.test.ts` (closing the supervisor's stdin finishes FFmpeg within seconds with a valid file), `tests/media/recording-service.test.ts` (a take whose FFmpeg is killed mid-segment is listed, recovered with both segments, then no longer listed; discarding deletes a folder) and the packaged `tests/native/recording-recovery.test.ts` (the app is killed while recording; no capture process remains; the next launch recovers the take into a project). Synthetic devices only.

## Start and Stop latency (2026-11-01)

The 3-2-1 countdown is unchanged. After it, Start waits only for the first captured frame: FFmpeg reports progress every 0.1 s (was 0.5 s), the wait ends on that event rather than a 100 ms poll, the screen input skips read-ahead probing, and frames are tagged sRGB by `setparams` so the tags are in the file as captured. A capture that exits at once (a microphone another app holds) is started one more time automatically; a second failure names the microphone, or the screen otherwise. The microphone list is probed in the background at launch and reused (a blank answer is retried and never cached) instead of running `ffmpeg -list_devices` every time the dialog opens.

Stop no longer re-reads the lossless take several times. FFmpeg's final frame count replaces a `-count_packets` pass; a video-only take whose single segment already carries the capture tags is renamed instead of stream-copied (a take with a microphone is still aligned and rewritten, as sample-exact alignment needs); the take is hashed once, in 8 MiB blocks; the library moves it in (`importFile(..., { adopt })`) and records that hash instead of copying and hashing it again, and the app's own working segments are deleted while the import runs. Imports of other files hash while copying and run the verification hash, the source re-check and `ffprobe` together. The library verifies a managed file's full SHA-256 once per file identity (device, inode, size, mtime, ctime) in a process; later preview frames, project opens and draft transactions re-check the identity and the container measurements instead of hashing the whole master each time. Masters stay lossless and byte-identical; analysis proxies are unchanged. Evidence: `tests/media/recording-start.test.ts`, `tests/media/recording-finish.test.ts`, `tests/media/library.test.ts` (adopted import, same-size change detected).

## Recording bar and countdown sound (2026-11-02)

While a take runs, main shrinks the window to a small always-on-top bar (time, Pause, Stop) in the bottom-right corner of the display the window is on, marks it as excluded from screen capture (`setContentProtection`, which on Windows 10 2004 and later leaves the window out of the capture) and restores its size, position and maximised state when the take stops, is cancelled or fails to start. The controls are therefore never in the middle of the recorded screen. This is not yet verified on real Windows: check that the bar is absent from a recording and that a black rectangle does not appear in its place. The countdown plays a short tone on 3, 2 and 1 and a higher one at the start; it stays silent when no sound device exists.

## Computer sound (2026-11-05)

The setup dialog has **Record computer sound**, on by default. When the computer offers a way to record what it plays, that sound and the microphone are summed into the take's single 16-bit PCM audio track (`amix` without normalisation plus a limiter that only acts where the sum would clip), aligned to the first video frame like the microphone alone; with "No microphone" the track is the computer sound only. Linux uses the PulseAudio monitor source (a running one first). Windows uses a DirectShow device that carries the mix (Stereo Mix, What U Hear, virtual-audio-capturer and similar), which is then no longer listed as a microphone. FFmpeg has no WASAPI loopback input, so a Windows PC without such a device (the usual default for new installs) shows the choice off with "Not available on this computer, so only the microphone is recorded"; capturing it through Electron's loopback audio and a pipe is the next step and is not built. macOS recording is not available at all yet. Devices carry `desktop_audio` (whether it can be recorded) and the start request an optional `desktop_audio` boolean; main refuses nothing when it is asked for but missing and records without it. Evidence: `tests/media/recorder.test.ts` (parsers, argument order, and a real take whose single audio track contains both a 440 Hz microphone tone and an 880 Hz computer-sound tone); no real Windows or speaker-capture run is claimed.

### Computer sound on Windows: WASAPI loopback (2026-11-06)

The first version relied on a DirectShow "Stereo Mix" style device, which most Windows PCs do not have, so the option read "Not available on this computer" almost everywhere, although OBS records computer sound with WASAPI loopback. FFmpeg has no loopback input, so the bundled Rust engine now has a mode, `urushi-engine loopback` (`engine/crates/urushi-engine/src/loopback.rs`, the `wasapi` crate, safe code only): it captures the default output device as a loopback, prints `PORT <n>` and streams 48 kHz stereo 32-bit float over that local port, adding silence when nothing plays so the track stays continuous (a pacer, unit-tested). For each capture segment the recorder starts the helper first, then points FFmpeg at `tcp://127.0.0.1:<n>` (`-f f32le -ar 48000 -ac 2`); the helper ends with FFmpeg, and the audio is mixed with the microphone into the take's single PCM track as before. Where the engine is present on Windows the switch is always offered; otherwise the DirectShow device or Linux monitor source is the fallback, and the earlier note applies. If the helper or the connection fails, starting stops with "The computer sound could not be recorded. Turn off Record computer sound, or try again." Evidence: `tests/media/recorder.test.ts` records real takes against a stand-in helper (`tests/media/fake-loopback.mjs`, same protocol) with and without a microphone and finds the helper's 880 Hz tone (and the 440 Hz microphone tone) in the single audio track; the Rust pacer has unit tests; the loopback code compiles for Windows. Not verified: the real WASAPI capture on a Windows PC with speakers (the guest has no audio device), the exact sync of computer sound alone (its start is taken as the picture's), and a device change during a take.

## Recording check and level meters (2026-12-09)

Before Record is pressed, main answers two questions so a problem is named before a long take, not after it. Both reach the renderer as ordinary request/reply channels, validated in preload and again in main (sender check, exact object shape); the page never opens a device or reads a path.

**`recording:check`** takes the same payload as `recording:start` and returns `{ status: "ok" | "warn" | "block", free_bytes, bytes_per_minute, minutes, problems: [{ severity, source, message }] }`. `source` is `recording`, `screen`, `microphone`, `computer_sound`, `camera` or `disk`; `status` is the worst problem. Block means Record should not be offered: the chosen screen, area, microphone or camera is gone from the last device list, a take is already running, recording is unavailable on this computer, or fewer than 5 minutes fit on the drive. Warn is shown but allows Record: fewer than 60 minutes fit, free space could not be read (`free_bytes` and `minutes` are then null), computer sound was asked for but cannot be recorded, or no sound source is chosen at all. The logic is pure and lives in `packages/domain/src/recording-check.ts` (`checkRecording`); `DesktopRecorder.check()` only gathers the facts, and free space comes from `fs.statfs` on the recordings folder (or its nearest existing parent).

The estimate is for what will actually be written: the screen (or chosen area) as FFV1 at 30 fps, the camera as FFV1 4:2:2 at the same rate, and 16-bit PCM at 48 kHz stereo, each with 2 % container overhead. The planning figures are 4 bits per pixel for the screen and 6 for the camera, taken from measurements (FFmpeg n8.1, this project's capture settings, 2026-12-09): flat desktop content costs 0.24 to 0.7 bits per pixel (code text on dark 0.28, black text on white 0.24, gradient 0.72, the synthetic test pattern 0.65 at 1080p, 0.69 at 720p, 1.5 at 320x180), UI pictures with photographic imagery 5.0 to 6.5, and a full-screen moving picture with sensor-like noise 8.8 to 13.5; a webcam-like noisy 4:2:2 picture costs 3.5 (light noise) to 8.2 (heavy), a clean one almost nothing. About 1.9 GB a minute for 1080p at 30 fps, about 7.5 GB for 4K. A take that is noisier than the planning figure is still recorded; the figure is not a limit. The minutes that fit are computed as `(free - 4 GiB reserve) / (bytes per minute x 2)`: the reserve is room for the display copy and project files made after a take, and the factor of two is the moment Stop rewrites a take (the aligned copy is written beside the working segment, a camera file is copied into the library, and a take with pauses briefly holds a third copy).

**`recording:levels`** takes `{ schema_version: "1.0", microphone_id: string | null, desktop_audio: boolean }` and returns `{ microphone, desktop_audio, message }`, each source being null (not asked for) or `{ status: "starting" | "live" | "failed", peak_db, rms_db, clipping }`. The page is meant to ask a few times a second, the way it asks for the camera picture: an ask starts or keeps the meter, and the reply holds the loudest peak and the mean-power RMS level (dBFS, -120 is silence) of the 100 ms windows since the last ask, `null` while nothing has arrived, and `clipping` when a peak reached -0.5 dBFS or more. Asking with no microphone and `desktop_audio: false` stops the meters. Each source is one FFmpeg process (`packages/recorder/src/audio-level.ts`: `aresample`, `asetnsamples` of 4800, `astats` with `reset=1` and only the overall peak and RMS, `ametadata=mode=print`, output discarded); the figures are read from FFmpeg's log on stderr because `ametadata`'s own file output is block-buffered on a pipe and arrives only seconds later. Computer sound on Windows is metered through the same loopback helper a take uses (`packages/recorder/src/loopback.ts`). The meters stop on their own 4 s after the last ask, when the dialog stops asking, before a take starts (so a device is never opened twice), and when the app quits (`DesktopRecorder.close()`).

Evidence: `tests/media/recording-check.test.ts` (estimate arithmetic, thresholds at exactly 5 and 60 minutes, reserve and finishing factor, each device problem, exchange validation, the recorder's check against the synthetic devices and a real `statfs`), `tests/media/audio-level.test.ts` (parser against FFmpeg output including split chunks, CRLF, `-inf`, malformed lines and the log prefix; the live meter reading the 440 Hz test tone at -18.06 dBFS peak and -21.07 dBFS RMS, a `volume=8` tone at full scale flagged as clipping, stop leaves no process) and `tests/foundation/test_desktop_ipc.py`. These use the synthetic inputs only; no real microphone, camera or speaker-loopback level has been measured, and the Windows loopback meter path is covered only by the shared helper code, not by a run.
