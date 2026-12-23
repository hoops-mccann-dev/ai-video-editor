import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  statfs,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { AudioMeterSource } from "./audio-meter.ts";
import {
  cameraCapture,
  cameraPreviewArguments,
  captureSize,
  chooseCameraMode,
  parseDshowAudio,
  parseDshowDesktopAudio,
  parseDshowModes,
  parseDshowVideo,
  parsePulseDesktopAudio,
  parsePulseSources,
  splitJpegStream,
  testDesktopInput,
  testPatternCamera,
  testToneInput,
  type AudioInput,
  type CaptureFormat,
  type CapturePlatform,
  type DisplayTarget,
  type ScreenGrab,
  type VideoInput,
} from "../../../packages/recorder/src/capture.ts";
import {
  detectHardwareEncoders,
  noHardwareEncoders,
  type HardwareEncoders,
} from "../../../packages/recorder/src/encoders.ts";
import {
  dxgiListScript,
  dxgiOutputFor,
  parseDxgiList,
  parseWindowList,
  runPowerShell,
  windowListScript,
  type CaptureWindow,
  type DxgiListing,
} from "../../../packages/recorder/src/windows-screen.ts";
import {
  CaptureSession,
  CaptureStartError,
  renameWithRetry,
  takeRecordName,
  type FinishedRecording,
} from "../../../packages/recorder/src/session.ts";
import {
  PointerRecorder,
  pointerTrackName,
  summarizePointerFile,
  type PointerFileSummary,
  type Point,
} from "../../../packages/recorder/src/pointer-track.ts";
import { cleanMarkerNote } from "../../../packages/domain/src/recording-markers.ts";
import {
  waitingFrameRate,
  waitingSegmentSeconds,
} from "../../../packages/domain/src/recording-rates.ts";
import {
  describeRecordingTest,
  recordingTestMessages,
  recordingTestSeconds,
  assertRecordingTestView,
  testSilentDb,
  type RecordingTestView,
  type TestSound,
} from "../../../packages/domain/src/recording-test.ts";
import {
  measureFileLevel,
  probeTake,
} from "../../../packages/recorder/src/take-test.ts";
import {
  createPlaybackProxy,
  canCopyVideo,
  needsPlaybackProxy,
  proxyEncoder,
  proxyExtension,
  proxyMimeFor,
} from "../../../packages/media-engine/src/proxy.ts";
import type { MediaSummary } from "../../../packages/domain/src/library.ts";
import {
  assertInterruptedTakes,
  assertRecordingDevices,
  assertRecordingFolderView,
  assertRecordingRegion,
  assertRecordingView,
  minimumRegionSize,
  recordingIssues,
  type CameraPreviewView,
  type InterruptedTakes,
  type RecordingCodec,
  type RecordingDevices,
  type RecordingFolderView,
  type RecordingRegion,
  type RecordingStartRequest,
  type RecordingView,
} from "../../../packages/domain/src/recording-view.ts";
import {
  DiskWatch,
  diskNearlyFullPattern,
  diskNearlyFullWords,
  diskWatchIntervalMs,
} from "../../../packages/domain/src/disk-watch.ts";
import {
  assertRecordingCheckView,
  assertRecordingLevelsView,
  checkRecording,
  defaultPlannedMinutes,
  estimateForFacts,
  recordingCheckMessages,
  resolveRecordingFormat,
  type RecordingCheckFacts,
  type RecordingCheckView,
  type RecordingLevel,
  type RecordingLevelsRequest,
  type RecordingLevelsView,
} from "../../../packages/domain/src/recording-check.ts";

export class RecordingError extends Error {}

/** The shot a take is for, kept in the take's folder until it is finished. */
const planShotName = "plan-shot.json";

interface InputListing {
  microphones: AudioInput[];
  cameras: VideoInput[];
  /** Where the computer's own sound can be recorded, when it can. */
  desktopAudio: AudioInput | null;
  reliable: boolean;
}

/** A display as Electron reports it, already in physical pixels. */
export interface PhysicalDisplay {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  primary: boolean;
}

/** The markers and separate sounds of a finished take, for the project. */
export type CaptureExtras = Pick<FinishedRecording, "markers" | "stems"> & {
  durationUs: number;
  /** Wall-clock start and end of the take, ISO 8601 UTC. */
  startedAt?: string;
  endedAt?: string;
  /**
   * The pointer track of a screen take (docs/36), still in the take folder:
   * the receiver moves it away like the separate sounds.
   */
  pointer?: PointerFileSummary | null;
};

export interface RecorderOptions {
  root: string;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  ffmpeg?: string;
  ffprobe?: string;
  displays(): PhysicalDisplay[];
  /**
   * `adopt` carries the SHA-256 the recorder already computed for its own
   * finished take, so the library can move it in without reading it again.
   */
  importFile(path: string, adopt?: { sha256: string }): Promise<MediaSummary>;
  /**
   * A take with a camera: the camera recording's library entry goes with
   * the screen recording's. Called once both are imported.
   */
  onCamera?(screenMediaId: string, cameraMediaId: string): Promise<void>;
  /**
   * What a finished take brings besides the picture: its markers and, with
   * both microphone and computer sound, the two sounds as their own files
   * (still in the take folder; the receiver moves them away, the folder is
   * emptied afterwards). Called once the take is imported; a failure is
   * reported to the person, never lost silently.
   */
  onCapture?(mediaId: string, capture: CaptureExtras): Promise<void>;
  /**
   * The plan (D2), for "Recording for a shot". `resolve` checks a shot id
   * against the active project's plan at Start and returns that project's id
   * (it throws when there is no such shot). `link` records the finished take
   * as a whole-take, kept link of the shot; its failure is reported to the
   * person and never loses or fails the recording.
   */
  planShots?: {
    resolve(shotId: string): Promise<string>;
    link(projectId: string, shotId: string, mediaId: string): Promise<void>;
  };
  /** Runs captures under the capture supervisor (see the session). */
  supervisor?: {
    executable: string;
    script: string;
    env?: NodeJS.ProcessEnv;
  };
  /**
   * Records the computer's own sound (WASAPI loopback, as OBS does): the
   * bundled engine run as `urushi-engine loopback`. Windows only; without it
   * the recorder falls back to a DirectShow "Stereo Mix" style device.
   */
  loopback?: { executable: string; args: string[] };
  /** Overridable for tests; lists capture microphones. */
  listOutput?(executable: string, args: string[]): Promise<string>;
  /**
   * Overridable for tests: free bytes on the drive that holds `directory`
   * (default: the file system's own answer, see `freeSpace`).
   */
  freeBytes?(directory: string): Promise<number | null>;
  /**
   * How often the disk is watched while a take records, in milliseconds
   * (default: ten seconds), and its clock (default: `Date.now`). Overridable
   * for tests.
   */
  diskWatchMs?: number;
  diskNow?(): number;
  /**
   * What this computer can encode in hardware (default: probed once with the
   * recorder's FFmpeg; with the test capture it is none unless this is set).
   */
  encoders?(): Promise<HardwareEncoders>;
  /** How long the dialog's test take records (default: five seconds). */
  testTakeMs?: number;
  /**
   * The mouse pointer in physical screen pixels (the pixels the display list
   * uses), or null when it cannot be read. With it, a screen take records
   * its pointer as its own track (docs/36). Without it none is recorded.
   */
  cursorPoint?(): Point | null;
  /** Windows that can be recorded (default: a PowerShell listing). */
  listWindows?(): Promise<CaptureWindow[]>;
  /** DXGI adapters and outputs (default: a PowerShell listing). */
  listOutputs?(): Promise<DxgiListing>;
  /**
   * Where the chosen recordings folder is kept (main's preferences store).
   * Without it the default `root` is always used.
   */
  folder?: {
    read(): Promise<string | null>;
    write(folder: string | null): Promise<void>;
  };
  /** Shows a native folder dialog; resolves to the chosen folder or null. */
  pickFolder?(): Promise<string | null>;
  /**
   * Lets the user drag out an area of a display. Resolves to the area as
   * fractions of the display (0..1), or null when cancelled.
   */
  pickArea?(
    displayId: string,
  ): Promise<{ x: number; y: number; width: number; height: number } | null>;
}

function output(executable: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      executable,
      args,
      { timeout: 10_000, windowsHide: true, maxBuffer: 1024 * 1024 },
      (_error, stdout, stderr) => resolve(`${stdout}\n${stderr}`),
    );
  });
}

/**
 * Free bytes on the drive that holds `directory`, answered for its nearest
 * existing folder (a recordings folder not yet made lives on the same drive
 * as its parent). Null when the system will not say.
 */
export async function freeSpace(directory: string): Promise<number | null> {
  let folder = directory;
  for (let depth = 0; depth < 16; depth += 1) {
    try {
      const stats = await statfs(folder);
      const free = Number(stats.bavail) * Number(stats.bsize);
      return Number.isFinite(free) && free >= 0 ? Math.floor(free) : null;
    } catch {
      const parent = dirname(folder);
      if (parent === folder) return null;
      folder = parent;
    }
  }
  return null;
}

