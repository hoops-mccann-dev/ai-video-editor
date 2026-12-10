# Audio specification

## Sources

Treat microphone, system audio, camera audio, music, and sound effects as separate sources whenever available. The user chooses the production voice track when more than one microphone exists.

## Required controls

- mute and solo where useful
- clip gain
- track gain
- short fades
- noise cleanup
- high-pass filter preset
- dialogue loudness normalization
- limiter
- music ducking under speech
- replace or relink audio

Keep the default panel small. Advanced filter values remain collapsed.

## Magic Audio

Magic Audio may analyze noise floor, clipping, loudness, silence, and speech presence. It can apply a safe preset to the draft and keep the original source available. It must not invent clean audio when a recording is clipped or missing.

## Synchronization

All audio edits must follow the authoritative timeline mapping after cuts and speed changes. Audio and picture derived from one recording source must share the same operation boundaries unless an explicit J-cut or L-cut is created.

## QA

Measure decode, channel layout, sample rate, duration, A/V drift, integrated loudness, peak, clipping, dropouts, abrupt joins, and music-to-speech balance. Warn when source clipping cannot be repaired.

## Lossless master boundary

Default capture and master audio are PCM matching the source or canonical mix representation. FLAC is allowed only for compatible integer PCM. Noise cleanup, normalization, resampling, and gain are explicit reversible operations, not mandatory export processing. Preserve original sample rate, channel layout, and precision unless the edit intentionally changes them. See `docs/44_LOSSLESS_MEDIA_POLICY.md` for exact comparison requirements.

## Audio cleanup (2026-10-07)

The Audio card in Magic Edit offers two choices, read and set with `audio:get`/`audio:set` and applied only when exporting (main export and short clips); sources are never changed and preview playback is not processed (except the separate-sound mix below). Since 2026-10-15 the choices are part of the draft (`timeline.audio`, a `set_audio` transaction), so changing them is undoable with every other edit and assistants can set them with `audio.configure`. A draft without its own choice still uses the per-project choice saved by earlier versions (read only) or the default; the card re-reads the choice whenever the draft head changes.

- **Reduce background noise** runs FFmpeg's spectral denoiser (`afftdn`, 12 dB reduction, noise floor tracking) for steady hiss and hum.
- **Even out volume** measures the whole draft with `loudnorm` and then applies the measured correction (linear where the true-peak ceiling allows) to -16 LUFS integrated with a -1.5 dBTP ceiling, a common level for spoken online video.

Cleanup runs on the assembled canonical audio before encoding, is resampled to the working rate and cut or padded to exactly the planned sample count, so sync with the frames is unchanged. The processed audio becomes the canonical audio, so a lossless master still decodes to exactly what was rendered. The export result says "audio cleaned". `tests/media/export-render.test.ts` measures a cleaned export at -16 ± 1.5 LUFS with an exact sample count and a speech-to-hiss gap at least 3 dB wider than the plain export; the native captions test exports with volume evening on. Music and sound effects are described below; not yet: gain per clip and a processed preview of the cleanup.

## Music and sound effects (2026-10-24, ADR 0023)

The Sound card in Magic Edit (below Audio) adds music (a bed from the start of the edit) or a sound effect (at the playhead) from an audio file the user chooses (mp3, wav, flac, ogg, m4a, aac, opus). The file is copied into the project, hashed and probed; the original is never changed. Each layer shows its name, where it plays, a volume slider and "Lower under speech", and can be removed; every change is one undoable draft transaction (`set_sound`/`remove_sound`) shared with every other edit, including the assistant's (`sound.set`, `sound.remove`).

- A music bed repeats to fill the rest of the edit at -18 dB, fades in over 1 s and out over 2 s and lowers 12 dB while the edit's speech plays. An effect is anchored to the moment shown at the playhead so it follows later cuts (and is not heard if that moment is cut away), plays once at -6 dB and does not duck.
- Export order: canonical audio, then the cleanup choices above, then the mix. Each layer is resampled to the working rate, trimmed, looped if asked, faded, ducked from the exact speech envelope of the edit's own audio, scaled and summed in 32-bit float, then returned to the canonical representation (cut or padded to the planned sample count) so the lossless master still decodes to exactly what was rendered. Loudness evening is not re-measured after the mix. A recording without audio cannot take sound layers.
- Short clips export the cleanup choices but do not include sound layers yet.
- Preview plays the layers beside the video, following the playhead; it does not duck. Export is authoritative.
- Evidence: `tests/media/sound-mix.test.ts` (envelope, ducking, fades, looping, exact length), `tests/media/sound-assets.test.ts` (import, dedupe, hash check), `tests/media/export-render.test.ts` (a mixed export with decoded-equals-canonical), `tests/media/sound-view.test.ts` and `tests/media/codex-tools.test.ts` (defaults and refusals), `tests/foundation/test_desktop_ipc.py` (IPC contract).

