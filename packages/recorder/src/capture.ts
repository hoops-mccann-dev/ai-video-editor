/**
 * Native capture adapter: FFmpeg command lines and parsers for lossless
 * screen and microphone capture. Video is captured at a constant frame rate
 * into FFV1 and audio into 16-bit PCM; FFmpeg's duplicate/drop counters are
 * the dropped-frame evidence. No browser MediaRecorder path is used, because
 * it cannot provide lossless samples.
 */

export type CapturePlatform = "linux" | "win32" | "darwin" | "test";

export interface DisplayTarget {
  id: string;
  label: string;
  /** Physical-pixel bounds of the display. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AudioInput {
  /** Opaque id the renderer may send back; never a device path. */
  id: string;
  label: string;
  /** FFmpeg input format and device name; main only. */
  format:
    | "pulse"
    | "alsa"
    | "dshow"
    | "avfoundation"
    | "test_tone"
    | "test_desktop_tone"
    /** The computer's own sound, streamed by the loopback helper; `device` is its local port. */
    | "loopback";
  device: string;
}

export interface VideoInput {
  /** Opaque id the renderer may send back; never a device path. */
  id: string;
  label: string;
  /** FFmpeg input format and device name; main only. */
  format: "v4l2" | "dshow" | "avfoundation" | "test_pattern";
  device: string;
  /**
   * The picture the camera is asked for: chosen from what it reports it can
   * do (Windows), null for the camera's own default, or absent for the
   * standard 1280 by 720 at 30.
   */
  mode?: CameraMode | null;
}

export interface CameraMode {
  width: number;
  height: number;
  frameRate: number;
  /** Ask for the camera's compressed picture (most webcams reach 30 fps only so). */
  codec?: "mjpeg";
}

/** The picture size and rate the camera is asked for. */
export const cameraCapture = Object.freeze({
  width: 1280,
  height: 720,
  frameRate: 30,
});

export interface SegmentRequest {
  platform: CapturePlatform;
  /** X11 display name on Linux, e.g. ":0". */
  x11Display?: string;
  display: DisplayTarget;
  microphone: AudioInput | null;
  /**
   * The computer's own sound (what plays through the speakers), recorded
   * with the microphone into one audio track.
   */
  desktopAudio?: AudioInput | null;
  /** A camera recorded alongside the screen, into `cameraOutputPath`. */
  camera?: VideoInput | null;
  cameraOutputPath?: string;
  frameRate: 30 | 60;
  outputPath: string;
}

export const captureSampleRate = 48_000;

/** The audio inputs of a capture, in FFmpeg input order after the screen. */
export function audioSources(
  request: Pick<SegmentRequest, "microphone" | "desktopAudio">,
): AudioInput[] {
  return [request.microphone, request.desktopAudio ?? null].filter(
    (source): source is AudioInput => source !== null,
  );
}

/**
 * The FFmpeg input for one audio source: its format and device. Shared by a
 * take and by the level meter in the recording dialog, so both open a device
 * the same way.
 */
export function audioInputArguments(source: AudioInput): string[] {
  if (source.format === "test_tone")
    return [
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=440:sample_rate=${captureSampleRate},arealtime`,
    ];
  if (source.format === "test_desktop_tone")
    return [
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=880:sample_rate=${captureSampleRate},arealtime`,
    ];
  if (source.format === "loopback") {
    if (!/^\d{1,5}$/u.test(source.device))
      throw new Error("The computer sound needs a local port.");
    // Raw 32-bit float stereo from the loopback helper (docs/06).
    return [
      "-f",
      "f32le",
      "-ar",
      String(captureSampleRate),
      "-ac",
      "2",
      "-i",
      `tcp://127.0.0.1:${source.device}`,
    ];
  }
  if (source.format === "dshow")
    return ["-f", "dshow", "-i", `audio=${source.device}`];
  if (source.format === "avfoundation")
    return ["-f", "avfoundation", "-i", `:${source.device}`];
  return ["-f", source.format, "-i", source.device];
}

function even(value: number): number {
  return Math.max(2, Math.floor(value / 2) * 2);
}

