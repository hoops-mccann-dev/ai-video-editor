# Export and delivery

The normal view contains filename, destination, and one quality choice: **Lossless master** by default, or **Smaller file** by explicit choice. Caption sidecars are optional. Keep codec and timing details under Advanced. Do not show a QA dashboard, redundant title, or success card before the export is done.

Lossless master uses the verified profile in `docs/44_LOSSLESS_MEDIA_POLICY.md`: Matroska with FFV1 and representation-matched PCM. Preserve source or canonical precision, timing, colour metadata, and channel layout. A compressed MP4 is an optional separate sharing output, never a silent default or a replacement master.

## Process

1. The user confirms export of the current revision and exact profile.
2. Freeze an export snapshot without discarding later editing ability.
3. Resolve immutable sources, current assets, and hashes.
4. Render canonical frames and audio from the shared timeline engine.
5. Encode and mux into a staging path with the correct extension.
6. Fully decode, inspect stream metadata, and verify lossless sample equality against the canonical render where required.
7. Verify timing, caption bounds, output hash, and current review state.
8. Write a delivery manifest including fidelity profile and explicit downgrade decisions.
9. Promote atomically to the chosen destination.

Codex may prepare settings, but must not invent user confirmation. A requested lower-quality preview must never lower master quality.

## Success and recovery

Show the final thumbnail, filename, Open video, and Open folder only after the exact output passes required checks. Keep detailed QA and hashes in optional details. Do not show export settings, running progress, and completion as simultaneous live states.

Cancellation preserves the project and earlier exports. Incomplete staging output is not advertised as a delivery. A later revision makes the previous review stale for that later revision only. Previous valid exports remain valid records of their own snapshots.

## Implementation (2026-10-07)

`packages/media-engine/src/render.ts` exports the committed draft; main owns the job in `apps/desktop/src/export.ts` and the Export step shows the quality choice, progress, cancellation and the verified result.

- **Canonical render.** Each clip keeps the source frames whose presentation time falls in its half-open source range. Its audio is exactly the source samples covering those kept frames, so cuts that are not frame-aligned never drift audio against video. Video for each clip is decoded with an input seek at least two seconds before the clip and an exact half-frame-margin trim; audio is decoded once per source from its start, because decoding after a seek did not reproduce identical AAC samples. Clips are concatenated in timeline order and may reuse or reorder sources.
- **Working format.** All sources used must share dimensions, pixel format, colour tags, frame rate, sample rate, channel layout and sample format. Mixed formats, variable frame rate, non-square pixels, rotation, interlacing and unsupported pixel or sample formats are refused with a fixed message instead of converted. Frames must lie within one tick (at least 1 ms) of their slots at the nominal rate, which millisecond-clock jitter passes; a slot a recorder left empty holds the previous frame, as players show it, and the canonical render includes the repeat (docs/44). Supported pixel formats are planar 8/10/12/16-bit YUV 4:2:0/4:2:2/4:4:4, BGRA/BGR0, GBR planar and grey; audio is preserved as packed PCM of the decoded sample type (16- or 32-bit integer, 32- or 64-bit float; 24-bit integer as `pcm_s24le`).
- **Lossless master.** Matroska, FFV1 level 3 with slice CRCs and every frame intra-coded, PCM audio, source colour tags, bit-exact muxing so identical renders give identical files. The rendered frames and samples are hashed while they are fed to the encoder; the encoded file is probed and fully decoded, and must reproduce both hashes and every frame and sample before it is published. Source hashes are rechecked after encoding.
- **Smaller file.** H.264 (CRF 18, yuv420p) and AAC 192 kb/s in MP4, chosen explicitly and labelled as compressed. It is fully decoded and its frame count checked; it is never described as lossless.
- **Publishing.** The destination comes from the system save dialog in main. Output is staged in a hidden directory beside the destination and moved into place only after verification; an existing file is replaced only when the dialog confirmed replacement. Cancellation and failure remove all staging. A delivery manifest with the evidence, draft sequence and output path is written under the app's private `exports` data, not shown to the renderer.

Evidence: `tests/media/export-render.test.ts` compares the master of a cut, reordered two-source H.264/AAC draft (including a clip that needs a seek) against an independent full decode without seeking, covers BGRA/16-bit PCM, the MP4 copy, refused mixed and variable-rate sources, replacement rules and cancellation. The packaged native test `tests/native/export.test.ts` imports a tagged H.264/AAC file, cuts a range, exports the master and the MP4 through the Export step, verifies the master against an independent decode, cancels a running export and checks the source is unchanged; it passed in the cloud VM on 2026-10-07 with screenshots reviewed.

## YouTube presets, loudness and the render queue (2026-12-09)

Three more explicit lossy choices sit beside Lossless master and Smaller file: **YouTube 1080p, 1440p and 4K**. Each is an MP4 at the preset's height (width follows the recording's aspect ratio, rounded to an even number), H.264 High in 4:2:0 BT.709 limited range, a closed GOP of half the frame rate, a bitrate cap from YouTube's upload guidance (8 Mb/s at 1080p30, doubled for 50 to 60 fps; 16 Mb/s at 1440p30; 40 Mb/s at 4K30), AAC at 48 kHz (128 kb/s mono, 384 kb/s stereo) and `+faststart`. Scaling (Lanczos), the RGB to BT.709 conversion and the caption burn-in happen in the one compositor pass, so captions are drawn after scaling. Colour tags a yuv source leaves unset are written as BT.709 limited range (what a player assumes for HD); tags the source states are kept. The encoder comes from `delivery-encoder.ts` (libx264 where present, libopenh264 in bitrate mode on the Windows LGPL build); no GPL component is added. A preset is never described as lossless or verified-lossless; the render is decoded and its frame count checked like Smaller file. The master stays the default and is unchanged.

