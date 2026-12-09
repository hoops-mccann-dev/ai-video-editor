import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { killProcessTree } from "./process-tree.ts";
import { startLoopbackHelper } from "./loopback.ts";
import {
  audioAlignmentFilter,
  audioSources,
  cameraQp,
  captureSampleRate,
  colorArguments,
  encoderCodec,
  fallbackGrab,
  hardwareEncoderArguments,
  parseInputStarts,
  parseProgress,
  segmentArguments,
  type CaptureCounters,
  type CaptureFormat,
  type HardwareEncoder,
  type ScreenGrab,
  type SegmentRequest,
} from "./capture.ts";

/**
 * One recording take. Each Record/Resume runs one capture segment; Pause and
 * Stop end it gracefully. Stop aligns every segment's microphone to its first
 * video frame with exact samples, joins segments without re-encoding, and
 * writes a session record with offsets, pauses and frame counters.
 */
export type SessionStatus =
  "recording" | "paused" | "finishing" | "finished" | "failed" | "cancelled";

export interface SegmentRecord {
  file: string;
  frames: number;
  duplicated: number;
  dropped: number;
  videoStartSeconds: number | null;
  audioStartSeconds: number | null;
  audioOffsetSamples: number;
  /** The segment's camera file, when a camera was recorded. */
  cameraFile?: string;
  cameraStartSeconds?: number | null;
  /** Ended without Pause/Stop (device loss or encoder failure). */
  interrupted: boolean;
}

export interface SessionState {
  status: SessionStatus;
  elapsedUs: number;
  frames: number;
  duplicated: number;
  dropped: number;
  interrupted: boolean;
}

export interface FinishedRecording {
  path: string;
  /**
   * The camera recording, lossless, with the same frames as the screen
   * recording (so its sync offset is exactly zero); null without a camera.
   */
  cameraPath: string | null;
  frames: number;
  durationUs: number;
  record: string;
  /** SHA-256 of `path`, computed once so the library need not read it again. */
  sha256: string;
}

/** Why a capture did not start; main maps it to a plain, actionable message. */
export type CaptureStartFailure =
  "microphone" | "desktopAudio" | "screen" | "timeout";

export class CaptureStartError extends Error {
  readonly failure: CaptureStartFailure;
  constructor(failure: CaptureStartFailure) {
    super("The capture could not be started.");
    this.failure = failure;
  }
}

export interface SessionOptions {
  ffmpeg: string;
  ffprobe: string;
  directory: string;
  request: Omit<SegmentRequest, "outputPath">;
  onUpdate?: () => void;
  /**
   * The program that records the computer's own sound (`urushi-engine
   * loopback`): started before each segment, it prints `PORT <n>` and streams
   * raw audio to FFmpeg over that local port.
   */
  loopback?: { executable: string; args: string[] };
  /**
   * Runs each capture through `capture-supervisor` so FFmpeg stops when the
   * app goes away. `executable` runs `script` as Node.
   */
  supervisor?: {
    executable: string;
    script: string;
    env?: NodeJS.ProcessEnv;
  };
}

interface Running {
  child: ChildProcess;
  record: SegmentRecord;
  stderr: string;
  stopping: boolean;
  done: Promise<void>;
  counters: CaptureCounters;
  /** FFmpeg's final "progress=end" arrived, so `counters.frames` is exact. */
  ended: boolean;
  /** Called once when the first frame has been captured. */
  onFrame?: () => void;
}

const lockedCodes = new Set(["EBUSY", "EPERM", "EACCES"]);

/**
 * Renames a file, waiting out the short lock Windows (antivirus, search
 * indexing) keeps on a file that was just written.
 */
export async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 8 || !code || !lockedCodes.has(code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 75 * (attempt + 1)));
    }
  }
}

/** SHA-256 of a file, read in large blocks (the 64 KiB default is slow). */
export async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path, {
    highWaterMark: 8 * 1024 * 1024,
  }))
    hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** Runs `tasks` with at most `limit` at once, keeping result order. */
async function pooled<T>(
  tasks: (() => Promise<T>)[],
  limit: number,
): Promise<T[]> {
  const results: T[] = new Array<T>(tasks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, async () => {
      while (next < tasks.length) {
        const index = next++;
        results[index] = await tasks[index]!();
      }
    }),
  );
  return results;
}

