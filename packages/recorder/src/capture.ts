/**
 * Native capture adapter: FFmpeg command lines and parsers for lossless
 * screen and microphone capture. Video is captured at a constant frame rate
 * into FFV1 and audio into 16-bit PCM; FFmpeg's duplicate/drop counters are
 * the dropped-frame evidence. No browser MediaRecorder path is used, because
 * it cannot provide lossless samples.
 */
import {
  leanCameraBitsPerSecond,
  leanScreenBitsPerSecond,
  waitingBitsPerSecond,
} from "../../domain/src/recording-rates.ts";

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
  /**
   * Every picture the camera reported (Windows), so a take that wants a
   * larger one (the lean preset records 1080p) can choose again.
   */
  modes?: CameraMode[];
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

/** The hardware video encoders a take can use (FFmpeg encoder names). */
export type HardwareEncoder =
  | "h264_amf"
  | "h264_nvenc"
  | "h264_qsv"
  | "hevc_amf"
  | "hevc_nvenc"
  | "hevc_qsv"
  /**
   * OpenH264, the software H.264 encoder in the bundled LGPL FFmpeg: the
   * last choice, so a computer with no working hardware encoder still
   * records the small format instead of being offered lossless.
   */
  | "libopenh264"
  /** x264, where the FFmpeg in use has it (not the bundled Windows build). */
  | "libx264";

export type VideoCodec = "h264" | "hevc";

/**
 * How the screen (and camera) are stored. `lossless` is FFV1 (the project's
 * lossless boundary, docs/44). `high_quality` is an explicit, user-chosen
 * lossy mode: a hardware encoder at constant quantiser (no rate control, so
 * quality does not vary with the scene), closed GOPs, 4:2:0, tagged BT.709.
 */
export type CaptureFormat =
  | { quality: "lossless" }
  | {
      quality: "high_quality";
      encoder: HardwareEncoder;
      /**
       * `lean`: a bitrate cap (recording-rates.ts) instead of a constant
       * quantiser. `waiting`: the same cap at the fixed Waiting rate (5 fps,
       * screen only). Everything else of the hardware preset is the same.
       */
      rate?: "lean" | "waiting";
    };

export const losslessFormat: CaptureFormat = Object.freeze({
  quality: "lossless",
});

/**
 * Constant quantisers, from the owner's measurements on real footage
 * (h264_amf QP 16 and hevc_amf QP 18 at 1440p60: 0.31 and 0.16 GB a minute on
 * busy 3D game footage). HEVC quantiser steps are a little finer per number,
 * so its figure is two higher for the same look.
 */
export const screenQp: Record<VideoCodec, number> = { h264: 16, hevc: 18 };
/** The camera is smaller and softer; a slightly coarser quantiser is enough. */
export const cameraQp: Record<VideoCodec, number> = { h264: 18, hevc: 20 };

/**
 * The encoder options for the lean preset: variable bitrate with a hard
 * maximum, no B-frames and an IDR every second like the constant-quantiser
 * preset (so the joins and the crash recovery are unchanged). The target and
 * the maximum are the same rate and the buffer two seconds of it, so no
 * stretch of the take runs above the rate the size model plans.
 */
export function cappedEncoderArguments(
  encoder: HardwareEncoder,
  bitsPerSecond: number,
  frameRate: number,
): string[] {
  const codec = encoderCodec(encoder);
  const rate = String(Math.round(bitsPerSecond));
  const buffer = String(Math.round(bitsPerSecond * 2));
  const gop = String(Math.round(frameRate));
  const profile = codec === "h264" ? ["-profile:v", "high"] : [];
  if (encoder === "libx264")
    return x264Arguments(
      ["-b:v", rate, "-maxrate", rate, "-bufsize", buffer],
      gop,
    );
  if (encoder === "libopenh264")
    return openH264Arguments(
      ["-rc_mode", "bitrate", "-b:v", rate, "-maxrate", rate],
      gop,
    );
  if (encoder.endsWith("_amf"))
    return [
      "-c:v",
      encoder,
      "-rc",
      "vbr_peak",
      "-b:v",
      rate,
      "-maxrate",
      rate,
      "-bufsize",
      buffer,
      ...(codec === "h264" ? ["-bf", "0"] : []),
      "-g",
      gop,
      ...profile,
    ];
  if (encoder.endsWith("_nvenc"))
    return [
      "-c:v",
      encoder,
      "-preset",
      "p5",
      "-tune",
      "hq",
      "-rc",
      "vbr",
      "-b:v",
      rate,
      "-maxrate",
      rate,
      "-bufsize",
      buffer,
      "-bf",
      "0",
      "-g",
      gop,
      "-forced-idr",
      "1",
      ...profile,
    ];
  return [
    "-c:v",
    encoder,
    "-preset",
    "medium",
    "-b:v",
    rate,
    "-maxrate",
    rate,
    "-bufsize",
    buffer,
    "-look_ahead",
    "0",
    "-bf",
    "0",
    "-g",
    gop,
    "-idr_interval",
    "0",
    ...profile,
  ];
}