**Loudness.** Beside the Volume setting the export offers "Same as in Review", -16 LUFS or -14 LUFS. -14 matches YouTube's reference level. A choice other than "As set" turns normalisation on for that export only (two-pass loudnorm, true peak -1.5 dB) and is reported on the result as the target the audio was normalised to. It applies to every profile, the master included, and does not change the project's saved audio settings.

**Render queue.** "Also render my clips" renders the main video and then the project's current, not discarded clips with the options chosen in Clips. One folder dialog (main-owned) takes all files; names are unique and nothing is overwritten. The ordinary export view carries a `queue` list (video first, then each clip) with a state and the running item's progress; the existing polling and Cancel keep working. A clip that fails does not stop the others (message: some clips could not be rendered); Cancel ends the running item, marks the rest cancelled and keeps files already saved; a failed video renders no clips. Only file names reach the renderer. Clips already listed in the library are added to it as they finish.

Evidence: `tests/media/youtube-presets.test.ts` (size, High profile, BT.709 tags, AAC 48 kHz from 44.1 kHz input, RGB colour intact, -16 and -14 LUFS measured with ebur128, argument units for x264 and OpenH264), `tests/media/export-queue.test.ts` (order, per-item progress, a failing clip, cancel, no clips, cancelled dialog) and `tests/media/export-view.test.ts` plus `tests/foundation/test_desktop_ipc.py` for the contracts. The Windows OpenH264 route is argument-tested only; the guest FFmpeg has no libopenh264.

Constant-rate sources whose container rounds timestamps (Matroska stores milliseconds, so 30 fps has 33/34 ms steps) are accepted when every frame lies within one tick (at least 1 ms) of `index / rate`; frame and sample positions then come from the exact nominal rate (`tests/media/export-render.test.ts`).

Captions: when captions are on, export writes an .srt beside the video after verification (docs/13); a failure there never removes the video, and an existing .srt is replaced only when the save dialog confirmed replacing the video. Burned-in captions, zooms (docs/11) and speed-ups (docs/12) are rendered into the canonical frames and audio that a master is verified against; frames and samples they do not touch stay bit-identical. Not yet implemented: mixed-format working-format conversion, truly variable (off-grid) frame rate, HDR transforms, export of layouts, and a final thumbnail on the result.

## Render queue in main (2026-12-10, roadmap C5)

The YouTube presets above were already in place; C5 adds the queue that lets several exports wait. It is main-owned; the Export step's queue UI (below) uses it.

- **Explicit action.** Adding exports (`render-queue:enqueue`) is the user's export action: one system folder dialog in main takes the whole batch, and every file name is made unique in that folder (nothing is replaced). Entries are the same requests as `export:start` (profile, loudness, optional clips), so one project can queue several presets (1080p, 1440p, 4K, Smaller file, the lossless master) or several projects can queue one. Up to 16 per request and 32 waiting or running at once.
- **One at a time.** Jobs run in the order added through the same verified exporter as a single export (`DesktopExports.renderInFolder`, no dialog); a running single export or clip render is waited for. Each job's own draft integrity check runs first. A failed job does not stop the others.
- **Cancel.** `render-queue:cancel` removes a waiting job or stops the running one (its partial file is never kept); `render-queue:cancel-all` stops everything. `render-queue:clear` drops finished entries; the list keeps the latest 50 finished ones.
- **Persistence.** `render-queue.json` in app data (atomic write, mode 600; the folder path lives only there). On the next start whatever was waiting or running comes back as `interrupted` with a fixed message; nothing restarts by itself, and adding the export again is the retry.
- **Progress.** `render-queue:changed` pushes the whole path-free view (state, phase, fraction, file name, folder name, fixed message) to the window on every change; `render-queue:get` reads it.
- **Honest labels.** A queued preset is exactly the explicit lossy choice it names, the master stays lossless; the queue changes no encoding.

- **Renderer (2026-12-10).** The Export step's YouTube chips, **Add to queue**, and the Queue list (docs/05, S11) use these channels; **Show** calls the new `render-queue:reveal` (a finished job only; main joins the stored folder and file name, the renderer never sees a path) and **Add again** enqueues the same preset once more (clips only for the open project with a fresh set). The primary Export follows the chips: one chip exports that YouTube preset, several disable Export in favour of Add to queue. The list is not sized: the view has no byte count.

Not built: a GPU encoder (the existing delivery code selects libx264, or OpenH264 on the LGPL build, and no GPU detection exists, so the presets stay on the CPU encoders), a size on finished rows, and a native run of the queue UI (`tests/native/export.test.ts` has the step, not yet run). Evidence: `tests/media/render-queue.test.ts` (order, save and restore, interrupted on restart, damaged or tampered file, cancel one and all, refusals, path-free contract, and a real FFmpeg run of 1080p and 1440p presets through the queue with ffprobe checks of H.264 High, yuv420p, BT.709 tags, size and AAC 48 kHz), `tests/foundation/test_desktop_ipc.py` (`render-queue:*`).
