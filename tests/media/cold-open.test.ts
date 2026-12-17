import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import {
  assertColdOpen,
  assertColdOpenFor,
  bodyViewClips,
  coldOpenLengthUs,
  coldOpenPieces,
  effectiveClips,
  effectiveDurationUs,
  viewClipOf,
  type BodyClip,
  type ColdOpen,
} from "../../packages/domain/src/cold-open.ts";
import {
  captionWordsForDraft,
  type CaptionSourceWord,
} from "../../packages/domain/src/captions.ts";
import { gainIntervals } from "../../packages/domain/src/gain.ts";
import {
  graphicIntervals,
  type GraphicEffect,
} from "../../packages/domain/src/graphics.ts";
import {
  layoutIntervals,
  type LayoutChange,
} from "../../packages/domain/src/layouts.ts";
import { markersOnTimeline } from "../../packages/domain/src/recording-markers.ts";
import { soundIntervals } from "../../packages/domain/src/sounds.ts";
import { transitionCuts } from "../../packages/domain/src/transitions.ts";
import { zoomIntervals } from "../../packages/domain/src/zoom.ts";
import {
  assertManualColdOpenRequest,
  assertProjectDraftView,
} from "../../packages/domain/src/project-view.ts";
import { committedDraftView } from "../../apps/desktop/src/project-runtime.ts";
import type {
  ApplyDraftTransactionRequest,
  DraftState,
  RedoDraftTransactionRequest,
  UndoDraftTransactionRequest,
} from "../../packages/domain/src/draft-transaction.ts";
import { MediaLibrary } from "../../packages/media-engine/src/library.ts";
import { probePresentationTiming } from "../../packages/media-engine/src/presentation-timing.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import {
  exportDraft,
  planExport,
  rawFrameBytes,
  type ExportClip,
  type ExportSource,
} from "../../packages/media-engine/src/render.ts";
import { ProjectStore } from "../../packages/project-store/src/store.ts";
import {
  DraftTransactionError,
  DraftTransactionStore,
} from "../../packages/project-store/src/transactions.ts";

const S = "11111111-1111-4111-8111-111111111111";

function clip(
  id: string,
  sourceStartUs: number,
  sourceEndUs: number,
  timelineStartUs: number,
  extra: Partial<BodyClip> = {},
): BodyClip {
  const speed = extra.speed ?? 1;
  return {
    clip_id: id,
    track_id: "track-main",
    source_id: S,
    source_start_us: sourceStartUs,
    source_end_us: sourceEndUs,
    timeline_start_us: timelineStartUs,
    timeline_end_us:
      timelineStartUs + Math.ceil((sourceEndUs - sourceStartUs) / speed),
    enabled: true,
    ...extra,
  };
}

const open: ColdOpen = {
  cold_open_id: "cold-open",
  source_id: S,
  source_start_us: 20_000_000,
  source_end_us: 26_000_000,
};

// A body of 0-10 s and 20-30 s of the recording; the cold open repeats
// 20-26 s, six seconds, so the played video is 26 s long.
const body = [
  clip("a", 0, 10_000_000, 0),
  clip("b", 20_000_000, 30_000_000, 10_000_000),
];

test("the cold open is a clip prepended before the body, which shifts by its length", () => {
  const pieces = coldOpenPieces(open, body);
  assert.equal(pieces.length, 1);
  assert.equal(pieces[0]!.timeline_start_us, 0);
  assert.equal(pieces[0]!.timeline_end_us, 6_000_000);
  assert.equal(pieces[0]!.source_start_us, 20_000_000);
  assert.equal(pieces[0]!.cold_open, true);
  const played = effectiveClips({ clips: body, cold_open: open });
  assert.deepEqual(
    played.map((item) => [item.timeline_start_us, item.timeline_end_us]),
    [
      [0, 6_000_000],
      [6_000_000, 16_000_000],
      [16_000_000, 26_000_000],
    ],
  );
  assert.equal(
    effectiveDurationUs({
      duration_us: 20_000_000,
      clips: body,
      cold_open: open,
    }),
    26_000_000,
  );
  // The draft's own clips are not touched, and without a cold open nothing moves.
  assert.equal(body[0]!.timeline_start_us, 0);
  assert.deepEqual(effectiveClips({ clips: body }), body);
  // Back in body time: repeats leave, the rest returns.
  assert.deepEqual(
    bodyViewClips(played.map(viewClipOf)).map((item) => item.timelineStartUs),
    [0, 10_000_000],
  );
});

