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
// LONGRUN_SOURCE=screen: the real primary screen (ddagrab, output 0) and the
// computer's own sound through LONGRUN_LOOPBACK (`urushi-engine loopback`);
// never a camera or a microphone.
const screen = process.env.LONGRUN_SOURCE === "screen";
const loopback = process.env.LONGRUN_LOOPBACK;
if (screen && !loopback) throw new Error("LONGRUN_LOOPBACK is required");
if (!directory || !encoder || !width || !height)
  throw new Error(
    "usage: recorder-take.ts <folder> <encoder> <width> <height>",
  );

const session = new CaptureSession({
  ffmpeg: "ffmpeg",
  ffprobe: "ffprobe",
  directory,
  ...(screen
    ? { loopback: { executable: loopback!, args: ["loopback"] } }
    : {}),
  request: {
    platform: screen ? "win32" : "test",
    ...(screen
      ? {
          grab: {
            method: "ddagrab" as const,
            outputIndex: 0,
            offsetX: 0,
            offsetY: 0,
            full: true,
          },
        }
      : {}),
    display: {
      id: screen ? "primary" : "synthetic",
      label: screen ? "Primary screen" : "Synthetic test picture",
      x: 0,
      y: 0,
      width: Number(width),
      height: Number(height),
    },
    microphone: screen ? null : testToneInput,
    desktopAudio: screen
      ? {
          id: "desktop-audio",
          label: "Computer sound",
          format: "loopback",
          device: "",
        }
      : testDesktopInput,
    frameRate: lean
      ? (Number(process.env.LONGRUN_FPS ?? 30) as 24 | 25 | 30 | 60)
      : 5,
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
