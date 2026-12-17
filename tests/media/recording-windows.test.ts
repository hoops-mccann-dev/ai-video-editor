import assert from "node:assert/strict";
import {
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DesktopRecorder } from "../../apps/desktop/src/recording.ts";
import { recordingIssues } from "../../packages/domain/src/recording-view.ts";
import { assertRecordingDevices } from "../../packages/domain/src/recording-view.ts";
import type { HardwareEncoders } from "../../packages/recorder/src/encoders.ts";
import {
  dxgiListScript,
  dxgiOutputFor,
  parseDxgiList,
  parseWindowList,
  runPowerShell,
  windowListScript,
  type CaptureWindow,
} from "../../packages/recorder/src/windows-screen.ts";

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

const dxgiText = [
  "A\t0\tAMD Radeon RX 7700 XT",
  "O\t0\t0\t0\t0\t2560\t1440\t1",
  "O\t0\t1\t-1920\t0\t0\t1080\t1",
  "A\t1\tMicrosoft Basic Render Driver",
].join("\n");

test("the window listing keeps only well-formed windows from the script", () => {
  const text = [
    `W\t0x1a2b\t1280\t720\t${b64("Hearts of Iron IV")}`,
    `W\t0x1a2b\t1280\t720\t${b64("the same handle twice")}`,
    `W\t0xFF\t1280\t720\t${b64("upper case handle")}`,
    `W\t0x77\t63\t720\t${b64("too small")}`,
    `W\t0x78\t1280\t99999\t${b64("too large")}`,
    `W\t0x79\t1280\t720\t${b64("line\nbreak")}`,
    `W\t0x7a\t1280\t720\t${b64("")}`,
    `W\t0x7b\t1280\t720\t!!notbase64`,
    `W\t0x7c\t1280\t720`,
    `X\t0x7d\t1280\t720\t${b64("wrong tag")}`,
    `W\t0x7e\t1920\t1080\t${b64("Žluťoučký kůň — 日本語")}`,
    "",
    "garbage",
  ].join("\r\n");
  assert.deepEqual(parseWindowList(text), [
    { hwnd: "0x1a2b", title: "Hearts of Iron IV", width: 1280, height: 720 },
    {
      hwnd: "0x7e",
      title: "Žluťoučký kůň — 日本語",
      width: 1920,
      height: 1080,
    },
  ]);
  assert.deepEqual(parseWindowList(""), []);
  const many = Array.from(
    { length: 100 },
    (_, i) => `W\t0x${(i + 1).toString(16)}\t800\t600\t${b64(`w${i}`)}`,
  ).join("\n");
  assert.equal(parseWindowList(many).length, 64);
});

