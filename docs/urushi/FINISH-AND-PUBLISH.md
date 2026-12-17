# Finish and publish (U-013, backend)

The owner wants the finished video posted without clicks, under the standing rules: official connections only, safe test uploads only, nothing to a live account until he says so himself. The pipeline therefore does everything up to the upload and then waits.

## Request and channels

`finish:start` `{schema_version "1.0", project_id, presets, include_shorts}` is the explicit export action. `presets` are 1 to 3 of `youtube_1080p`, `youtube_1440p`, `youtube_4k`. There is no privacy, path or account field. `finish:get` `{project_id}` returns the latest run or null, `finish:approve` and `finish:cancel` take `{project_id, run_id}`, and `finish:changed` pushes the view. Views carry no filesystem path (checked by `assertFinishView`). Code: `apps/desktop/src/finish.ts`, `packages/domain/src/finish-view.ts`, wiring in one block of `main.ts`.

## State machine

States: `running`, `awaiting_approval`, `uploading`, `done`, `ready_without_upload`, `failed`, `cancelled`, `interrupted`. Five stages with a status each (`pending`, `running`, `done`, `skipped`, `failed`) and an overall progress:

1. `export`: the presets go to the render queue (project Volume setting for loudness, a folder in the project's own Video folder), the run waits for them. Any export that does not finish fails the run.
2. `text`: with Claude signed in and idle, the publish run starts and the run waits for it. Its proposal is taken into the saved text only for fields still equal to the plain draft (or when no text is saved); a title, tags or post the person changed is never replaced. Without Claude, or if its run or the acceptance fails, the existing plain draft is written when no text exists. The proposal must be newer than the run.
3. `thumbnail`: when no `thumbnail.jpg` exists and a proposal has concepts, the first concept is drawn and saved through the existing thumbnail save path. Otherwise skipped.
4. `shorts`: when asked and clips were proposed, they are rendered through the existing short-clip render (Shorts folder, vertical, fill, captions on). Otherwise skipped. The run never starts a clip-picking run.
5. `upload` (prepare): needs the person's Google client file, a connection, saved text, the exported file and no earlier upload of the same file. Then the state is `awaiting_approval`. Otherwise `ready_without_upload` with a plain message. Reddit packages are part of the saved text and only reported.

`finish:approve` is accepted only in `awaiting_approval`; it re-checks the same conditions and starts exactly one upload through the existing YouTube upload code with `privacy: "private"`, `publish_at: null`, duplicate guard on. Nothing in the pipeline can send public or unlisted. States `done`, `failed`, `cancelled` follow the upload.

`finish:cancel` aborts the run, cancels its queue jobs, interrupts Claude's publish run and cancels a running upload. One run works at a time.

## Persistence

`userData/finish-runs.json`, written atomically, the newest run per project (20 kept). After a restart a run that was `running` or `uploading` comes back as `interrupted` and never resumes; `awaiting_approval` stays and still needs approval.

## Limits

No window UI (needs a design preview). Tests use fakes for queue, Claude, thumbnail, shorts and uploader plus the real Publisher, with `fetch` stubbed; no real export, Claude run or Google call was made, and the main-process wiring is checked by `tsc` only, not launched.

## Hardening after the security review

- The finish upload never continues an upload session it did not open: `YoutubePublisher.start(..., freshSession)` drops any saved session (for example one an earlier public or unlisted upload left) and opens a new private one.
- The saved text is re-read after Claude's run, and the accept step re-checks each field against the plain draft at the moment of writing (`acceptProposal(..., onlyUntouched)`). Claude's title is taken only when both the title and the title ideas are still the draft's.
- A cancel that lands while the upload is starting is kept (a pending-cancel flag in the publisher) and repeated once `start` returns; no bytes are sent. A cancel while Claude's run is starting, or its 20-minute timeout, interrupts the run.
- Approve is refused while any other upload (for example from Publish) is running; it is never adopted.
- A file's hash is cancellable and computed once per run (cached by path, size and modified time).
- After a quit during an upload the run says the video may already be on YouTube as private and to check Publish for the receipt, not that nothing was uploaded.
- A failed write of `finish-runs.json` is reported to the log, not silently dropped.