/** Which input an early FFmpeg exit blames, from its own error text. */
function startFailure(
  stderr: string,
  hasMicrophone: boolean,
): CaptureStartFailure {
  // FFmpeg could not read the computer sound from the loopback helper.
  if (/tcp:\/\/127\.0\.0\.1/u.test(stderr)) return "desktopAudio";
  return hasMicrophone &&
    /dshow|audio=|pulse|alsa|avfoundation|Could not run graph|Error opening input/iu.test(
      stderr,
    ) &&
    !/gdigrab|ddagrab|Desktop Duplication|DXGI|x11grab|screen capture/iu.test(
      stderr,
    )
    ? "microphone"
    : "screen";
}

function run(executable: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.resume();
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0
        ? resolve(Buffer.concat(out).toString())
        : reject(new Error("Recording could not be finished.")),
    );
  });
}

/**
 * Progress record kept beside the segments while a take is running, so a
 * take cut short by a crash can still be aligned and joined later.
 */
export interface TakeRecord {
  schema_version: "1.0";
  session_id: string;
  created_at: string;
  platform: SegmentRequest["platform"];
  display: string;
  microphone: string | null;
  camera?: string | null;
  /** How the take is stored; a take record without it is lossless. */
  quality?: "lossless" | "high_quality";
  /** The hardware encoder of a high-quality take. */
  encoder?: string;
  /** How the screen was grabbed (Windows): gdigrab, ddagrab or window. */
  capture_method?: string;
  frame_rate: 30 | 60;
  segments: SegmentRecord[];
  pauses: { afterFrames: number }[];
}

export const takeRecordName = "take.json";

export class CaptureSession {
  readonly id: string = randomUUID();
  private readonly options: SessionOptions;
  private readonly segments: SegmentRecord[] = [];
  private current: Running | null = null;
  private status: SessionStatus = "paused";
  private readonly pauses: { afterFrames: number }[] = [];
  private readonly frameRate: number;
  /** The screen grab in use; a failed start may change it once. */
  private grab: ScreenGrab | undefined;
  private readonly createdAt = new Date().toISOString();
  private saving: Promise<void> = Promise.resolve();
  /** Frame counts FFmpeg reported at a clean stop; no re-count needed. */
  private readonly exactFrames = new Map<string, number>();

  constructor(options: SessionOptions) {
    this.options = options;
    this.frameRate = options.request.frameRate;
    this.grab = options.request.grab;
  }

  private get format(): CaptureFormat | undefined {
    return this.options.request.format;
  }

  /**
   * A session for a take left behind by a crash, ready for `stop()`: its
   * segments come from the take record; one still open is interrupted.
   */
  static async recover(options: {
    ffmpeg: string;
    ffprobe: string;
    directory: string;
  }): Promise<CaptureSession> {
    const record = JSON.parse(
      await readFile(join(options.directory, takeRecordName), "utf8"),
    ) as TakeRecord;
    if (
      record?.schema_version !== "1.0" ||
      !Array.isArray(record.segments) ||
      !Array.isArray(record.pauses) ||
      (record.frame_rate !== 30 && record.frame_rate !== 60)
    )
      throw new Error("This recording cannot be recovered.");
    const session = new CaptureSession({
      ...options,
      request: {
        platform: record.platform,
        display: {
          id: "recovered",
          label: String(record.display),
          x: 0,
          y: 0,
          width: 2,
          height: 2,
        },
        ...(record.quality === "high_quality" &&
        typeof record.encoder === "string" &&
        /^(h264|hevc)_(amf|nvenc|qsv)$/u.test(record.encoder)
          ? {
              format: {
                quality: "high_quality" as const,
                encoder: record.encoder as HardwareEncoder,
              },
            }
          : {}),
        camera:
          record.camera == null
            ? null
            : {
                id: "recovered",
                label: String(record.camera),
                format: "test_pattern",
                device: "",
              },
        // Only whether there was a microphone matters when finishing.
        microphone:
          record.microphone === null
            ? null
            : {
                id: "recovered",
                label: String(record.microphone),
                format: "test_tone",
                device: "",
              },
        frameRate: record.frame_rate,
      },
    });
    for (const segment of record.segments) {
      // Segment files are always the session's own numbered files.
      const file = join(
        options.directory,
        String(segment.file).split(/[\\/]/u).pop() ?? "",
      );
      if (!/^segment-\d{3}\.mkv$/u.test(file.split(/[\\/]/u).pop()!)) continue;
      const cameraFile =
        typeof segment.cameraFile === "string"
          ? join(
              options.directory,
              String(segment.cameraFile).split(/[\\/]/u).pop() ?? "",
            )
          : undefined;
      session.segments.push({
        ...segment,
        file,
        ...(cameraFile &&
        /^camera-\d{3}\.mkv$/u.test(cameraFile.split(/[\\/]/u).pop()!)
          ? { cameraFile }
          : {}),
      });
    }
    session.pauses.push(...record.pauses);
    return session;
  }