function even(value: number): number {
  return Math.max(2, Math.floor(value / 2) * 2);
}

/**
 * The lean preset records the camera at 1080p30 when it offers it (else the
 * closest smaller picture): the camera again, with that mode.
 */
function withLeanMode(camera: VideoInput): VideoInput {
  if (!camera.modes || camera.modes.length === 0) return camera;
  return { ...camera, mode: chooseCameraMode(camera.modes, 1080) };
}

/** Bytes the files of a take folder hold now (what is unreadable counts 0). */
export async function folderBytes(directory: string): Promise<number> {
  let total = 0;
  for (const name of await readdir(directory).catch(() => [] as string[]))
    total += await stat(join(directory, name))
      .then((info) => (info.isFile() ? info.size : 0))
      .catch(() => 0);
  return total;
}

/** "Recording 2026-10-07 14.32" in local time; valid on every platform. */
export function takeName(date: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `Recording ${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}.${two(date.getMinutes())}`;
}

const idle: RecordingView = Object.freeze({
  status: "idle",
  elapsedUs: 0,
  missedFrames: 0,
  media: null,
  message: null,
  markers: 0,
});

/**
 * Main-owned screen recording. The renderer chooses a display and microphone
 * by opaque id; capture runs through FFmpeg into a lossless take, which is
 * imported into the media library like any other source when it stops.
 */
export class DesktopRecorder {
  private readonly options: RecorderOptions;
  private readonly ffmpeg: string;
  private readonly ffprobe: string;
  private displays = new Map<string, DisplayTarget>();
  /** The running take's pointer sampler (a screen take, not a window). */
  private pointer: PointerRecorder | null = null;
  /** Windows from the last listing, by their id (derived from the handle). */
  private windows = new Map<string, CaptureWindow>();
  private windowCache: { at: number; list: CaptureWindow[] } | null = null;
  private windowProbe: Promise<CaptureWindow[]> | null = null;
  private encoderProbe: Promise<HardwareEncoders> | null = null;
  private dxgiCache: { at: number; listing: DxgiListing | null } | null = null;
  private dxgiProbe: Promise<DxgiListing | null> | null = null;
  private microphones = new Map<string, AudioInput>();
  /** Last good device listing; each probe starts a process (~0.8 s). */
  private inputCache: { at: number; found: InputListing } | null = null;
  private inputProbe: Promise<InputListing> | null = null;
  private cameras = new Map<string, VideoInput>();
  private desktopAudio: AudioInput | null = null;
  private session: CaptureSession | null = null;
  private directory: string | null = null;
  /** The shot this take is for, when the person chose one. */
  private planShot: { projectId: string; shotId: string } | null = null;
  private view: RecordingView = idle;
  private wantRecording = false;
  /** The running take's disk watch (docs/06, "A long take and the disk"). */
  private disk: {
    watch: DiskWatch;
    timer: ReturnType<typeof setInterval>;
    ticking: boolean;
  } | null = null;
  /** Set when the app itself stopped the take because the drive ran full. */
  private diskStopped = false;
  /** The finish in progress, so a second Stop waits for the same one. */
  private finishing: Promise<RecordingView> | null = null;
  /** The camera picture in the recording dialog, while it is open. */
  private preview: {
    cameraId: string;
    child: ChildProcess;
    frame: Buffer | null;
    status: "starting" | "live" | "failed";
    stopping: boolean;
    idle: ReturnType<typeof setTimeout> | null;
  } | null = null;
  /** The sound level meters in the recording dialog, while it is open. */
  private meter: {
    microphone: { id: string; source: AudioMeterSource } | null;
    computer: AudioMeterSource | null;
    idle: ReturnType<typeof setTimeout> | null;
  } | null = null;

  /** The dialog's test take while it records, finishes or is measured. */
  private testRun: {
    cancelled: boolean;
    /** Ends the wait for the five seconds early. */
    wake: (() => void) | null;
    session: CaptureSession | null;
    done: Promise<RecordingTestView>;
  } | null = null;
  /** The finished test take that is shown in the dialog, until it is deleted. */
  private testKept: {
    id: string;
    directory: string;
    playback: { path: string; mime: string } | null;
  } | null = null;

  constructor(options: RecorderOptions) {
    this.options = options;
    this.ffmpeg = options.ffmpeg ?? "ffmpeg";
    this.ffprobe = options.ffprobe ?? "ffprobe";
  }

  private testCapture(): boolean {
    return this.options.env.AI_VIDEO_EDITOR_TEST_CAPTURE === "1";
  }

  private platform(): CapturePlatform | null {
    if (this.testCapture()) return "test";
    if (this.options.platform === "linux" || this.options.platform === "win32")
      return this.options.platform;
    return null;
  }

  private unavailable(): string | null {
    const platform = this.platform();
    if (!platform) return recordingIssues.unavailable;
    if (
      platform === "linux" &&
      (this.options.env.XDG_SESSION_TYPE === "wayland" ||
        !this.options.env.DISPLAY)
    )
      return recordingIssues.wayland;
    return null;
  }

  /** Linux cameras from /dev; the first node of each name is the picture. */
  private async v4l2Cameras(): Promise<VideoInput[]> {
    const found: VideoInput[] = [];
    for (const name of (await readdir("/dev").catch(() => [])).sort()) {
      if (!/^video\d{1,2}$/u.test(name)) continue;
      const label = (
        await readFile(`/sys/class/video4linux/${name}/name`, "utf8").catch(
          () => "",
        )
      )
        .trim()
        .slice(0, 100);
      found.push({
        id: `v4l2-${found.length + 1}`,
        label: label || `Camera ${found.length + 1}`,
        format: "v4l2",
        device: `/dev/${name}`,
      });
    }
    const seen = new Set<string>();
    return found.filter((item) =>
      seen.has(item.label) ? false : (seen.add(item.label), true),
    );
  }

  /**
   * One listing of microphones and cameras; `reliable` is false when the
   * probe printed nothing at all. On Windows one `ffmpeg -list_devices` run
   * answers both.
   */
  private async listInputs(): Promise<InputListing> {
    const list = this.options.listOutput ?? output;
    if (this.testCapture())
      return {
        microphones: [testToneInput],
        cameras: [testPatternCamera],
        desktopAudio: testDesktopInput,
        reliable: true,
      };
    if (this.options.platform === "linux") {
      const text = await list("pactl", ["list", "short", "sources"]);
      return {
        microphones: parsePulseSources(text),
        cameras: await this.v4l2Cameras(),
        desktopAudio: parsePulseDesktopAudio(text),
        reliable: text.trim() !== "",
      };
    }
    if (this.options.platform === "win32") {
      const text = await list(this.ffmpeg, [
        "-hide_banner",
        "-list_devices",
        "true",
        "-f",
        "dshow",
        "-i",
        "dummy",
      ]);
      const cameras = parseDshowVideo(text).slice(0, 8);
      // Each camera says which pictures it can give; the best one is asked
      // for, so a camera without 1280 by 720 at 30 still opens.
      for (const camera of cameras) {
        const options = await list(this.ffmpeg, [
          "-hide_banner",
          "-f",
          "dshow",
          "-list_options",
          "true",
          "-i",
          `video=${camera.device}`,
        ]);
        const modes = parseDshowModes(options);
        camera.modes = modes;
        camera.mode = chooseCameraMode(modes);
      }
      return {
        microphones: await this.defaultFirst(parseDshowAudio(text)),
        cameras,
        // The loopback helper records any Windows output device; the
        // DirectShow mix device is only the fallback.
        desktopAudio: this.options.loopback
          ? {
              id: "desktop-audio",
              label: "Computer sound",
              format: "loopback",
              device: "",
            }
          : parseDshowDesktopAudio(text),
        reliable: text.trim() !== "",
      };
    }
    return { microphones: [], cameras: [], desktopAudio: null, reliable: true };
  }

  /**
   * Windows' default recording device first, so the dialog opens on the
   * microphone OBS and other apps record by default rather than on the first
   * DirectShow entry (often a webcam's built-in microphone). The bundled
   * engine names it (`urushi-engine default-microphone`); without an answer
   * the order is unchanged.
   */
  private async defaultFirst(inputs: AudioInput[]): Promise<AudioInput[]> {
    const helper = this.options.loopback;
    if (!helper || inputs.length < 2) return inputs;
    let name = "";
    try {
      name = await new Promise<string>((resolve) => {
        execFile(
          helper.executable,
          ["default-microphone"],
          { timeout: 5000, windowsHide: true },
          (error, stdout) => resolve(error ? "" : String(stdout).trim()),
        );
      });
    } catch {
      return inputs;
    }
    const at = inputs.findIndex((input) => input.device === name);
    if (at <= 0) return inputs;
    return [inputs[at]!, ...inputs.slice(0, at), ...inputs.slice(at + 1)];
  }