test("the cold open follows trims and cuts of its source range and keeps the speed", () => {
  // A cut inside the range leaves two pieces; the hole is skipped.
  const cut = [
    clip("a", 0, 10_000_000, 0),
    clip("b1", 20_000_000, 22_000_000, 10_000_000),
    clip("b2", 24_000_000, 30_000_000, 12_000_000),
  ];
  const pieces = coldOpenPieces(open, cut);
  assert.deepEqual(
    pieces.map((item) => [
      item.source_start_us,
      item.source_end_us,
      item.timeline_start_us,
      item.timeline_end_us,
    ]),
    [
      [20_000_000, 22_000_000, 0, 2_000_000],
      [24_000_000, 26_000_000, 2_000_000, 4_000_000],
    ],
  );
  assert.equal(coldOpenLengthUs(open, cut), 4_000_000);
  // Trimmed so that only the middle remains.
  assert.equal(
    coldOpenLengthUs(open, [clip("a", 22_000_000, 23_000_000, 0)]),
    1_000_000,
  );
  // Cut away entirely: nothing plays first and nothing shifts.
  const gone = [clip("a", 0, 10_000_000, 0)];
  assert.deepEqual(coldOpenPieces(open, gone), []);
  assert.equal(coldOpenLengthUs(open, gone), 0);
  assert.deepEqual(effectiveClips({ clips: gone, cold_open: open }), gone);
  // A sped-up part repeats at its speed and lasts that much less.
  const fast = [clip("a", 20_000_000, 30_000_000, 0, { speed: 2 })];
  const repeated = coldOpenPieces(open, fast);
  assert.equal(repeated[0]!.speed, 2);
  assert.equal(coldOpenLengthUs(open, fast), 3_000_000);
});

test("a cold open has to be valid and inside its recording", () => {
  assertColdOpen(open);
  assertColdOpenFor(open, [
    { source_id: S, source_start_us: 0, source_end_us: 30_000_000 },
  ]);
  for (const bad of [
    { ...open, source_end_us: 20_500_000 },
    { ...open, source_id: "no spaces" },
    { ...open, extra: 1 },
    { ...open, source_start_us: -1 },
  ])
    assert.throws(() => assertColdOpen(bad));
  assert.throws(() =>
    assertColdOpenFor(open, [
      { source_id: S, source_start_us: 0, source_end_us: 24_000_000 },
    ]),
  );
});

