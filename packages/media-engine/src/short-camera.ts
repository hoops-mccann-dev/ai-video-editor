import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { stackLayout } from "../../domain/src/short-clips.ts";
import { MediaError } from "./process.ts";

/**
 * The camera half of a stacked vertical short (docs/49): where the speaker is
 * in the camera recording, a calm crop path that follows them, and the
 * camera panel cut from that path as one lossless file the compositor draws
 * under the short's captions.
 *
 * Finding the speaker is deliberately simple and local. There is no face
 * detector for a separate camera file (the pinned YuNet model runs only inside
 * the Rust engine on the composed frames), so the camera is sampled a few
 * times a second at thumbnail size, the still background is taken as the
 * per-pixel median over the clip, and the speaker is where the picture
 * differs from it (centre of the differing pixels). That is movement
 * evidence, not a face. A speaker who never moves vanishes into the median;
 * then the crop stays centred, which is what the frame would have shown.
 */

export interface CameraSubject {
  path: string;
  width: number;
  height: number;
  /** Camera time = recording time + offset. */
  offsetUs: number;
}

/** A stretch of the short cut from one recording, in the short's own time. */
export interface CameraClip {
  /** Recording time of the stretch's first frame, in seconds. */
  recordingSeconds: number;
  /** Recording seconds the stretch covers. */
  sourceSeconds: number;
  /** Output frames of the stretch and the clip's speed (1 = normal). */
  outputFrames: number;
  speed: number;
  /** The short's output frame where the stretch starts. */
  firstOutputFrame: number;
}

export interface SubjectSample {
  /** Seconds in the short's own time. */
  t: number;
  /** Centre of the movement in the camera picture, 0..1; null when none. */
  x: number | null;
  y: number | null;
}

export interface CropKnot {
  t: number;
  /** Top-left corner of the crop window in camera pixels. */
  x: number;
  y: number;
}

export interface CropPlan {
  /** The crop window in camera pixels (even). */
  width: number;
  height: number;
  knots: CropKnot[];
  /** Share of samples where a subject was found. */
  coverage: number;
}

export const subjectTuning = Object.freeze({
  samplesPerSecond: 4,
  /** Width of the sampled picture. */
  thumbnailWidth: 64,
  /** A pixel counts as moving when it differs from the background by this much (of 255). */
  pixelThreshold: 28,
  /** Smallest share of the picture that must move for a sighting. */
  minimumMass: 0.004,
  /** Samples in the median that steadies the sightings. */
  medianWindow: 5,
  /** The speaker may drift this far (of the camera's size) before the crop moves. */
  deadZone: 0.08,
  /** Fastest the crop centre moves, in camera sizes per second. */
  maxSpeed: 0.3,
  /** The crop shows this share of the largest window of the panel's shape. */
  tightness: 0.8,
});

function even(value: number): number {
  return Math.max(2, Math.floor(value / 2) * 2);
}

/** The crop window for the camera panel: its shape, a little tighter than the frame. */
export function cropWindow(camera: { width: number; height: number }): {
  width: number;
  height: number;
} {
  const aspect = stackLayout.camera.width / stackLayout.camera.height;
  const largestWidth = Math.min(camera.width, camera.height * aspect);
  const width = even(largestWidth * subjectTuning.tightness);
  const height = even(Math.min(camera.height, width / aspect));
  return { width, height };
}

/**
 * Where the speaker is in each sampled picture. `frames` are grey pictures of
 * equal size, oldest first. The background is the median of every frame at
 * each pixel; a sighting is the centre of the pixels that differ from it.
 */
export function locateSubject(
  frames: readonly Uint8Array[],
  width: number,
  height: number,
): { x: number | null; y: number | null }[] {
  const count = frames.length;
  if (count === 0) return [];
  const pixels = width * height;
  const background = new Uint8Array(pixels);
  const column = new Uint8Array(count);
  for (let pixel = 0; pixel < pixels; pixel++) {
    for (let frame = 0; frame < count; frame++)
      column[frame] = frames[frame]![pixel]!;
    background[pixel] = [...column].sort((a, b) => a - b)[count >> 1]!;
  }
  return frames.map((frame) => {
    let mass = 0;
    let sumX = 0;
    let sumY = 0;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        const difference = Math.abs(frame[index]! - background[index]!);
        if (difference < subjectTuning.pixelThreshold) continue;
        mass += difference;
        sumX += difference * (x + 0.5);
        sumY += difference * (y + 0.5);
      }
    // Mass counts in grey levels; a minimum share of the picture moving at
    // the threshold is the smallest sighting.
    const least =
      pixels * subjectTuning.minimumMass * subjectTuning.pixelThreshold;
    if (mass < least) return { x: null, y: null };
    return { x: sumX / mass / width, y: sumY / mass / height };
  });
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
}