/** The software encoders take planar 4:2:0; the hardware encoders NV12. */
export function encoderPixelFormat(
  encoder: HardwareEncoder,
): "nv12" | "yuv420p" {
  return encoder.startsWith("lib") ? "yuv420p" : "nv12";
}

/** OpenH264's options: the same closed one-second groups, no skipped frames. */
function x264Arguments(rate: string[], gop: string): string[] {
  return [
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    ...rate,
    "-bf",
    "0",
    "-sc_threshold",
    "0",
    "-g",
    gop,
    "-profile:v",
    "high",
  ];
}

function openH264Arguments(rate: string[], gop: string): string[] {
  return [
    "-c:v",
    "libopenh264",
    ...rate,
    "-allow_skip_frames",
    "0",
    "-g",
    gop,
    "-profile:v",
    "high",
  ];
}

export function encoderCodec(encoder: HardwareEncoder): VideoCodec {
  return encoder.startsWith("hevc") ? "hevc" : "h264";
}

/**
 * Where the Windows picture comes from: `gdigrab` (the whole desktop or a
 * part of it, copied through GDI), `ddagrab` (DXGI Desktop Duplication, the
 * GPU's own copy of an output; cheaper at high resolution and frame rate and
 * sees full-screen games) or one window.
 */
export type ScreenGrab =
  | { method: "gdigrab" }
  | {
      method: "ddagrab";
      /** The output's index on the default adapter (`output_idx`). */
      outputIndex: number;
      /** The captured area inside the output. */
      offsetX: number;
      offsetY: number;
      /** The area is the whole output, so no crop is asked for. */
      full: boolean;
    }
  | {
      method: "window";
      /** `0x` hex handle from the window listing, or null to use the title. */
      hwnd: string | null;
      title: string;
    };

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
  /**
   * A small JPEG of the camera, rewritten about eight times a second while
   * the take records, so the recording bar can show the person themselves.
   * It is display only and deleted with the take's working files.
   */
  cameraLivePath?: string;
  /**
   * With both a microphone and computer sound: each is also written, as it
   * arrives, to its own PCM file by the same FFmpeg process that writes the
   * mixed track (no extra capture). Ignored with fewer than two sounds.
   */
  stemOutputPaths?: StemPaths;
  /** 5 is the Waiting preset; 30 and 60 are the others. */
  frameRate: 5 | 24 | 25 | 30 | 60;
  outputPath: string;
  /**
   * Rotate the screen file: `outputPath` ("segment-001.mkv") then names a
   * series, `segment-001-00000.mkv`, `-00001.mkv`, ..., each closed after
   * about this many seconds (cut at a keyframe; the frames and sound run on
   * without a gap). Used by the Waiting preset for unattended takes.
   */
  rotateSeconds?: number;
  /** Lossless FFV1 when absent. */
  format?: CaptureFormat;
  /** Windows only: gdigrab (the whole desktop) when absent. */
  grab?: ScreenGrab;
}

export const captureSampleRate = 48_000;

/** The files of the separate sounds of one segment. */
export interface StemPaths {
  microphone: string;
  computerSound: string;
}

/** Whether a request records the microphone and the computer sound apart as well. */
export function recordsStems(
  request: Pick<SegmentRequest, "microphone" | "desktopAudio">,
): boolean {
  return audioSources(request).length === 2;
}

/**
 * FFmpeg's input numbers of a capture: the sounds, the camera, the screen.
 * FFmpeg opens its inputs one after the other and a camera or microphone can
 * take a second or two; the screen opens last, in a moment, so its picture
 * moves from the first frame instead of standing still until the others came.
 */
