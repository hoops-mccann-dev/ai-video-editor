/**
 * Child of tests/longrun/recorder-long-run.ts: records one Waiting-preset take
 * (synthetic test picture and two test tones, the real hardware encoder) into
 * the given folder and keeps recording until it is killed. It opens no window
 * and captures nothing of the screen.
 *
 * node tests/longrun/recorder-take.ts <folder> <encoder> <width> <height> [waiting|lean]
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  testDesktopInput,
  testToneInput,
  type HardwareEncoder,
} from "../../packages/recorder/src/capture.ts";
import { CaptureSession } from "../../packages/recorder/src/session.ts";

const [directory, encoder, width, height, preset = "waiting"] =
  process.argv.slice(2);
const lean = preset === "lean";
if (!directory || !encoder || !width || !height)
  throw new Error(
    "usage: recorder-take.ts <folder> <encoder> <width> <height>",
  );

const session = new CaptureSession({
  ffmpeg: "ffmpeg",
  ffprobe: "ffprobe",
  directory,
  request: {
    platform: "test",
    display: {
      id: "synthetic",
      label: "Synthetic test picture",
      x: 0,
      y: 0,
      width: Number(width),
      height: Number(height),
    },
    microphone: testToneInput,
    desktopAudio: testDesktopInput,
    frameRate: lean ? 30 : 5,
    ...(lean ? {} : { rotateSeconds: 300 }),
    format: {
      quality: "high_quality",
      encoder: encoder as HardwareEncoder,
      rate: lean ? "lean" : "waiting",
    },
  },
});

await session.record();
await writeFile(
  join(directory, "recording-started.json"),
  JSON.stringify({ at: new Date().toISOString(), pid: process.pid }),
);
// Recording runs until the parent kills this process tree.
setInterval(() => undefined, 60_000);
