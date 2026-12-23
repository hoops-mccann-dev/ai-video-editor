import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, join } from "node:path";
import { killProcessTree } from "./process-tree.ts";
import { pointerTrackName } from "./pointer-track.ts";
import {
  audioClock,
  audioClockFilter,
  readAudioPackets,
  stampedAtEnd,
} from "./audio-clock.ts";
import { startLoopbackHelper } from "./loopback.ts";
import {
  audioAlignmentFilter,
  audioSources,
  captureInputs,
  cameraPicture,
  cameraRateArguments,
  captureSampleRate,
  colorArguments,
  fallbackGrab,
  parseInputStarts,
  parseProgress,
  recordsStems,
  soundMix,
  segmentArguments,
  type CaptureCounters,
  type CaptureFormat,
  type HardwareEncoder,
  type ScreenGrab,
  type SegmentRequest,
} from "./capture.ts";
import {
  cleanMarkerNote,
  markerLimits,
  type RecordingMarker,
} from "../../domain/src/recording-markers.ts";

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
  /** Each audio input's own start (microphone, computer sound). */
  audioInputStarts?: (number | null)[];
  /** Whether each input's packet times are when their last sample arrived. */
  soundsStampedAtEnd?: boolean[];
  audioOffsetSamples: number;
  /** The segment's camera file, when a camera was recorded. */
  cameraFile?: string;
  cameraStartSeconds?: number | null;
  /**
   * The segment's separate sounds (microphone and computer sound), when both
   * were recorded: raw PCM written beside the mixed track, aligned at Stop
   * with the same filter as the mix.
   */
  microphoneFile?: string;
  computerFile?: string;
  /** Ended without Pause/Stop (device loss or encoder failure). */
  interrupted: boolean;
  /**
   * The screen file was written as a series of closed parts
   * (`segment-001-00000.mkv`, ...; the Waiting preset) and `file` is only the
   * series' name.
   */
  rotated?: boolean;
  /** The parts of a rotated segment, with their wall-clock times (at Stop). */
  parts?: {
    file: string;
    frames: number;
    started_at: string;
    ended_at: string;
  }[];
}

export interface SessionState {
  status: SessionStatus;
  elapsedUs: number;
  frames: number;
  duplicated: number;
  dropped: number;
  interrupted: boolean;
  /** Markers dropped into the take so far. */
  markers: number;
}

/** One finished separate sound: its file, hash and size. */
export interface FinishedStem {
  path: string;
  /** SHA-256 of `path`. */
  sha256: string;
  sizeBytes: number;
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
  /**
   * The microphone and the computer sound as their own 48 kHz 16-bit PCM
   * files (Matroska audio), sample-exact the length of the take and aligned
   * the way the mixed track is; null unless both were recorded.
   */
  stems: { microphone: FinishedStem; computerSound: FinishedStem } | null;
  /** Both sounds were recorded but their separate files could not be finished. */
  stemsFailed: boolean;
  /** The take's markers at their media time, in time order. */
  markers: RecordingMarker[];
  /**
   * Wall-clock start (the session began) and end (Stop finished writing the
   * take), ISO 8601 UTC. A take of hours of waiting is told apart and
   * labelled by these; they are also in `session.json`.
   */
  startedAt: string;
  endedAt: string;
}

/** Why a capture did not start; main maps it to a plain, actionable message. */
export type CaptureStartFailure =
  "microphone" | "camera" | "desktopAudio" | "screen" | "timeout";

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
  /** When the frame counter last grew (milliseconds, wall clock). */
  frameSeenAt: number;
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