/** Capture size: FFV1 accepts odd sizes, but 4:2:0 sharing exports do not. */
export function captureSize(display: DisplayTarget): {
  width: number;
  height: number;
} {
  return { width: even(display.width), height: even(display.height) };
}

/** FFmpeg arguments for one capture segment (video + optional microphone). */
export function segmentArguments(request: SegmentRequest): string[] {
  const { width, height } = captureSize(request.display);
  const rate = String(request.frameRate);
  let video: string[];
  switch (request.platform) {
    case "linux":
      if (
        !request.x11Display ||
        !/^[A-Za-z0-9.:_-]{1,64}$/u.test(request.x11Display)
      )
        throw new Error("Screen recording needs an X11 display.");
      video = [
        "-f",
        "x11grab",
        "-framerate",
        rate,
        "-video_size",
        `${width}x${height}`,
        "-draw_mouse",
        "1",
        "-i",
        `${request.x11Display}+${request.display.x},${request.display.y}`,
      ];
      break;
    case "win32":
      video = [
        // The screen device states its own size and format, so FFmpeg need
        // not read ahead before it starts (measured ~0.15 s faster).
        "-analyzeduration",
        "0",
        "-probesize",
        "32",
        "-f",
        "gdigrab",
        "-framerate",
        rate,
        "-offset_x",
        String(request.display.x),
        "-offset_y",
        String(request.display.y),
        "-video_size",
        `${width}x${height}`,
        "-draw_mouse",
        "1",
        "-i",
        "desktop",
      ];
      break;
    case "test":
      // Labelled synthetic display for repeatable tests; never a real screen.
      // "realtime" paces it like a capture device, so FFmpeg's
      // duplicate/drop counters mean the same as for a real screen.
      video = [
        "-use_wallclock_as_timestamps",
        "1",
        "-f",
        "lavfi",
        "-i",
        `testsrc2=size=${width}x${height}:rate=${rate},realtime`,
      ];
      break;
    case "darwin":
      video = [
        "-f",
        "avfoundation",
        "-framerate",
        rate,
        "-capture_cursor",
        "1",
        "-i",
        `${request.display.id}:none`,
      ];
      break;
  }
  const sources = audioSources(request);
  const audio: string[] = [];
  for (const source of sources) {
    // Every input gets wall-clock timestamps so their offsets are real.
    audio.push(
      "-thread_queue_size",
      "1024",
      "-use_wallclock_as_timestamps",
      "1",
      ...audioInputArguments(source),
    );
  }
  const hasAudio = sources.length > 0;
  // The camera is the last input, so the screen and microphone keep indexes
  // 0 and 1 whether or not there is one.
  const camera = request.camera ?? null;
  const cameraInput: string[] = [];
  if (camera) {
    if (!request.cameraOutputPath)
      throw new Error("A camera recording needs an output file.");
    cameraInput.push(
      "-thread_queue_size",
      "1024",
      "-use_wallclock_as_timestamps",
      "1",
    );
    cameraInput.push(...cameraInputArguments(camera));
  }
  const cameraIndex = 1 + sources.length;
  return [
    "-hide_banner",
    // Input headers (with each input's wall-clock start) go to stderr; stop
    // is a "q" on stdin so FFmpeg finalises the file on every platform.
    "-loglevel",
    "info",
    // Progress (frame, dup_frames, drop_frames) on stdout for evidence.
    "-progress",
    "pipe:1",
    // Frequent enough that the first captured frame is seen within ~100 ms
    // (the start waits for it); at 0.5 s every start paid up to half a second.
    "-stats_period",
    "0.1",
    "-thread_queue_size",
    "1024",
    ...video,
    ...audio,
    ...cameraInput,
    // Two sources (microphone and computer sound) are summed into one track;
    // the limiter only acts when the sum would clip.
    ...(sources.length === 2
      ? [
          "-filter_complex",
          "[1:a:0][2:a:0]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.97[mix]",
        ]
      : []),
    "-map",
    "0:v:0",
    ...(hasAudio ? ["-map", sources.length === 2 ? "[mix]" : "1:a:0"] : []),
    "-fps_mode",
    "cfr",
    "-r",
    rate,
    // Tags the frames themselves: encoder options alone do not reach the
    // file in every FFmpeg build. The samples are not touched.
    "-vf",
    "setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=gbr:range=pc",
    "-c:v",
    "ffv1",
    "-level",
    "3",
    "-g",
    "1",
    "-slices",
    "16",
    "-slicecrc",
    "1",
    "-threads",
    "8",
    "-pix_fmt",
    request.platform === "linux" || request.platform === "test"
      ? "bgr0"
      : "bgra",
    "-color_range",
    "pc",
    "-colorspace",
    "rgb",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "iec61966-2-1",
    ...(hasAudio
      ? ["-c:a", "pcm_s16le", "-ar", String(captureSampleRate)]
      : []),
    "-f",
    "matroska",
    request.outputPath,
    // The camera goes into a second, lossless file of its own, at the
    // screen's constant rate.
    ...(camera
      ? [
          "-map",
          `${cameraIndex}:v:0`,
          "-an",
          "-fps_mode",
          "cfr",
          "-r",
          rate,
          "-c:v",
          "ffv1",
          "-level",
          "3",
          "-g",
          "1",
          // The encoder picks a slice count that is valid for the size.
          "-slicecrc",
          "1",
          "-pix_fmt",
          "yuv422p",
          "-f",
          "matroska",
          request.cameraOutputPath!,
        ]
      : []),
  ];
}

