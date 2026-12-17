# ADR 0029: A camera recording and layouts that arrange it with the screen

- Status: Accepted 2026-10-25 (the first working slice of docs/37)
- Scope: camera recording and linking, layout changes, preview, export, tools, planning

## Problem

The product's purpose is a talk recorded as a screen and a face camera, which the editor then makes dynamic: the speaker full screen, in a corner, moved around, zoomed on, or gone when the screen needs the room. Nothing of this existed (docs/37 was a specification only).

## Decision

- **The camera is a second recording.** Recording with a camera writes a second lossless file in the same capture process, cut to exactly the screen recording's frames (same first frame, same count, across pauses), so its sync offset is zero. It is imported into the media library like any source and linked to the project's recording by a small per-project note (`camera-links/<project>.json`, hash-checked on use). A camera video made elsewhere is added with Camera, Add camera video (offset 0, nudged by tenths of a second). The project baseline, its sources and the media library are unchanged; recordings are never modified.
- **Layouts are a draft effect.** `timeline.layouts` holds changes anchored to a moment of the screen recording (`screen`, `camera`, or `pip` with corner, size, shape, face zoom and focus, and move time). Each holds until the next; before the first the picture is the screen alone; a moment cut away applies at the next retained moment. They are undoable like every edit (`set_layout`/`remove_layout`).
- **One model draws preview and export.** `cameraLayersAt` gives the camera as a corner layer and a full layer, dissolving, gliding between corners and fading in or out, so nothing jumps. Export renders each stretch where the camera shows into a lossless alpha file the size of the screen (`camera-layer.ts`: shape masks, face crop, fades, glides) and the compositor draws it over the frames beneath the graphics; frames where the camera is absent stay bit-identical to the recording. The Edit preview plays the camera from its own copy; the frame renderer used by `media.get_frames` draws the same layers.
- **Tools.** Claude gets `layout.plan` (a proposal from where the screen changes and where sentences start: the speaker opens and closes full screen, steps into a corner away from the action while something is shown, takes the picture while explaining, leaves it to the screen when nowhere is clear), `layout.set` and `layout.remove` (Claude inventory twenty-nine). The full-edit playbook has a camera section. The Edit step has Camera tools and timeline markers.

## Not done

Face detection (framing and zooming on the face by hand or by Claude's picture reading), audio cross-correlation for a camera made elsewhere, a side-by-side layout, a border and shadow for the corner camera, short clips with layouts, real camera devices tested on Windows and macOS (the guest records a labelled test pattern).

## Addendum (2026-12-17): each recording shows its own camera

A project with several recordings no longer uses only the first recording's camera. Every place that picks the camera picks it per clip: the camera linked to that clip's recording, with that link's own offset, and no camera when the recording has none (pip and camera arrangements then show the screen alone for that stretch, as in a project without a camera). Layout changes stay anchored to a recording moment; the arrangement in effect carries across a join, the camera that fills it changes with the clip.

- Preview: `camera:get` also lists `cameras` (recording, offset, size) for every linked recording. Each camera plays from its own copy (`camera-<recording>`), one video per recording and layer, all loaded in advance; the pure model `packages/domain/src/camera-sources.ts` picks the camera of the clip under the playhead and the next one to wait at its first moment, so a join only switches which video is shown.
- Export and `media.get_frames`: `renderCameraTrack` takes `cameras` by recording; each clip is cut from its own camera with its own offset and aspect, and frames of a recording without a camera are transparent, so the alpha layer stays frame-aligned. A stretch made only of recordings without a camera writes no file.
- Shorts: the stacked framing uses the camera of the one recording the clip is cut from (a clip from the second recording uses the second camera). A clip assembled from several recordings still has no camera panel.
- `layout.plan` proposes arrangements only where the stretch's recording has a camera (`plannedWithCameras`), shaped around the first available camera's picture. Tool descriptions did not mention "first recording" and are unchanged.
- A project made from two recordings brings the camera each was recorded with (`projects:create-two`).

Limits: the Camera tool (add, remove, nudge, align) still acts on the first recording's camera; a later recording gets its camera only from being recorded with one. Tested with synthetic sources (`tests/media/camera-per-source.test.ts`); the packaged native check lists the camera of the single recording only, and no multi-recording native run exists.