test("the output-to-source mappings count the prefix: zooms, gains, markers, graphics, captions, layouts", () => {
  const played = effectiveClips({ clips: body, cold_open: open }).map(
    viewClipOf,
  );
  // A zoom and a gain in the repeated range play in both places.
  const zooms = zoomIntervals(
    [
      {
        zoom_id: "z",
        source_id: S,
        source_start_us: 22_000_000,
        source_end_us: 24_000_000,
        center_x: 0.5,
        center_y: 0.5,
        scale: 2,
      },
    ],
    played,
  );
  assert.deepEqual(
    zooms.map((zoom) => [zoom.startUs, zoom.endUs]),
    [
      [2_000_000, 4_000_000],
      [18_000_000, 20_000_000],
    ],
  );
  const gains = gainIntervals(
    [
      {
        gain_id: "g",
        source_id: S,
        source_start_us: 21_000_000,
        source_end_us: 23_000_000,
        gain_db: -6,
      },
    ],
    played,
  );
  assert.deepEqual(
    gains.map((gain) => [gain.startUs, gain.endUs]),
    [
      [1_000_000, 3_000_000],
      [17_000_000, 19_000_000],
    ],
  );
  // A marker in the range is on the timeline twice; one before it is shifted.
  const markers = markersOnTimeline(played, [
    { sourceId: S, timeUs: 25_000_000, note: "in" },
    { sourceId: S, timeUs: 5_000_000, note: "before" },
  ] as never);
  assert.deepEqual(
    markers.map((marker) => [marker.note, marker.timelineUs]),
    [
      ["in", 5_000_000],
      ["before", 11_000_000],
      ["in", 21_000_000],
    ],
  );
  // A graphic anchored in the range plays in the cold open too, never past it.
  const graphic: GraphicEffect = {
    graphic_id: "gr",
    name: "Name",
    source_id: S,
    source_us: 25_000_000,
    duration_us: 3_000_000,
    layer: 1,
    html: "<div></div>",
    css: "",
  };
  const graphics = graphicIntervals([graphic], played, 26_000_000);
  assert.deepEqual(
    graphics.map((item) => [item.graphicId, item.startUs, item.endUs]),
    [
      ["gr.cold", 5_000_000, 6_000_000],
      ["gr", 21_000_000, 24_000_000],
    ],
  );
  // Captions: words of the range are said twice; later words are shifted.
  const words: CaptionSourceWord[] = [
    { sourceId: S, text: "hello", startUs: 21_000_000, endUs: 21_500_000 },
    { sourceId: S, text: "later", startUs: 28_000_000, endUs: 28_500_000 },
  ];
  assert.deepEqual(
    captionWordsForDraft(words, played).map((word) => [
      word.text,
      word.startUs,
    ]),
    [
      ["hello", 1_000_000],
      ["hello", 17_000_000],
      ["later", 24_000_000],
    ],
  );
  // The layout at the start of the repeated stretch plays in the cold open,
  // and the body starts from its own arrangement again.
  const layouts: LayoutChange[] = [
    {
      layout_id: "l1",
      source_id: S,
      source_us: 5_000_000,
      kind: "camera",
    } as LayoutChange,
    {
      layout_id: "l2",
      source_id: S,
      source_us: 23_000_000,
      kind: "pip",
      corner: "top_left",
      size: 0.25,
      shape: "circle",
    } as LayoutChange,
  ];
  const placed = layoutIntervals(layouts, played);
  assert.deepEqual(
    placed.map((item) => [item.startUs, item.state.kind]),
    [
      [0, "camera"],
      [3_000_000, "pip"],
      [6_000_000, "screen"],
      [11_000_000, "camera"],
      [19_000_000, "pip"],
    ],
  );
  // Sounds belong to the body: an output-time start shifts, an anchor in the
  // repeated range uses the body's place.
  const sounds = soundIntervals(
    [
      {
        sound_id: "m",
        name: "m",
        kind: "music",
        asset_id: "asset-1",
        asset_sha256: "a".repeat(64),
        asset_start_us: 0,
        start: { type: "output", start_us: 0 },
        duration_us: 60_000_000,
        gain_db: 0,
        fade_in_us: 0,
        fade_out_us: 0,
        duck_db: 0,
        loop: false,
      },
    ] as never,
    played,
    26_000_000,
  );
  assert.equal(sounds[0]!.startUs, 6_000_000);
  // A cut in the repeated range takes no transition.
  assert.deepEqual(
    transitionCuts(played).map((cut) => cut.atUs),
    [16_000_000],
  );
});

test("the manual cold-open request is checked", () => {
  const head = {
    schema_version: "1.0" as const,
    projectId: "ec68bd7a-79eb-4a96-9475-4db15df75d3a",
    draftId: "draft-bfddc982-903a-4570-8efc-27dc381b98b6",
    baseRevisionId: "a647be34-c87d-44eb-82fb-70d6afcbdc31",
    expectedSequence: 1,
    expectedTimelineSha256: "b".repeat(64),
  };
  assertManualColdOpenRequest({ ...head, range: null });
  assertManualColdOpenRequest({
    ...head,
    range: { startUs: 0, endUs: 1_000_000 },
  });
  assertManualColdOpenRequest({
    ...head,
    range: { startUs: 5_000_000, endUs: 35_000_000 },
  });
  for (const range of [
    { startUs: 0, endUs: 999_999 },
    { startUs: 0, endUs: 30_000_001 },
    { startUs: 5, endUs: 5 },
    { startUs: 0, endUs: 2_000_000, extra: 1 },
  ])
    assert.throws(() =>
      assertManualColdOpenRequest({ ...head, range } as never),
    );
  assert.throws(() => assertManualColdOpenRequest({ ...head } as never));
});

// ---- the draft operation, through the real transaction store -----------

async function fixture() {
  const base = resolve("test-results/cold-open");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "fixture-"));
  const source = join(root, "source.mkv");
  await runProcess({
    executable: "ffmpeg",
    args: [
      "-v",
      "error",
      "-nostdin",
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=16x16:rate=30:duration=6",
      "-c:v",
      "ffv1",
      "-pix_fmt",
      "bgra",
      source,
    ],
  });
  const library = new MediaLibrary(join(root, "library"));
  const media = await library.importFile(source);
  const projects = join(root, "projects");
  const projectStore = new ProjectStore(projects, library);
  const baseline = await projectStore.createFromMedia(media.id);
  const store = new DraftTransactionStore(projects, projectStore, {
    now: () => "2026-12-17T12:00:00.000Z",
    id: (() => {
      let next = 0;
      return () => `generated-${String(++next).padStart(3, "0")}`;
    })(),
  });
  return { root, source, projects, projectStore, baseline, store };
}