export interface CaptureCounters {
  frames: number;
  duplicated: number;
  dropped: number;
}

/** Folds FFmpeg `-progress` key=value lines into the latest counters. */
export function parseProgress(
  text: string,
  previous: CaptureCounters,
): CaptureCounters {
  const next = { ...previous };
  for (const line of text.split(/\r?\n/u)) {
    const match = /^(frame|dup_frames|drop_frames)=(\d+)$/u.exec(line.trim());
    if (!match) continue;
    const value = Number(match[2]);
    if (!Number.isSafeInteger(value)) continue;
    if (match[1] === "frame") next.frames = value;
    else if (match[1] === "dup_frames") next.duplicated = value;
    else next.dropped = value;
  }
  return next;
}

/** Linux PulseAudio sources from `pactl list short sources`. */
export function parsePulseSources(text: string): AudioInput[] {
  const inputs: AudioInput[] = [];
  for (const line of text.split(/\r?\n/u)) {
    const fields = line.split("\t");
    const name = fields[1];
    if (!name || name.endsWith(".monitor") || !/^[\w.:@-]{1,200}$/u.test(name))
      continue;
    inputs.push({
      id: `pulse-${inputs.length + 1}`,
      label: name.replace(/^alsa_input\./u, "").replace(/[._-]+/gu, " "),
      format: "pulse",
      device: name,
    });
  }
  return inputs;
}

/** Linux: what plays through the speakers, as a PulseAudio monitor source. */
export function parsePulseDesktopAudio(text: string): AudioInput | null {
  const monitors: { name: string; running: boolean }[] = [];
  for (const line of text.split(/\r?\n/u)) {
    const name = line.split("\t")[1];
    if (!name?.endsWith(".monitor") || !/^[\w.:@-]{1,200}$/u.test(name))
      continue;
    monitors.push({ name, running: /RUNNING/u.test(line) });
  }
  const chosen = monitors.find((item) => item.running) ?? monitors[0];
  return chosen
    ? {
        id: "desktop-audio",
        label: "Computer sound",
        format: "pulse",
        device: chosen.name,
      }
    : null;
}

/**
 * Windows DirectShow devices that carry what the computer plays ("Stereo
 * Mix" and similar). They are not microphones.
 */
const desktopAudioPattern =
  /stereo mix|what u hear|wave out mix|virtual-audio-capturer|loopback|wasapi/iu;

/** Windows: a DirectShow device that records what the computer plays. */
export function parseDshowDesktopAudio(text: string): AudioInput | null {
  for (const line of text.split(/\r?\n/u)) {
    const match = /\]\s+"([^"]{1,200})"\s+\(audio\)/u.exec(line);
    if (match && desktopAudioPattern.test(match[1]!))
      return {
        id: "desktop-audio",
        label: "Computer sound",
        format: "dshow",
        device: match[1]!,
      };
  }
  return null;
}

