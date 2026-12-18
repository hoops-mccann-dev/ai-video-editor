// A stand-in for `Openscreen.exe` that prints the documented NDJSON events.
// Behaviour comes from FAKE_OPENSCREEN_MODE; the finished take is a copy of
// FAKE_OPENSCREEN_VIDEO written into FAKE_OPENSCREEN_OUT.
import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [command, ...args] = process.argv.slice(2);
const mode = process.env.FAKE_OPENSCREEN_MODE ?? "ok";
const say = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
process.stdout.write("some loader noise before the events\n");

if (command === "sources") {
  say({ event: "started" });
  if (mode === "sources-fail") {
    say({ event: "error", message: "no display\u0007found" });
    say({ event: "done", success: false });
    process.exit(1);
  }
  say({
    event: "done",
    success: true,
    sources: {
      displays: [{ index: 0, id: "screen:0:0", name: "Screen 1" }],
      windows: [{ id: "window:1:0", name: "Editor" }, { id: "x" }],
      microphones: [{ label: "Desk mic", deviceId: "secret-id" }],
      cameras: [{ label: "Cam", deviceId: "cam-id" }],
    },
  });
  process.exit(0);
}

if (command !== "record") {
  process.stderr.write("bad arguments\n");
  process.exit(2);
}
if (args.includes("--camera") || args.includes("--camera-device"))
  process.exit(2);
const project = args[args.indexOf("--project") + 1];
if (mode === "start-error") {
  say({ event: "error", message: "screen capture permission denied" });
  process.exit(1);
}
say({ event: "started", command: "record" });
say({ event: "log", message: "Recording started" });
// Echo the arguments so the test can check what was passed.
writeFileSync(`${project}.args.json`, JSON.stringify(args));

process.stdin.setEncoding("utf8");
let input = "";
const finish = () => {
  say({ event: "stopping", reason: "stdin" });
  if (mode === "fail-done") {
    say({ event: "done", success: false, message: "encoder failed" });
    process.exit(1);
  }
  const video = join(process.env.FAKE_OPENSCREEN_OUT, "recording-1.mp4");
  copyFileSync(process.env.FAKE_OPENSCREEN_VIDEO, video);
  writeFileSync(`${video}.cursor.json`, '{"version":2,"samples":[]}');
  say({
    event: "done",
    success: true,
    screenVideoPath: video,
    cursorDataPath: `${video}.cursor.json`,
    durationMs: 2000,
    projectPath: project,
  });
  process.exit(0);
};
process.stdin.on("data", (chunk) => {
  input += chunk;
  if (input.includes("stop\n") && mode !== "ignore-stop") finish();
});
// Closing stdin must NOT stop the recording; SIGTERM does.
process.on("SIGTERM", () => {
  if (mode === "ignore-stop") process.exit(143);
  finish();
});
setInterval(() => undefined, 1000);
