import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import type { CaptionWord } from "../../packages/domain/src/captions.ts";
import {
  assertProjectMarkers,
  assertRecordingMarkRequest,
  assertRecordingMarkers,
  cleanMarkerNote,
  markersOnTimeline,
  type ProjectMarker,
} from "../../packages/domain/src/recording-markers.ts";
import {
  draftKit,
  transcriptSections,
} from "../../packages/domain/src/publish.ts";
import { assertRecordingView } from "../../packages/domain/src/recording-view.ts";
import {
  RecordingExtras,
  type RecordingStems,
} from "../../apps/desktop/src/recording-extras.ts";
import { DesktopRecorder } from "../../apps/desktop/src/recording.ts";
import { noHardwareEncoders } from "../../packages/recorder/src/encoders.ts";
import { MediaLibrary } from "../../packages/media-engine/src/library.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import { ProjectStore } from "../../packages/project-store/src/store.ts";
import { DraftTransactionStore } from "../../packages/project-store/src/transactions.ts";
import { CodexVideoEditToolService } from "../../packages/codex-tools/src/service.ts";

const second = 1_000_000;
const sourceA = "3f0c1d2e-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const sourceB = "4a1c2d3e-6b7c-4d8e-9fa0-1b2c3d4e5f60";

test("a marker note is trimmed, bounded and free of control characters", () => {
  assert.equal(cleanMarkerNote(undefined), null);
  assert.equal(cleanMarkerNote(null), null);
  assert.equal(cleanMarkerNote("   "), null);
  assert.equal(cleanMarkerNote("  cut this  "), "cut this");
  assert.equal(cleanMarkerNote("x".repeat(200)), "x".repeat(200));
  assert.throws(() => cleanMarkerNote("x".repeat(201)), /Invalid marker/u);
  assert.throws(() => cleanMarkerNote("bad\u0000note"), /Invalid marker/u);
  assert.throws(() => cleanMarkerNote(7), /Invalid marker/u);
});

test("the mark request is exact", () => {
  assertRecordingMarkRequest({ schema_version: "1.0" });
  assertRecordingMarkRequest({ schema_version: "1.0", note: null });
  assertRecordingMarkRequest({ schema_version: "1.0", note: "a mistake" });
  for (const wrong of [
    null,
    [],
    {},
    { schema_version: "2.0" },
    { schema_version: "1.0", note: 5 },
    { schema_version: "1.0", note: "x".repeat(201) },
    { schema_version: "1.0", note: "tab\there" },
    { schema_version: "1.0", time_us: 4 },
    { schema_version: "1.0", note: "a", path: "C:\\x" },
  ])
    assert.throws(() => assertRecordingMarkRequest(wrong), /Invalid marker/u);
});

test("stored markers are sorted, bounded and path-free", () => {
  assertRecordingMarkers([]);
  assertRecordingMarkers([
    { timeUs: 0, note: null },
    { timeUs: 5, note: "ok" },
    { timeUs: 5, note: null },
  ]);
  const many = Array.from({ length: 201 }, (_, index) => ({
    timeUs: index,
    note: null,
  }));
  for (const wrong of [
    "no",
    [
      { timeUs: 5, note: null },
      { timeUs: 4, note: null },
    ],
    [{ timeUs: -1, note: null }],
    [{ timeUs: 1.5, note: null }],
    [{ timeUs: 1, note: "" }],
    [{ timeUs: 1, note: " padded " }],
    [{ timeUs: 1, note: null, extra: 1 }],
    [{ timeUs: 1 }],
    many,
  ])
    assert.throws(() => assertRecordingMarkers(wrong), /Invalid marker/u);
  assertProjectMarkers([{ sourceId: sourceA, timeUs: 3, note: "x" }]);
  for (const wrong of [
    [{ sourceId: "source-1", timeUs: 3, note: null }],
    [{ sourceId: sourceA, timeUs: 3 }],
    [{ sourceId: sourceA, timeUs: -3, note: null }],
  ])
    assert.throws(() => assertProjectMarkers(wrong), /Invalid marker/u);
});

