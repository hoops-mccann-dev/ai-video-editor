# ADR 0033: Cold open, one stretch that also plays first

- Status: Accepted (2026-12-17); media and transaction tests pass, native run pending
- Date: 2026-12-17
- Scope: Draft timeline, preview, export, captions, markers, camera layouts, Full editor

## Problem

A tutorial opens with its own result (the finished thing recorded at the end), then starts from the beginning. The draft supports cut, trim, split, speed, transcript cuts and effects, but no way to play part of the edit twice.

## Decision

1. **One optional `timeline.cold_open`** `{cold_open_id, source_id, source_start_us, source_end_us}`, one per draft. It is anchored to source time like a zoom or a gain, so it follows later trims and cuts of that stretch. The stretch stays where it is: the cold open is a repeat, not a move.
2. **The stored clip map is unchanged** ("body time"). The played and exported video is `effectiveClips(timeline)` (`packages/domain/src/cold-open.ts`): one piece per surviving stretch of the range, laid end to end from 0, flagged `cold_open`, followed by the draft's clips shifted by their length. A piece is an ordinary clip, so it gets the join fade, zooms, gains, captions and camera layouts that the same moment has later, with no special rendering path. The export plan takes the effective clips; the lossless master therefore repeats the same source frames and samples bit for bit.
3. **Length.** When set, the pieces must last 1 to 30 s as played (a cut or speed inside the range changes this). After later edits nothing is revalidated: the cold open simply keeps what survives, and plays nothing if the whole range was cut away (it stays stored, and returns on Undo).
4. **Draft ops** `set_cold_open` (replaces any earlier one) and `remove_cold_open`, one operation per transaction, through the normal journal, so Undo, Redo, reopen and revision history work. Setting is refused (`conflict`) when the range is outside the recording, plays under 1 s or over 30 s, or equals the current one.
5. **Time.** Everything the screens show is played time (cold open included). The draft's own ops stay in body time: main subtracts the cold open's length from trim, split, cut-range and speed positions (a position inside the cold open is refused) and maps played time to source through `effectiveClips` for zoom, graphic, layout and transition requests. Short clips are windows of the draft's own time and are unaffected (the export passes the window the draft's own clips; their words and captions use `bodyViewClips`).
6. **Anchored things in the range** play twice: zooms, gains, graphics (the cold copy ends with the cold open, id `<id>.cold`), markers and captions. A camera layout in effect at the range's start opens the cold open and its own changes follow; the body then starts from its own arrangement again with a hard cut. Music and sound effects belong to the body: an output-time start is shifted by the cold open's length, an anchored one uses the body's place; transitions are not placed at the cold open's own cuts. Chapters and publishing text are built from played time, so they include the cold open (the first chapter at 0:00 spans it).
7. **UI.** In the Full editor's More tools, **Play first** (next to Zoom) repeats the marked range (1 to 30 s, inside the edit itself, within one recording); **Remove cold open** appears while one is set; the strip shows the repeat as a first block labelled **Cold open** with a small remove button. Trim, split, delete and the other part tools skip the cold open's block.
8. **Assistants.** Not added. The Claude, Codex and API tool services keep reading and editing the draft's own time (the summary excludes the cold open), so their results stay consistent with each other; a tool for it is a follow-up and would add one entry to the shared tool list and an ADR 0018 addendum.

## Consequences

- Added `packages/domain/src/cold-open.ts`, schema entries (`timeline.cold_open`, the `cold_open` operation, `projects:manual-cold-open`, the `coldOpen` view fields), tests in `tests/media/cold-open.test.ts` and `tests/native/cold-open.test.ts`.
- The Claude inventory stays at 41 tools.
- Known limits: assistants see body time; a layout change at a cold-open interval has a synthetic id (`<id>.cold`) that the camera tools do not know; the assistant's frame tool (`media.get_frames`) shows the draft's own time.
