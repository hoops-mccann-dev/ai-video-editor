# Screen specifications

> Current look and layout (2026-10-24): see `docs/04_SIMPLE_UI_SPEC.md` "Current interface" and ADR 0024. The screen purposes below still apply; where a control is described as always visible, it may now sit under a "More options" or "More tools" disclosure.

The P0 bootstrap in ADR 0012 implements only an actual Home import/library surface and bounded per-frame inspection/seek. Library entries are imported media, not recent projects or draft timelines. Show real import, cancel, selection and seek controls; report unavailable preview for unverified color/precision inputs. Do not display nonfunctional recording, project, Codex, edit, playback or export actions to imitate the complete screens below. P0 bootstrap and P1 shell acceptance are recorded in their phase results; later phases retain their complete screen and accessibility requirements.

The subsequent P1 project prerequisite now adds actual project create/open/reopen and five-stage navigation to the bootstrap. Home lists Projects and Source library separately, and retained source entries have a working Create project action. Successful import creates an actual project with a baseline revision. Stage selection saves through main before changing the active control, retains source/frame position, and preserves prior state on failure. P1 is accepted in `docs/workflow/results/P1.json`, including packaged native tests and guest-only visual inspection. Later editing, capture and export controls remain separate implementation work. The complete screen requirements below remain authoritative.

## S01: onboarding

Before ordinary screens, missing required packaged files show a native error with reinstall guidance and Close app. An unexpected renderer failure offers one Reopen window or Close app choice; another failure requires closing. Reopen means loading persisted work, not guaranteeing recovery of unsaved changes. Unreadable interface settings retain their bytes, use 100% presentation and report the failure. These native failure paths are part of P1 lifecycle acceptance and do not expose technical diagnostics in the renderer.

Purpose: establish local readiness and supported Claude account sign-in as the default, with retained Codex and API alternatives. Under ADR 0018 the Claude control runs the user's Claude Code sign-in; Settings hosts it until a dedicated onboarding screen exists.

Visible:

