import assert from "node:assert/strict";
import test from "node:test";
import {
  assertManualGainRemoveRequest,
  assertManualGainRequest,
  assertProjectDraftView,
} from "../../packages/domain/src/project-view.ts";
import {
  decodePeaks,
  formatDb,
  gainBands,
  gainPart,
  gainRows,
  laneColumns,
  shortTime,
  type DecodedPeaks,
  type LaneClip,
} from "../../packages/domain/src/waveform-lane.ts";
import type { GainRange } from "../../packages/domain/src/gain.ts";

function peaksOf(pairs: [number, number][]): DecodedPeaks {
  return {
    peaksPerSecond: 100,
    count: pairs.length,
    data: Int8Array.from(pairs.flat()),
  };
}
const clip = (
  sourceId: string,
  timelineStartUs: number,
  timelineEndUs: number,
  sourceStartUs: number,
  sourceEndUs: number,
  speed?: number,
): LaneClip => ({
  sourceId,
  timelineStartUs,
  timelineEndUs,
  sourceStartUs,
  sourceEndUs,
  ...(speed ? { speed } : {}),
});
const gain = (id: string, from: number, to: number, db: number): GainRange => ({
  gain_id: id,
  source_id: "src-a",
  source_start_us: from,
  source_end_us: to,
  gain_db: db,
});

test("peaks decode from base64 signed bytes and empty summaries are absent", () => {
  const bytes = Buffer.from(Int8Array.from([-128, 127, -5, 6]).buffer);
  const decoded = decodePeaks({
    peaks_per_second: 100,
    count: 2,
    peaks: bytes.toString("base64"),
  });
  assert.deepEqual([...decoded!.data], [-128, 127, -5, 6]);
  assert.equal(decoded!.count, 2);
  assert.equal(
    decodePeaks({ peaks_per_second: 100, count: 0, peaks: "" }),
    null,
  );
  assert.equal(
    decodePeaks({
      peaks_per_second: 100,
      count: 3,
      peaks: bytes.toString("base64"),
    }),
    null,
  );
});

test("columns follow the edit: cuts skip source time and speed reads further", () => {
  // Ten peaks of 10 ms; each one has a distinct level so the mapping shows.
  const summary = peaksOf(
    Array.from({ length: 10 }, (_, i): [number, number] => [-(i + 1), i + 1]),
  );
  const peaks = new Map([["src-a", summary]]);
  // Output 0..30 ms plays source 0..30 ms; then a cut jumps to 70..100 ms.
  const clips = [
    clip("src-a", 0, 30_000, 0, 30_000),
    clip("src-a", 30_000, 60_000, 70_000, 100_000),
  ];
  const columns = laneColumns(clips, peaks, 60_000, 6)!;
  const maxima = Array.from({ length: 6 }, (_, c) => columns[c * 2 + 1]);
  assert.deepEqual(
    maxima.map((value) => Math.round(value! * 127)),
    [1, 2, 3, 8, 9, 10],
  );
  assert.equal(Math.round(columns[0]! * 128), -1);
  // At 2x speed each 10 ms of output covers 20 ms (two peaks) of source.
  const fast = laneColumns(
    [clip("src-a", 0, 50_000, 0, 100_000, 2)],
    peaks,
    50_000,
    5,
  )!;
  assert.deepEqual(
    Array.from({ length: 5 }, (_, c) => Math.round(fast[c * 2 + 1]! * 127)),
    [2, 4, 6, 8, 10],
  );
});

test("columns are flat where a recording has no audio and null with none at all", () => {
  const peaks = new Map([["src-a", peaksOf([[-64, 64]])]]);
  const clips = [
    clip("src-a", 0, 10_000, 0, 10_000),
    clip("src-b", 10_000, 20_000, 0, 10_000),
  ];
  const columns = laneColumns(clips, peaks, 20_000, 2)!;
  assert.ok(columns[1]! > 0.4);
  assert.deepEqual([columns[2], columns[3]], [0, 0]);
  assert.equal(laneColumns(clips, new Map(), 20_000, 2), null);
  assert.equal(laneColumns(clips, peaks, 0, 2), null);
  assert.equal(laneColumns(clips, peaks, 20_000, 0), null);
});

test("db labels use a sign and a real minus", () => {
  assert.equal(formatDb(4), "+4 dB");
  assert.equal(formatDb(-6), "−6 dB");
  assert.equal(formatDb(2.5), "+2.5 dB");
  assert.equal(formatDb(-0.5), "−0.5 dB");
});

test("short times read minutes and seconds with a tenth only when needed", () => {
  assert.equal(shortTime(331_000_000), "5:31");
  assert.equal(shortTime(331_200_000), "5:31.2");
  assert.equal(shortTime(0), "0:00");
  assert.equal(shortTime(59_960_000), "1:00");
});