/** Whether there is a file with something in it. */
async function isFile(path: string): Promise<boolean> {
  return stat(path).then(
    (info) => info.isFile() && info.size > 0,
    () => false,
  );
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
  // FFmpeg names the input it could not open. Other devices may be
  // named in the text without being at fault.
  const failed = /Error opening input file (.+)/u.exec(stderr)?.[1];
  if (failed?.startsWith("audio=")) return "microphone";
  if (failed?.startsWith("video=")) return "camera";
  if (failed?.startsWith("tcp:")) return "desktopAudio";
  if (failed) return "screen";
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
  /** The picture size the camera was asked for (a lean take's rate follows it). */
  camera_size?: { width: number; height: number };
  /** How the take is stored; a take record without it is lossless. */
  quality?: "lossless" | "high_quality";
  /** The hardware encoder of a high-quality take. */
  encoder?: string;
  /**
   * `lean`: the take was encoded with a bitrate cap, not a quantiser;
   * `waiting`: the same at the fixed Waiting rate (5 fps, screen only).
   */
  rate_profile?: "lean" | "waiting";
  /** How the screen was grabbed (Windows): gdigrab, ddagrab or window. */
  capture_method?: string;
  frame_rate: 5 | 24 | 25 | 30 | 60;
  segments: SegmentRecord[];
  pauses: { afterFrames: number }[];
  /** Markers by the segment they fell in and the time inside it (docs/06). */
  markers?: {
    segment: string | null;
    offset_us: number;
    note: string | null;
  }[];
}

export const takeRecordName = "take.json";

/** A marker as taken: where in which segment; resolved to take time at Stop. */
interface TakenMarker {
  segment: string | null;
  offsetUs: number;
  note: string | null;
}

const segmentFileName = /^segment-\d{3}\.mkv$/u;