  /** When the audio starts: the earliest of its inputs, which follow the screen. */
  private audioStart(starts: (number | undefined)[]): number | null {
    const found = starts
      .slice(1, 1 + audioSources(this.options.request).length)
      .filter((value): value is number => value !== undefined);
    if (found.length > 0) return Math.min(...found);
    // A raw stream from the loopback helper reports no start time; with no
    // microphone to anchor it, it is taken to begin with the picture (without
    // a start time the audio would be left out of the finished file).
    const sources = audioSources(this.options.request).length;
    return sources > 0 && starts[0] !== undefined ? starts[0] : null;
  }

  /** The camera is the last input: after the screen and the audio. */
  private cameraInputIndex(): number {
    return 1 + audioSources(this.options.request).length;
  }

  /** How the take is stored and grabbed, for the take and session records. */
  private formatRecord(): {
    quality: "lossless" | "high_quality";
    encoder?: string;
    capture_method?: string;
  } {
    const format = this.format;
    return {
      quality: format?.quality === "high_quality" ? "high_quality" : "lossless",
      ...(format?.quality === "high_quality"
        ? { encoder: format.encoder }
        : {}),
      ...(this.grab ? { capture_method: this.grab.method } : {}),
    };
  }

  /** Persists the take record; writes are serialised and best effort. */
  private saveTake(): void {
    const running = this.current;
    const segments = [...this.segments];
    if (running) {
      const starts = parseInputStarts(running.stderr);
      segments.push({
        ...running.record,
        frames: running.counters.frames,
        videoStartSeconds: starts[0] ?? null,
        audioStartSeconds: this.audioStart(starts),
        ...(running.record.cameraFile
          ? { cameraStartSeconds: starts[this.cameraInputIndex()] ?? null }
          : {}),
        interrupted: true,
      });
    }
    const record: TakeRecord = {
      schema_version: "1.0",
      session_id: this.id,
      created_at: this.createdAt,
      platform: this.options.request.platform,
      display: this.options.request.display.label,
      microphone: audioSources(this.options.request)[0]?.label ?? null,
      camera: this.options.request.camera?.label ?? null,
      ...this.formatRecord(),
      frame_rate: this.options.request.frameRate,
      segments,
      pauses: [...this.pauses],
    };
    const file = join(this.options.directory, takeRecordName);
    this.saving = this.saving
      .then(async () => {
        await writeFile(`${file}.partial`, JSON.stringify(record, null, 2), {
          mode: 0o600,
        });
        await rename(`${file}.partial`, file);
      })
      .catch(() => undefined);
  }

  state(): SessionState {
    const counters = this.segments.reduce(
      (sum, segment) => ({
        frames: sum.frames + segment.frames,
        duplicated: sum.duplicated + segment.duplicated,
        dropped: sum.dropped + segment.dropped,
      }),
      { frames: 0, duplicated: 0, dropped: 0 },
    );
    if (this.current) {
      counters.frames += this.current.counters.frames;
      counters.duplicated += this.current.counters.duplicated;
      counters.dropped += this.current.counters.dropped;
    }
    return {
      status: this.status,
      elapsedUs: Math.round((counters.frames * 1_000_000) / this.frameRate),
      ...counters,
      interrupted: this.segments.some((segment) => segment.interrupted),
    };
  }