  /**
   * Microphones and cameras for the setup dialog. Probing starts FFmpeg, so a
   * listing is reused: a recent one is returned at once, an older one is
   * returned at once while a fresh one is read in the background for the
   * next open. Only the very first call (or after a failed probe) waits.
   */
  private async inputList(): Promise<InputListing> {
    const cached = this.inputCache;
    if (cached) {
      if (Date.now() - cached.at > 20_000)
        void this.probeInputs().catch(() => undefined);
      return cached.found;
    }
    return this.probeInputs();
  }

  /** One probe at a time; a blank answer is retried once, never cached. */
  private probeInputs(): Promise<InputListing> {
    this.inputProbe ??= (async () => {
      try {
        let found = await this.listInputs();
        if (!found.reliable) found = await this.listInputs();
        if (found.reliable) this.inputCache = { at: Date.now(), found };
        return found;
      } finally {
        this.inputProbe = null;
      }
    })();
    return this.inputProbe;
  }

  /**
   * What this computer can encode in hardware, probed once per run. With the
   * test capture the answer is none (so the lossless take the tests check is
   * the default) unless a test supplies its own.
   */
  private hardware(): Promise<HardwareEncoders> {
    this.encoderProbe ??= (
      this.options.encoders
        ? this.options.encoders()
        : this.testCapture() &&
            this.options.env.AI_VIDEO_EDITOR_TEST_HARDWARE_ENCODER !== "1"
          ? Promise.resolve(noHardwareEncoders)
          : detectHardwareEncoders(this.ffmpeg)
    ).catch(() => noHardwareEncoders);
    return this.encoderProbe;
  }

  private async hardwareCodecs(): Promise<RecordingCodec[]> {
    if (this.unavailable() !== null) return [];
    const found = await this.hardware();
    return (["h264", "hevc"] as const).filter((codec) => found[codec] !== null);
  }

  /**
   * The windows that can be recorded. A recent listing is returned at once
   * (an older one while a fresh one is read for the next time); `fresh`
   * always reads again, for the moment a take starts.
   */
  private async windowList(fresh = false): Promise<CaptureWindow[]> {
    if (this.options.platform !== "win32" || this.testCapture()) return [];
    const read = () => {
      this.windowProbe ??= (
        this.options.listWindows
          ? this.options.listWindows()
          : runPowerShell(windowListScript(process.pid)).then(parseWindowList)
      )
        .then((list) => {
          this.windowCache = { at: Date.now(), list };
          return list;
        })
        .catch(() => this.windowCache?.list ?? [])
        .finally(() => {
          this.windowProbe = null;
        });
      return this.windowProbe;
    };
    const cached = this.windowCache;
    if (!fresh && cached) {
      if (Date.now() - cached.at > 20_000) void read();
      return cached.list;
    }
    return read();
  }

  /**
   * The DXGI outputs `ddagrab` numbers its screens by (docs/06). Read once
   * and kept for ten minutes; null when they could not be read, which sends
   * the screen to gdigrab.
   */
  private async dxgi(): Promise<DxgiListing | null> {
    if (this.options.platform !== "win32" || this.testCapture()) return null;
    const cached = this.dxgiCache;
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.listing;
    this.dxgiProbe ??= (
      this.options.listOutputs
        ? this.options.listOutputs()
        : runPowerShell(dxgiListScript()).then(parseDxgiList)
    )
      .catch(() => null)
      .then((listing) => {
        this.dxgiCache = { at: Date.now(), listing };
        return listing;
      })
      .finally(() => {
        this.dxgiProbe = null;
      });
    return this.dxgiProbe;
  }

  /** Reads the device lists ahead of the first time the dialog opens. */
  warm(): void {
    void this.sweepTestTakes().catch(() => undefined);
    if (this.unavailable() === null && !this.testCapture())
      void this.probeInputs().catch(() => undefined);
    if (this.unavailable() === null) {
      void this.hardware();
      void this.windowList().catch(() => undefined);
      void this.dxgi().catch(() => undefined);
    }
  }

  async devices(): Promise<RecordingDevices> {
    const message = this.unavailable();
    this.displays.clear();
    this.microphones.clear();
    this.cameras.clear();
    this.windows.clear();
    this.desktopAudio = null;
    if (!message) {
      const displays: PhysicalDisplay[] = this.testCapture()
        ? [
            {
              id: "test-pattern",
              label: "Test pattern (not a screen)",
              x: 0,
              y: 0,
              // A test's own screen file is shown at a readable size.
              width: process.env.URUSHI_TEST_SCREEN_FILE ? 1280 : 320,
              height: process.env.URUSHI_TEST_SCREEN_FILE ? 720 : 180,
              primary: true,
            },
          ]
        : this.options.displays();
      for (const display of displays.slice(0, 16))
        this.displays.set(display.id, display);
      const inputs = await this.inputList();
      for (const microphone of inputs.microphones.slice(0, 64))
        this.microphones.set(microphone.id, microphone);
      for (const camera of inputs.cameras.slice(0, 16))
        this.cameras.set(camera.id, camera);
      this.desktopAudio = inputs.desktopAudio;
      this.windows.clear();
      for (const window of await this.windowList())
        this.windows.set(`window-${window.hwnd.slice(2)}`, window);
      // The screen layout is read now (it takes a moment the first time) so
      // that Start does not wait for it.
      void this.dxgi();
    }
    const value: RecordingDevices = {
      displays: [...this.displays.values()].map((display, index) => {
        const size = captureSize(display);
        return {
          id: display.id,
          label: display.label || `Display ${index + 1}`,
          width: size.width,
          height: size.height,
          primary: (display as PhysicalDisplay).primary === true,
        };
      }),
      microphones: [...this.microphones.values()].map((microphone) => ({
        id: microphone.id,
        label: microphone.label,
      })),
      cameras: [...this.cameras.values()].map((camera) => ({
        id: camera.id,
        label: camera.label,
      })),
      desktop_audio: this.desktopAudio !== null,
      windows: [...this.windows.entries()].map(([id, window]) => ({
        id,
        label: window.title,
        width: even(window.width),
        height: even(window.height),
      })),
      hardware_codecs: await this.hardwareCodecs(),
      message,
    };
    assertRecordingDevices(value);
    return value;
  }

  busy(): boolean {
    return (
      this.testRun !== null ||
      (this.session !== null &&
        ["starting", "recording", "paused", "finishing"].includes(
          this.view.status,
        ))
    );
  }

  get(): RecordingView {
    const session = this.session;
    if (session && ["recording", "paused"].includes(this.view.status)) {
      const state = session.state();
      const interrupted =
        this.wantRecording && state.status === "paused" && state.interrupted;
      if (interrupted) this.wantRecording = false;
      this.view = {
        status: state.status === "recording" ? "recording" : "paused",
        elapsedUs: state.elapsedUs,
        missedFrames: state.dropped + state.duplicated,
        media: null,
        message: interrupted ? recordingIssues.interrupted : this.view.message,
        markers: state.markers,
      };
    }
    assertRecordingView(this.view);
    return this.view;
  }

  /** The area of a display the user drags out, in its physical pixels. */
  async pickRegion(displayId: string): Promise<RecordingRegion | null> {
    if (this.busy()) throw new RecordingError(recordingIssues.busy);
    const display = this.displays.get(displayId);
    if (!display) throw new RecordingError(recordingIssues.device);
    if (!this.options.pickArea || this.platform() === "darwin")
      throw new RecordingError(recordingIssues.regionUnavailable);
    const area = await this.options.pickArea(displayId);
    if (!area) return null;
    const fraction = (value: number) =>
      Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
    const x = Math.round(fraction(area.x) * display.width);
    const y = Math.round(fraction(area.y) * display.height);
    // Even sizes, as capture records them.
    const even = (value: number) => Math.floor(value / 2) * 2;
    const region = {
      x,
      y,
      width: even(
        Math.min(
          display.width - x,
          Math.round(fraction(area.width) * display.width),
        ),
      ),
      height: even(
        Math.min(
          display.height - y,
          Math.round(fraction(area.height) * display.height),
        ),
      ),
    };
    if (region.width < minimumRegionSize || region.height < minimumRegionSize)
      throw new RecordingError(recordingIssues.region);
    assertRecordingRegion(region);
    return region;
  }