/** Windows DirectShow audio devices from `ffmpeg -list_devices true -f dshow`. */
export function parseDshowAudio(text: string): AudioInput[] {
  const inputs: AudioInput[] = [];
  for (const line of text.split(/\r?\n/u)) {
    const match = /\]\s+"([^"]{1,200})"\s+\(audio\)/u.exec(line);
    if (!match || desktopAudioPattern.test(match[1]!)) continue;
    inputs.push({
      id: `dshow-${inputs.length + 1}`,
      label: match[1]!,
      format: "dshow",
      device: match[1]!,
    });
  }
  return inputs;
}

/** Windows DirectShow video devices from `ffmpeg -list_devices true -f dshow`. */
export function parseDshowVideo(text: string): VideoInput[] {
  const inputs: VideoInput[] = [];
  for (const line of text.split(/\r?\n/u)) {
    const match = /\]\s+"([^"]{1,200})"\s+\(video\)/u.exec(line);
    if (!match) continue;
    inputs.push({
      id: `dshow-video-${inputs.length + 1}`,
      label: match[1]!,
      format: "dshow",
      device: match[1]!,
    });
  }
  return inputs;
}

/** Labelled synthetic camera for repeatable tests; never a real device. */
export const testPatternCamera: VideoInput = Object.freeze({
  id: "test-pattern-camera",
  label: "Test pattern (not a camera)",
  format: "test_pattern",
  device: "smptebars",
});

/** Labelled synthetic microphone for repeatable tests; never a real device. */
export const testToneInput: AudioInput = Object.freeze({
  id: "test-tone",
  label: "Test tone (not a microphone)",
  format: "test_tone",
  device: "sine",
});

/** Labelled synthetic computer sound for repeatable tests. */
export const testDesktopInput: AudioInput = Object.freeze({
  id: "desktop-audio",
  label: "Test tone (not computer sound)",
  format: "test_desktop_tone",
  device: "sine",
});

export interface StreamStart {
  videoStartSeconds: number;
  audioStartSeconds: number | null;
}

/**
 * FFmpeg filter that aligns captured audio to the first video frame with
 * exact samples: leading audio is trimmed, missing audio is zero-padded.
 */
export function audioAlignmentFilter(start: StreamStart): string {
  if (start.audioStartSeconds === null) return "anull";
  const offset = Math.round(
    (start.audioStartSeconds - start.videoStartSeconds) * captureSampleRate,
  );
  if (offset > 0) return `adelay=delays=${offset}S:all=1,asetpts=N/SR/TB`;
  if (offset < 0) return `atrim=start_sample=${-offset},asetpts=N/SR/TB`;
  return "asetpts=N/SR/TB";
}

/**
 * Wall-clock start of each input from FFmpeg's input headers
 * ("Input #0, x11grab ..." followed by "Duration: N/A, start: 1791...").
 * Each input's timestamps are rebased to zero in the output, so these starts
 * are the only record of how far apart the sources began.
 */
export function parseInputStarts(stderr: string): number[] {
  const starts: number[] = [];
  let current = -1;
  for (const line of stderr.split(/\r?\n/u)) {
    const input = /^Input #(\d+),/u.exec(line);
    if (input) {
      current = Number(input[1]);
      continue;
    }
    const start = /start: (-?\d+(?:\.\d+)?)/u.exec(line);
    if (start && current >= 0 && starts[current] === undefined)
      starts[current] = Number(start[1]);
  }
  return starts;
}

/**
 * FFmpeg arguments for the camera preview in the recording dialog: the same
 * device as a take, read at a low rate and written as a stream of small JPEG
 * pictures to stdout. Nothing is saved.
 */
export function cameraPreviewArguments(camera: VideoInput): string[] {
  const input = cameraInputArguments(camera);
  return [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    ...input,
    "-an",
    "-vf",
    "fps=6,scale=480:-2",
    "-c:v",
    "mjpeg",
    "-q:v",
    "6",
    "-f",
    "mjpeg",
    "pipe:1",
  ];
}

/**
 * Splits a stream of concatenated JPEG pictures. Returns the complete
 * pictures found and the bytes left over for the next chunk.
 */