test("markers sit on the edit where their moment still plays", () => {
  const markers: ProjectMarker[] = [
    { sourceId: sourceA, timeUs: 2 * second, note: "intro" },
    { sourceId: sourceA, timeUs: 12 * second, note: "cut away" },
    { sourceId: sourceA, timeUs: 25 * second, note: "fast" },
    { sourceId: sourceB, timeUs: 4 * second, note: "second recording" },
  ];
  // The first clip keeps 0-10 s, the middle 10-20 s is cut, then 20-40 s of
  // A at double speed, then B from 0.
  const clips = [
    {
      sourceId: sourceA,
      timelineStartUs: 0,
      timelineEndUs: 10 * second,
      sourceStartUs: 0,
      sourceEndUs: 10 * second,
    },
    {
      sourceId: sourceA,
      timelineStartUs: 10 * second,
      timelineEndUs: 20 * second,
      sourceStartUs: 20 * second,
      sourceEndUs: 40 * second,
      speed: 2,
    },
    {
      sourceId: sourceB,
      timelineStartUs: 20 * second,
      timelineEndUs: 30 * second,
      sourceStartUs: 0,
      sourceEndUs: 10 * second,
    },
  ];
  const placed = markersOnTimeline(clips, markers);
  assert.deepEqual(
    placed.map((marker) => [marker.note, marker.timelineUs]),
    [
      ["intro", 2 * second],
      // 25 s of the source is 5 s into a clip played at double speed.
      ["fast", 12.5 * second],
      ["second recording", 24 * second],
    ],
  );
  assert.deepEqual(markersOnTimeline([], markers), []);
  // The marker for another recording never lands on a clip of this one.
  assert.deepEqual(
    markersOnTimeline(clips.slice(0, 1), [markers[3]!]).length,
    0,
  );
});

/** A talk of `seconds` seconds: a five-word sentence every three seconds. */
function talk(seconds: number): CaptionWord[] {
  const words: CaptionWord[] = [];
  const sentence = ["The", "focus", "tree", "needs", "balance."];
  for (let at = 0; at + 3 <= seconds; at += 3)
    sentence.forEach((text, index) =>
      words.push({
        text,
        startUs: at * second + index * 500_000,
        endUs: at * second + index * 500_000 + 400_000,
      }),
    );
  return words;
}

test("a marker pulls the nearest sentence start in as a chapter, with its note as the title", () => {
  const words = talk(400);
  const plain = transcriptSections(words, 400 * second);
  const marked = transcriptSections(words, 400 * second, [
    { timeUs: 100.3 * second, note: "The big reveal" },
    { timeUs: 102 * second, note: null },
  ]);
  // 100.3 s is nearest the sentence starting at 99 s.
  const reveal = marked.find((section) => section.startUs === 99 * second);
  assert.ok(
    reveal,
    "a chapter starts at the sentence start nearest the marker",
  );
  assert.equal(reveal.note, "The big reveal");
  // Every chapter still starts on a spoken word, ten seconds apart.
  for (const [position, section] of marked.entries()) {
    if (position === 0) continue;
    assert.ok(words.some((word) => word.startUs === section.startUs));
    assert.ok(
      section.startUs - marked[position - 1]!.startUs >= 10 * second,
      "chapters stay ten seconds apart",
    );
  }
  assert.ok(marked.length >= plain.length - 1);
  // Without markers nothing changes and no chapter carries a note.
  assert.equal(
    plain.some((section) => section.note !== undefined),
    false,
  );
  assert.deepEqual(transcriptSections(words, 400 * second, []), plain);

  const kit = draftKit({
    kind: "video",
    id: "project-1",
    name: "Trailer",
    durationUs: 400 * second,
    tone: "casual",
    words,
    now: "2026-11-06T10:00:00.000Z",
    markers: [{ timeUs: 100.3 * second, note: "The big reveal" }],
  });
  assert.ok(
    kit.youtube.chapters.some(
      (chapter) =>
        chapter.startUs === 99 * second && chapter.title === "The big reveal",
    ),
  );
});