  /**
   * The newest picture of a camera for the recording dialog. Asking keeps the
   * preview running; it stops by itself a few seconds after the last ask, when
   * asked with null, and before a take starts (the camera can only be open
   * once).
   */
  async cameraPreview(cameraId: string | null): Promise<CameraPreviewView> {
    const off: CameraPreviewView = {
      status: "off",
      jpeg_base64: null,
      message: null,
    };
    // During a take the camera belongs to the take; the bar is shown the
    // small picture the capture keeps writing beside it.
    if (cameraId !== null && this.session?.hasCamera()) {
      const picture = await readFile(this.session.liveCameraPath()).catch(
        () => null,
      );
      const whole =
        picture !== null &&
        picture.length > 4 &&
        picture.length <= 384 * 1024 &&
        picture[0] === 0xff &&
        picture[1] === 0xd8 &&
        picture[picture.length - 2] === 0xff &&
        picture[picture.length - 1] === 0xd9;
      return {
        status: whole ? "live" : "starting",
        jpeg_base64: whole ? picture.toString("base64") : null,
        message: null,
      };
    }
    if (cameraId === null || this.busy() || this.closed) {
      await this.stopPreview();
      return off;
    }
    const camera = this.cameras.get(cameraId);
    if (!camera) {
      await this.stopPreview();
      return {
        status: "failed",
        jpeg_base64: null,
        message: "This camera is no longer connected. Choose it again.",
      };
    }
    if (this.preview && this.preview.cameraId !== cameraId)
      await this.stopPreview();
    if (!this.preview) {
      const child = spawn(this.ffmpeg, cameraPreviewArguments(camera), {
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
      });
      const preview: NonNullable<DesktopRecorder["preview"]> = {
        cameraId,
        child,
        frame: null,
        status: "starting",
        stopping: false,
        idle: null,
      };
      let pending: Buffer = Buffer.alloc(0);
      child.stdout?.on("data", (chunk: Buffer) => {
        // Keep at most one partial picture between chunks.
        const { frames, rest } = splitJpegStream(
          Buffer.concat([pending, chunk]),
        );
        pending = rest.length > 1_000_000 ? Buffer.alloc(0) : rest;
        const newest = frames.at(-1);
        if (newest && newest.length <= 384 * 1024) {
          preview.frame = Buffer.from(newest);
          preview.status = "live";
        }
      });
      child.on("error", () => {
        if (!preview.stopping) preview.status = "failed";
      });
      child.on("exit", () => {
        if (!preview.stopping) preview.status = "failed";
      });
      this.preview = preview;
    }
    const preview = this.preview;
    if (preview.idle) clearTimeout(preview.idle);
    preview.idle = setTimeout(() => void this.stopPreview(), 4000);
    if (preview.status === "failed") {
      await this.stopPreview();
      return {
        status: "failed",
        jpeg_base64: null,
        message:
          "The camera could not be opened. Close other apps that use it, then choose it again.",
      };
    }
    return {
      status: preview.status,
      jpeg_base64:
        preview.status === "live" && preview.frame
          ? preview.frame.toString("base64")
          : null,
      message: null,
    };
  }