- product mark
- Sign in with Claude (default; starts Claude Code's own Anthropic browser sign-in, see docs/48_CLAUDE_CONNECTION.md)
- Sign in with ChatGPT (retained alternative)
- setup action only if a required dependency is missing
- short context disclosure: Codex may receive prompts, project metadata, requested preview frames and bounded local transcript text during a user-started turn; transcript pages may remain in thread history and be included in later turns, while source audio/video stay local
- Continue

Hidden under Details: exact versions, paths, protocol events, logs, and repair commands.

## S02: home

Visible:

- New recording
- Import video
- Open project
- recent project thumbnails, names, and modified times
- small Settings and Help actions

No editor tools or empty project panels appear.

The current P1 slice adds Settings to the working import/library Home. Keyboard source selection opens frame inspection with focus on Back; Back returns focus to the selected source card. Source information opens one inspector with actual imported metadata. The accepted P1 shell also lists actual projects separately and implements persisted five-stage navigation; visiting a stage does not execute its later editing or export workflow.

The partial P3 two-source path offers Add footage on an unedited single-source project in Import. The action uses the native picker, shows import/project progress, retains a successfully imported source if project creation fails, and opens the new combined project after commit. Home identifies the source count. Source details shows both ordered parts in one inspector; seeking across their join updates the native preview from committed clip mapping. The original project remains available. This is an import/preview affordance, not a continuous playback or export control.

Implemented look (2026-10-07): two action tiles, **New recording** and **Import video**; when a take was interrupted, one notice row ("A recording from … was interrupted") with **Discard** and **Recover** (docs/06); then a Projects grid of cards with a small decoded picture, name, duration and current step, then a compact Media list with the same picture, size, duration and **Create project**. Each project card has a small options button over its picture that opens one dialog: the name field (Save renames; the name is one line of up to 160 characters without slashes) and **Delete project…**, which asks again in place, says the recordings stay in Media and exported videos are untouched, and focuses Cancel. Deleting is only offered on Home, for a closed project. Card pictures come from `library:thumbnail`, a cosmetic 320 px decode that is never used for review or export; a source that cannot be decoded keeps a neutral placeholder. Card durations are whole seconds; the editor keeps millisecond positions.

## S03: capture setup

Visible:

- screen, window, or region picker
- microphone picker
- system audio toggle
- camera toggle and picker
- live camera preview only when enabled
- aspect ratio
- optional scene and teleprompter entry
- countdown and Start recording

Advanced camera and audio settings are collapsed.

## S04: recording

Visible:

- selected screen or window preview
- elapsed time
- pause, resume, and stop
- current scene and teleprompter
- microphone, system audio, and camera state

No editor or diagnostics chrome is visible during capture.

Implemented subset (2026-10-07): one modal dialog. Setup shows a screen choice (radio cards with resolution), a microphone menu and Start recording. Live shows a countdown, then a pulsing record dot with elapsed time, a single status line (Recording, Paused, missed-frame count, Saving) and Pause/Resume, **Mark** and Stop. **Mark** (flag icon, outlined) drops a marker at the take time through `recording:mark`, works while recording or paused, and reads **Marked** for a second; the line under the buttons, "<key> adds a marker", shows the key bound to `record.mark` in Settings, Shortcuts (the line and the button title are left out when that shortcut is off) (B2, `docs/design/ui-previews/markers.png`). Stop opens the new project in Import. An Area choice (Whole screen or Part of the screen) opens an area picker over the chosen display: drag a rectangle, then Enter or Record this area; Escape cancels. The dialog then shows the area's size. A Camera menu (No camera by default; with a camera a note says it is saved as its own video, kept on this device) records the camera as a second lossless file with the screen's frames (ADR 0029); the project opens with it linked. Scenes, teleprompter, system audio and window choices are not implemented. See docs/06.

Words in your videos (2026-12-19): Magic Edit's Transcript card has a two-line field "Words in your videos" (placeholder "Names, game titles, jargon, separated by commas", note "The transcript spells these as you write them.") above Transcribe locally, saved when it is left with the toast "Saved. The next transcript uses these words." The full editor's narrow two-column layout follows the page width, so an open assistant beside the page no longer squeezes three columns. A lane name (Zooms, Graphics) sits at the lane's left end while the lane is empty and moves to its right end once it holds chips, so a chip at 0:00 never covers it.

Screen review changes (2026-12-22): the New recording title and buttons stay in view and only the form scrolls; the quality choices are Smaller files, High quality and Long waits, and only the chosen one shows its size per hour. Volume opens low and wide like Captions. Found clips come before Clip options. Magic Edit gets a check in the step bar only when it changed the video. The timeline keeps its pictures while new ones are read, lane names sit at the right end, and pins at the same place share one label. Without a transcript the full editor hides the word tools. The two YouTube buttons in Publish show on the YouTube tab only, and post text leaves out the file extension. Magic Edit's bar offers **Skip**, or **Continue** once the video has changes, beside Edit my video. In Review, Captions and Volume open over the list beside the picture, so the picture, the position control and the timeline stay in view. The full editor's Undo, Redo and marker buttons sit in the toolbar above the picture instead of the rail. A found clip shows its name and length above its picture. The camera choice stands with the camera picture in New recording. Short messages appear in the free middle of the app bar.

Third screen review (2026-12-22): captions sit on one box, in the preview and burned into the video, in the same typeface; the way on (Skip, Continue) is always the last button on the right; several YouTube sizes are exported by the one button ("Export 2 sizes") through the queue; the transcript count is in the Transcript card and Transcribe locally goes away once done; the Captions and Volume cards leave Undo and Redo free; found clips get the height and the player shrinks to a small row; the timeline shows a neutral bar while its pictures load; the message banner can be closed. Fourth review: every text button has one pill shape; Settings keeps its size and only the chosen section scrolls; a finished export names the file and offers Open video, Show in folder, Publish text and Export again in one row; clip cards have Save, Publish text and a bin in one row; Add footage stays visible and says why it is off; the timeline keeps its times in short windows; the post editors show no decorative vote arrows or avatars.

Recording dialog changes (2026-12-18, owner test of 0.0.10): Lossless is no longer offered as a choice (a stored lossless preference opens on Smaller files). From 2026-12-19 it is never shown on a real computer: without a hardware encoder the small formats use the software encoder (x264 or OpenH264), and only where no encoder works at all the quality note reads "Urushi cannot record on this computer: none of its video encoders works here, and it does not record uncompressed video." and Start and Test stay off. Only the labelled synthetic test capture records lossless test takes. Frame rate is a four-way pill **24 | 25 | 30 | 60 fps** (30 by default; tooltips: film look, European video standard, standard for screen recordings, smooth motion with larger files). **Planned length** offers **No limit** (the default; the old stored default of 1 h also opens on No limit), 15 min, 30 min, 1 h, 2 h, 3 h; with No limit only the drive's free space bounds a take (block under 5 minutes, no planned-length warning). The microphone list opens on Windows' default recording device (named by `urushi-engine default-microphone`), unless a microphone was chosen before and is still connected. The camera picture is read at 24 pictures a second (was 6) and asked for every 40 ms. **Test 5 seconds** plays the screen with the camera in the bottom-right corner when a camera is chosen. While a take records, the small bar in the corner is 560 pixels wide (was 380, which cut off Stop) and shows, left to right, the person's own camera (a 320-pixel picture the capture rewrites about eight times a second, `camera-live.jpg` beside the take, display only, deleted at Stop), the time, and Pause, Mark and Stop. Hovering a control names what it does and its shortcut; Mark reads "Mark this moment: the editor shows a pin here, to find a mistake or a highlight later".

Recording dialog, format, meters and room (2026-12-09): the form (left column, the camera picture stays on the right) is, top to bottom: **Screen** tiles, plus a **Window** tile ("N open") where windows can be listed (Windows); choosing it shows a menu of window titles and one muted line, "Games in full screen may record black; record the screen instead.", and hides **Area** (a window is recorded whole). **Quality** is a two-way pill, **High quality, smaller** (the default) or **Lossless**, with a smaller **30 fps | 60 fps** pill beside it; arrow keys move and choose in both, like the Area pill. Under them one muted line (`#record-sizes`, small text, a line of height kept even when empty so nothing below moves) gives the expected size of an hour of each format at the current screen size, frame rate, camera and sound choices: "High quality: about 18 GB per hour Lossless: about 190 GB per hour" (under 10 GB one decimal, else whole GB); the small format's part is hidden where it cannot be recorded. It comes from the check (`per_hour_bytes`) and updates with every choice. **Planned length** is a compact select below it (15 min, 30 min, 1 h by default, 2 h, 3 h), sent with the check as `planned_minutes` and remembered in `recordingFormat.plannedMinutes` (owner decision U-010). Without a hardware encoder (`hardware_codecs` empty) only **Lossless** shows, with "This computer has no video encoder for the smaller format." The codec is not a control: H.264, or HEVC when the stored preference asks for it and the computer has it. A changed quality or frame rate is saved as the `recordingFormat` preference (what the computer forced is not written over the stored quality); if saving fails the choice is kept until the app closes and the dialog says so. **Microphone** and **Record computer sound** each have a slim live level meter under them (`role="meter"`, -60 to 0 dBFS, green to -12, yellow to -3, red at the end, a held peak mark, a whole-dB readout that turns red after clipping); a source that is off shows a dimmed meter, so nothing moves. The page asks `recording:levels` five times a second only while the setup form is shown, and stops (and tells main) when the dialog closes or the countdown starts. Every change re-runs `recording:check` (debounced 200 ms, stale replies ignored); the footer shows its room line, "Room for about 1 h 50 min on C:" (a chosen folder reads "in Videos on D:"), with **Change** (the native folder dialog in main) and **Use default** when a chosen folder is in use. When the drive holds less than the planned length the warning reads, for example, "C: holds about 40 min of this format; you planned 1 h. Choose a smaller format or another folder."; under 5 minutes still blocks. The worst problem (the first block, else the first warning) is one row above the footer with the info icon, amber for a warning and red for a block; a block disables **Start recording**, and the message describes the button. **Test 5 seconds** (a plain button between **Cancel** and **Start recording**, `#record-test`, off for the same reasons as Start) records five seconds with exactly the form's screen or window, area, quality, frame rate, microphone, computer sound and camera, through `recording:test`. While it runs the form is inert, Start and Test are off, the camera's frame says "Recording a test for 5 seconds…" and **Cancel** stops the test (the dialog stays open). When it ends the take plays in the camera's frame (`#record-test-video`, with controls, so the dialog keeps its size) and one line under it says what was recorded, for example "Picture and both sounds recorded. Microphone peak -9 dB.", or what was missing ("The microphone heard nothing. Check that it is the right one and not muted."); **Close test** (or any change to the form) returns the camera picture. A refused test (no room, a missing device) shows the same message Start would. The test take is never imported; its files are deleted when the dialog closes, when a new test starts and when Start begins. Pure helpers: `apps/desktop/renderer/record-format.ts` (tests: `tests/media/record-dialog.test.ts`); packaged steps: `tests/native/recording.test.ts`.

## S05: take review

Visible:

- recorded take preview
- Confirm take
- Try again
- previous takes
- source health and sync warning only when needed

Confirming the take adds it to the automatic timeline. Previous takes remain recoverable.

## S06: import and processing

Visible:

- selected file or take set
- one progress surface
- plain labels for reading media, preparing preview, transcribing, and analyzing
- Cancel safely

Do not show raw FFmpeg, transcription, or protocol logs.

## S07: Magic Edit

The current implemented surface is a user-started local transcription action. First use downloads the pinned approximately 76 MiB Whisper weight set from Hugging Face into app-private storage; source audio is processed on device. Show download or transcription progress, Stop, a read-only transcript, the word-count summary, and warnings that timestamps are estimates and language was not identified. Completed results survive project reopen. Fixed actionable failures distinguish audio preparation, model inference, missing or invalid word times, source-bound violations, and invalid transcript structure without exposing worker logs. The transcription action does not edit the draft or create cuts.

After local transcription completes, a compact Review speech cues action appears inside the transcript disclosure. It shows configured transcript-derived candidates, original local-transcript context, source times, protection/disposition labels and fixed warnings; quotes and long silences remain context-only. An exact repeated-segment cue shows the later excerpt and a separate earlier-occurrence excerpt. Preview selects the source frame only when its source point maps through a currently committed clip. It does not play audio or cut, write a transaction or claim semantic approval.

The planned editorial flow follows docs/47_EDITORIAL_FIRST_CUT.md. Show meaningful current pass progress and actionable unresolved directions from real persisted work, with separate spoken-cut, layout and zoom undo groups. Do not turn the detailed QA requirements into persistent dashboards or extra panels. The configured cue and protected scope belong to relevant project/edit settings. Manual text-only transcript correction and explicit selected-word structural cuts are available in Review. Magic Wand presets, automatic meaning-aware cuts, captions, and layout/effect actions remain unimplemented.

Visible:

- video preview
- Transcribe locally and Stop controls
- relevant model-download or transcription progress
- read-only transcript and concise word-count summary
- optional transcript-derived review cues and source-mapped preview action
- timing and unidentified-language disclosure

Magic Edit step (2026-10-18, ADR 0020): a preset menu (Natural, Balanced, Tight) with a one-line note on how far the assistant goes and which connection makes the story edit (the one chosen in the assistant drawer, Claude by default; an API provider is noted as billed to its API account), **Rough cut only**, an open-ended progress bar with "<connection> is cutting…" while it works (transcription first shows its own progress), Stop, and afterwards one line such as "Removed 13.1 s in 1 cut. Undo in Review reverses each step." The assistant's own summary appears in its conversation. When the chosen connection is not ready (Claude Code out of date or missing, signed out, no model or key) the deterministic pause and filler tightening still applies and the card says what was skipped and how to fix it (ADR 0030). The assistant can start Magic Edit, stop an edit and move to a step from its chat (ADR 0030). The intended complete S07 adds Magic Wand, preset menu, simple feature switches, optional natural-language instruction, concise live edit activity, Stop and shared Undo after their operations and acceptance evidence exist.

## S08: editor (Review stage)

### Review (ADR 0031, 2026-11-02)

Review is one simple screen. The video uses the available width in the video's own shape (no small box with black bars). Under it: the play bar (play, position, time, full screen) and a slim timeline strip with a clearly visible playhead (an accent line with a ring) and small pins for where a zoom, a graphic or the captions begin; a pin carries its label only where there is room to read it. A row of six simple tools follows: **Trim** (a small menu: cut everything before here, cut everything after here), **Split**, **Delete part** (the whole part under the playhead, as a range cut), **Captions**, **Music** and **Volume** (pop-overs holding the caption choices, the music and sound-effect controls and the loudness and noise choices). A tool that cannot act now (for example Split with the playhead on a cut) stays readable and explains why in a tooltip and a short notice when pressed. The tool row is never cut off at 800 px window height: the picture gives way first, and the page scrolls only below its smallest size.

Beside the picture, **What Magic Edit did** lists plain one-line rows built from the draft's own transaction records (origin Claude, Codex, an API provider or Magic Edit; manual edits are never listed and only what is still in the draft is counted): Cut 14 parts, 5 zooms, 3 graphics, Captions on, Music added, sound effects, parts sped up, transitions, camera changes, Sound cleaned up. Each row has **Undo**. Draft transactions can be undone only newest first and an effect transaction holds one operation, so a single older item cannot be undone safely; Undo therefore removes the whole kind: main commits one ordinary manual transaction per item (restore the cut source part, remove the zoom, graphic, transition, camera change or sound, turn captions off, back to normal speed, put the sound settings back) in one pass group. They are normal journal entries; the shared Undo and Redo still work, and the row is replaced by "5 zooms removed" with **Put back**, which undoes exactly those entries while they are the newest change. Under the list, **Undo last change** and **Redo** use the shared history. IPC: `edit-summary:get`, `edit-summary:undo` (a kind), `edit-summary:put-back`.

The action bar at the bottom of the page holds **Open full editor** (left) and **Continue** (right). The full editor is the complete editor described below (every tool, the transcript tools, Undo and Redo, restore) over the whole window with a **Done** button back to Review; the step bar is hidden meanwhile.

The audio, sound and caption cards that Magic Edit's More options used to hold are now Review's Volume, Music and Captions tools.

Visible:

- large preview
- compact tool rail
- simple timeline with non-empty tracks only
- transcript mode with word search, source selection, text-only word correction, selected-word ripple cut, and shared Undo/Redo
- one inspector
- collapsible Codex drawer

The transcript correction view changes draft metadata only and states that the recorded audio is unchanged. Word selection for a cut requires start and end words from the same transcript and a continuous current clip mapping; the resulting draft operation is undoable. The operation is a source-time mapping edit, not speech understanding, A/V rendering, or proof that removing the selected speech preserves meaning.

Direct canvas handles appear for the selected zoom, camera, or B-roll item.

The current P2 conversation slice implements the compact Codex drawer beside the existing project preview. Opening it closes the source inspector so only one panel is visible. It renders only projected user/Codex text, generic work/subagent/edit activity, Stop while a turn runs, and an actionable failure or uncertainty. Reopening restores the bounded redacted recent history of the real project thread before live notifications; an authoritative newest in-progress turn remains running and interruptible. It requires a real selected project and signed-in runtime selection, contains no sample messages, never exposes server item identities or pagination cursors, and updates from the authoritative thread view returned through typed IPC. Leaving a project performs an idle unsubscribe and refuses while a turn is active.

The project preview shows current and total output time. Its frame and seek bounds come from the current committed draft head. A committed trim, split, cut or restore refreshes the ordered fragment map, remaps output time through retained immutable sources, and discards stale decoded pixels; split preserves total duration while cut and restore change it according to their interval. The Review stage offers compact Trim start, Trim end, Split, Mark in, Mark out, Cut range, Restore source range, Clear, Undo and Redo actions around the preview. Trim and Split require an interior playhead position and are disabled at boundaries or during a pending save. Marks are output-time microseconds bound to the exact draft head; a changed head invalidates them so a later cut cannot use stale positions. Cut range needs a valid nonempty, non-whole-draft `[in, out)` interval and may cross a fragment or source join. It ripples remaining fragments while keeping all imported sources available in Source details. Restore source range accepts one exact missing half-open interval in a selected immutable source; main rejects visible overlap and reflows the remaining map. It does not infer missing content. Save failure stays actionable, and shared-history Undo may reverse a manual or assistant edit; Redo reapplies the latest undone transaction through the journal. Source library inspection remains clearly labelled as source position. Tagged 8-bit H.264/BT.709 imports can show converted display frames at native dimensions, with source seek positions resolved against presentation PTS instead of average frame rate. The two-source path crosses its join, but remains still-frame inspection without audio playback or master rendering.

Project shell (2026-10-07), shared by all five steps: a top bar with the project name, the step selector as one segmented control (a menu below 820 px), the assistant toggle and an icon button for source details. Under the preview sits one player bar (previous frame, play, next frame, position slider, time) and a compact timeline strip: one continuous bar coloured by recording with a hairline at each cut and no part labels (an automatic edit can leave a hundred parts), the current part slightly lighter, In/Out marks or the marked range, the playhead, and, when the edit is shorter than the recordings, one quiet "edited of original" length such as "16:38 of 21:28". Clicking the strip seeks; the slider remains the keyboard control. The current step's tools sit in one panel below; the preview yields space to it and the panel scrolls only when the window is too short. While a new frame decodes the previous frame stays on screen and a small "Reading frame…" notice appears only if decoding is slow. Edit's tools are one icon toolbar (trim, split | undo, redo | mark in/out, cut range, clear, zoom | restore). Zoom uses the marked range or two seconds from the playhead, then asks the user to click the picture where it should point (a hint over the preview; Esc cancels). While the playhead is inside a zoom, a small group shows its strength menu, Move target and Remove zoom; zoom blocks sit on the timeline strip with their strength. The preview shows zooms exactly as export renders them. A Speed menu (Normal, 2×, 3×, 4×, 8×) sets the speed of the marked range or of the part under the playhead; sped-up parts are hatched with a badge on the timeline strip (docs/12). Edit shortcuts: I/O marks, S split, Z zoom, Ctrl+Z undo, Ctrl+Shift+Z redo, Left/Right frame step (docs/22). These are the **full editor**, opened from Review's **Open full editor** over the whole window (ADR 0031); Review itself is the simple screen described in the next section.

## S09: revision compare (opened from the full editor)

Visible:

- prior revision and current draft
- linked playhead
- changed-range list
- Keep current
- Restore prior as a new draft
- Continue editing

## S10: What Magic Edit did (Review; internal screen `qa`)

ADR 0031 removed the old watch-through step (also called Review then; today's Review is the former Refine step). Its draft check, **Verify draft**, now runs by itself before every export: main re-reads the committed project, draft journal and managed-source measurements and returns the validated draft head. If the current head ends in a main-owned manual edit group it may record a structural-only checkpoint with evidence derived from the validated reads; AI-origin groups cannot use that path. The check says nothing when it passes; when it fails the export does not start and one plain message is shown. It does not assess spoken meaning, rendered joins or playback, create an editorial pass checkpoint, or enable export. The summary of what the automatic edit did is Review's "What Magic Edit did" list (S08).

The full editorial report exposes measured changes, unresolved cues and selective graphics suggestions at final-cut times. Each suggestion contains its complete prompt and remains distinct from an imported asset; viewing it never triggers generation or export. Keep this in the selected review surface or Codex drawer, respecting the single-panel rule. A pass checkpoint does not certify whole-result review.

The remaining bullets below are target screen requirements. Only the duration summary and Verify draft are currently implemented in Review.

Visible:

- actionable warnings or blockers, otherwise one enabled Continue action
- short issue list with jump-to-time
- Fix with Magic Wand when supported
- full-draft watch-through and jump-to-time playback
- Return to Review and Continue to Export actions

Technical evidence opens only from Details.

## S11: export

Visible:

- file name and destination
- Lossless master by default, Smaller file only by explicit choice
- captions and sidecar choices
- Export
- cancellable progress after export begins

Advanced codec settings are collapsed.

Update (2026-11-02, ADR 0031): Export is one centred column, the picture and then the two quality choices side by side; **Export** is in the action bar at the bottom right (accessible name "Export video", because "Export" is also the step's name). The assistant is docked beside the page, so Export and the whole step stay visible and the page scrolls on its own; the draft check runs by itself before an export starts. A finished export goes to Done. Short clips are no longer here (Clips is step 4).

Implemented (2026-12-10, render queue): choosing **Smaller file** shows a **YouTube** row of three toggle chips (1080p, 1440p, 4K; multi-select, one always stays chosen; the first is the profile already chosen or 1080p) and hides it for Lossless master. The three YouTube quality cards are no longer shown; their profiles are the chips. **Also export the Shorts** (the former "Also render my clips") appears only while the project has found, undiscarded clips. Beside the primary **Export** (one chosen chip: that YouTube preset; with several chips Export is disabled and the note says Add to queue exports them all) the action bar has the outlined **Add to queue**: one job per chosen chip (or the lossless master), the clips render inside the first job only (not as their own rows), and one system folder dialog takes the batch. Under the setup a **Queue** list appears only when the queue is not empty: one line per job with an icon (running dot, waiting clock, done check, failed or interrupted warning), "<project> · <preset>", a slim bar and percent while running, Waiting, Done or Failed or Interrupted or Cancelled, and per row **Cancel**, **Show** (reveals the file) or **Add again**; **Cancel all** and **Clear finished** are link buttons at the head, each shown only when it applies. Deviations from the preview: the folder is asked in the system dialog when adding (no "Videos folder · Change" row), a finished row says Done without a size (the queue view carries no byte count), Shorts are offered only for a fresh clip set (a stale set is refused by main), **Add again** is disabled for a job of another project and leaves the clips out when they are not exportable, rows update in place on progress, a reply older than the latest push is ignored, each action has its own failure message, the chips reset when another project opens, and the Shorts box stays available for Lossless master because Export honours it there too.

Implemented (2026-10-07): the Export step shows two stacked, selectable quality options with radio dots (Lossless master by default, Smaller file), a one-line note about the choice and Export…; the file name and destination come from the system save dialog. While exporting it shows only progress, Rendering/Verifying and Cancel. Caption sidecars are not available yet.

## S12: Done (after a finished export; ADR 0031)

A check mark, "Your video is ready", then a card with the final thumbnail, file name, length, size and folder; **Show in folder** (primary) and **Play**; the cards Make short clips (when Clips was skipped), Edit another video and Back to Home; and Keep editing, which returns to Export. The step bar reads every step as finished. Path and technical verification are not shown.

Implemented (2026-11-02): a finished and verified export moves the project to the `done` stage by itself (only a running export that completes does this; reopening a project in Done with no result in memory shows Export). The card reads the file name, then "0:48 · 214 MB · saved to Videos" from the export result (`folderName` is the folder's own name, never a path). **Show in folder** and **Play** use the same main handlers as before (`export:reveal`, `export:open`). Make short clips goes to Clips and is hidden once a clip exists; Edit another video goes Home and opens the import dialog; Back to Home goes Home; Keep editing returns to Export, where the verified details (profile, captions, audio) are still listed. The Done screen has no assistant button and no action bar.

Earlier text (2026-10-07), kept for the detail it records:

- final thumbnail
- filename and Open folder action, with path and technical verification under Details
- Open video

Implemented (2026-10-07): file name, duration, size and "verified lossless" for a master, with Open video, Show in folder and Export again. The final thumbnail and Details are not shown yet.

- Open folder
- Return to project

## S14: short clips (Clips step; ADR 0031)

Its own step between Review and Export, with **Skip**. The step shows the picture compactly (Preview on a card plays that moment in it), the two ways to find clips (Find clips, Pick with Claude), "Clip options" (format, framing, captions, title, speed) folded away, and the clips as cards: a picture of the moment, a choice box (new clips start chosen), the title and length, Preview, Discard and Save only this. **Make N clips** (the action bar, right) exports the chosen clips to one folder through `shorts:export-all` with an optional `clip_ids` list (absent means every clip); once a clip is saved the left button reads Continue instead of Skip. Skipping never blocks Export; Done offers Make short clips while none exists.

## S15: Publish (dialog; docs/59)

Opened from **Publish text** on the Done screen (the whole video) and on each short clip card in Clips. A dialog with two tabs (a third, **Thumbnails**, appears for a video when Claude is signed in or a proposal is stored). **YouTube**: a YouTube-red header with the mark, **Title** with a live "n / 100" count and other title ideas to pick, **Description**, the **Chapters** (times from the transcript, titles editable), **Tags** as removable chips with a field that adds one (Enter or a comma), and a **thumbnail card** from the footage with the title and length over it (**Save thumbnail** for a video: a 1280 by 720 JPEG under 2 MB into `Thumbnails`). **Posts**: cards for X (ring counter to 280, solid Copy), Reddit (title and body with vote arrows), LinkedIn and Discord, each with its own mark and colour and its own **Copy**. Below the tabs: **Wording** (Casual, Professional, Funny) with **Write again**, then **Copy title and description**, **Show in folder** and **Upload to YouTube** (copies the text, opens YouTube's upload page, shows the folder). With Claude signed in, a quiet **Ask Claude** link (and **Stop** while it runs) sits under the title; a stored proposal adds "N more title ideas" and a **Use Claude's** link on Description, Chapters and Tags, each taken only on click. **Thumbnails**: "From your footage" lists Claude's 2 or 3 concepts drawn from the edit (selectable, checkmark), **Make new ones**, and a bar "Selected thumbnail, 1280 x 720, under 2 MB" with **Use this thumbnail** (saves `thumbnail.jpg`); no generated-image column. Edits are saved as they are typed; a plain draft says it is plain. Designed from `docs/design/ui-previews/publish-brand-*.png`; every theme passes the layout audit with it open.

## S13: settings

Sections:

- AI providers: Codex account, optional OpenAI API, DeepSeek and Gemini API keys, and provider-validated models
- recording devices and shortcuts
- project and cache locations
- default captions and export
- privacy
- diagnostics

Only one settings section opens at a time. Codex and the API providers section (with OpenAI API, DeepSeek and Gemini API choices) are implemented; packaged tests cover the disconnected/rejected-key state, authenticated OpenAI and DeepSeek model discovery, and protected remembered-model restoration with real GNOME Secret Service. Authenticated Gemini remains a native acceptance gap. A remembered model choice appears only after live catalog validation; a session-only key's choice ends with its session. Key bytes never appear in renderer state, and no provider row may imply a paid API turn already started.

Separate packaged native synthetic-transport runs open OpenAI API, DeepSeek and Gemini API conversations from imported projects. Send starts the bounded tool chain; each window shows a committed trim while its turn is running, then the same draft rejects a stale edit, accepts a shared-history undo, and reopens with original pixels. The Gemini 3 fixture checks exact transient thought-signature replay and no persisted signature. Visible provider responses are test data, not authenticated model evidence. The drawer shows only the chosen provider and keeps its billing/context notice adjacent to Send.

When the selected provider returns HTTP 429, the same drawer shows a fixed rate-or-quota message with an API-account recovery action. The UI never displays raw provider response bodies, credentials or account identifiers. A packaged native synthetic OpenAI run showed the message in the actual drawer; a live OpenAI turn returned 429 before any edit committed, so live successful editing remains unverified.

When a connected API account is later rejected with HTTP 401 or 403 during Send, the drawer shows a fixed key/account-access recovery message and keeps the submitted request without claiming an edit. The conversation scrolls independently so the notice, composer and failure remain readable together. A packaged 1366×768 native check asserts the alert is wholly inside the drawer and visible; default-size OpenAI, DeepSeek and Gemini runs check the same recovery state. Their 401 responses are synthetic, not authenticated provider edits.

The message history keeps a minimum usable scroll area at 200% interface scale. In the tested small native window the preview and full drawer are reviewed after scrolling between them; the error is brought into view when it changes. This is a bounded usability check, not a claim that every editor control fits simultaneously at enlarged scale.

The initial working Settings modal contains Interface size at 100%, 125%, 150%, and 200%, persisted by main through validated preference get/set IPC. Open it with Settings or Ctrl+,. Cancel/Escape leaves unsaved choices unapplied. Save reports success only after persistence succeeds; failures remain actionable. The dialog owns focus while open and restores the invoking control on close. Any selected source-information inspector is hidden during the modal and restored afterward when still applicable. Only implemented settings sections are exposed; do not add inactive controls to imitate later sections. The earlier settings/focus slice passed packaged native tests and computer-use inspection at 150%; the 200% packaged native and guest-only visual checks passed. P1 is accepted in `docs/workflow/results/P1.json`.

## P2 Codex implementation boundary

When signed out, the selected Codex Settings section also offers Sign in from another device. Its one-time verification page and code appear only after the official runtime starts that attempt; Cancel sign-in and closing Settings clear them. The page link opens through a fixed main-owned external-browser action, never renderer navigation. A packaged Linux guest run confirmed the compact code view, fixed link, guest browser page and cancellation, with guest-only visual inspection. In a separate live attempt the user completed verification externally; the same native window reconciled to signed in and cleared the code, and packaged reopen recovered the signed-in account and runtime catalogs. This verifies managed device-code completion, not the browser OAuth callback route.

In the Codex conversation drawer, Retry request appears only after the App Server reports a failed terminal turn and the latest user request remains in the bounded history. On reopen, restore this action only when the newest server history turn is failed and contains a valid saved user request. It explicitly resends that request as a new turn. Show only fixed recovery text for recognized authentication, rate-limit, or service categories; the pinned `unauthorized` code directs the user to Reconnect in Settings, while ambiguous HTTP 401/403 connection errors remain generic. Never display raw provider details. The failure message asks the user to review already committed draft edits first. Completed, interrupted, rejected-before-acceptance, or uncertain turns have no retry control; the user must reopen and reconcile an uncertain thread before sending again.

Appearance, Claude, Codex and API providers sections are implemented within the existing Settings modal, with one section visible at a time. Claude shows its status line, one privacy disclosure while not signed in, Sign in with Claude, Cancel sign-in while Claude Code's browser sign-in waits, Sign out, Get Claude Code when it is missing, Check again for an actionable issue, and Production model/Effort and Rough cut model only for a signed-in live catalog (a fresh production choice is Sonnet when offered, otherwise the account default; the rough cut defaults to Haiku when offered, otherwise the production model; both choices persist through main immediately). With Claude idle, the drawer also offers a collapsed **Edit the whole video** brief (purpose, audience, style, Tidy/Polished/Bold) that starts a full AI edit, becomes **Polish with Claude** after a finished run, and shows **Full edit: N changes** with **Undo all** while the run's edits are the newest (docs/50). The assistant drawer defaults to Claude; its Open conversation gate names the missing setup, sign-in or model step, and a Console API-billing sign-in shows a paid-turn notice. The API providers section selects OpenAI API, DeepSeek, Gemini API or Claude API (the user's own Anthropic API key through Anthropic's OpenAI-compatible endpoint; it is separate from Claude account sign-in and billed to the API account). Appearance retains the saved interface-scale behavior. Codex provides real runtime connection, managed ChatGPT browser sign-in, cancellation, sign-out and reconnect actions. Reconnect appears for an unavailable connection or actionable connection message and invokes the main-owned pinned runtime through typed IPC. Login URLs and account storage stay in main; the packaged renderer never navigates to authentication content. Codex model and reasoning controls appear only for a signed-in account with runtime-discovered choices. A fresh account preference selects Luna/high only when the live catalog offers both; otherwise Settings explains the unavailable choice and allows an explicit different selection. An explicit selection is persisted immediately through main, separately from Appearance Save. While the Codex Settings section remains open, main refreshes runtime models, skills and usage on a bounded cadence; supported account, rate-limit and skill-change notifications refresh immediately. API models appear only after provider catalog validation; a remembered choice is bound to the protected key, while a session-only choice ends with the session. Usage is shown only from returned Codex limits; discovered skills remain under the single Advanced disclosure.

Packaged Linux signed-out settings, login initiation/cancellation, reopen and 200% scale checks passed, with guest-only visual inspection at 100% and 200%; that earlier test suppressed external browser launching. A separate browser-equipped isolated guest opened the real OpenAI login page from packaged Settings, then cancelled to signed out. Guest-only visual inspection showed Chromium over the native editor; no host browser or input was used. Another browser-equipped packaged attempt completed the official device-code flow with the user verifying externally; the native window cleared the code and showed the reconciled ChatGPT plan, and reopen recovered signed-in account, live models and skills. A later signed-in packaged Settings test matched plan, live model/reasoning, usage/reset values and skills, then explicitly signed out, hid models and usage, and reopened in signed-out state. The project drawer, production thread lifecycle and owned MCP inventory are implemented. Bounded authenticated fixture turns passed trim/undo, history reopen and Stop. A packaged synthetic parent spawned one native child that completed the two approved read tools under the inherited read-only policy; private rollout, App Server child identity/history and the native window were checked. A Luna/high packaged recovery test now covers both idle App Server child loss and loss after a guarded end-trim committed during an active turn; reconnect restored the same thread with one trim, and shared manual Undo returned the baseline. Loss during the transaction persistence boundary and visual inspection of that particular run remain unverified. Browser OAuth callback completion remains unverified. Project-level model defaults and renderer-selected per-turn overrides are not implemented. Preserve the modal focus/scale/one-panel rules while testing these surfaces.

Review step additions (2026-10-25): More tools has a Camera group (Add camera video; then a layout from the playhead: camera in a corner with corner, size and shape, camera only, or screen only; Remove layout change; the camera moved against the screen by 0.1 s; Remove camera), layouts show as green bars on the timeline strip and in the live preview (ADR 0029), and Add transition and Zoom (with evidence, ADR 0027) are unchanged in place.

Recording dialog, computer sound (2026-11-05): under the microphone menu a **Record computer sound** switch, on by default, adds what the computer plays to the take's audio track (docs/06). Where the computer cannot record its own sound (no PulseAudio monitor, no DirectShow "Stereo Mix"-style device) the switch is off and disabled with "Not available on this computer, so only the microphone is recorded." The audit shows the dialog with the switch in every theme and size.

Settings, Shortcuts (2026-11-06): a fifth Settings section lists every action with its keys; click a key, press the new keys (Escape cancels), **Off** clears it, **Reset** restores the default, **Restore all defaults** resets all. Changes save at once. Defaults: Start recording Ctrl+Shift+F9, Pause or resume Ctrl+Shift+F10, Stop recording Ctrl+Shift+F11, Drop a marker while recording Ctrl+Shift+F8 (these four are global and work while another program is in front, registered by main through the system; a key another program already owns is reported and the rest still work); in the window, Space plays, S splits, I and O mark a range, Z adds a zoom, Ctrl+Z undoes, Ctrl+Shift+Z (and Ctrl+Y) redoes, the arrows step a frame, Ctrl+, opens Settings. Rules: no two actions share a key; a global key needs Ctrl, Alt or a function key so it cannot take an ordinary key from every program. Model: `packages/domain/src/shortcuts.ts`; main: `apps/desktop/src/shortcuts.ts`; evidence: `tests/media/shortcuts.test.ts`, `tests/media/preferences.test.ts`, the schema tests and the packaged `tests/native/shortcuts.test.ts`. Not verified: the global keys on real Windows with other programs running.

## Update 2026-11-08: Magic Edit options and the Full editor

Designed from `docs/design/ui-previews/magic-options-visible.png` and `full-editor-dense.png` after the user found the folded "More options" and the sparse editor clunky.

- **S07 Magic Edit (2026-12-18):** Rough cut only is a secondary button; the Transcript card says in one sentence what a transcript is for and shows the first-time speech model download note (real size, about 249 MB) only while the model is not on this device. **S07 Magic Edit:** no folded "More options". Under the picture and the one-line promise, a heading **Or do one thing** and two always-visible cards: **Rough cut** (preset menu and **Rough cut only**, Stop while running) and **Transcript** (speech-model note, **Transcribe locally**). The picture is capped at 42% of the window height so both cards show without scrolling at 1920 by 1080. The transcript results and speech cues stay below as before.
- **S08 Full editor:** a three-column window. Left, a **tool rail** with every tool in view and grouped (Trim start, Trim end, Split; Mark in, Mark out, Cut range, Clear, Zoom, Speed; transitions; camera; Restore source range). Centre, a toolbar (Undo, Redo, previous and next marker, Delete part, Captions, Music, Volume) over a large picture and its player. Right, the **Transcript** panel, open. Below, a taller timeline with the clip strip and its own **Zooms** and **Graphics** lanes. In narrow (under 1000 px) or short (under 680 px) windows it becomes one scrolling column in reading order. Audio waveform lanes are not built (the app has no waveform data yet). **Markers (B2, 2026-12-10):** when the edit holds markers dropped while recording (`markersOnTimeline`; a marker whose moment was cut has no place), a thin lane above the time ruler shows each as an amber flag at its time with its note, else "Marker N", in small gray text; the flag at or last before the playhead is filled, the others outlined; a flag moves the playhead there; a label that would meet the next flag is cut or left out, flags always show; no lane (no reserved space) without markers. The toolbar holds two icon buttons after Redo, **Previous marker** and **Next marker**, disabled at the ends and with no markers. No keyboard shortcut for them (`packages/domain/src/shortcuts.ts` has no marker-navigation action; existing bindings are unchanged).
- **Content column:** every step shares one column width (`--column`, 1180 to 1440 px by window width; Export 900 px) for the page and the bottom action bar, so the buttons line up with the cards above them at any size.
- Layout audit: the Full editor and the Publish dialog are audited in every theme and size (938 screens, 0 findings on 2026-11-08).
- **S14 Short clips:** the options (format, framing, burn in captions, show title, speed) are an always-visible, labelled **Clip options** card instead of a folded disclosure (`docs/design/ui-previews/clips-options-visible.png`).
- **Cold open (ADR 0033, 2026-12-17):** in the Full editor's More tools, **Play first** (after Zoom) repeats the marked range (1 to 30 s, inside the edit itself, one recording) at the very start of the video; it is disabled until such a range is marked. While one is set, **Remove cold open** appears beside it and the strip shows the repeat as its first block labelled **Cold open** with a small remove button; Undo covers both. The video, its length, captions, markers and exports include the repeat; the part tools (trim, split, delete) skip its block. No design preview was made for this one small control.