let requests = 0;
function request(
  draft: DraftState,
  operations: ApplyDraftTransactionRequest["operations"],
): ApplyDraftTransactionRequest {
  return {
    schema_version: "1.0",
    request_id: `request-cold-open-${String(++requests).padStart(3, "0")}`,
    project_id: draft.project_id,
    draft_id: draft.draft_id,
    base_revision_id: draft.base_revision_id,
    expected_sequence: draft.draft_sequence,
    expected_timeline_sha256: draft.timeline_sha256,
    pass_group: { pass_group_id: "pass-manual-001", kind: "manual" },
    reason: "Cold open.",
    operations,
  };
}
function undoOf(
  draft: DraftState,
  target: string,
): UndoDraftTransactionRequest {
  return {
    schema_version: "1.0",
    request_id: `request-cold-open-${String(++requests).padStart(3, "0")}`,
    project_id: draft.project_id,
    draft_id: draft.draft_id,
    base_revision_id: draft.base_revision_id,
    expected_sequence: draft.draft_sequence,
    expected_timeline_sha256: draft.timeline_sha256,
    target_transaction_id: target,
    reason: "Undo.",
  };
}
function redoOf(
  draft: DraftState,
  target: string,
): RedoDraftTransactionRequest {
  return { ...undoOf(draft, target), kind: "redo" };
}

test("set and remove cold open: validation, Undo, Redo and reopen", async () => {
  const { projects, projectStore, baseline, source, store } = await fixture();
  const sourceBytes = await readFile(source);
  const sourceId = baseline.source.source_id;
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const first: ColdOpen = {
    cold_open_id: "cold-open",
    source_id: sourceId,
    source_start_us: 2_000_000,
    source_end_us: 3_500_000,
  };
  const added = await store.applyManual(
    request(initial, [{ type: "set_cold_open", cold_open: first }]),
  );
  assert.equal(added.transaction.operations[0]?.operation_type, "cold_open");
  assert.deepEqual(added.draft.timeline.cold_open, first);
  // The draft's own clips and duration are unchanged; the video is longer.
  assert.deepEqual(added.draft.timeline.clips, initial.timeline.clips);
  assert.equal(added.draft.timeline.duration_us, 6_000_000);
  assert.equal(effectiveDurationUs(added.draft.timeline), 7_500_000);
  // What the screens get: the repeated clip first, flagged, then the draft.
  const view = committedDraftView({
    draft: added.draft,
    undo_transaction_id: added.transaction.transaction_id,
    redo_transaction_id: null,
    current_pass_checkpoint: null,
  });
  assertProjectDraftView(view);
  assert.deepEqual(view.coldOpen, first);
  assert.equal(view.timeline.durationUs, 7_500_000);
  assert.deepEqual(
    view.clips?.map((item) => [
      item.coldOpen === true,
      item.timelineStartUs,
      item.timelineEndUs,
      item.sourceStartUs,
    ]),
    [
      [true, 0, 1_500_000, 2_000_000],
      [false, 1_500_000, 7_500_000, 0],
    ],
  );

  // Wrong shapes and repeats fail and change nothing.
  const bad = [
    { ...first, source_end_us: 2_500_000 }, // under one second
    { ...first, source_end_us: 7_000_000 }, // past the recording
    { ...first, source_id: "other-recording-000" },
    { ...first, extra: 1 },
  ];
  for (const cold_open of bad)
    await assert.rejects(
      async () =>
        store.applyManual(
          request(added.draft, [
            { type: "set_cold_open", cold_open: cold_open as ColdOpen },
          ]),
        ),
      DraftTransactionError,
    );
  await assert.rejects(
    async () =>
      store.applyManual(
        request(added.draft, [{ type: "set_cold_open", cold_open: first }]),
      ),
    DraftTransactionError,
  );
  await assert.rejects(
    async () =>
      store.applyManual(
        request(added.draft, [
          { type: "remove_cold_open", cold_open_id: "someone-else" },
        ]),
      ),
    DraftTransactionError,
  );

  // A second one replaces the first: there is one per project.
  const second: ColdOpen = {
    ...first,
    source_start_us: 4_000_000,
    source_end_us: 5_200_000,
  };
  const replaced = await store.applyManual(
    request(added.draft, [{ type: "set_cold_open", cold_open: second }]),
  );
  assert.deepEqual(replaced.draft.timeline.cold_open, second);

  // Undo and Redo go through the shared history.
  const undone = await store.undoManual(
    undoOf(replaced.draft, replaced.transaction.transaction_id),
  );
  assert.deepEqual(undone.draft.timeline.cold_open, first);
  const undoneAgain = await store.undoManual(
    undoOf(undone.draft, added.transaction.transaction_id),
  );
  assert.equal(undoneAgain.draft.timeline.cold_open, undefined);
  assert.equal(undoneAgain.draft.timeline_sha256, initial.timeline_sha256);
  const redone = await store.redoManual(
    redoOf(undoneAgain.draft, undoneAgain.transaction.transaction_id),
  );
  assert.deepEqual(redone.draft.timeline.cold_open, first);

  // It survives a reopen and the source is untouched.
  const reopened = await new DraftTransactionStore(
    projects,
    projectStore,
  ).snapshot(baseline.project.project_id);
  assert.deepEqual(reopened.draft, redone.draft);
  assert.deepEqual(await readFile(source), sourceBytes);

  // Remove, and removing again fails.
  const removed = await store.applyManual(
    request(redone.draft, [
      { type: "remove_cold_open", cold_open_id: first.cold_open_id },
    ]),
  );
  assert.equal(removed.draft.timeline.cold_open, undefined);
  await assert.rejects(
    async () =>
      store.applyManual(
        request(removed.draft, [
          { type: "remove_cold_open", cold_open_id: first.cold_open_id },
        ]),
      ),
    DraftTransactionError,
  );
  // Two operations in one transaction are refused.
  await assert.rejects(async () =>
    store.applyManual(
      request(removed.draft, [
        { type: "set_cold_open", cold_open: first },
        { type: "remove_cold_open", cold_open_id: first.cold_open_id },
      ]),
    ),
  );
});