## Separate sound files (2026-12-09, gate B/C)

A recording made with both the microphone and the computer sound (game or app sound) also keeps each sound as its own 48 kHz PCM file (docs/06, `docs/schemas/recording_extras.schema.json`). When a project's recording has them, the edit and the export use them instead of the recording's mixed track.

- **Voice on top, computer sound under it.** The microphone keeps its level. The computer sound is lowered 11 dB while the microphone has speech, with the same smooth envelope as music (about 30 ms to duck, starting 40 ms early, about 450 ms to come back). Speech is found in the microphone file alone, so the computer sound never ducks itself. The threshold sits just above the microphone's own noise floor (never below the fixed -48 dB, never above -38 dB), so a steady fan does not keep the computer sound down.
- **One control.** The Audio card (Volume tool) shows **Computer sound** only when the project has such a recording: a slider from -30 to +6 dB, "As recorded" at 0, with "Lowered while you speak." under it. It is `timeline.audio.computerSoundDb` (a whole number; absent means 0), changed by the same `set_audio` transaction as the other two choices, so it shares Undo, Redo and `audio.configure` (`computer_sound_db`, optional: left out keeps the current value, 0 drops it). The 11 dB ducking is fixed.
- **Order in the render.** Each source's microphone and computer files are decoded to the working rate and layout and assembled clip by clip with the same cuts, speed changes and join fades as the canonical audio, so they stay in sync with the frames. Then: noise reduction on the microphone alone, the computer sound ducked by the microphone and set to its level, the sum (no limiter gain or delay; a voice with no computer sound is bit-identical), loudness evening on the whole mix, then music and effects, which duck from the microphone alone. A source without separate files (another recording in the same project, or a changed file) keeps its own mixed audio through the same path with silence as its computer sound. The mix becomes the canonical audio, so a lossless master still decodes to exactly what was rendered. Source files are never changed.
- **Files are checked.** Size and SHA-256 are verified when an export or short clip starts; a file that is missing or changed means the recording's own mixed audio is used.
- **Short clips** use the files too (the TypeScript path; the engine path is skipped for such clips).
- **Level of a mono microphone.** A mono microphone is placed in both channels at -3 dB, as the recorder's mix places it, and the working layout is still the recording's own (mono when the mixed track is mono).
- **Preview.** A project whose recording has the files plays a preview-only copy of the source: the video stream copied untouched, the audio the same stem mix (the same filter graph, `mixStems`) at the current computer sound level, as 44.1 kHz AAC (`packages/media-engine/src/preview-mix.ts`, `apps/desktop/src/stem-previews.ts`). Main makes it on the first play request after the level or a file changes, one at a time (a request waits up to 20 s, then plays the original audio while the copy finishes); older copies of the source are removed. The player loads its files afresh on every Play, so a new level is heard on the next Play. The copy keeps the source's timing, is lossy and never feeds analysis or export, which mix the files themselves. Cuts, speed and join fades are the player's own, so they apply to the mixed audio too; noise reduction, loudness evening and music ducking are export only. Evidence: `tests/media/stem-preview.test.ts` (level and ducking measured on the preview audio, video packets identical, source and stem files unchanged, export mix unchanged, copy remade per level); not run in a native window.
- **Not yet.** Assistants do not have a tool for part gain. The waveform lane and the Volume tool of the renderer are described under "Part volume in the complete editor" below.
- Evidence: `tests/media/stem-mix.test.ts` (the noise-floor threshold; ducking depth, level, look-ahead and release on synthetic tones; a voice alone passes sample for sample; an exported lossless master from synthetic files with cuts and a second recording without files, decoded equal to the render, tones measured per window), `tests/media/audio-settings.test.ts`, `tests/media/project-view.test.ts`, `tests/media/codex-tools.test.ts` (`audio.configure` level).

## Part gain and waveform data (2026-12-10, roadmap C3, backend)