  /**
   * Starts (or resumes with) a new capture segment. A device that is briefly
   * busy makes FFmpeg exit at once; that is retried one time.
   */
  async record(): Promise<void> {
    if (this.current || !["paused"].includes(this.status))
      throw new Error("Recording is already running.");
    try {
      await this.launch();
    } catch (error) {
      if (!(error instanceof CaptureStartError)) throw error;
      // A screen that would not start through Desktop Duplication (or a
      // window by its handle) is tried once the plain way: that is no change
      // to the take's quality, only to how the picture is read.
      const fallback =
        error.failure === "screen" || error.failure === "timeout"
          ? fallbackGrab(this.grab)
          : null;
      if (error.failure === "timeout" && !fallback) throw error;
      if (fallback) this.grab = fallback;
      await new Promise((resolve) => setTimeout(resolve, 400));
      this.status = "paused";
      await this.launch();
    }
  }

  /** Starts the loopback helper and reads the local port it listens on. */
  private async startLoopback(): Promise<{
    process: ChildProcess;
    port: number;
  }> {
    const loopback = this.options.loopback;
    if (!loopback) throw new CaptureStartError("desktopAudio");
    return startLoopbackHelper(loopback).catch(() => {
      throw new CaptureStartError("desktopAudio");
    });
  }

