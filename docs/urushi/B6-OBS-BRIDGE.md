# B6: optional OBS bridge (U-003)

Status 2026-12-10: backend built and tested against a local stand-in server. There is no renderer UI (it needs a design preview first) and it has never talked to a real OBS; that check with the owner's OBS 32.2.1 is pending.

Urushi's own recorder stays the default (U-003). The bridge is for people who keep scenes and sources in OBS: Urushi starts, pauses, resumes and stops OBS's recording, drops markers, and imports the finished file. It is off until `obs:connect`.

## Protocol (obs-websocket v5, OBS 28+)

Source: github.com/obsproject/obs-websocket, `docs/generated/protocol.md`.

- Transport: Node's built-in `WebSocket` client with subprotocol `obswebsocket.json`. `ws` is not a dependency and none was added. The test server (`tests/media/obs-mock-server.ts`) is a small RFC 6455 server on 127.0.0.1.
- Hello (op 0) carries `authentication: { challenge, salt }` when OBS has a password. Identify (op 1): `rpcVersion: 1`, `eventSubscriptions: 64` (Outputs only) and `authentication = base64(sha256(base64(sha256(password + salt)) + challenge))`. The password itself is never sent. A wrong password closes with 4009 and shows as "OBS did not accept the password." The recipe is checked against the protocol document's example vector.
- Requests (op 6) carry a random `requestId`; responses (op 7) are matched by it; each request times out (10 s). Used: `GetRecordStatus`, `StartRecord`, `PauseRecord`, `ResumeRecord`, `StopRecord`, `CreateRecordChapter`.
- Events: `RecordStateChanged` drives the session. STARTED begins it (also when the person starts OBS by hand), PAUSED/RESUMED track paused time, STOPPING shows "saving", STOPPED with `outputPath` imports the file. The `StopRecord` reply's `outputPath` is the fallback when the event does not arrive within 15 s.
- Connecting mid-recording picks the recording up (`GetRecordStatus`).

## Safety

- Only `127.0.0.1` (and `::1`) is ever contacted; the bridge constructor refuses any other host and the IPC has no host field (`obs:connect` has `port` only, 1024 to 65535, default 4455).
- The password is the person's OBS setting. Main keeps it exactly like the YouTube token: `SecretVault` over Electron `safeStorage` (`userData/obs/obs-password.enc`) when the person chooses to remember it and the system can seal it, otherwise for this session only. It is stored only after OBS accepted it. It is in no view, error, log line or request frame (tested).
- OBS's file is read by the library import, which copies it into the managed library and hashes it; the OBS file is never changed or moved.

## Markers

Urushi always keeps its own marker (the same model as `recording-markers.ts`, stored by library id in `recording-extras`), so the timeline shows OBS markers exactly like native-take markers. The time is OBS's `outputDuration` from `GetRecordStatus` at the moment of the mark (local clock minus paused time if OBS does not answer). Urushi also asks OBS for `CreateRecordChapter` (OBS 30.2+, hybrid MP4 only); if OBS refuses, `chapter_markers` is `urushi_only` for the rest of that recording and the request is not repeated. When it works it is `embedded`.

The global hotkey `record.mark` goes to OBS while an OBS recording is being kept (`ObsBridge.active()`), otherwise to the native take.

## IPC

`obs:status`, `obs:connect` (`{ schema_version, port?, password?, remember? }`), `obs:disconnect`, `obs:start`, `obs:stop` (returns after the import), `obs:pause`, `obs:resume`, `obs:mark` (same payload as `recording:mark`). Every reply is an `ObsView` (`docs/schemas/desktop_ipc.schema.json`, `$defs.obsView`): state, connected, port, password_saved, obs_version, markers, chapter_markers, imported (media id, name, duration, marker count), message. Code: `packages/recorder/src/obs-bridge.ts`, `packages/domain/src/obs-bridge.ts`, `apps/desktop/src/obs-import.ts`, handlers in `apps/desktop/src/main.ts`.

## Still open

- Real check against the owner's OBS: auth, a recording with markers, hybrid MP4 chapters, and whether `outputDuration` excludes paused time as the fallback assumes.
- Renderer: a connect/status surface and Start/Stop/Mark controls, and adding the imported library media to a project (the view returns its media id). Needs an image preview first.
- A saved password cannot be forgotten from the UI yet (no channel for it beyond the spec'd eight).
- The importer retries the file for about 5 s in case OBS is still closing it.


## Recording in OBS for Urushi

An importable profile (`obs/Urushi-separate-tracks/`, keys read from OBS's own source) and a step-by-step guide are in `docs/urushi/obs/GUIDE.md`; both are untested on a real OBS. Settings below are the short version.

Not yet checked with a real OBS. The settings below follow OBS's documented options; the tests use synthetic files that imitate this layout. Urushi's own recorder stays the default.

Separate sounds in one file:

1. Settings, Output, Output Mode Advanced, Recording tab: Type Standard, Recording Format Matroska Video (.mkv) (it survives a crash; OBS can remux to MP4 afterwards through File, Remux Recordings), and tick Audio Track 1, 2 and 3.
2. In the audio mixer, open Advanced Audio Properties (the gear in Audio Mixer, or Edit, Advanced Audio Properties) and, for each source, choose its tracks: the microphone on tracks 1 and 2, the game or desktop capture on tracks 1 and 3. Track 1 is then the usual mix, track 2 only the microphone, track 3 only the computer sound. Name the tracks Microphone and Desktop in Settings, Output, Recording if the option exists; Urushi reads track titles when there are any and otherwise uses that order.
3. Record (or let Urushi start and stop OBS through the bridge). Import the file in Urushi; with two or more audio tracks it picks the microphone and computer sound as above, and the edit, preview and export use them like a native take's separate sounds. The mapping can be changed through `media:audio-tracks-set` (no screen yet).

A camera in its own file:

1. Install or enable the Source Record plugin (a separate OBS plugin, not part of OBS itself) and, on the camera source, add a Source Record filter that records to a file of its own (MKV, same folder). Start it with the main recording ("Record" in the filter's start mode) so the two files begin at about the same time.
2. Add the camera file to the project in the Camera tool. Urushi compares the first minute of both files' sound and sets the offset; this needs sound in both files (give the camera source the same microphone, or leave the camera's own microphone on). Without sound in either file it falls back to the files' timestamps, which is accurate only to about a second, and the offset can be set by hand.