  /** Stops the dialog's camera picture and waits until the camera is free. */
  private async stopPreview(): Promise<void> {
    const preview = this.preview;
    if (!preview) return;
    this.preview = null;
    preview.stopping = true;
    if (preview.idle) clearTimeout(preview.idle);
    const child = preview.child;
    if (child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>((resolve) => {
      const done = setTimeout(() => {
        child.kill("SIGKILL");
        resolve();
      }, 2000);
      child.once("exit", () => {
        clearTimeout(done);
        resolve();
      });
      child.kill();
    });
  }

  /**
   * The live sound levels of the chosen microphone and, when asked for, the
   * computer's own sound, for the recording dialog. Asking keeps the meters
   * running and returns the loudest peak and the mean level since the last
   * ask; asking for neither stops them. They stop by themselves a few
   * seconds after the last ask, when a take starts and when the app quits.
   */
  async levels(
    request: Pick<RecordingLevelsRequest, "microphone_id" | "desktop_audio">,
  ): Promise<RecordingLevelsView> {
    const off: RecordingLevelsView = {
      microphone: null,
      desktop_audio: null,
      message: null,
    };
    if (
      (request.microphone_id === null && !request.desktop_audio) ||
      this.busy() ||
      this.closed
    ) {
      await this.stopMeter();
      return off;
    }
    const meter = (this.meter ??= {
      microphone: null,
      computer: null,
      idle: null,
    });
    const retired: AudioMeterSource[] = [];
    // Microphone: a different choice replaces the running meter.
    const microphone =
      request.microphone_id === null
        ? null
        : (this.microphones.get(request.microphone_id) ?? null);
    if (meter.microphone && meter.microphone.id !== microphone?.id) {
      retired.push(meter.microphone.source);
      meter.microphone = null;
    }
    if (microphone && !meter.microphone)
      meter.microphone = {
        id: microphone.id,
        source: new AudioMeterSource({
          ffmpeg: this.ffmpeg,
          input: microphone,
        }),
      };
    // Computer sound: only where this computer can record it.
    if (
      meter.computer &&
      (!request.desktop_audio || this.desktopAudio === null)
    ) {
      retired.push(meter.computer);
      meter.computer = null;
    }
    if (request.desktop_audio && this.desktopAudio && !meter.computer)
      meter.computer = new AudioMeterSource({
        ffmpeg: this.ffmpeg,
        input: this.desktopAudio,
        ...(this.options.loopback ? { loopback: this.options.loopback } : {}),
      });
    if (meter.idle) clearTimeout(meter.idle);
    meter.idle = setTimeout(() => void this.stopMeter(), 4000);
    // The devices are released before the answer, so a new choice never
    // meets a device the old meter still holds.
    await Promise.all(retired.map((source) => source.stop()));

    const level = (source: AudioMeterSource | null): RecordingLevel => {
      if (!source)
        return {
          status: "failed",
          peak_db: null,
          rms_db: null,
          clipping: false,
        };
      const reading = source.take();
      const round = (value: number) => Math.round(value * 100) / 100;
      return {
        status: source.status,
        peak_db: reading ? round(reading.peakDb) : null,
        rms_db: reading ? round(reading.rmsDb) : null,
        clipping: reading?.clipping ?? false,
      };
    };
    const view: RecordingLevelsView = {
      microphone:
        request.microphone_id === null
          ? null
          : level(meter.microphone?.source ?? null),
      desktop_audio: request.desktop_audio ? level(meter.computer) : null,
      message: null,
    };
    if (view.microphone?.status === "failed")
      view.message = microphone
        ? recordingIssues.microphone
        : recordingIssues.device;
    else if (view.desktop_audio?.status === "failed")
      view.message = this.desktopAudio
        ? recordingIssues.desktopAudio
        : recordingCheckMessages.computerSound;
    assertRecordingLevelsView(view);
    return view;
  }

  private closed = false;

  /** Whether any level meter's FFmpeg process is running. */
  meterActive(): boolean {
    const meter = this.meter;
    return (
      meter !== null &&
      (meter.microphone?.source.running === true ||
        meter.computer?.running === true)
    );
  }

  /** Stops the dialog's level meters and waits until the devices are free. */
  private async stopMeter(): Promise<void> {
    const meter = this.meter;
    if (!meter) return;
    this.meter = null;
    if (meter.idle) clearTimeout(meter.idle);
    await Promise.all([
      meter.microphone?.source.stop(),
      meter.computer?.stop(),
    ]);
  }

  /**
   * Stops everything the dialog started (camera picture and level meters).
   * Called when the app quits, so no capture process outlives it. The dialog
   * keeps asking until its window is gone, so later asks start nothing.
   */
  async close(): Promise<void> {
    this.closed = true;
    await Promise.all([this.stopPreview(), this.stopMeter(), this.clearTest()]);
  }

  /**
   * The recordings folder in use: the one the person chose, or the app's own.
   * `missing` is a chosen folder that is not there (an unplugged drive).
   */
  private async folderState(): Promise<{
    root: string;
    isDefault: boolean;
    missing: boolean;
  }> {
    const chosen = await this.options.folder?.read().catch(() => null);
    if (!chosen || resolve(chosen) === resolve(this.options.root))
      return { root: this.options.root, isDefault: true, missing: false };
    const present = await stat(chosen)
      .then((entry) => entry.isDirectory())
      .catch(() => false);
    return { root: chosen, isDefault: false, missing: !present };
  }

  /** Every folder that may hold takes: the chosen one (if there) and the default. */
  private async roots(): Promise<string[]> {
    const folder = await this.folderState();
    return folder.isDefault || folder.missing
      ? [this.options.root]
      : [folder.root, this.options.root];
  }

  /** Where recordings are written, for the dialog. */
  private async folderView(changed: boolean): Promise<RecordingFolderView> {
    const folder = await this.folderState();
    const free = folder.missing
      ? null
      : await (this.options.freeBytes ?? freeSpace)(folder.root).catch(
          () => null,
        );
    const view: RecordingFolderView = {
      path: folder.root,
      is_default: folder.isDefault,
      free_bytes: free,
      changed,
    };
    assertRecordingFolderView(view);
    return view;
  }

  /** Shows the native folder dialog and stores the folder if it is usable. */
  async chooseFolder(): Promise<RecordingFolderView> {
    if (this.busy()) throw new RecordingError(recordingIssues.busy);
    if (!this.options.pickFolder || !this.options.folder)
      throw new RecordingError(recordingIssues.folderNotWritable);
    const picked = await this.options.pickFolder();
    if (!picked) return this.folderView(false);
    const folder = resolve(picked);
    // Usable means a folder we can write to: write a probe file and remove it.
    const probe = join(folder, `.urushi-write-test-${randomUUID()}`);
    try {
      if (!(await stat(folder)).isDirectory()) throw new Error("not a folder");
      await writeFile(probe, "test", { flag: "wx", mode: 0o600 });
      await rm(probe, { force: true });
    } catch {
      await rm(probe, { force: true }).catch(() => undefined);
      throw new RecordingError(recordingIssues.folderNotWritable);
    }
    await this.options.folder.write(folder);
    return this.folderView(true);
  }

  /** Goes back to the app's own recordings folder. */
  async resetFolder(): Promise<RecordingFolderView> {
    if (this.busy()) throw new RecordingError(recordingIssues.busy);
    await this.options.folder?.write(null);
    return this.folderView(true);
  }

  /** What a start request asks for, resolved against this computer. */
  private async inspect(request: RecordingStartRequest) {
    const unavailable = this.unavailable();
    const encoders = unavailable ? noHardwareEncoders : await this.hardware();
    const available = (["h264", "hevc"] as const).filter(
      (codec) => encoders[codec] !== null,
    );
    const asked = resolveRecordingFormat(
      {
        ...(request.quality ? { quality: request.quality } : {}),
        ...(request.codec ? { codec: request.codec } : {}),
      },
      available,
    );
    // Test captures have no hardware encoder: Waiting is then recorded as a
    // lossless synthetic take (still 5 fps, screen only, in rotated files) so
    // the guest can exercise it. Never on a real computer.
    const resolved =
      this.testCapture() &&
      request.quality === "waiting" &&
      available.length === 0
        ? { format: { quality: "lossless" as const }, problem: null }
        : asked;
    // Waiting is the screen only at 5 fps, whatever the dialog still holds.
    const waiting = request.quality === "waiting";
    const cameraId = waiting ? null : request.camera_id;
    const frameRate = waiting ? waitingFrameRate : (request.frame_rate ?? 30);
    // The small preset's codec for the size line: the requested one when this
    // computer has it, else the first it has; none without a hardware encoder.
    const highQualityCodec =
      request.codec && available.includes(request.codec)
        ? request.codec
        : (available[0] ?? null);
    // The lean preset prefers HEVC, then H.264 (at a higher rate).
    const leanCodec =
      request.codec && available.includes(request.codec)
        ? request.codec
        : ((["hevc", "h264"] as const).find((item) =>
            available.includes(item),
          ) ?? null);
    const whole = this.displays.get(request.display_id);
    const region = request.region;
    const windowId = request.window_id ?? null;
    const windowEntry =
      windowId === null ? null : (this.windows.get(windowId) ?? null);
    const area =
      windowEntry !== null
        ? windowEntry
        : whole &&
            region &&
            region.x + region.width <= whole.width &&
            region.y + region.height <= whole.height
          ? region
          : whole && !region
            ? whole
            : null;
    const listed =
      cameraId === undefined || cameraId === null
        ? null
        : (this.cameras.get(cameraId) ?? null);
    const camera =
      listed && resolved.format.quality === "lean"
        ? withLeanMode(listed)
        : listed;
    // A camera that reports no picture size is asked for its own default,
    // which may be large: plan for 1080p.
    const picture = camera
      ? camera.mode === undefined
        ? cameraCapture
        : (camera.mode ?? { width: 1920, height: 1080 })
      : null;
    const folder = await this.folderState();
    const facts: RecordingCheckFacts = {
      unavailable,
      busy: this.busy(),
      screen: area
        ? captureSize({
            id: "area",
            label: "area",
            x: 0,
            y: 0,
            width: area.width,
            height: area.height,
          })
        : null,
      window: windowId === null ? "none" : windowEntry ? "present" : "missing",
      frameRate,
      format: resolved.format,
      formatProblem: resolved.problem,
      highQualityCodec,
      leanCodec,
      plannedMinutes: request.planned_minutes ?? defaultPlannedMinutes,
      folder: {
        path: folder.root,
        isDefault: folder.isDefault,
        missing: folder.missing,
      },
      microphone:
        request.microphone_id === null
          ? "none"
          : this.microphones.has(request.microphone_id)
            ? "present"
            : "missing",
      computerSound:
        request.desktop_audio !== true
          ? "off"
          : this.desktopAudio
            ? "present"
            : "missing",
      camera:
        cameraId === undefined || cameraId === null
          ? { state: "none" }
          : picture
            ? { state: "present", width: picture.width, height: picture.height }
            : { state: "missing" },
      freeBytes: folder.missing
        ? null
        : await (this.options.freeBytes ?? freeSpace)(folder.root).catch(
            () => null,
          ),
    };
    return { facts, resolved, encoders, windowEntry, folder };
  }

  /**
   * The recording check: answers, before Record is pressed, whether the
   * chosen screen, microphone, computer sound and camera are still there,
   * which format the take will be stored in, what a minute of it costs on
   * disk and how many minutes the recordings drive can hold. Block means
   * Record should not be offered.
   */
  async check(request: RecordingStartRequest): Promise<RecordingCheckView> {
    const view = checkRecording((await this.inspect(request)).facts);
    assertRecordingCheckView(view);
    return view;
  }

  /**
   * Everything a capture needs, resolved from a request: the same refusals
   * for a take and for the dialog's test take (no capture, a take that cannot
   * fit, a missing folder, window or device).
   */
  private async prepare(request: RecordingStartRequest) {
    const message = this.unavailable();
    if (message) throw new RecordingError(message);
    // The same check the dialog shows: a take that cannot fit, a format this
    // computer cannot encode, a missing folder or window refuse to start (the
    // device problems below are refused as before).
    const inspected = await this.inspect(request);
    const refusal = checkRecording(inspected.facts).problems.find(
      (problem) =>
        problem.severity === "block" &&
        ["disk", "format", "folder", "window"].includes(problem.source),
    );
    if (refusal) throw new RecordingError(refusal.message);
    const root = inspected.folder.root;
    const whole = this.displays.get(request.display_id);
    const region = request.region;
    if (
      whole &&
      region &&
      (this.platform() === "darwin" ||
        region.x + region.width > whole.width ||
        region.y + region.height > whole.height)
    )
      throw new RecordingError(recordingIssues.device);
    // A region is a smaller display target inside the chosen display.
    let display: DisplayTarget | undefined =
      whole && region
        ? {
            ...whole,
            x: whole.x + region.x,
            y: whole.y + region.y,
            width: region.width,
            height: region.height,
          }
        : whole;
    const microphone =
      request.microphone_id === null
        ? null
        : this.microphones.get(request.microphone_id);
    const platform = this.platform()!;
    const listedCamera =
      request.quality === "waiting" ||
      request.camera_id === undefined ||
      request.camera_id === null
        ? null
        : this.cameras.get(request.camera_id);
    const camera =
      listedCamera && inspected.resolved.format.quality === "lean"
        ? withLeanMode(listedCamera)
        : listedCamera;
    // A window is recorded through gdigrab; the window must still be open.
    let grab: ScreenGrab | undefined;
    if (inspected.windowEntry) {
      const current = (await this.windowList(true)).find(
        (window) => window.hwnd === inspected.windowEntry!.hwnd,
      );
      if (!current) throw new RecordingError(recordingIssues.windowGone);
      grab = { method: "window", hwnd: current.hwnd, title: current.title };
      display = {
        id: "window",
        label: "Window",
        x: 0,
        y: 0,
        width: current.width,
        height: current.height,
      };
    } else if (platform === "win32" && whole && display) {
      grab = await this.chooseGrab(request, whole, display);
    }
    if (!display || microphone === undefined || camera === undefined)
      throw new RecordingError(recordingIssues.device);
    const format: CaptureFormat | undefined =
      inspected.resolved.format.quality !== "lossless"
        ? {
            quality: "high_quality",
            encoder: inspected.encoders[inspected.resolved.format.codec]!,
            ...(inspected.resolved.format.quality === "lean"
              ? { rate: "lean" as const }
              : inspected.resolved.format.quality === "waiting"
                ? { rate: "waiting" as const }
                : {}),
          }
        : undefined;
    return {
      root,
      platform,
      display,
      microphone,
      camera,
      grab,
      format,
      estimate: estimateForFacts(inspected.facts),
    };
  }

  private captureSession(
    directory: string,
    prepared: Awaited<ReturnType<DesktopRecorder["prepare"]>>,
    request: RecordingStartRequest,
  ): CaptureSession {
    const { platform, display, microphone, camera, grab, format } = prepared;
    return new CaptureSession({
      ffmpeg: this.ffmpeg,
      ffprobe: this.ffprobe,
      directory,
      ...(this.options.supervisor
        ? { supervisor: this.options.supervisor }
        : {}),
      ...(this.options.loopback ? { loopback: this.options.loopback } : {}),
      request: {
        platform,
        ...(platform === "linux" && this.options.env.DISPLAY
          ? { x11Display: this.options.env.DISPLAY }
          : {}),
        display,
        microphone,
        // Asked for but not available here: record without it.
        ...(request.desktop_audio === true && this.desktopAudio
          ? { desktopAudio: this.desktopAudio }
          : {}),
        ...(camera ? { camera } : {}),
        frameRate:
          request.quality === "waiting"
            ? waitingFrameRate
            : (request.frame_rate ?? 30),
        ...(format ? { format } : {}),
        ...(grab ? { grab } : {}),
        // An unattended Waiting take is written as closed five-minute files.
        ...(request.quality === "waiting"
          ? { rotateSeconds: waitingSegmentSeconds }
          : {}),
      },
    });
  }

  async start(request: RecordingStartRequest): Promise<RecordingView> {
    if (this.busy()) throw new RecordingError(recordingIssues.busy);
    // The camera and microphone can be open only once: the dialog's picture
    // and level meters let them go. A finished test take is deleted.
    await Promise.all([this.stopPreview(), this.stopMeter(), this.clearTest()]);
    const prepared = await this.prepare(request);
    await this.discard();
    let planShot: { projectId: string; shotId: string } | null = null;
    if (request.plan_shot_id !== undefined) {
      const shotId = request.plan_shot_id;
      try {
        planShot = {
          projectId: await this.options.planShots!.resolve(shotId),
          shotId,
        };
      } catch {
        this.view = {
          ...idle,
          status: "failed",
          message: recordingIssues.planShot,
        };
        throw new RecordingError(recordingIssues.planShot);
      }
    }
    const directory = join(prepared.root, randomUUID());
    await mkdir(directory, { recursive: true, mode: 0o700 });
    this.directory = directory;
    // The shot is kept beside the take so a recovered take can still be linked.
    if (planShot) {
      try {
        await writeFile(
          join(directory, planShotName),
          JSON.stringify({
            schema_version: "1.0",
            project_id: planShot.projectId,
            shot_id: planShot.shotId,
          }),
          { mode: 0o600 },
        );
      } catch {
        await this.discard();
        this.view = {
          ...idle,
          status: "failed",
          message: recordingIssues.start,
        };
        throw new RecordingError(recordingIssues.start);
      }
    }
    this.planShot = planShot;
    const session = this.captureSession(directory, prepared, request);
    this.session = session;
    this.view = { ...idle, status: "starting" };
    try {
      await session.record();
    } catch (error) {
      await this.discard();
      const message = this.startMessage(error);
      // A device that vanished or failed may have changed the listing.
      this.inputCache = null;
      this.view = { ...idle, status: "failed", message };
      throw new RecordingError(message);
    }
    this.wantRecording = true;
    await this.startPointer(directory, session, prepared);
    this.view = { ...idle, status: "recording" };
    this.diskStopped = false;
    this.startDiskWatch(directory, prepared.estimate);
    return this.get();
  }

  /**
   * Starts the pointer track of a screen take (docs/36). Best effort: a
   * track that cannot be written costs only the track. A window is not
   * tracked (its position on the screen moves).
   */
  private async startPointer(
    directory: string,
    session: CaptureSession,
    prepared: Awaited<ReturnType<DesktopRecorder["prepare"]>>,
  ): Promise<void> {
    const cursor = this.options.cursorPoint;
    if (!cursor || prepared.grab?.method === "window") return;
    const { x, y, width, height } = prepared.display;
    const recorder = new PointerRecorder();
    try {
      await recorder.start({
        path: join(directory, pointerTrackName),
        area: { x, y, width, height },
        cursor,
        mediaTimeUs: () => session.mediaTimeUs(),
      });
      this.pointer = recorder;
    } catch {
      await recorder.stop().catch(() => undefined);
    }
  }

  /** Stops and closes the pointer track; the file stays in the take folder. */
  private async stopPointer(): Promise<void> {
    const recorder = this.pointer;
    this.pointer = null;
    await recorder?.stop().catch(() => undefined);
  }

  /**
   * How the Windows screen is read. Desktop Duplication (`ddagrab`) is used
   * when asked for or left to "auto" and the display is certainly one of its
   * outputs (see `dxgiOutputFor`); anything uncertain, or an explicit
   * gdigrab, reads the desktop through GDI. A start that fails with
   * ddagrab is retried once with gdigrab by the session.
   */
  private async chooseGrab(
    request: RecordingStartRequest,
    whole: DisplayTarget,
    display: DisplayTarget,
  ): Promise<ScreenGrab> {
    if (request.capture_method === "gdigrab") return { method: "gdigrab" };
    const listing = await this.dxgi();
    const index = listing ? dxgiOutputFor(whole, listing) : null;
    if (index === null) return { method: "gdigrab" };
    return {
      method: "ddagrab",
      outputIndex: index,
      offsetX: display.x - whole.x,
      offsetY: display.y - whole.y,
      full: request.region === undefined,
    };
  }

  /** The plain message for a capture that would not start. */
  private startMessage(error: unknown): string {
    if (error instanceof CaptureStartError) {
      if (error.failure === "microphone") return recordingIssues.microphone;
      if (error.failure === "camera") return recordingIssues.camera;
      if (error.failure === "desktopAudio") return recordingIssues.desktopAudio;
    }
    return recordingIssues.start;
  }

  /**
   * Drops a marker at the take's current media time (the hotkey and the
   * dialog button). Recording or paused only; a take holds at most 200.
   * The note is optional text of at most 200 characters.
   */
  async mark(note: string | null = null): Promise<RecordingView> {
    const cleaned = cleanMarkerNote(note);
    if (this.session && ["recording", "paused"].includes(this.get().status))
      this.session.mark(cleaned);
    return this.get();
  }

  // --- The dialog's test take ---------------------------------------------

  /** The shown test take's playback copy, for the app's media route. */
  testPlayback(id: string): { path: string; mime: string } | null {
    return this.testKept?.id === id ? this.testKept.playback : null;
  }

  /**
   * Records a short take with exactly the dialog's settings, measures it and
   * makes a playback copy. The take is never imported: its folder is deleted
   * when a new test starts, a real take starts, `clearTest` is called or the
   * app quits. It is refused the way a real take is (no room, a missing
   * device) and nothing else can record or meter while it runs.
   */
  async testTake(request: RecordingStartRequest): Promise<RecordingTestView> {
    if (this.busy()) throw new RecordingError(recordingIssues.busy);
    const run: NonNullable<DesktopRecorder["testRun"]> = {
      cancelled: false,
      wake: null,
      session: null,
      done: Promise.resolve({} as RecordingTestView),
    };
    this.testRun = run;
    run.done = this.runTest(run, request).finally(() => {
      if (this.testRun === run) this.testRun = null;
    });
    return run.done;
  }

  private async runTest(
    run: NonNullable<DesktopRecorder["testRun"]>,
    request: RecordingStartRequest,
  ): Promise<RecordingTestView> {
    const cancelled: RecordingTestView = {
      status: "cancelled",
      take_id: null,
      message: "",
      microphone_peak_db: null,
      computer_sound_peak_db: null,
    };
    await this.deleteKept();
    // The camera and microphone can be open only once.
    await Promise.all([this.stopPreview(), this.stopMeter()]);
    const prepared = await this.prepare(request);
    if (run.cancelled) return cancelled;
    await this.sweepTestTakes();
    const id = randomUUID();
    const directory = join(prepared.root, `test-take-${id}`);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    let kept = false;
    try {
      const session = this.captureSession(directory, prepared, request);
      run.session = session;
      try {
        await session.record();
      } catch (error) {
        await session.cancel().catch(() => undefined);
        // A device that vanished or failed may have changed the listing.
        this.inputCache = null;
        throw new RecordingError(this.startMessage(error));
      }
      if (!run.cancelled)
        await new Promise<void>((resolve) => {
          const timer = setTimeout(
            resolve,
            this.options.testTakeMs ?? recordingTestSeconds * 1000,
          );
          run.wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      run.wake = null;
      if (run.cancelled) {
        await session.cancel().catch(() => undefined);
        return cancelled;
      }
      const finished = await session.stop();
      const micAsked = prepared.microphone !== null;
      const deskAsked =
        request.desktop_audio === true && this.desktopAudio !== null;
      const peak = async (file: string): Promise<number | null> =>
        (await measureFileLevel(this.ffmpeg, file))?.peakDb ?? null;
      let micPeak: number | null = null;
      let deskPeak: number | null = null;
      if (finished.stems) {
        [micPeak, deskPeak] = await Promise.all([
          peak(finished.stems.microphone.path),
          peak(finished.stems.computerSound.path),
        ]);
      } else if (micAsked || deskAsked) {
        // One source, or both mixed when the separate files failed.
        const mixed = await peak(finished.path);
        micPeak = micAsked ? mixed : null;
        deskPeak = deskAsked ? mixed : null;
      }
      const sound = (asked: boolean, value: number | null): TestSound =>
        asked ? { asked: true, peakDb: value } : { asked: false };
      const picture = finished.frames > 0;
      let message = describeRecordingTest({
        picture,
        microphone: sound(micAsked, micPeak),
        computerSound: sound(deskAsked, deskPeak),
        camera: {
          asked: prepared.camera !== null,
          recorded: finished.cameraPath !== null,
        },
      });
      const playback = picture
        ? await this.testPlaybackCopy(
            finished.path,
            directory,
            finished.cameraPath,
          )
        : null;
      if (picture && !playback)
        message = `${message} ${recordingTestMessages.notPlayable}`;
      if (run.cancelled) return cancelled;
      const round = (value: number | null, asked: boolean) =>
        asked && value !== null && value > testSilentDb
          ? Math.round(value * 100) / 100
          : null;
      const view: RecordingTestView = {
        status: "finished",
        take_id: playback ? id : null,
        message,
        microphone_peak_db: round(micPeak, micAsked),
        computer_sound_peak_db: round(deskPeak, deskAsked),
      };
      assertRecordingTestView(view);
      this.testKept = { id, directory, playback };
      kept = true;
      return view;
    } catch (error) {
      if (error instanceof RecordingError) throw error;
      throw new RecordingError(recordingTestMessages.failed);
    } finally {
      run.session = null;
      if (!kept)
        await rm(directory, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 100,
        }).catch(() => undefined);
    }
  }

  /**
   * What the dialog's player is given: the take itself when Chromium can play
   * it, otherwise a short H.264 or VP9 copy made beside it. The copy is only
   * for looking at the test; it is deleted with the take and never used for
   * anything else.
   */
  private async testPlaybackCopy(
    take: string,
    directory: string,
    cameraPath: string | null = null,
  ): Promise<{ path: string; mime: string } | null> {
    const streams = await probeTake(this.ffprobe, take);
    if (!streams?.hasVideo) return null;
    // The camera is its own file, cut to the screen's frames. The test shows
    // it the way a take opens: in the corner over the screen.
    if (cameraPath) {
      const composed = join(directory, "with-camera.mkv");
      try {
        await new Promise<void>((resolve, reject) =>
          execFile(
            this.ffmpeg,
            [
              "-hide_banner",
              "-nostdin",
              "-loglevel",
              "error",
              "-i",
              take,
              "-i",
              cameraPath,
              "-filter_complex",
              "[0:v]scale='min(1280,iw)':-2,format=yuv420p[screen];[1:v][screen]scale2ref=w=oh*mdar:h=ih/4[camera][base];[base][camera]overlay=W-w-24:24:eof_action=pass,format=yuv420p[v]",
              "-map",
              "[v]",
              ...(streams.hasAudio
                ? ["-map", "0:a:0", "-c:a", "pcm_s16le"]
                : []),
              "-c:v",
              "ffv1",
              "-f",
              "matroska",
              composed,
            ],
            { windowsHide: true, timeout: 60_000 },
            (error) => (error ? reject(error) : resolve()),
          ),
        );
        take = composed;
      } catch {
        // The screen alone is still worth showing.
      }
    }
    if (!cameraPath && !needsPlaybackProxy(streams.probe))
      return { path: take, mime: "video/x-matroska" };
    try {
      // The picture of a take with no camera over it is copied when it is
      // plain H.264; otherwise it is decoded and re-encoded small.
      const copyVideo = !cameraPath && canCopyVideo(streams.probe);
      const encoder = copyVideo ? "h264" : await proxyEncoder(this.ffmpeg);
      const output = join(
        directory,
        `preview.${proxyExtension({ encoder, copyVideo })}`,
      );
      await createPlaybackProxy({
        ffmpeg: this.ffmpeg,
        input: take,
        output,
        encoder,
        copyVideo,
        hasAudio: streams.hasAudio,
        durationUs: streams.durationUs,
      });
      return { path: output, mime: proxyMimeFor({ encoder, copyVideo }) };
    } catch {
      return null;
    }
  }

  /**
   * Stops a running test take and deletes the files of the one shown (the
   * dialog closing, Cancel while it runs, a new test, a real take).
   */
  async clearTest(): Promise<void> {
    const run = this.testRun;
    if (run) {
      run.cancelled = true;
      run.wake?.();
      await run.done.catch(() => undefined);
    }
    await this.deleteKept();
  }

  private async deleteKept(): Promise<void> {
    const kept = this.testKept;
    this.testKept = null;
    if (kept)
      await rm(kept.directory, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      }).catch(() => undefined);
  }

  /** Removes test take folders an earlier run (a crash) left behind. */
  private async sweepTestTakes(): Promise<void> {
    for (const root of await this.roots())
      for (const name of await readdir(root).catch(() => [] as string[]))
        if (
          /^test-take-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
            name,
          ) &&
          join(root, name) !== this.testKept?.directory
        )
          await rm(join(root, name), {
            recursive: true,
            force: true,
            maxRetries: 5,
            retryDelay: 100,
          }).catch(() => undefined);
  }

