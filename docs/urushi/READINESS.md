# Urushi readiness checklist

Per gate: what has to be true, and its current state. A box is ticked only with evidence named in `TEST-MATRIX.md`. User-dependent items are never ticked before the owner performs them.

## A. Audit and working build
- [x] Audit of the existing app (`AUDIT-2026-12-09.md`)
- [x] Roadmap, decision register, test matrix, this checklist
- [x] `npm run check` on current `main`: 760/773 pass, 2 stale tests fixed, 1 load flake passes alone
- [x] Packaged build of current app code passes 9 of 10 native smoke tests in the guest (`playback` defect open). A fresh guest rebuild is deferred while C: is under 30 GB.

## B. Recording-ready
- [ ] Recording check (meters, clipping, disk, camera, test take) built and tested with synthetic devices
- [ ] Markers during recording
- [ ] Separate microphone and computer-sound tracks
- [ ] Window capture and 60 fps on Windows
- [ ] Windows installer of current `main` with the Rust engine
- [ ] **Owner:** device selection and permissions on the tutorial PC
- [ ] **Owner:** short real recording with camera, microphone and game sound, played back
- [ ] **Owner:** interrupted take recovered

## C. Editing-ready
- [ ] Working AI route for real footage (Claude account access)
- [ ] Real-footage project edited, captioned, mixed, exported; master verified; restart keeps the project
- [ ] Separate-track mix (game sound under voice), per-part gain, waveform
- [ ] Media relink
- [ ] YouTube export presets and render queue
- [ ] **Owner:** edits a real sample automatically and by hand and accepts the quality

## D. Production-ready
- [ ] Creator profile read by Magic Edit and the assistant
- [ ] Plan step (idea, script, shot list, recording plan)
- [ ] Zero-to-Hero recording template
- [ ] Publishing package (titles, description, chapters, tags, SRT, posts, thumbnail concepts)
- [ ] Shorts with camera framing
- [ ] **Owner:** representative video and shorts package accepted

## E. Publishing-ready
- [ ] Platform API research recorded with limits
- [ ] YouTube private upload, schedule, receipts, history
- [ ] Reddit path decided by API access
- [ ] **Owner:** account connected through official flow; private test upload approved

## F. Zero-to-Hero readiness
- [ ] **Owner:** full dress rehearsal of capture, edit, export, shorts and publishing package
- [ ] HOI4 workflow readiness confirmed with the main coordinator
