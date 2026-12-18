# Recording in OBS for Urushi

Written from OBS source and docs. Not yet tested on the owner's PC. Check the 5-minute test before a long recording.

## What you get

- One MKV with three audio tracks: Mix, Microphone, Computer sound.
- The camera in its own file, with its own microphone.
- Urushi picks the tracks automatically. There is no screen to choose them. (Track titles win; otherwise 3 tracks = mix, mic, computer, 2 tracks = mic, computer.)

## 1. Import the profile

1. In OBS: Profile, Import. Choose the folder `Urushi-separate-tracks`. In Settings, Output, Recording the format reads "Matroska Video (.mkv)" and the encoder "(Use stream encoder)".
2. Switch to that profile (Profile menu).
3. Settings, Output: check Output Mode is Advanced, Recording tab, Type Standard, Format Matroska (.mkv), Audio Track 1, 2 and 3 ticked, Encoder "Use stream encoder".
4. Settings, Output, Streaming tab: the encoder is x264 CRF 18 (good quality, uses the CPU). If you have a graphics card, pick NVIDIA NVENC, AMD or Intel encoder instead, rate control CQP or CQ about 18 to 20. Settings, Video: 1920x1080, 30 fps (choose 60 if the game needs it).
5. Settings, Advanced, Recording: "Automatically remux to mp4" must be off. A crash then keeps the MKV.

If a setting looks different after import, set it by hand. The file `basic.ini` lists the values.

## 2. Sources and tracks

Add a Display Capture (or Game Capture), Audio Input Capture (your microphone) and Audio Output Capture (computer sound). Then Edit, Advanced Audio Properties, tick tracks per source:

| Source                         | Tracks  |
| ------------------------------ | ------- |
| Microphone                     | 1 and 2 |
| Computer sound (desktop audio) | 1 and 3 |

Untick every other track for each source: new sources start on all tracks. Track 1 is the mix, 2 only the microphone, 3 only the computer sound.

To avoid doubled sound: in Settings, Audio, set the global **Desktop Audio** and **Mic/Aux** to **Disabled** (or use them as the two sources above instead of adding new ones). The camera's own audio, if it has any, gets no ticks on tracks 1 to 3.

The camera source is needed in the scene for its separate file (section 3), but it should not be part of the screen picture: put it in the scene and hide it behind the Display Capture, or shrink it off the edge of the canvas. Do not leave it visible over the screen.
(A scene collection file is not included: sources are specific to each PC.)

## 3. The camera as its own file

Recommended: the Source Record plugin by Exeldro (version 0.5.0, OBS 26 and newer; the forum page names OBS 31 support and the author updates it often). It is a separate download. I did not install it. One macOS user reported an error on OBS 32.1.2, so check it on your OBS 32.2.1 first.

1. Download it from the OBS forum resource "Source Record". Close OBS. Copy the folders from the ZIP into the OBS folder (for example `C:\Program Files\obs-studio\`). Install the Visual C++ redistributable if asked. Start OBS.
2. Add the camera as a source. Right click it, Filters, add "Source Record".
3. In the filter: Record mode "Recording" (starts and stops with the main recording), format MKV, a folder for the camera files, the same encoder quality as above.
4. Audio: the camera file needs sound so Urushi can line it up. Give the camera source its own audio (the camera's microphone, or add your microphone to the camera source's audio). If the filter has an audio track option, pick one that has the microphone.
5. If the plugin does not work: use a second OBS (open it with `--multi`, a copy of the portable mode) that only records the camera and microphone. Start both with the same hotkey. Or record the camera with its own app. Urushi aligns by sound, so exact start times do not matter (within 30 seconds).

Without sound in the camera file Urushi falls back to file times (about 1 second accuracy). You can set the offset by hand.

## 4. Test with 5 minutes

1. Start recording. Say a sentence, clap once, play a sound on the computer. Stop after 5 minutes.
2. Open the MKV in a player that shows audio tracks (for example VLC, Audio, Audio Track). You should see Mix, Microphone, Computer sound. The microphone track must hold only your voice.
3. Open the camera file. It must have sound.

## 5. Import into Urushi

1. In Urushi, on Home ("What are we making today?"), click the **Import video** tile ("From your device"). Pick the MKV.
2. Urushi finds the tracks and keeps its own copy. Your OBS file is never changed.
3. Click **Review** in the step bar, then **Open full editor**, then **Add camera video** in the left column, and pick the camera file. It then shows "Camera in sync" or "Camera +x.x s"; nudge with **−0.1 s** / **+0.1 s** if needed. To see the camera, leave **Camera in a corner** and click **Layout from here**. Urushi compares the sound and sets the offset.

If anything is off, tell Urushi's maker which step failed; the backend details are in `docs/urushi/B6-OBS-BRIDGE.md`.