test("a display is a ddagrab output only when it is certain", () => {
  const listing = parseDxgiList(dxgiText);
  assert.deepEqual(listing.adapters, [
    "AMD Radeon RX 7700 XT",
    "Microsoft Basic Render Driver",
  ]);
  assert.equal(listing.outputs.length, 2);
  assert.deepEqual(listing.outputs[1], {
    adapter: 0,
    index: 1,
    x: -1920,
    y: 0,
    width: 1920,
    height: 1080,
    attached: true,
  });
  const rect = (x: number, y: number, width: number, height: number) => ({
    x,
    y,
    width,
    height,
  });
  assert.equal(dxgiOutputFor(rect(0, 0, 2560, 1440), listing), 0);
  assert.equal(dxgiOutputFor(rect(-1920, 0, 1920, 1080), listing), 1);
  // A rectangle no output has (a scaling mismatch), or a different size.
  assert.equal(dxgiOutputFor(rect(0, 0, 1706, 960), listing), null);
  assert.equal(dxgiOutputFor(rect(0, 0, 2560, 1439), listing), null);
  assert.equal(dxgiOutputFor(rect(10, 0, 2560, 1440), listing), null);
  // Two outputs with the same rectangle (a duplicated display): not certain.
  const duplicated = parseDxgiList(
    [
      "A\t0\tGPU",
      "O\t0\t0\t0\t0\t1920\t1080\t1",
      "O\t0\t1\t0\t0\t1920\t1080\t1",
    ].join("\n"),
  );
  assert.equal(dxgiOutputFor(rect(0, 0, 1920, 1080), duplicated), null);
  // A display attached to another adapter is captured through that GPU, not
  // through the default device ddagrab opens.
  const hybrid = parseDxgiList(
    [
      "A\t0\tIntegrated",
      "O\t0\t0\t0\t0\t1920\t1080\t1",
      "A\t1\tDiscrete",
      "O\t1\t0\t1920\t0\t2560\t1440\t1",
      "O\t1\t1\t0\t0\t1920\t1080\t1",
    ].join("\n"),
  );
  assert.equal(dxgiOutputFor(rect(1920, 0, 2560, 1440), hybrid), null);
  assert.equal(dxgiOutputFor(rect(0, 0, 1920, 1080), hybrid), null);
  // Detached outputs, degenerate rectangles and junk lines are ignored.
  const odd = parseDxgiList(
    [
      "A\t0\tGPU",
      "O\t0\t0\t0\t0\t1920\t1080\t0",
      "O\t0\t1\t5\t5\t5\t9\t1",
      "O\t0\tx\t0\t0\t1\t1\t1",
      "O\t0\t2\t0",
      "junk",
    ].join("\n"),
  );
  assert.equal(odd.outputs.length, 1);
  assert.equal(dxgiOutputFor(rect(0, 0, 1920, 1080), odd), null);
  assert.deepEqual(parseDxgiList(""), { adapters: [], outputs: [] });
});

