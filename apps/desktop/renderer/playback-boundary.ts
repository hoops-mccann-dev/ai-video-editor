/**
 * Where a playing clip hands over to the next one. A cut leaves the removed
 * footage right after the clip's last kept frame in the same file, so the
 * element that is playing must stop before it presents that footage.
 *
 * A frame callback runs after its frame is already on screen, and a pause
 * takes effect a little later still; waiting for the last kept frame is
 * therefore too late and shows a frame of the removed part. The hand-over
 * starts two displayed frames early instead, in the clip's own speed (a
 * 2x clip shows a frame every two frames of source). The last one or two
 * kept frames of a clip are dropped from the preview; export is unaffected.
 */
export interface BoundaryClip {
  sourceEndUs: number;
  speed?: number;
}

/** Source microseconds of lead before the clip's end at which to hand over. */
export function handOverLeadUs(frameUs: number, speed = 1): number {
  return 2 * Math.max(1, speed) * frameUs + frameUs / 2;
}

/** True when the frame just shown at `sourceUs` is the one to hand over after. */
export function reachesBoundary(
  sourceUs: number,
  clip: BoundaryClip,
  frameUs: number,
): boolean {
  return sourceUs > clip.sourceEndUs - handOverLeadUs(frameUs, clip.speed ?? 1);
}
