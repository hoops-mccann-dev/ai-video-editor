/**
 * The "smaller files" (lean) recording preset: the screen and the camera are
 * encoded by a hardware encoder with a bitrate cap instead of a constant
 * quantiser, so the size of an hour is known beforehand (a quantiser makes it
 * follow the picture: about 11 GB an hour at 1080p for the screen and 28 GB for
 * a 1080p camera, too much for one drive over a day of filming).
 *
 * The figures are the owner's planning decision (2026-12-17), not a
 * measurement: 12 Mbit/s for a 1080p30 screen and 6 Mbit/s for a 1080p30
 * camera in HEVC, H.264 at about 1.4 times the rate for the same look. The
 * recorder builds its encoder arguments from the same functions the size model
 * uses, so what the dialog says an hour costs is what the encoder is told.
 */

export type LeanCodec = "h264" | "hevc";

const pixels1080 = 1920 * 1080;

/** Screen at 1080p30 in HEVC, bits per second. */
export const leanScreenBitsPerSecond1080p = 12_000_000;

/** Camera at 1080p30 in HEVC, bits per second. */
export const leanCameraBitsPerSecond1080p = 6_000_000;

/** H.264 needs about this many times the HEVC rate for the same look. */
export const leanH264Factor = 1.4;

/** A 60 fps screen gets this many times the 30 fps rate. */
export const leanSixtyFpsFactor = 1.5;

function whole(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0)
    throw new Error(`The ${name} must be more than zero.`);
  return value;
}

/** Bits per second the screen file may use: scaled by pixel count and rate. */
export function leanScreenBitsPerSecond(
  codec: LeanCodec,
  width: number,
  height: number,
  frameRate: number,
): number {
  const scale = (whole(width, "width") * whole(height, "height")) / pixels1080;
  return Math.round(
    leanScreenBitsPerSecond1080p *
      scale *
      (whole(frameRate, "frame rate") > 30 ? leanSixtyFpsFactor : 1) *
      (codec === "h264" ? leanH264Factor : 1),
  );
}

/**
 * Bits per second the camera file may use. The camera is recorded at its own
 * size, scaled by pixel count, and a picture larger than 1080p is planned
 * (and capped) as 1080p. Camera files are 30 fps.
 */
export function leanCameraBitsPerSecond(
  codec: LeanCodec,
  width: number,
  height: number,
): number {
  const scale = Math.min(
    1,
    (whole(width, "width") * whole(height, "height")) / pixels1080,
  );
  return Math.round(
    leanCameraBitsPerSecond1080p *
      scale *
      (codec === "h264" ? leanH264Factor : 1),
  );
}

/**
 * The "Waiting" preset: hours of a screen that hardly changes (a long render,
 * a stream to keep an eye on), recorded at a fixed 5 frames a second and about
 * 1 Mbit/s of HEVC (H.264 at the usual 1.4 times), screen only. The rate does
 * not follow the picture size: the content is static, and the owner planned
 * the day on this figure (2026-12-17), not on a measurement.
 */
export const waitingFrameRate = 5;
export const waitingScreenBitsPerSecond = 1_000_000;

/**
 * An unattended Waiting take is written as closed files of this many seconds
 * (the capture rotates them without a gap), so a crash, a power cut or a full
 * drive costs at most the current five minutes and every earlier file plays
 * on its own.
 */
export const waitingSegmentSeconds = 300;

/** Bits per second the Waiting screen file may use. */
export function waitingBitsPerSecond(codec: LeanCodec): number {
  return Math.round(
    waitingScreenBitsPerSecond * (codec === "h264" ? leanH264Factor : 1),
  );
}