test("the PowerShell scripts take no input from outside and need no administrator", () => {
  const windows = windowListScript(1234);
  assert.match(windows, /List\(\[uint32\]1234\)/u);
  assert.throws(() => windowListScript(-1));
  assert.throws(() => windowListScript(1.5));
  assert.throws(() => windowListScript(Number.NaN));
  for (const script of [windows, dxgiListScript()]) {
    // Listing only: no capture, no files, no network, no processes.
    assert.doesNotMatch(
      script,
      /Invoke-|Start-Process|WebClient|Set-Content|Out-File|BitBlt|CopyFromScreen|Elevat|RunAs/iu,
    );
    assert.match(script, /Add-Type -TypeDefinition @"/u);
  }
});

// What the two scripts read on this computer (Windows only): the topology
// and the number of windows, never their titles.
test(
  "the scripts run on this computer and report the screen layout",
  { timeout: 60_000, skip: process.platform !== "win32" },
  async () => {
    const dxgi = parseDxgiList(await runPowerShell(dxgiListScript()));
    assert.ok(dxgi.adapters.length >= 1);
    assert.ok(dxgi.outputs.length >= 1);
    for (const output of dxgi.outputs) {
      assert.ok(output.width > 0 && output.height > 0);
      assert.equal(
        dxgiOutputFor(output, dxgi),
        output.adapter === 0 && output.attached ? output.index : null,
      );
    }
    const windows = parseWindowList(
      await runPowerShell(windowListScript(process.pid)),
    );
    assert.ok(Array.isArray(windows));
    for (const window of windows) assert.match(window.hwnd, /^0x[0-9a-f]+$/u);
  },
);

// --- the recorder on Windows, with listings supplied and a stand-in capture ---

const GiB = 1024 ** 3;
const dshowListing = [
  "[in#0 @ 1] DirectShow video devices",
  '[in#0 @ 1] "Camera" (video)',
  "[in#0 @ 1] DirectShow audio devices",
  '[in#0 @ 1] "Desk microphone" (audio)',
].join("\n");

/**
 * A stand-in for the capture supervisor: it writes the FFmpeg arguments it
 * was given to `args-N.json`, can fail for arguments matching `failWhen`, and
 * otherwise acts like a capture that has started and stops on "q".
 */
async function standIn(
  root: string,
  failWhen: string | null,
): Promise<{ executable: string; script: string; env: NodeJS.ProcessEnv }> {
  const script = join(root, "stand-in.cjs");
  await writeFile(
    script,
    `const fs = require("node:fs");
const dir = ${JSON.stringify(root)};
const args = process.argv.slice(3);
const n = fs.readdirSync(dir).filter((name) => /^args-\\d+\\.json$/.test(name)).length;
fs.writeFileSync(dir + "/args-" + n + ".json", JSON.stringify(args));
const failWhen = ${JSON.stringify(failWhen)};
if (failWhen && args.join(" ").includes(failWhen)) {
  process.stderr.write("[lavfi @ 0] Error: " + failWhen + " could not start\\n");
  process.exit(1);
}
process.stdout.write("frame=3\\ndup_frames=0\\ndrop_frames=0\\nprogress=continue\\n");
process.stdin.on("data", (chunk) => {
  if (String(chunk).includes("q")) {
    process.stdout.write("frame=9\\nprogress=end\\n");
    process.exit(0);
  }
});
`,
  );
  return { executable: process.execPath, script, env: process.env };
}

async function captured(root: string): Promise<string[][]> {
  const names = (await readdir(root))
    .filter((name) => /^args-\d+\.json$/u.test(name))
    .sort((a, b) => Number(a.slice(5, -5)) - Number(b.slice(5, -5)));
  return Promise.all(
    names.map(
      async (name) =>
        JSON.parse(await readFile(join(root, name), "utf8")) as string[],
    ),
  );
}

const hardwareBoth: HardwareEncoders = { h264: "h264_amf", hevc: "hevc_amf" };
const noHardware: HardwareEncoders = { h264: null, hevc: null };

interface Fixture {
  recorder: DesktopRecorder;
  root: string;
}

async function fixture(
  options: {
    failWhen?: string | null;
    encoders?: HardwareEncoders;
    windows?: () => Promise<CaptureWindow[]>;
    outputs?: () => Promise<ReturnType<typeof parseDxgiList>>;
    freeBytes?: number;
  } = {},
): Promise<Fixture & { stop(): Promise<void> }> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "recording-win-")));
  const captureRoot = join(root, "capture");
  await (await import("node:fs/promises")).mkdir(captureRoot);
  const recorder = new DesktopRecorder({
    root: join(root, "recordings"),
    platform: "win32",
    env: {},
    importFile: () => Promise.reject(new Error("not used")),
    displays: () => [
      {
        id: "display-1",
        label: "Main",
        x: 0,
        y: 0,
        width: 2560,
        height: 1440,
        primary: true,
      },
      {
        id: "display-2",
        label: "Side",
        x: -1920,
        y: 0,
        width: 1920,
        height: 1080,
        primary: false,
      },
      {
        id: "display-3",
        label: "Scaled",
        x: 2560,
        y: 0,
        width: 1707,
        height: 960,
        primary: false,
      },
    ],
    listOutput: async (_executable, args) =>
      args.includes("-list_devices") ? dshowListing : "",
    encoders: async () => options.encoders ?? hardwareBoth,
    listWindows:
      options.windows ??
      (async () => [
        {
          hwnd: "0x1a2b3c",
          title: "Hearts of Iron IV",
          width: 1921,
          height: 1081,
        },
        { hwnd: "0x4d5e6f", title: "Notes", width: 800, height: 600 },
      ]),
    listOutputs: options.outputs ?? (async () => parseDxgiList(dxgiText)),
    freeBytes: async () => (options.freeBytes ?? 1000) * GiB,
    supervisor: await standIn(captureRoot, options.failWhen ?? null),
  });
  return {
    recorder,
    root: captureRoot,
    stop: async () => {
      await recorder.cancel().catch(() => undefined);
      await rm(root, { recursive: true, force: true });
    },
  };
}

const start = {
  schema_version: "1.0" as const,
  display_id: "display-1",
  microphone_id: null,
};