  async pause(): Promise<RecordingView> {
    if (this.session && this.view.status === "recording") {
      this.wantRecording = false;
      this.disk?.watch.pause();
      await this.session.pause();
      this.view = { ...this.get(), status: "paused" };
    }
    return this.get();
  }

  async resume(): Promise<RecordingView> {
    if (this.session && this.view.status === "paused") {
      try {
        await this.session.record();
      } catch (error) {
        const message = this.startMessage(error);
        this.view = { ...this.get(), message };
        throw new RecordingError(message);
      }
      this.wantRecording = true;
      this.disk?.watch.pause();
      this.view = { ...this.get(), status: "recording", message: null };
    }
    return this.get();
  }

  /**
   * Stops and saves the take. A second Stop while one is finishing (the
   * person's, and the app's own when the drive ran full) waits for the same.
   */
  stop(): Promise<RecordingView> {
    if (this.finishing) return this.finishing;
    const finishing = this.finishTake().finally(() => {
      if (this.finishing === finishing) this.finishing = null;
    });
    this.finishing = finishing;
    return finishing;
  }

  private async finishTake(): Promise<RecordingView> {
    const session = this.session;
    if (!session || !["recording", "paused"].includes(this.view.status))
      return this.get();
    this.stopDiskWatch();
    this.wantRecording = false;
    const last = this.get();
    this.view = { ...last, status: "finishing" };
    let media: MediaSummary;
    let extrasKept = true;
    try {
      if (session.state().frames === 0 && last.status === "paused") {
        await session.cancel();
        throw new RecordingError(recordingIssues.empty);
      }
      await this.stopPointer();
      const finished = await session.stop();
      const pointer = await summarizePointerFile(
        join(this.directory!, pointerTrackName),
      );
      // The file name becomes the source and project name.
      const named = join(this.directory!, `${takeName(new Date())}.mkv`);
      await renameWithRetry(finished.path, named);
      const cameraNamed = finished.cameraPath
        ? join(this.directory!, `${takeName(new Date())} camera.mkv`)
        : null;
      if (finished.cameraPath && cameraNamed)
        await renameWithRetry(finished.cameraPath, cameraNamed);
      // The working segments are deleted while the take is imported (never
      // the named recordings or the separate sound files), and the screen
      // take is moved in (already hashed) rather than copied and re-read.
      const [imported] = await Promise.all([
        this.options.importFile(named, { sha256: finished.sha256 }),
        this.removeWorking(this.directory!, [
          named,
          ...(cameraNamed ? [cameraNamed] : []),
          ...(pointer ? [pointer.path] : []),
          ...(finished.stems
            ? [
                finished.stems.microphone.path,
                finished.stems.computerSound.path,
              ]
            : []),
        ]),
      ]);
      media = imported;
      // A camera take: its own recording, linked to the screen's.
      if (cameraNamed) {
        const cameraMedia = await this.options.importFile(cameraNamed);
        await this.options.onCamera?.(media.id, cameraMedia.id);
      }
      extrasKept = await this.keepExtras(media.id, finished, pointer);
    } catch (error) {
      // The take folder is kept only while the session can still use it.
      this.planShot = null;
      await this.discard();
      this.view = {
        ...idle,
        status: "failed",
        message:
          error instanceof RecordingError
            ? error.message
            : recordingIssues.finish,
      };
      return this.get();
    }
    // The take is the person's: a plan that cannot take the link is reported,
    // never allowed to fail or lose the recording.
    const planShot = this.planShot;
    this.planShot = null;
    const planLinked = await this.linkPlanShot(planShot, media.id);
    // The library holds its own verified copy. The working media is removed;
    // session.json stays as the take's sync and dropped-frame evidence.
    const directory = this.directory!;
    this.directory = null;
    await this.discard();
    for (const name of await readdir(directory).catch(() => []))
      if (name !== "session.json")
        await rm(join(directory, name), { force: true }).catch(() => undefined);
    this.view = {
      status: "finished",
      elapsedUs: media.durationUs,
      missedFrames: last.missedFrames,
      media,
      message: this.diskStopped
        ? recordingIssues.diskFull
        : extrasKept
          ? planLinked
            ? null
            : recordingIssues.planLink
          : recordingIssues.extras,
      markers: last.markers ?? 0,
    };
    return this.get();
  }