test("markers too near the start, the end or each other cannot be chapters", () => {
  const words = talk(400);
  const marked = transcriptSections(words, 400 * second, [
    { timeUs: 0, note: "start" },
    { timeUs: 3 * second, note: "too early" },
    { timeUs: 399 * second, note: "too late" },
    { timeUs: 400 * second, note: "past the end" },
    { timeUs: 200 * second, note: "middle" },
    { timeUs: 203 * second, note: "right after the middle" },
  ]);
  const notes = marked.flatMap((section) =>
    section.note ? [section.note] : [],
  );
  assert.deepEqual(notes, ["middle"]);
  for (const [position, section] of marked.entries())
    if (position > 0)
      assert.ok(section.startUs - marked[position - 1]!.startUs >= 10 * second);
  assert.ok(400 * second - marked.at(-1)!.startUs >= 10 * second);
  assert.equal(marked[0]!.startUs, 0);
  assert.equal(marked[0]!.note, undefined);
});

async function tempRoot(name: string): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), `${name}-`)));
}

async function stemFile(
  directory: string,
  name: string,
  size: number,
): Promise<{ path: string; sha256: string; sizeBytes: number }> {
  const bytes = Buffer.alloc(size, name.length);
  const file = join(directory, name);
  await writeFile(file, bytes);
  return {
    path: file,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    sizeBytes: size,
  };
}