function has(args: string[], ...sequence: string[]): boolean {
  for (let i = 0; i + sequence.length <= args.length; i++)
    if (sequence.every((item, j) => args[i + j] === item)) return true;
  return false;
}

test("the dialog is offered windows by opaque id and the codecs this computer has", async () => {
  const f = await fixture();
  try {
    const devices = await f.recorder.devices();
    assertRecordingDevices(devices);
    assert.deepEqual(devices.hardware_codecs, ["h264", "hevc"]);
    assert.deepEqual(devices.windows, [
      {
        id: "window-1a2b3c",
        label: "Hearts of Iron IV",
        width: 1920,
        height: 1080,
      },
      { id: "window-4d5e6f", label: "Notes", width: 800, height: 600 },
    ]);
    // The handle, which FFmpeg is given, is not in what the page receives.
    assert.doesNotMatch(JSON.stringify(devices), /0x|hwnd/u);
    // A window that is gone is named by the check, and cannot be started.
    const gone = { ...start, window_id: "window-ffffff" };
    const view = await f.recorder.check(gone);
    assert.equal(view.status, "block");
    assert.deepEqual(
      view.problems
        .filter((problem) => problem.severity === "block")
        .map((problem) => problem.source),
      ["window"],
    );
    await assert.rejects(f.recorder.start(gone), {
      message: recordingIssues.windowGone,
    });
    assert.deepEqual(await captured(f.root), []);
    // A window is estimated from its own size, not the screen's.
    const notes = await f.recorder.check({
      ...start,
      window_id: "window-4d5e6f",
    });
    const screen = await f.recorder.check(start);
    assert.ok(notes.bytes_per_minute < screen.bytes_per_minute / 2);
  } finally {
    await f.stop();
  }
});

test("a screen is recorded with ddagrab at the chosen rate in the small preset", async () => {
  const f = await fixture();
  try {
    await f.recorder.devices();
    await f.recorder.start({
      ...start,
      display_id: "display-2",
      frame_rate: 60,
      quality: "high_quality",
    });
    await f.recorder.cancel();
    const [args] = await captured(f.root);
    assert.ok(args);
    const input = args.find((arg) => arg.startsWith("ddagrab="));
    assert.equal(
      input,
      "ddagrab=output_idx=1:framerate=60:draw_mouse=1:allow_fallback=1,hwdownload,format=bgra",
    );
    assert.ok(has(args, "-c:v", "h264_amf", "-rc", "cqp", "-qp_i", "16"));
    assert.ok(has(args, "-g", "60"));
    assert.ok(has(args, "-fps_mode", "cfr", "-r", "60"));
    assert.ok(!args.includes("gdigrab") && !args.includes("ffv1"));
  } finally {
    await f.stop();
  }
});

test("a part of a screen is cut inside its output, and HEVC and lossless are choices", async () => {
  const f = await fixture();
  try {
    await f.recorder.devices();
    await f.recorder.start({
      ...start,
      display_id: "display-1",
      region: { x: 100, y: 50, width: 1280, height: 720 },
      codec: "hevc",
    });
    await f.recorder.cancel();
    await f.recorder.start({ ...start, quality: "lossless" });
    await f.recorder.cancel();
    const [region, lossless] = await captured(f.root);
    assert.ok(
      region!.includes(
        "ddagrab=output_idx=0:framerate=30:draw_mouse=1:allow_fallback=1:video_size=1280x720:offset_x=100:offset_y=50,hwdownload,format=bgra",
      ),
    );
    assert.ok(
      has(region!, "-c:v", "hevc_amf", "-qp_i", "18") ||
        region!.includes("hevc_amf"),
    );
    assert.ok(has(region!, "-g", "30"));
    assert.ok(lossless!.includes("ffv1"));
    assert.ok(!lossless!.includes("h264_amf"));
    assert.ok(has(lossless!, "-color_range", "pc", "-colorspace", "rgb"));
  } finally {
    await f.stop();
  }
});