/**
 * A calm crop path from the sightings: gaps hold the last sighting, a median
 * removes single-sample jumps, and the crop only moves when the speaker is
 * outside a dead zone around its centre, no faster than a fixed speed, so a
 * steady speaker gives a still crop and a walk gives a smooth pan.
 */
export function planCrop(
  samples: readonly SubjectSample[],
  camera: { width: number; height: number },
): CropPlan {
  const window = cropWindow(camera);
  const found = samples.filter((sample) => sample.x !== null).length;
  const knots: CropKnot[] = [];
  const place = (centreX: number, centreY: number) => ({
    x: Math.round(
      Math.min(
        camera.width - window.width,
        Math.max(0, centreX * camera.width - window.width / 2),
      ),
    ),
    y: Math.round(
      Math.min(
        camera.height - window.height,
        Math.max(0, centreY * camera.height - window.height / 2),
      ),
    ),
  });
  if (samples.length === 0) return { ...window, knots, coverage: 0 };
  // Gaps hold the last sighting; before the first sighting, the first one;
  // with none, the middle of the picture.
  const firstSeen = samples.find((sample) => sample.x !== null);
  let heldX = firstSeen?.x ?? 0.5;
  let heldY = firstSeen?.y ?? 0.5;
  const filledX: number[] = [];
  const filledY: number[] = [];
  for (const sample of samples) {
    if (sample.x !== null && sample.y !== null) {
      heldX = sample.x;
      heldY = sample.y;
    }
    filledX.push(heldX);
    filledY.push(heldY);
  }
  const half = subjectTuning.medianWindow >> 1;
  const steady = (values: number[], index: number) =>
    median(values.slice(Math.max(0, index - half), index + half + 1));
  let centreX = steady(filledX, 0);
  let centreY = steady(filledY, 0);
  let last: CropKnot | null = null;
  for (const [index, sample] of samples.entries()) {
    const targetX = steady(filledX, index);
    const targetY = steady(filledY, index);
    const dt = index === 0 ? 0 : sample.t - samples[index - 1]!.t;
    const step = subjectTuning.maxSpeed * dt;
    const follow = (centre: number, target: number) => {
      const gap = target - centre;
      if (Math.abs(gap) <= subjectTuning.deadZone) return centre;
      // Move until the speaker is back at the edge of the dead zone.
      const needed = gap - Math.sign(gap) * subjectTuning.deadZone;
      return centre + Math.sign(needed) * Math.min(Math.abs(needed), step);
    };
    centreX = follow(centreX, targetX);
    centreY = follow(centreY, targetY);
    const corner = place(centreX, centreY);
    // Only changes make knots; the path stays flat between them.
    if (last && last.x === corner.x && last.y === corner.y) continue;
    if (last && index > 0) knots.push({ ...last, t: sample.t - dt });
    last = { t: sample.t, ...corner };
    knots.push(last);
  }
  return { ...window, knots, coverage: found / samples.length };
}

/** A piecewise-linear FFmpeg expression of `t` through the knots' values. */
export function pathExpression(
  knots: readonly CropKnot[],
  axis: "x" | "y",
  fallback = 0,
): string {
  if (knots.length === 0) return String(fallback);
  const value = (knot: CropKnot) => knot[axis];
  const first = knots[0]!;
  const final = knots[knots.length - 1]!;
  if (knots.length === 1) return String(value(first));
  const number = (n: number) => String(Math.round(n * 1e6) / 1e6);
  const terms = [
    `lt(t,${number(first.t)})*${value(first)}`,
    `gte(t,${number(final.t)})*${value(final)}`,
  ];
  for (let index = 0; index + 1 < knots.length; index++) {
    const a = knots[index]!;
    const b = knots[index + 1]!;
    if (b.t <= a.t) continue;
    const slope = (value(b) - value(a)) / (b.t - a.t);
    terms.push(
      `gte(t,${number(a.t)})*lt(t,${number(b.t)})*(${value(a)}+${number(slope)}*(t-${number(a.t)}))`,
    );
  }
  return terms.join("+");
}