/** Microseconds of `frames` frames at `frameRate`. */
function frameUs(frames: number, frameRate: number): number {
  return Math.round((frames * 1_000_000) / frameRate);
}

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
  /** When the take began (a recovered take keeps its original start). */
  private createdAt = new Date().toISOString();
  private saving: Promise<void> = Promise.resolve();
  /** Frame counts FFmpeg reported at a clean stop; no re-count needed. */
  private readonly exactFrames = new Map<string, number>();
  private readonly markers: TakenMarker[] = [];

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
      ![5, 24, 25, 30, 60].includes(record.frame_rate)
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
        /^(?:(?:h264|hevc)_(?:amf|nvenc|qsv)|libx264|libopenh264)$/u.test(
          record.encoder,
        )
          ? {
              format: {
                quality: "high_quality" as const,
                encoder: record.encoder as HardwareEncoder,
                ...(record.rate_profile === "lean" ||
                record.rate_profile === "waiting"
                  ? { rate: record.rate_profile }
                  : {}),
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
                ...(record.camera_size &&
                Number.isSafeInteger(record.camera_size.width) &&
                Number.isSafeInteger(record.camera_size.height) &&
                record.camera_size.width > 0 &&
                record.camera_size.height > 0
                  ? {
                      mode: {
                        width: record.camera_size.width,
                        height: record.camera_size.height,
                        frameRate: 30,
                      },
                    }
                  : {}),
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
    // The take began when its record says, not when it was recovered.
    if (
      typeof record.created_at === "string" &&
      Number.isFinite(Date.parse(record.created_at))
    )
      session.createdAt = new Date(record.created_at).toISOString();
    for (const segment of record.segments) {
      // Segment files are always the session's own numbered files.
      const file = join(
        options.directory,
        String(segment.file).split(/[\\/]/u).pop() ?? "",
      );
      if (!segmentFileName.test(file.split(/[\\/]/u).pop()!)) continue;
      // The separate sounds, when the take had them: both or neither.
      const stemFile = (
        value: unknown,
        pattern: RegExp,
      ): string | undefined => {
        const name =
          typeof value === "string" ? (value.split(/[\\/]/u).pop() ?? "") : "";
        return pattern.test(name) ? join(options.directory, name) : undefined;
      };
      const microphoneFile = stemFile(
        segment.microphoneFile,
        /^microphone-\d{3}\.mka$/u,
      );
      const computerFile = stemFile(
        segment.computerFile,
        /^computer-\d{3}\.mka$/u,
      );
      const cameraFile =
        typeof segment.cameraFile === "string"
          ? join(
              options.directory,
              String(segment.cameraFile).split(/[\\/]/u).pop() ?? "",
            )
          : undefined;
      // The stored names are replaced by the checked ones below.
      const plain: Record<string, unknown> = { ...segment };
      delete plain.microphoneFile;
      delete plain.computerFile;
      session.segments.push({
        ...(plain as unknown as SegmentRecord),
        file,
        ...(cameraFile &&
        /^camera-\d{3}\.mkv$/u.test(cameraFile.split(/[\\/]/u).pop()!)
          ? { cameraFile }
          : {}),
        ...(microphoneFile && computerFile
          ? { microphoneFile, computerFile }
          : {}),
      });
    }
    // Markers survive the crash with the take record; a damaged one is
    // skipped and never costs the take.
    for (const marker of Array.isArray(record.markers)
      ? record.markers.slice(0, markerLimits.perTake)
      : []) {
      try {
        if (
          !Number.isSafeInteger(marker.offset_us) ||
          marker.offset_us < 0 ||
          marker.offset_us > 1e13
        )
          continue;
        session.markers.push({
          segment:
            typeof marker.segment === "string" &&
            segmentFileName.test(marker.segment)
              ? marker.segment
              : null,
          offsetUs: marker.offset_us,
          note: cleanMarkerNote(marker.note),
        });
      } catch {
        continue;
      }
    }
    session.pauses.push(...record.pauses);
    return session;
  }

  /** When each input started, by what it records (see `captureInputs`). */
  private inputStarts(
    stderr: string,
  ): Pick<
    SegmentRecord,
    | "videoStartSeconds"
    | "audioStartSeconds"
    | "audioInputStarts"
    | "cameraStartSeconds"
  > {
    const starts = parseInputStarts(stderr);
    const inputs = captureInputs(this.options.request);
    const video = starts[inputs.screen] ?? null;
    const audio = inputs.audio.map((input) => starts[input] ?? null);
    const found = audio.filter((value) => value !== null);
    return {
      videoStartSeconds: video,
      // The earliest of the sounds. A raw stream from the loopback helper
      // reports no start time; with no microphone to anchor it, it is taken
      // to begin with the picture (without a start time the audio would be
      // left out of the finished file).
      audioStartSeconds:
        found.length > 0 ? Math.min(...found) : audio.length > 0 ? video : null,
      audioInputStarts: audio,
      ...(inputs.camera !== null
        ? { cameraStartSeconds: starts[inputs.camera] ?? null }
        : {}),
    };
  }

  /**
   * The filter that lays one recorded sound file on the picture's clock: its
   * first sample at its true time, its speed and any lost sound corrected
   * from the packets' own times (see `audio-clock.ts`). Without usable times
   * the sound is only shifted by its start.
   */
  private async soundFilter(
    segment: SegmentRecord,
    file: string,
    input: number,
  ): Promise<{ filter: string; startSeconds: number }> {
    const video = segment.videoStartSeconds ?? 0;
    const origin =
      segment.audioInputStarts?.[input] ?? segment.audioStartSeconds ?? video;
    const shifted = (startSeconds: number, clock: string | null) => ({
      filter: `${clock ? `${clock},` : ""}${audioAlignmentFilter({
        videoStartSeconds: video,
        audioStartSeconds: startSeconds,
      })}`,
      startSeconds,
    });
    // Only a picture with a wall-clock start can be compared.
    if (video < 1e9) return shifted(origin, null);
    try {
      const packets = await readAudioPackets(this.options.ffprobe, file);
      // An input that reported its start was rebased to zero by it; one that
      // did not (the computer sound) keeps wall-clock times.
      const base = (packets.times[0] ?? 0) > 1e9 ? 0 : origin;
      const source = audioSources(this.options.request)[input];
      const knots = audioClock(
        packets,
        segment.soundsStampedAtEnd?.[input] ??
          (source ? stampedAtEnd(source) : false),
      );
      const start = knots[0] ? base + knots[0].lag : origin;
      // Times that make no sense never move the sound.
      if (Math.abs(start - origin) > 3) return shifted(origin, null);
      return shifted(start, audioClockFilter(knots));
    } catch {
      return shifted(origin, null);
    }
  }

  /** How the take is stored and grabbed, for the take and session records. */
  private formatRecord(): {
    quality: "lossless" | "high_quality";
    encoder?: string;
    rate_profile?: "lean" | "waiting";
    capture_method?: string;
  } {
    const format = this.format;
    return {
      quality: format?.quality === "high_quality" ? "high_quality" : "lossless",
      ...(format?.quality === "high_quality"
        ? {
            encoder: format.encoder,
            ...(format.rate === "lean" || format.rate === "waiting"
              ? { rate_profile: format.rate }
              : {}),
          }
        : {}),
      ...(this.grab ? { capture_method: this.grab.method } : {}),
    };
  }

  /** Persists the take record; writes are serialised and best effort. */
  private saveTake(): void {
    const running = this.current;
    const segments = [...this.segments];
    if (running) {
      segments.push({
        ...running.record,
        frames: running.counters.frames,
        ...this.inputStarts(running.stderr),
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
      ...(this.options.request.camera
        ? { camera_size: cameraPicture(this.options.request.camera) }
        : {}),
      ...this.formatRecord(),
      frame_rate: this.options.request.frameRate,
      segments,
      pauses: [...this.pauses],
      markers: this.markers.map((marker) => ({
        segment: marker.segment,
        offset_us: marker.offsetUs,
        note: marker.note,
      })),
    };
    const file = join(this.options.directory, takeRecordName);
    this.saving = this.saving
      .then(async () => {
        await writeFile(`${file}.partial`, JSON.stringify(record, null, 2), {
          mode: 0o600,
        });
        await renameWithRetry(`${file}.partial`, file);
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
      markers: this.markers.length,
    };
  }

  /**
   * Drops a marker at the take's current media time: the frames recorded so
   * far (pauses are not in the take, so they are not in the time). While
   * recording, the running segment's frame count is up to a tenth of a
   * second old (FFmpeg reports every 0.1 s), so the time since it last grew
   * is added, at most 0.2 s of it. While paused the marker sits at the pause
   * point. Returns null when there is no take to mark (not recording or
   * paused with something recorded) or the take holds as many as it can.
   */
  /** The small live picture of the camera while the take records (see capture). */
  liveCameraPath(): string {
    return join(this.options.directory, "camera-live.jpg");
  }

  /** Whether this take records a camera, so a live picture is written. */
  hasCamera(): boolean {
    return Boolean(this.options.request.camera);
  }

  mark(note: string | null): { timeUs: number; count: number } | null {
    if (this.markers.length >= markerLimits.perTake) return null;
    const rate = this.frameRate;
    const closed = this.segments.reduce(
      (sum, segment) => sum + segment.frames,
      0,
    );
    const running = this.current;
    let segment: string | null;
    let offsetUs: number;
    let timeUs: number;
    if (this.status === "recording" && running) {
      const since = Math.min(
        200,
        Math.max(0, Date.now() - running.frameSeenAt),
      );
      offsetUs = frameUs(running.counters.frames, rate) + since * 1000;
      segment = basename(running.record.file);
      timeUs = frameUs(closed, rate) + offsetUs;
    } else if (this.status === "paused" && this.segments.length > 0) {
      const last = this.segments.at(-1)!;
      offsetUs = frameUs(last.frames, rate);
      segment = basename(last.file);
      timeUs = frameUs(closed, rate);
    } else return null;
    this.markers.push({ segment, offsetUs, note: cleanMarkerNote(note) });
    this.saveTake();
    this.options.onUpdate?.();
    return { timeUs, count: this.markers.length };
  }

  /**
   * The take's media time now in microseconds, for the pointer track: the
   * frames recorded so far plus the time since the running segment's count
   * last grew (at most 0.2 s), the clock `mark` uses. Null unless a segment
   * is recording, so pauses add no time.
   */
  mediaTimeUs(): number | null {
    const running = this.current;
    if (this.status !== "recording" || !running) return null;
    const closed = this.segments.reduce(
      (sum, segment) => sum + segment.frames,
      0,
    );
    const since = Math.min(200, Math.max(0, Date.now() - running.frameSeenAt));
    return (
      frameUs(closed, this.frameRate) +
      frameUs(running.counters.frames, this.frameRate) +
      since * 1000
    );
  }

  /**
   * The markers at their time in the finished take: the start of their
   * segment among the segments that made it into the file, plus the offset
   * (kept inside that segment). A marker whose segment left nothing behind
   * moves to where that segment would have begun.
   */
  private finishedMarkers(usable: readonly SegmentRecord[]): RecordingMarker[] {
    const rate = this.frameRate;
    const starts = new Map<string, { startUs: number; lengthUs: number }>();
    let frames = 0;
    for (const segment of this.segments) {
      const used = usable.includes(segment);
      starts.set(basename(segment.file), {
        startUs: frameUs(frames, rate),
        lengthUs: used ? frameUs(segment.frames, rate) : 0,
      });
      if (used) frames += segment.frames;
    }
    const total = frameUs(frames, rate);
    return this.markers
      .map((marker) => {
        const where = marker.segment ? starts.get(marker.segment) : undefined;
        const timeUs = where
          ? where.startUs + Math.min(marker.offsetUs, where.lengthUs)
          : total;
        return { timeUs: Math.min(timeUs, total), note: marker.note };
      })
      .sort((a, b) => a.timeUs - b.timeUs);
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
    // With the microphone and the computer sound both, each is also kept as
    // its own file, written by the same FFmpeg process as the mixed track.
    const number = String(this.segments.length + 1).padStart(3, "0");
    const stems = recordsStems(this.options.request)
      ? {
          microphone: join(this.options.directory, `microphone-${number}.mka`),
          computerSound: join(this.options.directory, `computer-${number}.mka`),
        }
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
    // The live picture is rewritten in place; FFmpeg would stop to ask
    // before overwriting the previous segment's one.
    if (cameraFile)
      await rm(this.liveCameraPath(), { force: true }).catch(() => undefined);
    const args = segmentArguments({
      ...request,
      outputPath: file,
      ...(cameraFile
        ? {
            cameraOutputPath: cameraFile,
            cameraLivePath: this.liveCameraPath(),
          }
        : {}),
      ...(stems ? { stemOutputPaths: stems } : {}),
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
      frameSeenAt: Date.now(),
      counters: { frames: 0, duplicated: 0, dropped: 0 },
      record: {
        file,
        frames: 0,
        duplicated: 0,
        dropped: 0,
        videoStartSeconds: null,
        audioStartSeconds: null,
        audioOffsetSamples: 0,
        soundsStampedAtEnd: audioSources(this.options.request).map(
          stampedAtEnd,
        ),
        ...(this.options.request.rotateSeconds ? { rotated: true } : {}),
        ...(cameraFile ? { cameraFile, cameraStartSeconds: null } : {}),
        ...(stems
          ? {
              microphoneFile: stems.microphone,
              computerFile: stems.computerSound,
            }
          : {}),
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
      const before = running.counters.frames;
      running.counters = parseProgress(chunk, running.counters);
      if (running.counters.frames > before) running.frameSeenAt = Date.now();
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
      for (const part of await this.partFiles(running.record))
        await rm(part, { force: true }).catch(() => undefined);
      for (const unused of [
        cameraFile,
        stems?.microphone,
        stems?.computerSound,
      ])
        if (unused) await rm(unused, { force: true }).catch(() => undefined);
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
    running.record.frames = running.counters.frames;
    running.record.duplicated = running.counters.duplicated;
    running.record.dropped = running.counters.dropped;
    Object.assign(running.record, this.inputStarts(running.stderr));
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

  /** The closed files a segment's picture is in, in order. */
  private async partFiles(segment: SegmentRecord): Promise<string[]> {
    if (!segment.rotated) return [segment.file];
    const directory = this.options.directory;
    const pattern = new RegExp(
      `^${basename(segment.file, ".mkv").replace(/[^\w-]/gu, "")}-\\d{5}\\.mkv$`,
      "u",
    );
    return (await readdir(directory).catch(() => [] as string[]))
      .filter((name) => pattern.test(name))
      .sort()
      .map((name) => join(directory, name));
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
        ...cameraRateArguments(
          format,
          this.options.request.camera,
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

  private async describeStem(path: string): Promise<FinishedStem> {
    const [sha256, size] = await Promise.all([hashFile(path), stat(path)]);
    return { path, sha256, sizeBytes: size.size };
  }

  /**
   * Aligns each segment's microphone and computer-sound files to the
   * segment's first video frame with the filter that aligned the mixed
   * track (same start offset, same exact length), then joins them with
   * stream copy into `microphone.mka` and `computer-sound.mka`. Null if
   * anything fails: the mixed track is the take's audio either way.
   */
  private async finishStems(
    usable: readonly SegmentRecord[],
  ): Promise<{ microphone: string; computerSound: string } | null> {
    const directory = this.options.directory;
    const fn = this.frameRate;
    const made: string[] = [];
    const final = {
      microphone: join(directory, "microphone.mka"),
      computerSound: join(directory, "computer-sound.mka"),
    };
    try {
      const aligned = await pooled(
        usable.map((segment) => async () => {
          const name = String(this.segments.indexOf(segment) + 1);
          const targets = {
            microphone: join(directory, `aligned-microphone-${name}.mka`),
            computerSound: join(directory, `aligned-computer-${name}.mka`),
          };
          made.push(targets.microphone, targets.computerSound);
          const samples = (segment.frames * captureSampleRate) / fn;
          const start = segment.audioStartSeconds;
          const tail = [
            "-c:a",
            "pcm_s16le",
            "-fflags",
            "+bitexact",
            "-f",
            "matroska",
          ];
          if (
            start !== null &&
            segment.microphoneFile &&
            segment.computerFile
          ) {
            const whole = `atrim=end_sample=${samples},apad=whole_len=${samples}`;
            const [voice, computer] = await Promise.all([
              this.soundFilter(segment, segment.microphoneFile, 0),
              this.soundFilter(segment, segment.computerFile, 1),
            ]);
            await run(this.options.ffmpeg, [
              "-hide_banner",
              "-nostdin",
              "-loglevel",
              "error",
              "-i",
              segment.microphoneFile,
              "-i",
              segment.computerFile,
              "-filter_complex",
              `[0:a:0]${voice.filter},${whole}[m];[1:a:0]${computer.filter},${whole}[c]`,
              "-map",
              "[m]",
              ...tail,
              targets.microphone,
              "-map",
              "[c]",
              ...tail,
              targets.computerSound,
            ]);
          } else {
            // No sample ever arrived: silence of the segment's length.
            for (const target of [targets.microphone, targets.computerSound])
              await run(this.options.ffmpeg, [
                "-hide_banner",
                "-nostdin",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                `anullsrc=r=${captureSampleRate}:cl=stereo,atrim=end_sample=${samples}`,
                ...tail,
                target,
              ]);
          }
          // The raw files are no longer needed once aligned.
          await Promise.all(
            [segment.microphoneFile, segment.computerFile].map((file) =>
              file
                ? rm(file, { force: true }).catch(() => undefined)
                : undefined,
            ),
          );
          return targets;
        }),
        3,
      );
      for (const which of ["microphone", "computerSound"] as const) {
        const files = aligned.map((item) => item[which]);
        if (files.length === 1) await renameWithRetry(files[0]!, final[which]);
        else {
          const list = join(directory, `${which}-segments.txt`);
          await writeFile(
            list,
            files
              .map(
                (file, index) =>
                  `file '${file.replaceAll("'", "'\\''")}'\nduration ${(usable[index]!.frames / fn).toFixed(9)}`,
              )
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
            final[which],
          ]);
          made.push(list);
        }
      }
      await Promise.all(
        made.map((file) => rm(file, { force: true }).catch(() => undefined)),
      );
      return final;
    } catch {
      await Promise.all(
        [...made, final.microphone, final.computerSound].map((file) =>
          rm(file, { force: true }).catch(() => undefined),
        ),
      );
      return null;
    }
  }

  /** Stops, aligns and joins the take; returns the finished file. */
  async stop(): Promise<FinishedRecording> {
    await this.end();
    await this.saving;
    // The bar's live camera picture is display only.
    await rm(this.liveCameraPath(), { force: true }).catch(() => undefined);
    this.status = "finishing";
    this.options.onUpdate?.();
    try {
      const fn = this.frameRate;
      const microphone = audioSources(this.options.request).length > 0;
      // Frame counts: a clean stop already reported its exact count, so the
      // file need not be read again; anything else is counted by FFmpeg.
      const countFile = async (file: string): Promise<number> => {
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
          file,
        ]).catch(() => "0");
        return Number(counted.trim());
      };
      // A rotated segment is its parts: each is counted (they are small), the
      // total is their sum, and a part with no readable picture is left out.
      const partsOf = new Map<
        SegmentRecord,
        { file: string; frames: number }[]
      >();
      const counts = await Promise.all(
        this.segments.map(async (segment) => {
          if (segment.rotated) {
            const files = await this.partFiles(segment);
            const frames = await pooled(
              files.map((file) => () => countFile(file)),
              4,
            );
            const parts = files
              .map((file, index) => ({ file, frames: frames[index]! }))
              .filter(
                (part) => Number.isSafeInteger(part.frames) && part.frames > 0,
              );
            partsOf.set(segment, parts);
            return parts.reduce((sum, part) => sum + part.frames, 0);
          }
          const known = this.exactFrames.get(segment.file);
          if (known !== undefined) return known;
          return countFile(segment.file);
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
      // Each part keeps its wall-clock start and end: the segment's capture
      // start (or the take's) plus the frames before it.
      let framesBefore = 0;
      for (const segment of usable) {
        if (segment.rotated) {
          const base =
            segment.videoStartSeconds !== null &&
            segment.videoStartSeconds > 1e9
              ? segment.videoStartSeconds
              : Date.parse(this.createdAt) / 1000 + framesBefore / fn;
          let within = 0;
          segment.parts = (partsOf.get(segment) ?? []).map((part) => {
            const started = new Date((base + within / fn) * 1000);
            within += part.frames;
            const ended = new Date((base + within / fn) * 1000);
            return {
              file: basename(part.file),
              frames: part.frames,
              started_at: started.toISOString(),
              ended_at: ended.toISOString(),
            };
          });
        }
        framesBefore += segment.frames;
      }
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
          // Finished by an earlier Stop that did not get to its end.
          if (await isFile(target)) {
            cameras.push(target);
            continue;
          }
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
            `${target}.partial`,
          ])
            .then(async () => {
              // The raw file goes once its finished one is whole, so the
              // camera never needs its size twice more.
              await renameWithRetry(`${target}.partial`, target);
              cameras.push(target);
              await rm(segment.cameraFile!, { force: true }).catch(
                () => undefined,
              );
            })
            .catch(() => undefined);
        }
        const joined = join(this.options.directory, "camera.mkv");
        if (cameras.length === 0 && (await isFile(joined))) cameraPath = joined;
        else if (cameras.length === usable.length && cameras.length > 0) {
          cameraPath = joined;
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
              `${cameraPath}.partial`,
            ]);
            await renameWithRetry(`${cameraPath}.partial`, cameraPath);
            await Promise.all(
              cameras.map((file) =>
                rm(file, { force: true }).catch(() => undefined),
              ),
            );
          }
        }
      }
      const finalPath = join(this.options.directory, "recording.mkv");
      if (
        usable.length === 1 &&
        !usable[0]!.rotated &&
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
                  const video = segment.videoStartSeconds ?? 0;
                  const whole = `atrim=end_sample=${samples},apad=whole_len=${samples}`;
                  const output = [
                    "-c:a",
                    "pcm_s16le",
                    "-fflags",
                    "+bitexact",
                    "-f",
                    "matroska",
                    target,
                  ];
                  // Two sounds are put on the picture's clock one by one and
                  // summed again: each device has its own clock, and the sum
                  // made while recording only counts samples.
                  if (
                    segment.microphoneFile &&
                    segment.computerFile &&
                    !segment.rotated
                  ) {
                    const [voice, computer] = await Promise.all([
                      this.soundFilter(segment, segment.microphoneFile, 0),
                      this.soundFilter(segment, segment.computerFile, 1),
                    ]);
                    const mixed = await run(this.options.ffmpeg, [
                      "-hide_banner",
                      "-nostdin",
                      "-loglevel",
                      "error",
                      "-i",
                      segment.microphoneFile,
                      "-i",
                      segment.computerFile,
                      "-filter_complex",
                      `[0:a:0]${voice.filter}[m];[1:a:0]${computer.filter}[c];[m][c]${soundMix},${whole}[mix]`,
                      "-map",
                      "[mix]",
                      ...output,
                    ]).then(
                      () => true,
                      () => false,
                    );
                    if (mixed) {
                      segment.audioOffsetSamples = Math.round(
                        (voice.startSeconds - video) * captureSampleRate,
                      );
                      return target;
                    }
                    await rm(target, { force: true });
                  }
                  const { filter, startSeconds } = segment.rotated
                    ? {
                        filter: audioAlignmentFilter({
                          videoStartSeconds: video,
                          audioStartSeconds: start,
                        }),
                        startSeconds: start,
                      }
                    : await this.soundFilter(segment, segment.file, 0);
                  segment.audioOffsetSamples = Math.round(
                    (startSeconds - video) * captureSampleRate,
                  );
                  // A rotated segment's sound is read through its parts in order.
                  let input = ["-i", segment.file];
                  if (segment.rotated) {
                    const list = join(
                      this.options.directory,
                      `audio-parts-${counted[position]! + 1}.txt`,
                    );
                    await writeFile(
                      list,
                      (partsOf.get(segment) ?? [])
                        .map(
                          (part) =>
                            `file '${part.file.replaceAll("'", "'\\''")}'`,
                        )
                        .join("\n") + "\n",
                    );
                    input = ["-f", "concat", "-safe", "0", "-i", list];
                  }
                  await run(this.options.ffmpeg, [
                    "-hide_banner",
                    "-nostdin",
                    "-loglevel",
                    "error",
                    ...input,
                    "-map",
                    "0:a:0",
                    "-af",
                    // Exactly one video duration of audio per segment keeps joins exact.
                    `${filter},${whole}`,
                    ...output,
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
        // The picture: each segment's file, or its parts in order, each for
        // exactly its own frames.
        const pictures = usable.flatMap((segment) =>
          segment.rotated
            ? (partsOf.get(segment) ?? [])
            : [{ file: segment.file, frames: segment.frames }],
        );
        await writeFile(
          videoList,
          pictures
            .map(
              (part) =>
                `file '${quote(part.file)}'\nduration ${(part.frames / fn).toFixed(9)}`,
            )
            .join("\n") + "\n",
        );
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
      // The separate sounds, when the take has them. They never decide
      // whether the take is saved: the mixed track is the take's audio.
      const hadStems = usable.some(
        (segment) => segment.microphoneFile && segment.computerFile,
      );
      const stemFiles = hadStems ? await this.finishStems(usable) : null;
      const [sha256, stems] = await Promise.all([
        hashFile(finalPath),
        stemFiles
          ? Promise.all([
              this.describeStem(stemFiles.microphone),
              this.describeStem(stemFiles.computerSound),
            ]).then(([microphone, computerSound]) => ({
              microphone,
              computerSound,
            }))
          : Promise.resolve(null),
      ]);
      const markers = this.finishedMarkers(usable);
      // The pointer track the app wrote beside the take (docs/36), if any.
      const pointerTrack = await stat(
        join(this.options.directory, pointerTrackName),
      ).then(
        (info) => info.isFile() && info.size > 0,
        () => false,
      );
      const record = join(this.options.directory, "session.json");
      const endedAt = new Date().toISOString();
      await writeFile(
        record,
        JSON.stringify(
          {
            schema_version: "1.0",
            session_id: this.id,
            created_at: endedAt,
            started_at: this.createdAt,
            ended_at: endedAt,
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
            cursor_telemetry: pointerTrack,
            ...(pointerTrack ? { pointer_track: pointerTrackName } : {}),
            markers: markers.map((marker) => ({
              time_us: marker.timeUs,
              note: marker.note,
            })),
            stems: stems
              ? {
                  microphone: {
                    file: basename(stems.microphone.path),
                    sha256: stems.microphone.sha256,
                    size_bytes: stems.microphone.sizeBytes,
                  },
                  computer_sound: {
                    file: basename(stems.computerSound.path),
                    sha256: stems.computerSound.sha256,
                    size_bytes: stems.computerSound.sizeBytes,
                  },
                  duration_us: frameUs(frames, fn),
                }
              : null,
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
        stems,
        stemsFailed: hadStems && stems === null,
        markers,
        startedAt: this.createdAt,
        endedAt,
      };
    } catch (error) {
      this.status = "failed";
      this.options.onUpdate?.();
      throw error;
    }
  }
}