test("a display that is not certainly a ddagrab output is read through gdigrab", async () => {
  // A display whose rectangle no output has (a scaling mismatch).
  const scaled = await fixture();
  try {
    await scaled.recorder.devices();
    await scaled.recorder.start({ ...start, display_id: "display-3" });
    await scaled.recorder.cancel();
    const [args] = await captured(scaled.root);
    assert.ok(
      has(args!, "-f", "gdigrab", "-framerate", "30", "-offset_x", "2560"),
    );
    assert.ok(has(args!, "-offset_y", "0", "-video_size", "1706x960"));
    assert.ok(!args!.some((arg) => arg.startsWith("ddagrab")));
  } finally {
    await scaled.stop();
  }
  // The output listing could not be read.
  const unreadable = await fixture({
    outputs: () => Promise.reject(new Error("no powershell")),
  });
  try {
    await unreadable.recorder.devices();
    await unreadable.recorder.start(start);
    await unreadable.recorder.cancel();
    assert.ok(has((await captured(unreadable.root))[0]!, "-f", "gdigrab"));
  } finally {
    await unreadable.stop();
  }
  // gdigrab asked for: the screen is not looked up at all.
  let asked = 0;
  const forced = await fixture({
    outputs: async () => {
      asked++;
      return parseDxgiList(dxgiText);
    },
  });
  try {
    await forced.recorder.devices();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const before = asked;
    // The listing is kept for ten minutes, so even "auto" would not ask again;
    // an explicit gdigrab does not use it at all.
    await forced.recorder.start({ ...start, capture_method: "gdigrab" });
    await forced.recorder.cancel();
    const [args] = await captured(forced.root);
    assert.ok(has(args!, "-f", "gdigrab", "-framerate", "30"));
    assert.ok(!args!.some((arg) => arg.startsWith("ddagrab")));
    assert.equal(asked, before);
  } finally {
    await forced.stop();
  }
});

test("a start that fails through ddagrab is retried once through gdigrab, in the same format", async () => {
  const f = await fixture({ failWhen: "ddagrab" });
  try {
    await f.recorder.devices();
    await f.recorder.start({ ...start, quality: "high_quality" });
    const attempts = await captured(f.root);
    assert.equal(attempts.length, 2);
    assert.ok(attempts[0]!.some((arg) => arg.startsWith("ddagrab")));
    assert.ok(
      has(attempts[1]!, "-f", "gdigrab") && has(attempts[1]!, "-i", "desktop"),
    );
    // Only how the picture is read changed, not what is stored.
    for (const args of attempts) assert.ok(has(args, "-c:v", "h264_amf"));
    await f.recorder.cancel();
  } finally {
    await f.stop();
  }
});

test("a window is recorded by its handle from a fresh listing, then by its title if that fails", async () => {
  let listed = 0;
  const f = await fixture({
    failWhen: "hwnd=",
    windows: async () => {
      listed++;
      return [
        {
          hwnd: "0x1a2b3c",
          title: "Hearts of Iron IV",
          width: 1921,
          height: 1081,
        },
      ];
    },
  });
  try {
    const devices = await f.recorder.devices();
    assert.equal(devices.windows[0]!.id, "window-1a2b3c");
    const before = listed;
    await f.recorder.start({
      ...start,
      window_id: "window-1a2b3c",
      frame_rate: 60,
    });
    // The listing is read again at the moment of starting.
    assert.equal(listed, before + 1);
    const attempts = await captured(f.root);
    assert.equal(attempts.length, 2);
    assert.ok(has(attempts[0]!, "-i", "hwnd=0x1a2b3c"));
    assert.ok(has(attempts[1]!, "-i", "title=Hearts of Iron IV"));
    for (const args of attempts) {
      assert.ok(has(args, "-f", "gdigrab", "-framerate", "60"));
      assert.ok(
        args.includes(
          "crop=trunc(iw/2)*2:trunc(ih/2)*2,format=bgra,setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=gbr:range=pc,scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv,format=nv12",
        ),
      );
      assert.ok(!args.includes("desktop"));
    }
    await f.recorder.cancel();
  } finally {
    await f.stop();
  }
  // A window that closed between the dialog and Start.
  let gone = false;
  const closing = await fixture({
    windows: async () =>
      gone
        ? []
        : [
            {
              hwnd: "0x1a2b3c",
              title: "Hearts of Iron IV",
              width: 1920,
              height: 1080,
            },
          ],
  });
  try {
    await closing.recorder.devices();
    gone = true;
    await assert.rejects(
      closing.recorder.start({ ...start, window_id: "window-1a2b3c" }),
      { message: recordingIssues.windowGone },
    );
    assert.deepEqual(await captured(closing.root), []);
  } finally {
    await closing.stop();
  }
});