export function captureInputs(
  request: Pick<SegmentRequest, "microphone" | "desktopAudio" | "camera">,
): { audio: number[]; camera: number | null; screen: number } {
  const audio = audioSources(request).map((_, index) => index);
  const camera = request.camera ? audio.length : null;
  return { audio, camera, screen: audio.length + (request.camera ? 1 : 0) };
}

/**
 * One extra output per input that never gets a packet while the take runs.
 * FFmpeg holds an input back while all its outputs are more than 0.1 s ahead
 * of the slowest output. Capture devices start at different moments and each
 * counts from its own zero, so the one that started first would be held back
 * for the whole take, and the screen would turn into a few pictures a second.
 * An input that still owes an output its first packet is never held back. The
 * output must have begun, though (FFmpeg reports no progress before that), so
 * its encoder gets one frame and keeps it until the end: MPEG-4 waits for the
 * pictures between two others, AAC for the next block of sound.
 */
function neverHeldBack(inputs: ReturnType<typeof captureInputs>): string[] {
  if (inputs.screen === 0) return [];
  const video = [inputs.screen, inputs.camera].filter(
    (input): input is number => input !== null,
  );
  return [
    ...video.flatMap((input) => [
      "-map",
      `${input}:v:0`,
      "-vf",
      "select='eq(n,0)',scale=64:64",
      "-fps_mode",
      "passthrough",
      "-enc_time_base",
      "1:1000",
      "-c:v",
      "mpeg4",
      "-bf",
      "2",
      "-f",
      "null",
      "-",
    ]),
    ...inputs.audio.flatMap((input) => [
      "-map",
      `${input}:a:0`,
      "-af",
      "asetnsamples=n=1024,aselect='eq(n,0)'",
      "-c:a",
      "aac",
      "-f",
      "null",
      "-",
    ]),
  ];
}

/** Sums the microphone and the computer sound; the limiter only stops clipping. */
export const soundMix =
  "amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.97";

/** The audio inputs of a capture, in FFmpeg input order after the screen. */
export function audioSources(
  request: Pick<SegmentRequest, "microphone" | "desktopAudio">,
): AudioInput[] {
  return [request.microphone, request.desktopAudio ?? null].filter(
    (source): source is AudioInput => source !== null,
  );
}

/**
 * The labelled test screen: a moving pattern, or the file a native test names
 * (URUSHI_TEST_SCREEN_FILE, a plain absolute path) played in a loop.
 */
function testScreenFilter(width: number, height: number, rate: string): string {
  const file = process.env.URUSHI_TEST_SCREEN_FILE;
  return file && /^\/[\w./-]+$/u.test(file)
    ? `movie=${file}:loop=0,setpts=N/FRAME_RATE/TB,fps=${rate},scale=${width}:${height},realtime`
    : `testsrc2=size=${width}x${height}:rate=${rate},realtime`;
}

/**
 * The FFmpeg input for one audio source: its format and device. Shared by a
 * take and by the level meter in the recording dialog, so both open a device
 * the same way.
 */
