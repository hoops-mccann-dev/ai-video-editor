# Recording

Choose **New recording** on Home.

1. **Screen**: pick a display. On Windows you can also choose **Window** and pick an open window from the menu. Games in full screen may record black; record the screen instead.
2. **Area**: **Whole screen**, or **Part of the screen**. For part of the screen, drag a rectangle over the display and press Enter or **Record this area**. Escape cancels. The chosen size is shown in the dialog. (A window is always recorded whole.)
3. **Quality**: **Smaller files**, **Waiting** or **High quality**, and a frame rate of **24**, **25**, **30** (the default for screen recordings) or **60 fps**. The dialog remembers your choice for the next recording.
4. **Microphone**: pick a microphone, or **No microphone**. The bar under it shows how loud it is right now; speak normally and keep it out of the red end. **Record computer sound** has its own bar.
5. **Camera**: optionally record yourself too; the picture shows on the right.
6. Choose **Start recording**. After a 3-2-1 countdown, recording starts.

While recording, you can **Pause** and **Resume**. **Stop** saves the take, names it after the date and time, and opens it as a new project.

## Test before a long take

**Test 5 seconds** records five seconds with exactly the settings in the dialog, then plays them back right there, so you can see the picture and hear the sound. One line under the picture says what was recorded and how loud the microphone was, or what is missing. The test is never added to your project, and it is deleted when you close the dialog, start another test or press **Start recording**. **Cancel** stops a test that is running.

## How long you can record, and where

Beside the quality choice the dialog shows about how big an hour of each format is, for example "about 18 GB per hour" for High quality and "about 190 GB per hour" for Lossless; the figures follow your screen size, frame rate, camera and sound choices. **Planned length** is **No limit** by default: the take runs until you stop it, and only the free space on the drive limits it. Choose 15 min to 3 h instead if you want a warning when the drive cannot hold that much; in that case the dialog says how long it can hold and suggests a smaller format or another folder.

The line at the bottom says how much recording fits, for example "Room for about 1 h 50 min on C:". **Change** chooses another folder for recordings; **Use default** goes back to the app's own folder. If something would stop the recording (too little space, a missing drive or device), the dialog names it above that line, and **Start recording** stays off until it is fixed. A warning in amber still lets you record.

## Quality

**High quality, smaller** uses your computer's video encoder (H.264) at a constant high quality, so files are a fraction of the size. **Lossless** keeps every captured pixel (FFV1); files are very large, so choose it for footage you will edit heavily. Without a hardware video encoder Urushi uses a software encoder, which works the processor harder; Lossless is not offered. If no encoder works at all, the dialog says Urushi cannot record on this computer. Sound is always 16-bit PCM at 48 kHz, aligned to the first video frame, so pausing and resuming keeps sound and picture in sync. If the computer cannot keep up, the dialog shows how many frames were missed.

## If the app quits during a recording

Recording stops together with the app. On the next launch, Home shows **A recording from … was interrupted**. Choose **Recover** to open everything captured up to that point, or **Discard** to delete it.

## Current limits

On Linux, recording needs an X11 session. Window recording is available on Windows only.