  /**
   * Watches the recordings drive while the take records: every few seconds
   * the free space and the take's own size are read, and the minutes left are
   * worked out from the growth of the last minute (the size model until a
   * minute has passed). Under 15 minutes the bar says so; under 3 minutes, or
   * with less room than Stop needs, the take is finished through the normal
   * Stop so the capture never meets a full disk.
   */
  private startDiskWatch(
    directory: string,
    estimate: ReturnType<typeof estimateForFacts>,
  ): void {
    this.stopDiskWatch();
    const total = Math.max(1, estimate.total);
    const disk = {
      watch: new DiskWatch({
        bytesPerMinute: total,
        finishingFactor: Math.max(1, estimate.peak / total),
      }),
      timer: setInterval(
        () => void this.watchDisk(directory),
        this.options.diskWatchMs ?? diskWatchIntervalMs,
      ),
      ticking: false,
    };
    disk.timer.unref?.();
    this.disk = disk;
  }

  private stopDiskWatch(): void {
    if (this.disk) clearInterval(this.disk.timer);
    this.disk = null;
  }

  /** One look at the drive; public so tests can drive it without a timer. */
  async watchDisk(directory: string | null = this.directory): Promise<void> {
    const disk = this.disk;
    if (!disk || disk.ticking || !directory || directory !== this.directory)
      return;
    disk.ticking = true;
    try {
      const [free, taken] = await Promise.all([
        (this.options.freeBytes ?? freeSpace)(directory).catch(() => null),
        folderBytes(directory),
      ]);
      // The take may have ended, or paused, while the drive was read.
      if (
        this.disk !== disk ||
        !["recording", "paused"].includes(this.view.status)
      )
        return;
      // An unreadable drive is no news; the next look tries again.
      if (free === null) return;
      // A pause grows nothing: the rate is measured afresh after it.
      if (this.view.status === "paused") disk.watch.pause();
      const verdict = disk.watch.add({
        atMs: (this.options.diskNow ?? Date.now)(),
        freeBytes: free,
        takeBytes: taken,
      });
      if (verdict.action === "stop") {
        this.diskStopped = true;
        await this.stop();
        return;
      }
      const warning =
        verdict.action === "warn" ? diskNearlyFullWords(verdict.minutes) : null;
      const current = this.view.message;
      if (
        warning !== null ||
        (current !== null && diskNearlyFullPattern.test(current))
      )
        this.view = { ...this.view, message: warning };
    } finally {
      disk.ticking = false;
    }
  }