export function audioInputArguments(source: AudioInput): string[] {
  if (source.format === "test_tone") {
    // Native tests may give the labelled test microphone a speech file
    // (URUSHI_TEST_SPEECH_FILE, a plain absolute path), so a synthetic take
    // can be transcribed and edited; it still never opens a real device.
    const speech = process.env.URUSHI_TEST_SPEECH_FILE;
    if (speech && /^\/[\w./-]+$/u.test(speech))
      return [
        "-f",
        "lavfi",
        "-i",
        `amovie=${speech}:loop=0,aresample=${captureSampleRate},aformat=channel_layouts=mono,arealtime`,
      ];
    return [
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=440:sample_rate=${captureSampleRate},arealtime`,
    ];
  }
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

const windowHandle = /^0x[0-9a-f]{1,16}$/u;

/** The grab a failed start falls back to, or null when there is none. */
export function fallbackGrab(grab: ScreenGrab | undefined): ScreenGrab | null {
  if (grab?.method === "ddagrab") return { method: "gdigrab" };
  if (grab?.method === "window" && grab.hwnd !== null)
    return { method: "window", hwnd: null, title: grab.title };
  return null;
}

/** The Windows screen input for the chosen grab (see `ScreenGrab`). */
function windowsVideoInput(
  request: SegmentRequest,
  width: number,
  height: number,
  rate: string,
): string[] {
  const grab = request.grab ?? { method: "gdigrab" };
  // The screen devices state their own size and format, so FFmpeg need not
  // read ahead before it starts (measured ~0.15 s faster).
  const noProbe = ["-analyzeduration", "0", "-probesize", "32"];
  if (grab.method === "ddagrab") {
    for (const value of [grab.outputIndex, grab.offsetX, grab.offsetY])
      if (!Number.isSafeInteger(value) || value < 0 || value > 65_535)
        throw new Error("The screen output is not valid.");
    // The frames are Direct3D textures; they are copied to memory as BGRA,
    // which is also what gdigrab delivers, so everything after is shared.
    const area = grab.full
      ? ""
      : `:video_size=${width}x${height}:offset_x=${grab.offsetX}:offset_y=${grab.offsetY}`;
    return [
      // lavfi gives frame-count timestamps; the wall clock makes them real,
      // so the audio offset can be measured as for every other screen input.
      "-use_wallclock_as_timestamps",
      "1",
      "-f",
      "lavfi",
      "-i",
      `ddagrab=output_idx=${grab.outputIndex}:framerate=${rate}:draw_mouse=1:allow_fallback=1${area},hwdownload,format=bgra`,
    ];
  }
  if (grab.method === "window") {
    if (grab.hwnd !== null && !windowHandle.test(grab.hwnd))
      throw new Error("The window is not valid.");
    if (
      grab.title.length < 1 ||
      grab.title.length > 200 ||
      /[\u0000-\u001f\u007f]/u.test(grab.title)
    )
      throw new Error("The window is not valid.");
    return [
      ...noProbe,
      "-f",
      "gdigrab",
      "-framerate",
      rate,
      "-draw_mouse",
      "1",
      "-i",
      grab.hwnd !== null ? `hwnd=${grab.hwnd}` : `title=${grab.title}`,
    ];
  }
  return [
    ...noProbe,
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
}

/** The colour description of a lossless take: sRGB samples, full range. */
export const losslessColorArguments = [
  "-color_range",
  "pc",
  "-colorspace",
  "rgb",
  "-color_primaries",
  "bt709",
  "-color_trc",
  "iec61966-2-1",
] as const;

/**
 * The colour description of a high-quality take: 4:2:0, the BT.709 matrix,
 * primaries and transfer, limited range: the HD video description every
 * player and the library's preview path know. The lossless path declares the
 * screen's sRGB transfer instead; sRGB and BT.709 differ slightly in the
 * darkest tones, which is part of choosing a lossy preset.
 */
export const hardwareColorArguments = [
  "-color_range",
  "tv",
  "-colorspace",
  "bt709",
  "-color_primaries",
  "bt709",
  "-color_trc",
  "bt709",
] as const;

export function colorArguments(format: CaptureFormat | undefined): string[] {
  return [
    ...(format?.quality === "high_quality"
      ? hardwareColorArguments
      : losslessColorArguments),
  ];
}

/**
 * The video filter of the screen file. Lossless only restates the frames'
 * tags (samples untouched). High quality converts RGB to 4:2:0 in software
 * with an explicit BT.709 limited-range matrix, because the hardware
 * encoders' own RGB input was measured here (AMF, 2026-12-09) to convert with
 * the full-range matrix and write no colour tags, and Direct3D's
 * `scale_d3d11` could not be verified with synthetic frames.
 */
export function screenFilter(request: {
  format?: CaptureFormat | undefined;
  grab?: ScreenGrab | undefined;
}): string {
  // A window has whatever size it has; 4:2:0 and sharing exports need even.
  const even =
    request.grab?.method === "window"
      ? "crop=trunc(iw/2)*2:trunc(ih/2)*2,"
      : "";
  const rgb =
    "setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=gbr:range=pc";
  if (request.format?.quality !== "high_quality") return `${even}${rgb}`;
  return [
    `${even}format=bgra`,
    rgb,
    "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int",
    "setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv",
    `format=${encoderPixelFormat(request.format.encoder)}`,
  ].join(",");
}

/**
 * The encoder options for one hardware encoder: constant quantiser, no
 * B-frames and an IDR every second, so every group of pictures is closed and
 * independent (segments from Pause/Resume join by stream copy, a take cut
 * short by a crash still plays up to its last second).
 */
export function hardwareEncoderArguments(
  encoder: HardwareEncoder,
  qp: number,
  frameRate: number,
): string[] {
  const codec = encoderCodec(encoder);
  const q = String(qp);
  const gop = String(Math.round(frameRate));
  const profile = codec === "h264" ? ["-profile:v", "high"] : [];
  if (encoder === "libx264") return x264Arguments(["-qp", q], gop);
  if (encoder === "libopenh264")
    return openH264Arguments(
      ["-rc_mode", "quality", "-qmin", q, "-qmax", q, "-b:v", "0"],
      gop,
    );
  if (encoder.endsWith("_amf"))
    return [
      "-c:v",
      encoder,
      "-rc",
      "cqp",
      "-qp_i",
      q,
      "-qp_p",
      q,
      ...(codec === "h264" ? ["-qp_b", q, "-bf", "0"] : []),
      "-g",
      gop,
      ...profile,
    ];
  if (encoder.endsWith("_nvenc"))
    return [
      "-c:v",
      encoder,
      "-preset",
      "p5",
      "-tune",
      "hq",
      "-rc",
      "constqp",
      "-qp",
      q,
      "-bf",
      "0",
      "-g",
      gop,
      "-forced-idr",
      "1",
      ...profile,
    ];
  return [
    "-c:v",
    encoder,
    "-preset",
    "medium",
    "-global_quality",
    q,
    "-look_ahead",
    "0",
    "-bf",
    "0",
    "-g",
    gop,
    "-idr_interval",
    "0",
    ...profile,
  ];
}

/** The screen file's encoder, filter and tags (everything between input and file). */
function screenEncodeArguments(request: SegmentRequest): string[] {
  const format = request.format;
  const filter = ["-vf", screenFilter(request)];
  if (format?.quality === "high_quality")
    return [
      ...filter,
      ...(format.rate === "waiting"
        ? cappedEncoderArguments(
            format.encoder,
            waitingBitsPerSecond(encoderCodec(format.encoder)),
            request.frameRate,
          )
        : format.rate === "lean"
          ? cappedEncoderArguments(
              format.encoder,
              leanScreenBitsPerSecond(
                encoderCodec(format.encoder),
                captureSize(request.display).width,
                captureSize(request.display).height,
                request.frameRate,
              ),
              request.frameRate,
            )
          : hardwareEncoderArguments(
              format.encoder,
              screenQp[encoderCodec(format.encoder)],
              request.frameRate,
            )),
      "-pix_fmt",
      encoderPixelFormat(format.encoder),
      ...colorArguments(format),
    ];
  return [
    // Tags the frames themselves: encoder options alone do not reach the
    // file in every FFmpeg build. The samples are not touched.
    ...filter,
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
    ...colorArguments(format),
  ];
}

/** The picture size a camera is asked for (its mode, else the standard). */
export function cameraPicture(camera: VideoInput | null | undefined): {
  width: number;
  height: number;
} {
  const mode = camera?.mode;
  return mode
    ? { width: mode.width, height: mode.height }
    : { width: cameraCapture.width, height: cameraCapture.height };
}

/**
 * The camera's hardware encoder options: the lean cap for its own picture
 * size (at most 1080p's rate), or the constant quantiser. The camera file is
 * always written at its own 30 fps rate of GOP (one second).
 */
export function cameraRateArguments(
  format: Extract<CaptureFormat, { quality: "high_quality" }>,
  camera: VideoInput | null | undefined,
  frameRate: number,
): string[] {
  const codec = encoderCodec(format.encoder);
  if (format.rate === "lean") {
    const size = cameraPicture(camera);
    return cappedEncoderArguments(
      format.encoder,
      leanCameraBitsPerSecond(codec, size.width, size.height),
      frameRate,
    );
  }
  return hardwareEncoderArguments(format.encoder, cameraQp[codec], frameRate);
}

/** The camera file's encoder and pixel format. */
function cameraEncodeArguments(request: SegmentRequest): string[] {
  const format = request.format;
  if (format?.quality === "high_quality")
    return [
      "-vf",
      `format=${encoderPixelFormat(format.encoder)}`,
      ...cameraRateArguments(format, request.camera, request.frameRate),
      "-pix_fmt",
      encoderPixelFormat(format.encoder),
    ];
  return [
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
  ];
}

/** "segment-001.mkv" becomes the part pattern "segment-001-%05d.mkv". */
export function partTemplate(outputPath: string): string {
  return outputPath.replace(/\.mkv$/u, "-%05d.mkv");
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
      video = windowsVideoInput(request, width, height, rate);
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
        testScreenFilter(width, height, rate),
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
  const inputs = captureInputs(request);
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
    ...audio,
    ...cameraInput,
    "-thread_queue_size",
    "1024",
    ...video,
    // Two sources (microphone and computer sound) are summed into one track;
    // the limiter only acts when the sum would clip.
    ...(sources.length === 2
      ? ["-filter_complex", `[0:a:0][1:a:0]${soundMix}[mix]`]
      : []),
    "-map",
    `${inputs.screen}:v:0`,
    ...(hasAudio ? ["-map", sources.length === 2 ? "[mix]" : "0:a:0"] : []),
    "-fps_mode",
    "cfr",
    "-r",
    rate,
    ...screenEncodeArguments(request),
    ...(hasAudio
      ? ["-c:a", "pcm_s16le", "-ar", String(captureSampleRate)]
      : []),
    ...(request.rotateSeconds
      ? [
          "-f",
          "segment",
          "-segment_time",
          String(Math.max(1, Math.round(request.rotateSeconds))),
          "-segment_format",
          "matroska",
          "-reset_timestamps",
          "1",
          "-segment_start_number",
          "0",
          partTemplate(request.outputPath),
        ]
      : ["-f", "matroska", request.outputPath]),
    // The camera goes into a second, lossless file of its own, at the
    // screen's constant rate.
    ...(camera
      ? [
          "-map",
          `${inputs.camera}:v:0`,
          "-an",
          "-fps_mode",
          "cfr",
          "-r",
          rate,
          ...cameraEncodeArguments(request),
          "-f",
          "matroska",
          request.cameraOutputPath!,
        ]
      : []),
    ...(camera && request.cameraLivePath
      ? [
          "-map",
          `${inputs.camera}:v:0`,
          "-an",
          "-vf",
          "fps=8,scale=320:-2",
          "-c:v",
          "mjpeg",
          "-q:v",
          "7",
          "-update",
          "1",
          "-f",
          "image2",
          request.cameraLivePath,
        ]
      : []),
    // The microphone and the computer sound, each as its own 16-bit PCM
    // file: the same decoded samples the mix is made from, written by this
    // process (one capture, three audio outputs).
    ...(request.stemOutputPaths && recordsStems(request)
      ? stemOutputArguments(request.stemOutputPaths)
      : []),
    ...neverHeldBack(inputs),
  ];
}

/** The two extra audio outputs (input 0 is the microphone, 1 the computer sound). */
function stemOutputArguments(stems: StemPaths): string[] {
  const output = (input: number, path: string): string[] => [
    "-map",
    `${input}:a:0`,
    "-vn",
    "-c:a",
    "pcm_s16le",
    "-ar",
    String(captureSampleRate),
    // Small clusters, written out at once, so a crash costs at most the
    // last half second of a separate sound (Matroska keeps a cluster in
    // memory until it is full, and the file buffer holds 256 KiB more).
    "-cluster_time_limit",
    "500",
    "-cluster_size_limit",
    "65536",
    "-flush_packets",
    "1",
    "-f",
    "matroska",
    path,
  ];
  return [...output(0, stems.microphone), ...output(1, stems.computerSound)];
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
 * device as a take, read at 24 pictures a second and written as a stream of small JPEG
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
    // Smooth enough to see yourself move; small enough to pass quickly.
    "fps=24,scale=640:-2",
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
  target: 720 | 1080 = 720,
): CameraMode | null {
  if (modes.length === 0) return null;
  const smooth = modes.filter((mode) => mode.frameRate >= 23.9);
  const pool = smooth.length > 0 ? smooth : modes;
  const rank = (mode: CameraMode): number => {
    // The lean preset records 1080p: exactly that when offered, else the
    // closest below it (never above: the rate is capped at 1080p).
    if (target === 1080) {
      if (mode.height === 1080 && mode.width === 1920) return 0;
      if (mode.height < 1080) return 1 + (1080 - mode.height) / 10_000;
      return 5 + mode.height / 10_000;
    }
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