test("a cold open follows a cut of its range and is refused when the range is cut away", async () => {
  const { baseline, store } = await fixture();
  const sourceId = baseline.source.source_id;
  const initial = (await store.snapshot(baseline.project.project_id)).draft;
  const cold: ColdOpen = {
    cold_open_id: "cold-open",
    source_id: sourceId,
    source_start_us: 2_000_000,
    source_end_us: 3_500_000,
  };
  const added = await store.applyManual(
    request(initial, [{ type: "set_cold_open", cold_open: cold }]),
  );
  // Cutting 2.5 s to 3.0 s of the edit leaves 1 s of the repeated range.
  const cut = await store.applyManual(
    request(added.draft, [
      { type: "ripple_delete", start_us: 2_500_000, end_us: 3_000_000 },
    ]),
  );
  assert.equal(cut.draft.timeline.duration_us, 5_500_000);
  assert.deepEqual(cut.draft.timeline.cold_open, cold);
  assert.equal(coldOpenLengthUs(cold, cut.draft.timeline.clips), 1_000_000);
  assert.equal(effectiveDurationUs(cut.draft.timeline), 6_500_000);
  assert.deepEqual(
    coldOpenPieces(cold, cut.draft.timeline.clips).map((piece) => [
      piece.source_start_us,
      piece.source_end_us,
    ]),
    [
      [2_000_000, 2_500_000],
      [3_000_000, 3_500_000],
    ],
  );
  // Cutting the whole range leaves it dormant: nothing is repeated.
  const gone = await store.applyManual(
    request(cut.draft, [
      { type: "ripple_delete", start_us: 1_500_000, end_us: 3_000_000 },
    ]),
  );
  assert.equal(coldOpenLengthUs(cold, gone.draft.timeline.clips), 0);
  assert.equal(
    effectiveDurationUs(gone.draft.timeline),
    gone.draft.timeline.duration_us,
  );
  // Setting a cold open in footage that was cut away is refused; so is one
  // that would play for less than a second.
  const fresh = (await store.snapshot(baseline.project.project_id)).draft;
  assert.deepEqual(fresh, gone.draft);
  await assert.rejects(
    async () =>
      store.applyManual(
        request(gone.draft, [
          {
            type: "set_cold_open",
            cold_open: { ...cold, cold_open_id: "cold-open-2" },
          },
        ]),
      ),
    DraftTransactionError,
  );
});

