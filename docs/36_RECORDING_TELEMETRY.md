# Recording telemetry and privacy

## Purpose

Pointer telemetry improves automatic zooms and cursor presentation. It is project data and must be optional, bounded, and disclosed.

## Captured events

When enabled, record:

- monotonic timestamp
- pointer x and y in source coordinates
- source display or window ID
- button down and up
- click count
- optional wheel delta
- capture-frame dimensions
- active capture region changes

Do not record text typed by the user, raw keyboard events, clipboard contents, passwords, unrelated window titles, or application content outside the selected source.

## Sampling

Use event-driven click records and a bounded pointer sampling rate. Compress paths after capture while preserving click timing and visible motion. Keep the raw telemetry file immutable alongside the recording take.

## Coordinate mapping

Record source geometry, display scale, capture crop, and rotation. Convert telemetry to normalized source coordinates. Map to every later crop and canvas format through the canonical transform stack.

## Built: the pointer track (B7, 2026-12-17)

A native screen recording (not a window, not camera-only, not an OBS recording) also records the mouse pointer as its own file, `pointer.jsonl`, beside the take. The screen picture is unchanged: the pointer stays drawn into it as before (`draw_mouse=1`) and no capture argument changed. Disclosure: this is a recording-time fact, noted here and in `docs/06_RECORDING_ENGINE.md`; there is no setting yet and the dialog lists no recorded items, so it carries no extra line.

- **What is kept.** Pointer position only: x and y in pixels of the captured picture (a recorded region is the picture) at the take's media time. **No clicks, no wheel, no keys.** Electron has no global mouse-button events and the app adds no native input hook, so the "button down and up", "click count" and "wheel delta" records above are not captured; zooms aimed from this track follow pointer movement, not clicks.
- **Sampling.** Main reads `screen.getCursorScreenPoint()` at 60 Hz and writes a sample only when the mapped position changed, or when 500 ms of take time passed without one. Time is the take's media time in microseconds (the clock the markers use: frames recorded plus the time since the count last grew, at most 0.2 s), so it is also the source time of the finished recording; a pause adds no time, nothing is written while paused and the first sample after Resume is written at once. The clock never runs backwards.
- **Mapping.** On Windows `screen.dipToScreenPoint` gives physical pixels per monitor; elsewhere the DIP point is scaled by the scale factor of the display it is on (`physicalFromDip`, the convention of the recorder's display list). The captured area's physical origin (the display's, plus the region's) is subtracted, so a 1.5x screen, a second display's offset and a region all map to picture pixels. A point outside the picture keeps its (unclamped) position and gets `outside: true`.
- **File.** Append-only JSON Lines (`docs/schemas/pointer_track.schema.json`, `docs/examples/pointer_track.example.jsonl`): a header `{schema_version "1.0", width, height, rate, origin "take_media_time_us"}` then `{t, x, y[, outside]}` per sample. It is flushed at least once a second, so an interrupted take keeps it; a torn last line is skipped by the reader. At most 4,000,000 samples per take.
- **Link and recovery.** Stop (or recovery of an interrupted take, which finds the file in the take folder) hands it to main's extras store, which moves it to `<app data>/recording-extras/<media id>/pointer.jsonl` and records name, SHA-256, size, sample count and picture size in the recording's note (`recording_extras.schema.json`, optional `pointer`). `session.json` gets `cursor_telemetry: true` and `pointer_track`. Views get only `RecordingExtras.pointerSummary` (a boolean and the sample count); the path stays in main. `readPointerTrack(sourceId)` returns the verified track in source microseconds and `pointerAt(samples, t_us)` interpolates it, for later zoom aiming and cursor emphasis. No UI uses them yet.
- **Limits.** If an interrupted take's segments are shortened or dropped at recovery, the pointer times are not shifted. An interrupted take's track can lack up to the last second. The first estimate of take time can be off by up to 0.3 s against the picture (same as markers). Real Windows capture alignment is not measured. Hiding the pointer, size and smoothing, click highlights and deleting derived paths remain open.

## Imported videos

Imported media may have no telemetry. In that case, automatic zooms use bounded visual analysis and transcript context. Lower confidence must reduce automation. Manual zoom remains available.

## User controls

- Enable pointer telemetry during capture.
- Hide pointer in selected ranges.
- Adjust size and smoothing.
- Disable click highlights.
- Delete derived pointer paths while preserving source media.

## QA

Check temporal bounds, coordinate bounds, jumps, edge clipping, hidden-pointer ranges, and alignment between click events and zoom targets.