test("the extras store keeps markers and verified sound files by library id", async () => {
  const root = await tempRoot("recording-extras");
  try {
    const store = new RecordingExtras(join(root, "extras"));
    const id = randomUUID();
    assert.deepEqual(await store.markers(id), []);
    assert.equal(await store.hasStems(id), false);
    assert.equal(await store.verifiedStems(id), null);

    const working = join(root, "take");
    await mkdir(working);
    const microphone = await stemFile(working, "microphone-000.mka", 4096);
    const computerSound = await stemFile(working, "computer-000.mka", 8192);
    await store.keep(id, {
      durationUs: 9 * second,
      markers: [
        { timeUs: 1 * second, note: "first" },
        { timeUs: 4 * second, note: null },
      ],
      stems: { microphone, computerSound },
    });
    // The working files were moved, not copied.
    await assert.rejects(stat(microphone.path));
    assert.deepEqual(await store.markers(id), [
      { timeUs: 1 * second, note: "first" },
      { timeUs: 4 * second, note: null },
    ]);
    assert.deepEqual(await store.markersFor([sourceA, id]), [
      { sourceId: id, timeUs: 1 * second, note: "first" },
      { sourceId: id, timeUs: 4 * second, note: null },
    ]);
    assert.equal(await store.hasStems(id), true);
    const stems = (await store.verifiedStems(id)) as RecordingStems;
    assert.equal(stems.durationUs, 9 * second);
    assert.equal((await stat(stems.microphonePath)).size, 4096);
    assert.equal((await stat(stems.computerSoundPath)).size, 8192);
    const note = JSON.parse(
      await readFile(join(root, "extras", `${id}.json`), "utf8"),
    );
    assert.deepEqual(Object.keys(note).sort(), [
      "markers",
      "media_id",
      "schema_version",
      "stems",
    ]);
    assert.equal(note.stems.sample_rate, 48000);
    // No private path ends up in the note.
    assert.doesNotMatch(JSON.stringify(note), /[\\/]take[\\/]/u);

    // A changed or truncated sound file is refused, the markers stay.
    await writeFile(stems.microphonePath, Buffer.alloc(4096, 99));
    assert.equal(await store.verifiedStems(id), null);
    assert.equal((await store.markers(id)).length, 2);

    // Markers alone (no stems) are kept too.
    const other = randomUUID();
    await store.keep(other, {
      durationUs: second,
      markers: [{ timeUs: 5, note: null }],
      stems: null,
    });
    assert.equal(await store.hasStems(other), false);
    assert.equal((await store.markers(other)).length, 1);

    // A damaged note is treated as no markers, never as an error.
    await writeFile(join(root, "extras", `${other}.json`), "{not json");
    assert.deepEqual(await store.markers(other), []);
    // A note written for another recording id is refused.
    await writeFile(
      join(root, "extras", `${other}.json`),
      await readFile(join(root, "extras", `${id}.json`)),
    );
    assert.deepEqual(await store.markers(other), []);

    await assert.rejects(
      store.keep("../escape", {
        durationUs: second,
        markers: [],
        stems: null,
      }),
    );
    await store.remove(id);
    assert.deepEqual(await store.markers(id), []);
    assert.deepEqual(
      await readdir(join(root, "extras")).then((names) => names.includes(id)),
      false,
    );
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

test(
  "a synthetic take drops markers and keeps separate sounds through the recorder service",
  { timeout: 120_000 },
  async () => {
    const root = await tempRoot("recording-markers-service");
    try {
      const library = new MediaLibrary(join(root, "library"));
      const extras = new RecordingExtras(join(root, "extras"));
      const service = new DesktopRecorder({
        freeBytes: async () => 1e12,
        root: join(root, "recordings"),
        platform: "linux",
        env: { AI_VIDEO_EDITOR_TEST_CAPTURE: "1" },
        importFile: (file, adopt) =>
          library.importFile(file, undefined, adopt ? { adopt } : {}),
        displays: () => [],
        encoders: async () => noHardwareEncoders,
        listOutput: async () => "",
        onCapture: (mediaId, capture) => extras.keep(mediaId, capture),
      });
      const devices = await service.devices();
      // Nothing to mark before the take starts, and nothing is invented.
      assert.equal((await service.mark("early")).markers, 0);
      const started = await service.start({
        schema_version: "1.0",
        display_id: devices.displays[0]!.id,
        microphone_id: devices.microphones[0]!.id,
        desktop_audio: true,
      });
      assert.equal(started.status, "recording");
      await new Promise((resolve) => setTimeout(resolve, 900));
      const live = await service.mark("  first  ");
      assertRecordingView(live);
      assert.equal(live.markers, 1);
      await assert.rejects(service.mark("x".repeat(201)));
      await service.pause();
      // While paused the marker sits at the pause point.
      assert.equal((await service.mark(null)).markers, 2);
      await service.resume();
      await new Promise((resolve) => setTimeout(resolve, 700));
      assert.equal((await service.mark("after the pause")).markers, 3);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const finished = await service.stop();
      assert.equal(finished.status, "finished");
      assert.equal(finished.markers, 3);
      assert.equal(finished.message, null);
      // The view main sends to the page passes the strict validator.
      assertRecordingView(finished);
      assertRecordingView(started);
      const mediaId = finished.media!.id;
      const kept = await extras.markers(mediaId);
      assert.deepEqual(
        kept.map((marker) => marker.note),
        ["first", null, "after the pause"],
      );
      for (const [index, marker] of kept.entries()) {
        assert.ok(
          marker.timeUs >= 0 && marker.timeUs <= finished.media!.durationUs,
        );
        if (index > 0) assert.ok(marker.timeUs >= kept[index - 1]!.timeUs);
      }
      // The pause point is the end of the first stretch, before the resumed one.
      assert.ok(kept[2]!.timeUs > kept[1]!.timeUs);
      const stems = await extras.verifiedStems(mediaId);
      assert.ok(stems, "both sounds were kept and verify");
      assert.ok(
        Math.abs(stems.durationUs - finished.media!.durationUs) < 100_000,
      );
      // The take folder keeps only its record; the stems moved to the store.
      const takes = await readdir(join(root, "recordings"));
      assert.deepEqual(await readdir(join(root, "recordings", takes[0]!)), [
        "session.json",
      ]);
      const record = JSON.parse(
        await readFile(
          join(root, "recordings", takes[0]!, "session.json"),
          "utf8",
        ),
      );
      assert.equal(record.markers.length, 3);
      assert.equal(record.stems.microphone.sha256.length, 64);
      // A late press after Stop changes nothing.
      assert.equal((await service.mark("late")).markers, 3);
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);

test("a failing extras store is reported without losing the recording", async () => {
  const root = await tempRoot("recording-markers-failure");
  try {
    const library = new MediaLibrary(join(root, "library"));
    const service = new DesktopRecorder({
      freeBytes: async () => 1e12,
      root: join(root, "recordings"),
      platform: "linux",
      env: { AI_VIDEO_EDITOR_TEST_CAPTURE: "1" },
      importFile: (file, adopt) =>
        library.importFile(file, undefined, adopt ? { adopt } : {}),
      displays: () => [],
      encoders: async () => noHardwareEncoders,
      listOutput: async () => "",
      onCapture: async () => {
        throw new Error("disk full");
      },
    });
    const devices = await service.devices();
    await service.start({
      schema_version: "1.0",
      display_id: devices.displays[0]!.id,
      microphone_id: devices.microphones[0]!.id,
      desktop_audio: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 900));
    await service.mark("kept in memory only");
    const finished = await service.stop();
    assert.equal(finished.status, "finished");
    assert.ok(finished.media);
    assert.match(finished.message ?? "", /markers or separate sound files/u);
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

test(
  "the assistant's project summary lists markers, with edit time when the moment is still in the edit",
  { timeout: 120_000 },
  async () => {
    const base = resolve("test-results/recording-markers");
    await mkdir(base, { recursive: true });
    const root = await mkdtemp(join(base, "fixture-"));
    try {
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
          "testsrc=size=16x16:rate=30:duration=4",
          "-c:v",
          "ffv1",
          "-pix_fmt",
          "bgra",
          source,
        ],
      });
      const library = new MediaLibrary(join(root, "library"));
      const media = await library.importFile(source);
      const projectsRoot = join(root, "projects");
      const projects = new ProjectStore(projectsRoot, library);
      const project = await projects.createFromMedia(media.id);
      const drafts = new DraftTransactionStore(projectsRoot, projects, {});
      const markers: ProjectMarker[] = [
        { sourceId: media.id, timeUs: 1 * second, note: "keep" },
        { sourceId: media.id, timeUs: 9 * second, note: "beyond the end" },
      ];
      const withMarkers = new CodexVideoEditToolService(
        project.project.project_id,
        drafts,
        "claude",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        async (ids) =>
          markers.filter((marker) => ids.includes(marker.sourceId)),
      );
      const summary = (await withMarkers.invoke("project.get_summary", {
        schema_version: "1.0",
        project_id: project.project.project_id,
      })) as { markers?: Record<string, unknown>[] };
      assert.deepEqual(summary.markers, [
        {
          source_id: media.id,
          source_time_us: 1 * second,
          timeline_time_us: 1 * second,
          note: "keep",
        },
        {
          source_id: media.id,
          source_time_us: 9 * second,
          timeline_time_us: null,
          note: "beyond the end",
        },
      ]);
      // Without a reader, or with no markers, the summary has no markers key.
      const plain = new CodexVideoEditToolService(
        project.project.project_id,
        drafts,
        "claude",
      );
      const bare = (await plain.invoke("project.get_summary", {
        schema_version: "1.0",
        project_id: project.project.project_id,
      })) as Record<string, unknown>;
      assert.equal(Object.hasOwn(bare, "markers"), false);
      const failing = new CodexVideoEditToolService(
        project.project.project_id,
        drafts,
        "claude",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        async () => {
          throw new Error("unreadable");
        },
      );
      const damaged = (await failing.invoke("project.get_summary", {
        schema_version: "1.0",
        project_id: project.project.project_id,
      })) as Record<string, unknown>;
      assert.equal(Object.hasOwn(damaged, "markers"), false);
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);