- **Part gain.** `timeline.gains` holds louder or quieter stretches of a recording's own audio: `{gain_id, source_id, source_start_us, source_end_us, gain_db}`, at least 100 ms, -24 to +12 dB in 0.5 dB steps, never 0 (remove the part instead), never overlapping another gain of the same source. A gain is anchored to source time, like a zoom, so it follows cuts and speed changes; a cut inside it does not interrupt it. `set_gain` and `remove_gain` are draft transactions (one operation each, `operation_type: "gain"`, pass kind `audio`), so they share Undo, Redo and reopen, and a repeated identical `set_gain` is refused. Not added to any assistant tool list; adding a tool is a later change.
- **What it moves.** The recording's whole audio in the part: for a recording with separate sound files, the voice and the computer sound together, so the Computer sound level keeps setting their balance and the ducking is unchanged (the gain applies after the mix, not before the speech is measured). Music and sound effects keep their own level and are not affected. The part is the recording's audio, so a part of a recording without audio changes nothing.
- **Order in the render.** After the stem mix, noise reduction and loudness evening, before music and effects (`packages/media-engine/src/gain-ranges.ts`, `RenderRequest.gains`). Loudness evening therefore does not undo a gain. Samples outside every range are byte-identical to the render without the gain; inside, each sample is multiplied by the gain (rounded and clipped to the sample format) after a 10 ms linear ramp from unity at each real edge (at most a third of the part per ramp). An edge made by a short-clip window or a cut does not ramp. The master still decodes to exactly what was rendered. Short clips apply the gains through the same path; a clip with gains does not use the engine path (`engineLimit` "part gain").
- **Preview.** A recording with separate sound files plays its preview-only mixed copy with the same gains in source time (the copy is named by them, so changing a gain makes a new copy; until it is ready the player has the original audio). A recording without separate files plays its own audio in preview, without the gain: not applied yet.
- **Waveform peaks.** `waveform:get` (`{project_id, source_id}`) returns `{peaks_per_second: 100, count, peaks}`: base64 of `count` min/max byte pairs (-128..127 of full scale), one pair per 10 ms, summarised from an 8 kHz mono decode of the recording's audio, or of the sum of its microphone and computer sound files when it has them (as recorded: the Computer sound level and ducking are not drawn). Main caches the summary under `waveforms/` beside the playback proxies, named by the source and by its inputs' paths, sizes and modification times; a changed input makes a new summary and removes the old one, a damaged cache file is rebuilt, and two requests at once share one computation. A recording without audio returns `count` 0. No path crosses the boundary and the sources are only read. The renderer does not draw it yet.
- **Part volume in the complete editor (2026-12-10, roadmap C3, renderer).** The rail's **Part volume** tool and the audio lane are described in `docs/05_SCREEN_SPECS.md` (S08). Two manual channels carry the edit, `projects:manual-gain` (an output range, a level and an optional change id) and `projects:manual-gain-remove`; like a zoom, main maps the output range to one recording's source time through the clip map (a part must stay within one recording and be at least 0.1 s), commits one undoable `set_gain` or `remove_gain` (pass kind `audio`, manual origin) and returns the draft view, which now carries `gains` beside `zooms`. A change under the playhead keeps its own source range when its level is edited. Overlapping changes are refused with a plain message. The lane draws `waveform:get` peaks (per recording, fetched once) through the clip map: each output pixel column shows the lowest and highest peak of the source time its clip plays there, so cuts and speed changes are already applied; it is display only and is never used for analysis or export. The lane and its bands show only the stored change; the waveform itself is not re-scaled by a gain. Pure helpers: `packages/domain/src/waveform-lane.ts`.
- Evidence: `tests/media/gain.test.ts` (validation; stretches through cuts, speed and windows; level change measured on a tone, bytes outside identical, largest sample step unchanged at the edges, clipping; lossless exports with the voice-only and stem cases; preview copy; peaks values, stem sum, cache reuse, invalidation and cleanup; IPC validators), `tests/media/draft-transactions.test.ts` (validation, Undo/Redo, reopen), `tests/foundation/test_desktop_ipc.py`; renderer helpers and the manual-gain validators: `tests/media/waveform-lane.test.ts`, `tests/foundation/test_desktop_ipc.py` (`manual-gain` channels). The packaged `tests/native/part-volume.test.ts` (+4 dB part, band and list row, Undo/Redo, a second part, Remove from the row menu, source bytes unchanged) is written and has not been run. Not run in a native window.