function startProcess(
  executable: string,
  args: string[],
  stdin: "pipe" | "ignore",
): ChildProcess {
  return spawn(executable, args, {
    shell: false,
    windowsHide: true,
    stdio: [stdin, "pipe", "pipe"],
  });
}

function exited(child: ChildProcess): Promise<void> {
  let tail = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    tail = (tail + chunk.toString("utf8")).slice(-2000);
  });
  return new Promise<void>((resolve, reject) => {
    child.once("error", () =>
      reject(
        new MediaError(
          "PROCESS_UNAVAILABLE",
          "Media executable could not be started.",
        ),
      ),
    );
    child.once("close", (code) =>
      code === 0
        ? resolve()
        : reject(
            new MediaError("PROCESS_FAILED", "Media executable failed.", {
              detail: `exit ${code}: ${tail}`,
            }),
          ),
    );
  });
}

const quiet = ["-hide_banner", "-loglevel", "error", "-nostdin"];

async function collect(child: ChildProcess): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const done = exited(child);
  done.catch(() => undefined);
  for await (const chunk of child.stdout!) chunks.push(chunk as Buffer);
  await done;
  return Buffer.concat(chunks);
}

export interface SubjectSearch {
  ffmpeg: string;
  camera: CameraSubject;
  clips: readonly CameraClip[];
  frameRate: { numerator: number; denominator: number };
  signal?: AbortSignal;
}

/** Samples the camera across the short and finds the speaker in each sample. */
export async function findSubject(
  options: SubjectSearch,
): Promise<SubjectSample[]> {
  const { camera, frameRate } = options;
  const thumbWidth = subjectTuning.thumbnailWidth;
  const thumbHeight = even((thumbWidth * camera.height) / camera.width);
  const all: { t: number; frame: Uint8Array }[] = [];
  for (const clip of options.clips) {
    if (options.signal?.aborted)
      throw new MediaError("CANCELLED", "Export cancelled.");
    const start = Math.max(0, clip.recordingSeconds + camera.offsetUs / 1e6);
    const raw = await collect(
      startProcess(
        options.ffmpeg,
        [
          ...quiet,
          "-ss",
          start.toFixed(6),
          "-t",
          (clip.sourceSeconds + 0.01).toFixed(6),
          "-i",
          camera.path,
          "-an",
          "-vf",
          `fps=${subjectTuning.samplesPerSecond},scale=${thumbWidth}:${thumbHeight}:flags=area,format=gray`,
          "-f",
          "rawvideo",
          "pipe:1",
        ],
        "ignore",
      ),
    );
    const size = thumbWidth * thumbHeight;
    const count = Math.floor(raw.length / size);
    const outputStart =
      (clip.firstOutputFrame * frameRate.denominator) / frameRate.numerator;
    for (let index = 0; index < count; index++) {
      // Sample time in the recording, then in the short (speed squeezes it).
      const t =
        outputStart +
        index / subjectTuning.samplesPerSecond / Math.max(1, clip.speed);
      all.push({
        t,
        frame: new Uint8Array(raw.subarray(index * size, (index + 1) * size)),
      });
    }
  }
  const positions = locateSubject(
    all.map((entry) => entry.frame),
    thumbWidth,
    thumbHeight,
  );
  return all.map((entry, index) => ({ t: entry.t, ...positions[index]! }));
}

export interface CameraPanelOptions {
  ffmpeg: string;
  directory: string;
  signal?: AbortSignal;
  camera: CameraSubject;
  clips: readonly CameraClip[];
  frameRate: { numerator: number; denominator: number };
  frameCount: number;
  plan: CropPlan;
  onProgress?: (fraction: number) => void;
}