// ---- the export: the video begins with the repeated part, bit for bit ----

const sha = (data: Uint8Array) =>
  createHash("sha256").update(data).digest("hex");

async function ffmpeg(args: string[]): Promise<Buffer> {
  return (
    await runProcess({
      executable: "ffmpeg",
      args: ["-hide_banner", "-loglevel", "error", "-nostdin", ...args],
      timeoutMs: 120_000,
      maxOutputBytes: 512 * 1024 * 1024,
    })
  ).stdout;
}

test(
  "the lossless master starts with the repeated part, bit for bit, and is that much longer",
  { timeout: 240_000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "cold-open-export-"));
    try {
      const path = join(directory, "source.mp4");
      await ffmpeg([
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=160x90:rate=30:duration=4",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000:duration=4",
        "-c:v",
        "libx264",
        "-g",
        "45",
        "-pix_fmt",
        "yuv420p",
        "-color_range",
        "tv",
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-c:a",
        "aac",
        "-ac",
        "2",
        "-shortest",
        path,
      ]);
      const probe = JSON.parse(
        (
          await runProcess({
            executable: "ffprobe",
            args: [
              "-v",
              "error",
              "-show_streams",
              "-show_format",
              "-of",
              "json",
              path,
            ],
          })
        ).stdout.toString(),
      ) as Record<string, unknown>;
      const video = (probe.streams as Record<string, unknown>[]).find(
        (stream) => stream.codec_type === "video",
      )!;
      const input: ExportSource = {
        sourceId: S,
        path,
        sha256: sha(await readFile(path)),
        probe,
        timing: await probePresentationTiming("ffprobe", path, video),
      };
      // Body: 0.5-1.5 s and 2.0-3.5 s of the recording. Cold open: 2.5-3.5 s.
      const timeline = {
        clips: [
          clip("a", 500_000, 1_500_000, 0),
          clip("b", 2_000_000, 3_500_000, 1_000_000),
        ],
        cold_open: {
          cold_open_id: "cold-open",
          source_id: S,
          source_start_us: 2_500_000,
          source_end_us: 3_500_000,
        },
      };
      const toExport = (clips: readonly BodyClip[]): ExportClip[] =>
        clips.map((item) => ({
          sourceId: item.source_id,
          sourceStartUs: item.source_start_us,
          sourceEndUs: item.source_end_us,
        }));
      const plain = planExport(toExport(timeline.clips), [input]);
      const withOpen = planExport(toExport(effectiveClips(timeline)), [input]);
      assert.equal(withOpen.frameCount, plain.frameCount + 30);
      assert.equal(withOpen.sampleCount, plain.sampleCount + 30 * 1600);
      assert.equal(withOpen.clips.length, plain.clips.length + 1);
      const output = join(directory, "master.mkv");
      const evidence = await exportDraft({
        plan: withOpen,
        profile: "lossless_master",
        outputPath: output,
        replace: false,
      });
      assert.equal(evidence.samplesEqual, true);
      assert.equal(evidence.frameCount, plain.frameCount + 30);
      assert.equal(
        evidence.durationUs,
        Math.floor(((plain.frameCount + 30) * 1_000_000) / 30),
      );
      // The first 30 frames of the output are the source's frames 75-104.
      const frameBytes = rawFrameBytes("yuv420p", 160, 90);
      const decode = (file: string) =>
        ffmpeg([
          "-i",
          file,
          "-map",
          "0:v:0",
          "-fps_mode",
          "passthrough",
          "-c:v",
          "rawvideo",
          "-pix_fmt",
          "yuv420p",
          "-f",
          "rawvideo",
          "pipe:1",
        ]);
      const full = await decode(path);
      const exported = await decode(output);
      assert.equal(exported.length, (plain.frameCount + 30) * frameBytes);
      assert.deepEqual(
        sha(exported.subarray(0, 30 * frameBytes)),
        sha(full.subarray(75 * frameBytes, 105 * frameBytes)),
      );
      // The body follows unchanged, exactly as it exports without a cold open.
      const bodyOutput = join(directory, "body.mkv");
      await exportDraft({
        plan: plain,
        profile: "lossless_master",
        outputPath: bodyOutput,
        replace: false,
      });
      assert.deepEqual(
        sha(exported.subarray(30 * frameBytes)),
        sha(await decode(bodyOutput)),
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