export function splitJpegStream(buffer: Buffer): {
  frames: Buffer[];
  rest: Buffer;
} {
  const frames: Buffer[] = [];
  let at = 0;
  for (;;) {
    const start = buffer.indexOf(Buffer.from([0xff, 0xd8]), at);
    if (start < 0) return { frames, rest: Buffer.alloc(0) };
    const end = buffer.indexOf(Buffer.from([0xff, 0xd9]), start + 2);
    if (end < 0) return { frames, rest: buffer.subarray(start) };
    frames.push(buffer.subarray(start, end + 2));
    at = end + 2;
  }
}

/**
 * The FFmpeg input for a camera: its device and the picture it is asked
 * for. Shared by a take and by the preview, so both open it the same way.
 */
export function cameraInputArguments(camera: VideoInput): string[] {
  const mode =
    camera.mode === undefined
      ? {
          width: cameraCapture.width,
          height: cameraCapture.height,
          frameRate: cameraCapture.frameRate,
        }
      : camera.mode;
  const picture = mode
    ? [
        ...(mode.codec === "mjpeg" ? ["-vcodec", "mjpeg"] : []),
        "-framerate",
        String(mode.frameRate),
        "-video_size",
        `${mode.width}x${mode.height}`,
      ]
    : [];
  if (camera.format === "test_pattern") {
    const size = `${mode?.width ?? cameraCapture.width}x${mode?.height ?? cameraCapture.height}`;
    // Labelled synthetic camera for repeatable tests; never a real device.
    return [
      "-f",
      "lavfi",
      "-i",
      `smptebars=size=${size}:rate=${mode?.frameRate ?? cameraCapture.frameRate},realtime`,
    ];
  }
  if (camera.format === "dshow")
    return [
      "-f",
      "dshow",
      // A camera that delivers faster than it is read must not drop frames.
      "-rtbufsize",
      "512M",
      ...picture,
      "-i",
      `video=${camera.device}`,
    ];
  if (camera.format === "avfoundation")
    return ["-f", "avfoundation", ...picture, "-i", `${camera.device}:none`];
  return ["-f", "v4l2", ...picture, "-i", camera.device];
}

/**
 * The modes a DirectShow camera reports (`-list_options true`): each line
 * names a codec or pixel format and the largest size and rate it allows.
 */
export function parseDshowModes(text: string): CameraMode[] {
  const modes: CameraMode[] = [];
  for (const line of text.split(/\r?\n/u)) {
    const match =
      /(?:vcodec=(\w+)|pixel_format=(\w+)).*?max s=(\d{2,5})x(\d{2,5}) fps=([\d.]+)/u.exec(
        line,
      );
    if (!match) continue;
    const width = Number(match[3]);
    const height = Number(match[4]);
    const frameRate = Number(match[5]);
    if (!(width > 0 && height > 0 && frameRate > 0)) continue;
    modes.push({
      width,
      height,
      frameRate,
      ...(match[1] === "mjpeg" ? { codec: "mjpeg" as const } : {}),
    });
  }
  return modes;
}

/**
 * The picture to ask a camera for: 1280 by 720 at 30 when it can, otherwise
 * the size closest to 720p that keeps at least 24 frames a second, otherwise
 * its fastest mode. Null when it reported nothing (its own default is used).
 */
export function chooseCameraMode(
  modes: readonly CameraMode[],
): CameraMode | null {
  if (modes.length === 0) return null;
  const smooth = modes.filter((mode) => mode.frameRate >= 23.9);
  const pool = smooth.length > 0 ? smooth : modes;
  const rank = (mode: CameraMode): number => {
    if (mode.width === 1280 && mode.height === 720) return 0;
    if (mode.height > 720 && mode.height <= 1080)
      return 1 + mode.height / 10_000;
    if (mode.height < 720) return 3 - mode.height / 10_000;
    return 5 + mode.height / 10_000;
  };
  const best = [...pool].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      // Same size: the compressed picture usually reaches the higher rate.
      b.frameRate - a.frameRate ||
      (a.codec === "mjpeg" ? -1 : 1),
  )[0]!;
  return {
    width: best.width,
    height: best.height,
    frameRate: Math.min(30, Math.floor(best.frameRate + 0.01)),
    ...(best.codec ? { codec: best.codec } : {}),
  };
}
