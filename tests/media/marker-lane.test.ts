import assert from "node:assert/strict";
import test from "node:test";
import {
  currentMarkerIndex,
  fitMarkerLabels,
  markerLabel,
  nextMarker,
  previousMarker,
} from "../../packages/domain/src/marker-lane.ts";

const markers = [
  { timelineUs: 1_000_000 },
  { timelineUs: 4_000_000 },
  { timelineUs: 9_000_000 },
];

test("a marker is labelled by its note, else by its place in the order", () => {
  assert.equal(markerLabel("Intro", 0), "Intro");
  assert.equal(markerLabel("  padded  ", 0), "padded");
  assert.equal(markerLabel(null, 1), "Marker 2");
  assert.equal(markerLabel("   ", 2), "Marker 3");
});

test("the current marker is the last at or before the playhead", () => {
  assert.equal(currentMarkerIndex(markers, 0), -1);
  assert.equal(currentMarkerIndex(markers, 1_000_000), 0);
  assert.equal(currentMarkerIndex(markers, 3_900_000), 0);
  assert.equal(currentMarkerIndex(markers, 4_000_000), 1);
  assert.equal(currentMarkerIndex(markers, 99_000_000), 2);
  assert.equal(currentMarkerIndex([], 5), -1);
});

test("a playhead just short of a marker still counts as on it", () => {
  assert.equal(currentMarkerIndex(markers, 3_960_000), 1);
  assert.equal(currentMarkerIndex(markers, 3_900_000), 0);
});

test("previous and next skip the marker the playhead is on", () => {
  assert.equal(previousMarker(markers, 0), undefined);
  assert.equal(previousMarker(markers, 1_000_000), undefined);
  assert.equal(previousMarker(markers, 4_000_000), markers[0]);
  assert.equal(previousMarker(markers, 5_000_000), markers[1]);
  assert.equal(nextMarker(markers, 0), markers[0]);
  assert.equal(nextMarker(markers, 1_000_000), markers[1]);
  assert.equal(nextMarker(markers, 9_000_000), undefined);
  assert.equal(nextMarker(markers, 8_960_000), undefined);
  assert.equal(previousMarker([], 5), undefined);
  assert.equal(nextMarker([], 5), undefined);
});

test("labels that would collide are cut or hidden, never overlapping", () => {
  const options = { charWidth: 6, flagWidth: 12, gap: 6 };
  const fitted = fitMarkerLabels(
    [
      { x: 0, label: "Marker 1" },
      { x: 60, label: "A long note about the moment" },
      { x: 70, label: "Marker 3" },
      { x: 300, label: "Marker 4" },
    ],
    400,
    options,
  );
  // 60 - 12 - 6 = 42px: seven characters, so the first is cut.
  assert.equal(fitted[0], "Marker…");
  // 10px to the next flag: nothing fits.
  assert.equal(fitted[1], null);
  assert.equal(fitted[2], "Marker 3");
  assert.equal(fitted[3], "Marker 4");
  // Every shown label ends before the next flag.
  for (const [index, label] of fitted.entries()) {
    if (label === null) continue;
    const next = [0, 60, 70, 300, 400][index + 1]!;
    const x = [0, 60, 70, 300][index]!;
    assert.ok(x + 12 + 6 + label.length * 6 <= next + 6);
  }
});

test("the last label stops at the lane's end", () => {
  const options = { charWidth: 6, flagWidth: 12, gap: 6 };
  assert.deepEqual(
    fitMarkerLabels([{ x: 90, label: "Marker 9" }], 120, options),
    [null],
  );
  assert.deepEqual(
    fitMarkerLabels([{ x: 40, label: "Marker 9" }], 120, options),
    ["Marker 9"],
  );
});