  /** Links a finished take to its shot; false when that could not be done. */
  private async linkPlanShot(
    planShot: { projectId: string; shotId: string } | null,
    mediaId: string,
  ): Promise<boolean> {
    if (!planShot) return true;
    try {
      await this.options.planShots!.link(
        planShot.projectId,
        planShot.shotId,
        mediaId,
      );
      return true;
    } catch {
      return false;
    }
  }

  /** The shot an interrupted take was for, from the record kept beside it. */
  private async readPlanShot(
    directory: string,
  ): Promise<{ projectId: string; shotId: string } | null> {
    try {
      const value = JSON.parse(
        await readFile(join(directory, planShotName), "utf8"),
      ) as Record<string, unknown>;
      return value.schema_version === "1.0" &&
        typeof value.project_id === "string" &&
        typeof value.shot_id === "string" &&
        /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u.test(value.shot_id)
        ? { projectId: value.project_id, shotId: value.shot_id }
        : null;
    } catch {
      return null;
    }
  }

  /**
   * Hands a finished take's markers and separate sounds to the project side.
   * False when something was lost: the sounds could not be finished, or the
   * receiver failed.
   */
  private async keepExtras(
    mediaId: string,
    finished: FinishedRecording,
    pointer: PointerFileSummary | null = null,
  ): Promise<boolean> {
    try {
      await this.options.onCapture?.(mediaId, {
        markers: finished.markers,
        stems: finished.stems,
        durationUs: finished.durationUs,
        startedAt: finished.startedAt,
        endedAt: finished.endedAt,
        pointer,
      });
    } catch {
      return false;
    }
    return !finished.stemsFailed;
  }

  /** Deletes a take's working media (not its record or `keep`). */
  private async removeWorking(
    directory: string,
    keep: string[],
  ): Promise<void> {
    await Promise.all(
      (await readdir(directory).catch(() => [] as string[]))
        .filter(
          (name) =>
            name !== "session.json" && !keep.includes(join(directory, name)),
        )
        .map((name) =>
          rm(join(directory, name), { force: true }).catch(() => undefined),
        ),
    );
  }

  /**
   * Take folders a crash left without a finished recording, newest first,
   * from the chosen recordings folder and the default one.
   */
  private async findInterrupted(): Promise<
    { id: string; createdAt: string; directory: string }[]
  > {
    const takes: { id: string; createdAt: string; directory: string }[] = [];
    for (const root of await this.roots()) {
      for (const name of await readdir(root).catch(() => [] as string[])) {
        const directory = join(root, name);
        if (
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
            name,
          ) ||
          directory === this.directory ||
          takes.some((take) => take.id === name)
        )
          continue;
        const files = await readdir(directory).catch(() => [] as string[]);
        if (
          files.includes("session.json") ||
          !files.includes(takeRecordName) ||
          !files.some((file) => /^segment-\d{3}\.mkv$/u.test(file))
        )
          continue;
        const record = await readFile(join(directory, takeRecordName), "utf8")
          .then((text) => JSON.parse(text) as { created_at?: unknown })
          .catch(() => null);
        const createdAt =
          typeof record?.created_at === "string" &&
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u.test(
            record.created_at,
          )
            ? record.created_at
            : null;
        if (createdAt) takes.push({ id: name, createdAt, directory });
      }
    }
    return takes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async interrupted(): Promise<InterruptedTakes> {
    const value = {
      takes: (await this.findInterrupted())
        .slice(0, 32)
        .map(({ id, createdAt }) => ({ id, createdAt })),
    };
    assertInterruptedTakes(value);
    return value;
  }

  /** Aligns, joins and imports an interrupted take, like Stop would. */
  async recover(takeId: string): Promise<RecordingView> {
    if (this.busy()) throw new RecordingError(recordingIssues.busy);
    const take = (await this.findInterrupted()).find(
      (item) => item.id === takeId,
    );
    if (!take) throw new RecordingError(recordingIssues.recover);
    const directory = take.directory;
    const planShot = await this.readPlanShot(directory);
    let media: MediaSummary;
    let extrasKept = true;
    let markerCount = 0;
    try {
      const session = await CaptureSession.recover({
        ffmpeg: this.ffmpeg,
        ffprobe: this.ffprobe,
        directory,
      });
      const finished = await session.stop();
      const named = join(
        directory,
        `${takeName(new Date(take.createdAt))}.mkv`,
      );
      await renameWithRetry(finished.path, named);
      // The segments stay until the import has worked, for another try.
      media = await this.options.importFile(named, {
        sha256: finished.sha256,
      });
      markerCount = finished.markers.length;
      extrasKept = await this.keepExtras(
        media.id,
        finished,
        await summarizePointerFile(join(directory, pointerTrackName)),
      );
    } catch {
      // The segments stay so the user can try again or discard them.
      throw new RecordingError(recordingIssues.recover);
    }
    const planLinked = await this.linkPlanShot(planShot, media.id);
    for (const name of await readdir(directory).catch(() => []))
      if (name !== "session.json")
        await rm(join(directory, name), { force: true }).catch(() => undefined);
    this.view = {
      status: "finished",
      elapsedUs: media.durationUs,
      missedFrames: 0,
      media,
      message: extrasKept
        ? planLinked
          ? null
          : recordingIssues.planLink
        : recordingIssues.extras,
      markers: markerCount,
    };
    return this.get();
  }

  /** Deletes an interrupted take's folder. */
  async discardInterrupted(takeId: string): Promise<InterruptedTakes> {
    const take = (await this.findInterrupted()).find(
      (item) => item.id === takeId,
    );
    // The folder is one a listing found: a UUID-named folder with a take
    // record directly inside one of the recordings folders.
    if (take)
      await rm(take.directory, {
        recursive: true,
        force: true,
      });
    return this.interrupted();
  }

  /** Discards an unfinished take, or clears a finished or failed result. */
  async cancel(): Promise<RecordingView> {
    if (this.session && this.busy()) await this.session.cancel();
    await this.discard();
    this.view = idle;
    return this.get();
  }

  private async discard(): Promise<void> {
    this.stopDiskWatch();
    await this.stopPointer();
    this.session = null;
    this.planShot = null;
    this.wantRecording = false;
    const directory = this.directory;
    this.directory = null;
    if (directory)
      await rm(directory, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      }).catch(() => undefined);
  }
}
