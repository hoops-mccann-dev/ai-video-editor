# Urushi: existing open-source parts to connect

Checked 2026-12-18 from primary sources. Urushi joins mature existing projects into one application; it does not rebuild what exists.

| Part                    | Existing project to connect                                                                              | Decision                                                              |
| ----------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Recording               | OBS Studio with obs-websocket 5 (GPL-2.0); Urushi imports its multi-track files                          | Connect; keep Urushi's own recorder                                   |
| Timeline, finishing     | FilmCraft 0.21 (`filmcraft-cli`, MIT/Apache-2.0), called directly, not through a third-party MCP wrapper | Connect for finishing; keep Urushi's draft and lossless master render |
| Exchange                | OpenTimelineIO (Apache-2.0); FilmCraft `.fcproj`                                                         | Connect                                                               |
| Scene and screen change | FFmpeg `scdet`                                                                                           | Keep                                                                  |
| Face tracking           | MediaPipe face detection (Apache-2.0)                                                                    | Connect                                                               |
| Cursor, screen emphasis | OpenScreen (MIT; archived)                                                                               | Connect (reuse its method)                                            |
| Speech                  | whisper.cpp (MIT)                                                                                        | Replace Whisper through transformers.js                               |
| Audio cleanup, loudness | FFmpeg `arnndn` (RNNoise), `ebur128` / `loudnorm`                                                        | Connect / keep                                                        |
| Graphics                | HyperFrames (Apache-2.0); FilmCraft titles                                                               | Connect                                                               |
| Agentic editing         | Claude Code through Urushi's guarded tools                                                               | Keep                                                                  |
| Publishing              | YouTube Data API v3 resumable upload                                                                     | Keep                                                                  |

Known limits: FilmCraft is alpha and less tested on Windows; its MCP is not folder-confined, so Urushi passes it only the project folder. The recorder is untested through sleep and on a real full disk.