test("bands and rows map a change through cuts into output time", () => {
  // Source 0..10 s; 4..6 s is cut out, so output 4 s onward is source 6 s on.
  const clips = [
    clip("src-a", 0, 4_000_000, 0, 4_000_000),
    clip("src-a", 4_000_000, 8_000_000, 6_000_000, 10_000_000),
  ];
  const gains = [
    gain("gain-b", 7_000_000, 9_000_000, -6),
    gain("gain-a", 3_000_000, 7_000_000, 4),
    gain("gain-gone", 4_500_000, 5_500_000, 2),
  ];
  const bands = gainBands(gains, clips, 8_000_000);
  // gain-a spans the cut; its two pieces meet and are one stretch.
  const a = bands.filter((band) => band.gainId === "gain-a");
  assert.equal(a.length, 1);
  assert.equal(a[0]!.left, 3 / 8);
  assert.equal(a[0]!.width, 2 / 8);
  assert.equal(a[0]!.label, "+4 dB");
  assert.equal(
    bands.some((band) => band.gainId === "gain-gone"),
    false,
  );
  const rows = gainRows(gains, clips);
  assert.deepEqual(
    rows.map((row) => [row.gainId, row.label, row.range]),
    [
      ["gain-a", "+4 dB", { startUs: 3_000_000, endUs: 5_000_000 }],
      ["gain-b", "−6 dB", { startUs: 5_000_000, endUs: 7_000_000 }],
      ["gain-gone", "+2 dB", undefined],
    ],
  );
  assert.deepEqual(gainBands(gains, clips, 0), []);
});

test("the part is the marks, else the change under the playhead, else two seconds", () => {
  const rows = [
    {
      gainId: "gain-a",
      gainDb: 4,
      label: "+4 dB",
      range: { startUs: 2_000_000, endUs: 4_000_000 },
    },
  ];
  const base = { durationUs: 10_000_000, rows };
  assert.deepEqual(
    gainPart({
      ...base,
      marks: { inUs: 6_000_000, outUs: 8_000_000 },
      headUs: 3_000_000,
    }),
    { gainId: null, startUs: 6_000_000, endUs: 8_000_000 },
  );
  assert.deepEqual(gainPart({ ...base, marks: {}, headUs: 3_000_000 }), {
    gainId: "gain-a",
    startUs: 2_000_000,
    endUs: 4_000_000,
  });
  assert.deepEqual(gainPart({ ...base, marks: {}, headUs: 5_000_000 }), {
    gainId: null,
    startUs: 5_000_000,
    endUs: 7_000_000,
  });
  // Too close to the end, a mark that is too short, or one out of the edit.
  assert.equal(gainPart({ ...base, marks: {}, headUs: 9_950_000 }), undefined);
  assert.deepEqual(
    gainPart({
      ...base,
      marks: { inUs: 1_000_000, outUs: 1_050_000 },
      headUs: 9_000_000,
    }),
    { gainId: null, startUs: 9_000_000, endUs: 10_000_000 },
  );
  assert.equal(
    gainPart({
      ...base,
      marks: { inUs: 9_000_000, outUs: 11_000_000 },
      headUs: 9_990_000,
    }),
    undefined,
  );
});

const head = {
  schema_version: "1.0" as const,
  projectId: "ec68bd7a-79eb-4a96-9475-4db15df75d3a",
  draftId: "draft-bfddc982-903a-4570-8efc-27dc381b98b6",
  baseRevisionId: "a647be34-c87d-44eb-82fb-70d6afcbdc31",
  expectedSequence: 0,
  expectedTimelineSha256: "a".repeat(64),
};

test("manual gain requests accept only real levels and ranges", () => {
  const set = {
    ...head,
    gainId: null,
    startUs: 100_000,
    endUs: 900_000,
    gainDb: 4,
  };
  assertManualGainRequest(set);
  assertManualGainRequest({ ...set, gainId: "gain-existing", gainDb: -24 });
  assertManualGainRequest({ ...set, gainDb: 12 });
  assertManualGainRequest({ ...set, gainDb: 0.5 });
  for (const bad of [
    { ...set, gainDb: 0 },
    { ...set, gainDb: 12.5 },
    { ...set, gainDb: -24.5 },
    { ...set, gainDb: 1.25 },
    { ...set, gainDb: Number.NaN },
    { ...set, gainDb: "4" },
    { ...set, endUs: 150_000 },
    { ...set, gainId: "../private" },
    { ...set, path: "/private/source.mp4" },
    { ...set, expectedTimelineSha256: "bad" },
  ])
    assert.throws(() => assertManualGainRequest(bad));
  assertManualGainRemoveRequest({ ...head, gainId: "gain-existing" });
  for (const bad of [
    { ...head, gainId: null },
    { ...head, gainId: "../private" },
    { ...head, gainId: "gain-existing", extra: true },
  ])
    assert.throws(() => assertManualGainRemoveRequest(bad));
});

test("a draft view carries gains and rejects overlapping or invalid ones", () => {
  const view = (gains: unknown) => ({
    projectId: head.projectId,
    draft: {
      id: head.draftId,
      baseRevisionId: head.baseRevisionId,
      sequence: 1,
      timelineSha256: "b".repeat(64),
      undoTransactionId: "manual-transaction-1",
      redoTransactionId: null,
    },
    timeline: {
      id: "d0d743dc-b2af-4a60-8dd9-3cb7644a7ba4",
      durationUs: 1_000_000,
      frameRate: { numerator: 60, denominator: 1 },
    },
    gains,
  });
  assertProjectDraftView(view([gain("gain-a", 0, 500_000, 4)]));
  assertProjectDraftView(view([]));
  assert.throws(() =>
    assertProjectDraftView(
      view([
        gain("gain-a", 0, 500_000, 4),
        gain("gain-b", 400_000, 900_000, 2),
      ]),
    ),
  );
  assert.throws(() =>
    assertProjectDraftView(view([gain("gain-a", 0, 500_000, 0)])),
  );
  assert.throws(() =>
    assertProjectDraftView(
      view([
        gain("gain-a", 0, 500_000, 4),
        gain("gain-a", 600_000, 900_000, 2),
      ]),
    ),
  );
});