/**
 * Cuts the camera panel (1080x768 for a vertical short) for every output
 * frame: the planned crop window follows the speaker, then is scaled to the
 * panel once. The file is lossless (FFV1, 4:4:4) and holds exactly
 * `frameCount` frames; the compositor draws it over the screen half.
 */
export async function renderCameraPanel(
  options: CameraPanelOptions,
): Promise<{ path: string; frameCount: number }> {
  const { camera, frameRate, plan } = options;
  const panel = stackLayout.camera;
  const path = join(options.directory, "camera-panel.mkv");
  const rate = `${frameRate.numerator}/${frameRate.denominator}`;
  const encoder = startProcess(
    options.ffmpeg,
    [
      ...quiet,
      "-f",
      "rawvideo",
      "-pixel_format",
      "yuv444p",
      "-video_size",
      `${panel.width}x${panel.height}`,
      "-framerate",
      rate,
      "-i",
      "pipe:0",
      "-c:v",
      "ffv1",
      "-level",
      "3",
      "-g",
      "1",
      "-pix_fmt",
      "yuv444p",
      "-f",
      "matroska",
      path,
    ],
    "pipe",
  );
  encoder.stdout?.resume();
  encoder.stdin!.on("error", () => undefined);
  const encoded = exited(encoder);
  encoded.catch(() => undefined);
  const x = pathExpression(plan.knots, "x");
  const y = pathExpression(plan.knots, "y");
  let written = 0;
  try {
    for (const clip of options.clips) {
      if (options.signal?.aborted)
        throw new MediaError("CANCELLED", "Export cancelled.");
      const count = Math.min(clip.outputFrames, options.frameCount - written);
      if (count <= 0) break;
      const localStart =
        (clip.firstOutputFrame * frameRate.denominator) / frameRate.numerator;
      const start = Math.max(0, clip.recordingSeconds + camera.offsetUs / 1e6);
      const decoder = startProcess(
        options.ffmpeg,
        [
          ...quiet,
          "-ss",
          start.toFixed(6),
          "-t",
          (clip.sourceSeconds + 1).toFixed(6),
          "-i",
          camera.path,
          "-an",
          "-vf",
          // Output time first (so the path's `t` is the short's time), then
          // the moving crop, then one scale to the panel.
          `setpts=(PTS-STARTPTS)/${clip.speed}+${localStart.toFixed(6)}/TB,` +
            `fps=${rate}:start_time=${localStart.toFixed(6)},` +
            `tpad=stop_mode=clone:stop_duration=${(clip.sourceSeconds + 2).toFixed(6)},` +
            `crop=w=${plan.width}:h=${plan.height}:x='${x}':y='${y}':exact=1,` +
            `scale=${panel.width}:${panel.height}:flags=bicubic,format=yuv444p`,
          "-frames:v",
          String(count),
          "-f",
          "rawvideo",
          "pipe:1",
        ],
        "ignore",
      );
      const decoded = exited(decoder);
      decoded.catch(() => undefined);
      for await (const chunk of decoder.stdout!) {
        if (!encoder.stdin!.write(chunk as Buffer))
          await new Promise<void>((resolve) =>
            encoder.stdin!.once("drain", () => resolve()),
          );
      }
      await decoded;
      written += count;
      options.onProgress?.(written / options.frameCount);
    }
    encoder.stdin!.end();
    await encoded;
  } catch (error) {
    encoder.kill();
    throw error;
  }
  if (written !== options.frameCount)
    throw new MediaError("PROCESS_FAILED", "The camera panel was incomplete.");
  return { path, frameCount: written };
}

/** Everything a stacked short needs from the camera, planned and rendered. */
export async function prepareStackedCamera(
  options: Omit<CameraPanelOptions, "plan"> & {
    onSearched?: (plan: CropPlan) => void;
  },
): Promise<{ path: string; frameCount: number; plan: CropPlan }> {
  const samples = await findSubject({
    ffmpeg: options.ffmpeg,
    camera: options.camera,
    clips: options.clips,
    frameRate: options.frameRate,
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const plan = planCrop(samples, options.camera);
  options.onSearched?.(plan);
  const panel = await renderCameraPanel({ ...options, plan });
  return { ...panel, plan };
}
