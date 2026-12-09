import assert from "node:assert/strict";
import test from "node:test";
import {
  handOverLeadUs,
  reachesBoundary,
} from "../../apps/desktop/renderer/playback-boundary.ts";

const frameUs = 1_000_000 / 30;

/**
 * Plays a clip of `sourceEndUs` frame by frame as a video element would and
 * returns the last source time that could have been presented, given that the
 * frame callback only runs `lateFrames` presented frames after the frame it
 * reports and the pause lands a further `pauseFrames` later.
 */
function lastPresented(
  sourceEndUs: number,
  speed: number,
  lateFrames: number,
  pauseFrames: number,
): number {
  const step = frameUs * speed;
  let sourceUs = 0;
  for (;;) {
    if (reachesBoundary(sourceUs, { sourceEndUs, speed }, frameUs))
      return sourceUs + (lateFrames + pauseFrames) * step;
    sourceUs += step;
  }
}

test("the hand-over starts early enough that removed footage is never presented", () => {
  // A cut leaves removed footage from sourceEndUs on. Frames are kept while
  // their time is below it.
  // The callback and the pause together may take up to one displayed frame.
  for (const speed of [1, 1.5, 2, 4])
    for (const [late, pause] of [
      [0, 0],
      [1, 0],
      [0, 1],
    ] as const) {
      const end = 30 * frameUs;
      const presented = lastPresented(end, speed, late, pause);
      assert.ok(
        presented < end - 1,
        `speed ${speed}, callback ${late} late, pause ${pause} late: ${presented} reaches ${end}`,
      );
    }
});

test("a clip still plays almost all of its frames before handing over", () => {
  const end = 30 * frameUs;
  let sourceUs = 0;
  let shown = 0;
  while (!reachesBoundary(sourceUs, { sourceEndUs: end }, frameUs)) {
    sourceUs += frameUs;
    shown++;
  }
  // 30 frames; the last two are not waited for.
  assert.ok(shown >= 27 && shown <= 29, `${shown} frames shown`);
  assert.ok(handOverLeadUs(frameUs) < 3 * frameUs);
});

test("the old rule was too late: it only fired on the last kept frame", () => {
  const end = 30 * frameUs;
  const old = (sourceUs: number) => sourceUs + frameUs > end - frameUs / 2;
  // The last kept frame is at end - frameUs; a callback one frame late has
  // already let the first removed frame (at end) through.
  assert.equal(old(end - 2 * frameUs), false);
  assert.equal(old(end - frameUs), true);
  assert.equal(
    reachesBoundary(end - 2 * frameUs, { sourceEndUs: end }, frameUs),
    true,
  );
});

test("sped-up clips lead by their own speed and short clips hand over at once", () => {
  assert.equal(handOverLeadUs(frameUs, 1), 2.5 * frameUs);
  assert.equal(handOverLeadUs(frameUs, 2), 4.5 * frameUs);
  // A speed below one never shrinks the lead.
  assert.equal(handOverLeadUs(frameUs, 0.5), 2.5 * frameUs);
  assert.equal(reachesBoundary(0, { sourceEndUs: 2 * frameUs }, frameUs), true);
});