test("no hardware encoder means lossless by default, with the reason, and a refusal when the small preset is asked for", async () => {
  const f = await fixture({ encoders: noHardware });
  try {
    const devices = await f.recorder.devices();
    assert.deepEqual(devices.hardware_codecs, []);
    const view = await f.recorder.check(start);
    assert.equal(view.status, "warn");
    assert.deepEqual(view.format, { quality: "lossless", codec: null });
    assert.deepEqual(
      view.problems.map((problem) => problem.source),
      ["format", "microphone"],
    );
    await f.recorder.start(start);
    await f.recorder.cancel();
    assert.ok((await captured(f.root))[0]!.includes("ffv1"));
    await assert.rejects(
      f.recorder.start({ ...start, quality: "high_quality" }),
      { message: recordingIssues.noEncoder },
    );
    await assert.rejects(f.recorder.start({ ...start, codec: "hevc" }), {
      message: recordingIssues.noEncoder,
    });
    assert.equal((await captured(f.root)).length, 1);
  } finally {
    await f.stop();
  }
  // Only H.264: HEVC is refused, plainly.
  const h264 = await fixture({ encoders: { h264: "h264_nvenc", hevc: null } });
  try {
    await h264.recorder.devices();
    await assert.rejects(h264.recorder.start({ ...start, codec: "hevc" }), {
      message: recordingIssues.codecUnavailable,
    });
    await h264.recorder.start(start);
    await h264.recorder.cancel();
    assert.ok(
      has(
        (await captured(h264.root))[0]!,
        "-c:v",
        "h264_nvenc",
        "-preset",
        "p5",
      ),
    );
  } finally {
    await h264.stop();
  }
});

test("Start itself refuses a take the drive cannot hold, with the check's own words", async () => {
  // About 1 GiB free: below the 4 GiB kept back for the display copy.
  const f = await fixture({ freeBytes: 1 });
  try {
    await f.recorder.devices();
    const view = await f.recorder.check(start);
    assert.equal(view.status, "block");
    const disk = view.problems.find((problem) => problem.source === "disk")!;
    await assert.rejects(f.recorder.start(start), { message: disk.message });
    assert.deepEqual(await captured(f.root), []);
    // Nothing was created for the refused take.
    const root = join(f.root, "..", "recordings");
    assert.deepEqual(await readdir(root).catch(() => []), []);
  } finally {
    await f.stop();
  }
  // The same drive is enough for the small preset, though not for lossless
  // 1440p60: the minimum is measured for what will be written.
  const tight = await fixture({ freeBytes: 30 });
  try {
    await tight.recorder.devices();
    const lossless = {
      ...start,
      quality: "lossless" as const,
      frame_rate: 60 as const,
    };
    const refused = await tight.recorder.check(lossless);
    assert.equal(refused.status, "block");
    await assert.rejects(tight.recorder.start(lossless), {
      message: refused.problems.find((problem) => problem.source === "disk")!
        .message,
    });
    assert.notEqual((await tight.recorder.check(start)).status, "block");
    await tight.recorder.start(start);
    await tight.recorder.cancel();
    assert.equal((await captured(tight.root)).length, 1);
  } finally {
    await tight.stop();
  }
});