  private async launch(): Promise<void> {
    const file = join(
      this.options.directory,
      `segment-${String(this.segments.length + 1).padStart(3, "0")}.mkv`,
    );
    const cameraFile = this.options.request.camera
      ? join(
          this.options.directory,
          `camera-${String(this.segments.length + 1).padStart(3, "0")}.mkv`,
        )
      : undefined;
    // Computer sound: the helper listens first, FFmpeg then connects to it.
    const wanted = this.options.request.desktopAudio;
    let loopback: ChildProcess | null = null;
    let request: Omit<SegmentRequest, "outputPath"> = {
      ...this.options.request,
      ...(this.grab ? { grab: this.grab } : {}),
    };
    if (wanted?.format === "loopback") {
      const started = await this.startLoopback();
      loopback = started.process;
      request = {
        ...request,
        desktopAudio: { ...wanted, device: String(started.port) },
      };
    }
    const args = segmentArguments({
      ...request,
      outputPath: file,
      ...(cameraFile ? { cameraOutputPath: cameraFile } : {}),
    });
    const supervisor = this.options.supervisor;
    const child = supervisor
      ? spawn(
          supervisor.executable,
          [supervisor.script, this.options.ffmpeg, ...args],
          {
            shell: false,
            windowsHide: true,
            stdio: ["pipe", "pipe", "pipe"],
            ...(supervisor.env ? { env: supervisor.env } : {}),
          },
        )
      : spawn(this.options.ffmpeg, args, {
          shell: false,
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
        });
    const running: Running = {
      child,
      stderr: "",
      stopping: false,
      ended: false,
      counters: { frames: 0, duplicated: 0, dropped: 0 },
      record: {
        file,
        frames: 0,
        duplicated: 0,
        dropped: 0,
        videoStartSeconds: null,
        audioStartSeconds: null,
        audioOffsetSamples: 0,
        ...(cameraFile ? { cameraFile, cameraStartSeconds: null } : {}),
        interrupted: false,
      },
      done: Promise.resolve(),
    };
    // The helper never outlives the capture it feeds.
    if (loopback) {
      const helper = loopback;
      child.once("close", () => helper.kill());
      child.once("error", () => helper.kill());
    }
    child.stdin.on("error", () => undefined);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      running.counters = parseProgress(chunk, running.counters);
      if (chunk.includes("progress=end")) running.ended = true;
      if (running.counters.frames > 0) running.onFrame?.();
      this.options.onUpdate?.();
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      if (running.stderr.length < 256 * 1024) running.stderr += chunk;
    });
    running.done = new Promise<void>((resolve) => {
      child.once("error", () => resolve());
      child.once("close", () => resolve());
    }).then(() => this.closed(running));
    this.current = running;
    this.status = "recording";
    // The capture must actually produce frames before the take counts as
    // started. The wait ends on the first frame, not on a polling tick.
    const outcome = await new Promise<"frame" | "closed" | "timeout">(
      (resolve) => {
        const timer = setTimeout(() => resolve("timeout"), 10_000);
        running.onFrame = () => {
          clearTimeout(timer);
          resolve("frame");
        };
        void running.done.then(() => {
          clearTimeout(timer);
          resolve("closed");
        });
      },
    );
    if (outcome !== "frame" || this.current !== running) {
      if (outcome === "timeout") await this.end();
      else await running.done;
      // A segment that never captured a frame is not part of the take.
      const index = this.segments.indexOf(running.record);
      if (index >= 0) this.segments.splice(index, 1);
      await rm(file, { force: true }).catch(() => undefined);
      this.status = outcome === "timeout" ? "failed" : "paused";
      throw new CaptureStartError(
        outcome === "timeout"
          ? "timeout"
          : startFailure(
              running.stderr,
              audioSources(this.options.request).length > 0,
            ),
      );
    }
    this.saveTake();
    this.options.onUpdate?.();
  }

  private closed(running: Running): void {
    const starts = parseInputStarts(running.stderr);
    running.record.frames = running.counters.frames;
    running.record.duplicated = running.counters.duplicated;
    running.record.dropped = running.counters.dropped;
    running.record.videoStartSeconds = starts[0] ?? null;
    running.record.audioStartSeconds = this.audioStart(starts);
    if (running.record.cameraFile)
      running.record.cameraStartSeconds =
        starts[this.cameraInputIndex()] ?? null;
    running.record.interrupted = !running.stopping;
    if (running.stopping && running.ended && running.counters.frames > 0)
      this.exactFrames.set(running.record.file, running.counters.frames);
    this.segments.push(running.record);
    if (this.current === running) {
      this.current = null;
      if (this.status === "recording") this.status = "paused";
    }
    this.saveTake();
    this.options.onUpdate?.();
  }

  /** Ends the running segment gracefully ("q"), killing it if it hangs. */
  private async end(): Promise<void> {
    const running = this.current;
    if (!running) return;
    running.stopping = true;
    running.child.stdin?.end("q\n");
    const timer = setTimeout(() => killProcessTree(running.child), 15_000);
    await running.done;
    clearTimeout(timer);
  }

  async pause(): Promise<void> {
    if (this.status !== "recording") return;
    await this.end();
    this.pauses.push({ afterFrames: this.state().frames });
    this.status = "paused";
  }

  async cancel(): Promise<void> {
    await this.end();
    this.status = "cancelled";
  }

  /** Whether a segment is tagged exactly as the stream-copy remux would tag it. */
  private async hasCaptureColor(
    file: string,
    probe: (executable: string, args: string[]) => Promise<string>,
  ): Promise<boolean> {
    const tags = await probe(this.options.ffprobe, [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=color_range,color_space,color_primaries,color_transfer",
      "-of",
      "default=nw=1",
      file,
    ]).catch(() => "");
    const hardware = this.format?.quality === "high_quality";
    return (
      tags.includes(hardware ? "color_range=tv" : "color_range=pc") &&
      tags.includes(hardware ? "color_space=bt709" : "color_space=gbr") &&
      tags.includes("color_primaries=bt709") &&
      tags.includes(
        hardware ? "color_transfer=bt709" : "color_transfer=iec61966-2-1",
      )
    );
  }

  /** The encoder of the aligned camera file: as captured (see `format`). */
  private cameraAlignedEncoder(): string[] {
    const format = this.format;
    if (format?.quality === "high_quality")
      return [
        ...hardwareEncoderArguments(
          format.encoder,
          cameraQp[encoderCodec(format.encoder)],
          this.frameRate,
        ),
        "-pix_fmt",
        "nv12",
      ];
    return [
      "-c:v",
      "ffv1",
      "-level",
      "3",
      "-g",
      "1",
      "-slicecrc",
      "1",
      "-pix_fmt",
      "yuv422p",
    ];
  }

  /** Stops, aligns and joins the take; returns the finished file. */
  async stop(): Promise<FinishedRecording> {
    await this.end();
    await this.saving;
    this.status = "finishing";
    this.options.onUpdate?.();
    try {
      const fn = this.frameRate;
      const microphone = audioSources(this.options.request).length > 0;
      // Frame counts: a clean stop already reported its exact count, so the
      // file need not be read again; anything else is counted by FFmpeg.
      const counts = await Promise.all(
        this.segments.map(async (segment) => {
          const known = this.exactFrames.get(segment.file);
          if (known !== undefined) return known;
          const counted = await run(this.options.ffprobe, [
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-count_packets",
            "-show_entries",
            "stream=nb_read_packets",
            "-of",
            "csv=p=0",
            segment.file,
          ]).catch(() => "0");
          return Number(counted.trim());
        }),
      );
      const usable: SegmentRecord[] = [];
      const counted: number[] = [];
      for (const [index, segment] of this.segments.entries()) {
        const frames = counts[index]!;
        if (!Number.isSafeInteger(frames) || frames <= 0) continue;
        segment.frames = frames;
        usable.push(segment);
        counted.push(index);
      }
      if (usable.length === 0) throw new Error("Nothing was recorded.");
      const fd = 1;
      // The camera, cut to the screen's own frames segment by segment: the
      // same first frame, the same number of frames, so the offset is zero.
      let cameraPath: string | null = null;
      if (this.options.request.camera) {
        const cameras: string[] = [];
        for (const segment of usable) {
          if (!segment.cameraFile) continue;
          const target = join(
            this.options.directory,
            `aligned-${segment.cameraFile.split(/[\\/]/u).pop()}`,
          );
          const shift =
            (segment.cameraStartSeconds ?? segment.videoStartSeconds ?? 0) -
            (segment.videoStartSeconds ?? 0);
          // A camera that started later holds its first picture until it
          // began; one that started earlier drops the lead-in.
          const align =
            shift > 0.0005
              ? `tpad=start_mode=clone:start_duration=${shift.toFixed(6)}`
              : shift < -0.0005
                ? `trim=start=${(-shift).toFixed(6)},setpts=PTS-STARTPTS`
                : "null";
          await run(this.options.ffmpeg, [
            "-hide_banner",
            "-nostdin",
            "-loglevel",
            "error",
            "-i",
            segment.cameraFile,
            "-an",
            "-vf",
            `${align},fps=${fn}/${fd},tpad=stop_mode=clone:stop_duration=2,trim=end_frame=${segment.frames},setpts=N/(${fn}/${fd})/TB${this.format?.quality === "high_quality" ? ",format=nv12" : ""}`,
            "-frames:v",
            String(segment.frames),
            ...this.cameraAlignedEncoder(),
            "-fflags",
            "+bitexact",
            "-f",
            "matroska",
            target,
          ])
            .then(() => cameras.push(target))
            .catch(() => undefined);
        }
        if (cameras.length === usable.length && cameras.length > 0) {
          cameraPath = join(this.options.directory, "camera.mkv");
          if (cameras.length === 1)
            await renameWithRetry(cameras[0]!, cameraPath);
          else {
            const list = join(this.options.directory, "camera-segments.txt");
            await writeFile(
              list,
              cameras
                .map((file) => `file '${file.replaceAll("'", "'\\''")}'`)
                .join("\n") + "\n",
            );
            await run(this.options.ffmpeg, [
              "-hide_banner",
              "-nostdin",
              "-loglevel",
              "error",
              "-f",
              "concat",
              "-safe",
              "0",
              "-i",
              list,
              "-c",
              "copy",
              "-fflags",
              "+bitexact",
              "-f",
              "matroska",
              cameraPath,
            ]);
          }
        }
      }
      const finalPath = join(this.options.directory, "recording.mkv");
      if (
        usable.length === 1 &&
        !microphone &&
        (await this.hasCaptureColor(usable[0]!.file, run))
      ) {
        // One video-only segment that already carries the capture's colour
        // tags is the finished file: it is renamed, not rewritten.
        await renameWithRetry(usable[0]!.file, finalPath);
      } else {
        // One pass writes the finished file: the segments' video is copied
        // as it is (joined by explicit durations, so the join is exact) and,
        // with sound, the sample-aligned audio comes from small audio-only
        // files made first. The disk therefore holds the segments plus one
        // finished file (about twice the take), never a third copy.
        const audioFiles: string[] = [];
        if (microphone) {
          audioFiles.push(
            ...(await pooled(
              usable.map((segment, position) => async () => {
                const target = join(
                  this.options.directory,
                  `aligned-${counted[position]! + 1}.mka`,
                );
                const samples = (segment.frames * captureSampleRate) / fn;
                const start = segment.audioStartSeconds;
                if (start !== null) {
                  const filter = audioAlignmentFilter({
                    videoStartSeconds: segment.videoStartSeconds ?? 0,
                    audioStartSeconds: start,
                  });
                  segment.audioOffsetSamples = Math.round(
                    (start - (segment.videoStartSeconds ?? 0)) *
                      captureSampleRate,
                  );
                  await run(this.options.ffmpeg, [
                    "-hide_banner",
                    "-nostdin",
                    "-loglevel",
                    "error",
                    "-i",
                    segment.file,
                    "-map",
                    "0:a:0",
                    "-af",
                    // Exactly one video duration of audio per segment keeps joins exact.
                    `${filter},atrim=end_sample=${samples},apad=whole_len=${samples}`,
                    "-c:a",
                    "pcm_s16le",
                    "-fflags",
                    "+bitexact",
                    "-f",
                    "matroska",
                    target,
                  ]);
                } else {
                  // The microphone never delivered a sample for this segment:
                  // silence of the segment's length keeps the track whole.
                  await run(this.options.ffmpeg, [
                    "-hide_banner",
                    "-nostdin",
                    "-loglevel",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    `anullsrc=r=${captureSampleRate}:cl=stereo,atrim=end_sample=${samples}`,
                    "-c:a",
                    "pcm_s16le",
                    "-fflags",
                    "+bitexact",
                    "-f",
                    "matroska",
                    target,
                  ]);
                }
                return target;
              }),
              3,
            )),
          );
        }
        const quote = (file: string) => file.replaceAll("'", "'\''");
        const listed = (files: string[]) =>
          files
            .map(
              (file, position) =>
                `file '${quote(file)}'\nduration ${(usable[position]!.frames / fn).toFixed(9)}`,
            )
            .join("\n") + "\n";
        const videoList = join(this.options.directory, "segments.txt");
        await writeFile(videoList, listed(usable.map((item) => item.file)));
        const args = [
          "-hide_banner",
          "-nostdin",
          "-loglevel",
          "error",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          videoList,
        ];
        if (audioFiles.length > 0) {
          const audioList = join(this.options.directory, "audio-segments.txt");
          await writeFile(audioList, listed(audioFiles));
          args.push("-f", "concat", "-safe", "0", "-i", audioList);
        }
        args.push(
          "-map",
          "0:v:0",
          ...(audioFiles.length > 0 ? ["-map", "1:a:0"] : []),
          "-c",
          "copy",
          ...colorArguments(this.format),
          "-fflags",
          "+bitexact",
          "-f",
          "matroska",
          finalPath,
        );
        await run(this.options.ffmpeg, args);
        await Promise.all(
          audioFiles.map((file) =>
            rm(file, { force: true }).catch(() => undefined),
          ),
        );
      }
      const frames = usable.reduce((sum, segment) => sum + segment.frames, 0);
      const sha256 = await hashFile(finalPath);
      const record = join(this.options.directory, "session.json");
      await writeFile(
        record,
        JSON.stringify(
          {
            schema_version: "1.0",
            session_id: this.id,
            created_at: new Date().toISOString(),
            platform: this.options.request.platform,
            display: this.options.request.display.label,
            microphone: audioSources(this.options.request)[0]?.label ?? null,
            camera: this.options.request.camera?.label ?? null,
            ...this.formatRecord(),
            frame_rate: this.frameRate,
            sample_rate: captureSampleRate,
            segments: usable,
            pauses: this.pauses,
            frames,
            output_sha256: sha256,
          },
          null,
          2,
        ),
        { mode: 0o600 },
      );
      this.status = "finished";
      this.options.onUpdate?.();
      return {
        path: finalPath,
        cameraPath,
        frames,
        durationUs: Math.round((frames * 1_000_000) / fn),
        record,
        sha256,
      };
    } catch (error) {
      this.status = "failed";
      this.options.onUpdate?.();
      throw error;
    }
  }
}
