import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { CreatorProfileStore } from "../../apps/desktop/src/creator-profile.ts";
import { writeClaudeWorkspace } from "../../apps/desktop/src/claude-workspace.ts";
import {
  createAppActions,
  DeferredActions,
} from "../../apps/desktop/src/story-pass.ts";
import {
  assertCreatorProfile,
  assertCreatorProfileExport,
  assertCreatorProfileImport,
  captionPositionChoices,
  captionStyleChoices,
  creatorProfileGuidance,
  initialRoughCutPreset,
  creatorProfileLimits,
  graphicsDensityChoices,
  loudnessChoices,
  noiseReductionChoices,
  retakeChoices,
  zoomChoices,
  defaultCreatorProfile,
  isDefaultCreatorProfile,
  renderCreatorProfile,
  resolveRoughCutPreset,
  type CreatorProfile,
} from "../../packages/domain/src/creator-profile.ts";
import { magicWandPresets } from "../../packages/domain/src/magic-wand.ts";
import { idleMagicWandView } from "../../packages/domain/src/magic-wand-view.ts";

// Neutral, made-up values only; no real profile content lives in tests.
function sample(): CreatorProfile {
  return {
    ...defaultCreatorProfile(),
    pacing: {
      roughCutPreset: "tight",
      longestPauseKeptMs: 250,
      retakes: "keep",
    },
    captions: {
      enabled: true,
      style: "highlight",
      wordsPerLine: 4,
      position: "top",
    },
    type: {
      displayFont: "inter",
      textFont: "roboto",
      accentColor: "#2F6FED",
      brandColors: ["#2f6fed", "#101828"],
    },
    sound: {
      musicUnderSpeechDb: -22,
      computerSoundUnderVoiceDb: -30,
      soundEffects: false,
    },
    motion: {
      zooms: "gentle",
      transitionsAllowed: false,
      graphicsDensity: "few",
    },
    voice: { loudnessLufs: -14, noiseReduction: "light" },
    notes: "Example note.\nSecond line.",
    lessons: [
      {
        id: "lesson-1",
        text: "Example lesson one.",
        date: "2026-01-02",
        source: "Example source",
      },
    ],
  };
}

async function directory(): Promise<string> {
  const root = resolve("test-results/creator-profile");
  await mkdir(root, { recursive: true });
  return mkdtemp(join(root, "fixture-"));
}

const rejects = (value: unknown) =>
  assert.throws(
    () => assertCreatorProfile(value),
    /creator profile is not valid/u,
  );

// ---------------------------------------------------------------------------
// Domain

test("the rough-cut select starts from the profile unless the person chose", () => {
  const profile = { pacing: { roughCutPreset: "tight" } };
  assert.equal(initialRoughCutPreset(null, profile), "tight");
  assert.equal(initialRoughCutPreset(undefined, profile), "tight");
  assert.equal(initialRoughCutPreset("gentle", profile), "gentle");
  assert.equal(initialRoughCutPreset(null, null), "balanced");
  assert.equal(initialRoughCutPreset(null, {}), "balanced");
  assert.equal(
    initialRoughCutPreset(null, { pacing: { roughCutPreset: "wild" } }),
    "balanced",
  );
  assert.equal(initialRoughCutPreset("bogus", profile), "tight");
});

test("the defaults are valid, equal today's behaviour and render to nothing", () => {
  const base = defaultCreatorProfile();
  assertCreatorProfile(base);
  assert.equal(base.revision, 0);
  // Today's behaviour: Balanced rough cut, no forced loudness or zoom style,
  // captions off, sound effects and transitions allowed.
  assert.equal(base.pacing.roughCutPreset, "balanced");
  assert.equal(base.voice.loudnessLufs, null);
  assert.equal(base.captions.enabled, false);
  assert.equal(base.sound.soundEffects, true);
  assert.equal(base.motion.transitionsAllowed, true);
  assert.equal(isDefaultCreatorProfile(base), true);
  // The revision alone never makes a profile non-default.
  assert.equal(isDefaultCreatorProfile({ ...base, revision: 7 }), true);
  assert.equal(renderCreatorProfile({ ...base, revision: 7 }), null);
  // Each call returns a fresh object.
  const other = defaultCreatorProfile();
  other.notes = "changed";
  assert.equal(defaultCreatorProfile().notes, "");
});

test("a full profile validates; unknown keys, wrong types and bad values do not", () => {
  assertCreatorProfile(sample());
  rejects(null);
  rejects([]);
  rejects({});
  rejects({ ...sample(), extra: 1 });
  rejects({ ...sample(), schema_version: "2.0" });
  rejects({ ...sample(), revision: -1 });
  rejects({ ...sample(), revision: 1.5 });
  const bad = (patch: (value: CreatorProfile) => void) => {
    const value = sample();
    patch(value);
    rejects(value);
  };
  bad(
    (v) =>
      ((v.pacing as { roughCutPreset: string }).roughCutPreset = "extreme"),
  );
  bad((v) => (v.pacing.longestPauseKeptMs = 9000));
  bad((v) => (v.pacing.longestPauseKeptMs = 1.5));
  bad((v) => ((v.pacing as { retakes: string }).retakes = "maybe"));
  bad((v) => (v.captions.wordsPerLine = 0));
  bad((v) => (v.captions.wordsPerLine = 13));
  bad((v) => ((v.captions as { enabled: unknown }).enabled = "yes"));
  bad((v) => ((v.captions as { style: string }).style = "neon"));
  bad((v) => (v.type.displayFont = "Not A Package"));
  bad((v) => (v.type.displayFont = "../x"));
  bad((v) => (v.type.accentColor = "blue"));
  bad((v) => (v.type.brandColors = ["#fff"]));
  bad((v) => (v.type.brandColors = Array(7).fill("#112233")));
  bad((v) => (v.sound.musicUnderSpeechDb = 3));
  bad((v) => (v.sound.musicUnderSpeechDb = -61));
  bad((v) => (v.sound.computerSoundUnderVoiceDb = Number.NaN));
  bad((v) => ((v.voice as { loudnessLufs: number }).loudnessLufs = -18));
  bad((v) => ((v.motion as { zooms: string }).zooms = "wild"));
  bad((v) => ((v.voice as { noiseReduction: string }).noiseReduction = "max"));
  bad((v) => ((v as { notes: unknown }).notes = 5));
  bad((v) => (v.notes = "bad\u0000note"));
});

test("size limits: notes 2,000 characters, lessons 50 items of 300 characters", () => {
  const limit = sample();
  limit.notes = "n".repeat(creatorProfileLimits.notesChars);
  limit.lessons = Array.from(
    { length: creatorProfileLimits.lessons },
    (_, index) => ({
      id: `lesson-${index}`,
      text: "t".repeat(creatorProfileLimits.lessonChars),
      date: "2026-02-28",
      source: "s".repeat(creatorProfileLimits.lessonSourceChars),
    }),
  );
  assertCreatorProfile(limit);

  const long = sample();
  long.notes = "n".repeat(2001);
  rejects(long);
  const many = structuredClone(limit);
  many.lessons.push({
    id: "one-more",
    text: "t",
    date: "2026-02-28",
    source: "",
  });
  rejects(many);
  const wide = structuredClone(limit);
  wide.lessons[0]!.text = "t".repeat(301);
  rejects(wide);
  const empty = structuredClone(limit);
  empty.lessons[0]!.text = "";
  rejects(empty);
  const twin = structuredClone(limit);
  twin.lessons[1]!.id = twin.lessons[0]!.id;
  rejects(twin);
  for (const date of ["2026-13-01", "2026-02-30", "26-01-01", "yesterday"]) {
    const dated = sample();
    dated.lessons[0]!.date = date;
    rejects(dated);
  }
});

test("a choice made in the run wins; otherwise the profile's preset; otherwise balanced", () => {
  const profile = sample();
  assert.equal(resolveRoughCutPreset("gentle", profile), "gentle");
  assert.equal(resolveRoughCutPreset(null, profile), "tight");
  assert.equal(resolveRoughCutPreset(undefined, profile), "tight");
  assert.equal(resolveRoughCutPreset(null, null), "balanced");
  assert.equal(
    resolveRoughCutPreset(undefined, defaultCreatorProfile()),
    "balanced",
  );
});

test("the rendered profile lists only what differs, plus notes and lessons", () => {
  const text = renderCreatorProfile(sample())!;
  assert.match(text, /^# Creator profile/u);
  assert.match(text, /Follow them unless the request says otherwise/u);
  assert.match(
    text,
    /never permit exporting, deleting, cleaning up, spending or publishing/u,
  );
  assert.match(text, /Rough cut: Tight/u);
  assert.match(text, /Longest pause kept: 250 milliseconds/u);
  assert.match(text, /Retakes: keep them/u);
  assert.match(text, /Voice loudness target: -14 LUFS/u);
  assert.match(text, /Computer sound under the voice: -30 dB/u);
  assert.match(text, /Example note\.\nSecond line\./u);
  assert.match(text, /Example lesson one\. \(Example source, 2026-01-02\)/u);
  assert.doesNotMatch(text, /undefined|null|\[object/u);
  // Only a note: no settings section at all.
  const noteOnly = { ...defaultCreatorProfile(), notes: "Only a note." };
  const short = renderCreatorProfile(noteOnly)!;
  assert.doesNotMatch(short, /## Settings/u);
  assert.match(short, /## Notes\n\nOnly a note\./u);
  // A kept lesson alone also makes the profile non-default.
  const lessonOnly = {
    ...defaultCreatorProfile(),
    lessons: [
      { id: "l1", text: "Keep it short.", date: "2026-03-04", source: "" },
    ],
  };
  assert.equal(isDefaultCreatorProfile(lessonOnly), false);
  assert.match(
    renderCreatorProfile(lessonOnly)!,
    /Keep it short\. \(2026-03-04\)/u,
  );
  assert.match(creatorProfileGuidance, /creator-profile\.md/u);
});

test("the schema, its example and the domain agree", async () => {
  const schema = JSON.parse(
    await readFile("docs/schemas/creator_profile.schema.json", "utf8"),
  );
  const example = JSON.parse(
    await readFile("docs/examples/creator_profile.example.json", "utf8"),
  );
  assertCreatorProfile(example);
  const props = schema.properties;
  assert.deepEqual(props.pacing.properties.roughCutPreset.enum, [
    ...magicWandPresets,
  ]);
  assert.deepEqual(props.pacing.properties.retakes.enum, [...retakeChoices]);
  assert.deepEqual(props.captions.properties.style.enum, [
    ...captionStyleChoices,
  ]);
  assert.deepEqual(props.captions.properties.position.enum, [
    ...captionPositionChoices,
  ]);
  assert.deepEqual(props.motion.properties.zooms.anyOf[1].enum, [
    ...zoomChoices,
  ]);
  assert.deepEqual(props.motion.properties.graphicsDensity.enum, [
    ...graphicsDensityChoices,
  ]);
  assert.deepEqual(props.voice.properties.loudnessLufs.anyOf[1].enum, [
    ...loudnessChoices,
  ]);
  assert.deepEqual(props.voice.properties.noiseReduction.enum, [
    ...noiseReductionChoices,
  ]);
  assert.equal(props.notes.maxLength, creatorProfileLimits.notesChars);
  assert.equal(props.lessons.maxItems, creatorProfileLimits.lessons);
  assert.equal(
    props.lessons.items.properties.text.maxLength,
    creatorProfileLimits.lessonChars,
  );
  assert.equal(
    props.lessons.items.properties.source.maxLength,
    creatorProfileLimits.lessonSourceChars,
  );
  assert.equal(
    props.type.properties.brandColors.maxItems,
    creatorProfileLimits.brandColors,
  );
  // The top-level keys are exactly the profile's.
  assert.deepEqual(
    Object.keys(props).sort(),
    Object.keys(defaultCreatorProfile()).sort(),
  );
});

test("export and import replies are validated", () => {
  assertCreatorProfileExport({ exported: true });
  assertCreatorProfileExport({ exported: false });
  assert.throws(() =>
    assertCreatorProfileExport({ exported: true, path: "C:\\x" }),
  );
  assert.throws(() => assertCreatorProfileExport({ exported: "yes" }));
  assert.throws(() => assertCreatorProfileExport(null));
  assertCreatorProfileImport(null);
  assertCreatorProfileImport(sample());
  assert.throws(() => assertCreatorProfileImport({}));
});

// ---------------------------------------------------------------------------
// Store

test("the store returns the defaults, saves atomically and keeps one file", async () => {
  const root = await directory();
  try {
    const store = new CreatorProfileStore(root);
    const first = await store.read();
    assert.deepEqual(first, defaultCreatorProfile());
    // Reading creates nothing but the directory.
    assert.deepEqual(await readdir(root), []);
    assert.equal(await store.readIfAny(), null);

    const edited = { ...sample(), revision: 0 };
    const saved = await store.save(edited);
    assert.equal(saved.revision, 1);
    assert.deepEqual({ ...saved, revision: 0 }, edited);
    // A later change to the caller's object cannot alter what was saved.
    edited.notes = "changed after saving";
    assert.equal((await store.read()).notes, "Example note.\nSecond line.");
    // Only the profile file remains: no temporary file is left behind.
    assert.deepEqual(await readdir(root), ["creator-profile.json"]);
    const onDisk = JSON.parse(
      await readFile(join(root, "creator-profile.json"), "utf8"),
    );
    assertCreatorProfile(onDisk);
    assert.equal(onDisk.revision, 1);
    // A second store instance sees it.
    assert.equal(
      (await new CreatorProfileStore(root).readIfAny())?.revision,
      1,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a save must name the current revision; an old page cannot overwrite", async () => {
  const root = await directory();
  try {
    const store = new CreatorProfileStore(root);
    const one = await store.save({ ...sample(), notes: "first" });
    assert.equal(one.revision, 1);
    await assert.rejects(
      store.save({ ...sample(), revision: 0, notes: "stale" }),
      /changed since this page loaded it/u,
    );
    assert.equal((await store.read()).notes, "first");
    const two = await store.save({ ...one, notes: "second" });
    assert.equal(two.revision, 2);
    await assert.rejects(store.save({ ...sample(), extra: true } as never));
    assert.equal((await store.read()).revision, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("queued saves are applied in order across store instances", async () => {
  const root = await directory();
  try {
    const a = new CreatorProfileStore(root);
    const b = new CreatorProfileStore(root);
    const saved = await a.save({ ...sample(), notes: "a" });
    // Both started from revision 1; the second is stale once the first lands.
    const first = a.save({ ...saved, notes: "from a" });
    const second = b.save({ ...saved, notes: "from b" });
    assert.equal((await first).notes, "from a");
    await assert.rejects(second, /changed since/u);
    assert.equal((await b.read()).notes, "from a");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a damaged file is reported, never replaced, and never stops an edit", async () => {
  const root = await directory();
  try {
    const store = new CreatorProfileStore(root);
    await store.save(sample());
    const path = join(root, "creator-profile.json");
    await writeFile(path, "{ not json");
    await assert.rejects(store.read(), /could not be loaded/u);
    await assert.rejects(
      store.save({ ...sample(), revision: 1 }),
      /could not be saved/u,
    );
    assert.equal(await readFile(path, "utf8"), "{ not json");
    // A model turn or Magic Edit simply sees no profile.
    assert.equal(await store.readIfAny(), null);
    // Valid JSON of the wrong shape is damaged too.
    await writeFile(path, JSON.stringify({ interfaceScale: 1 }));
    await assert.rejects(store.read(), /could not be loaded/u);
    // An oversized file is refused before it is parsed.
    await writeFile(path, " ".repeat(70_000));
    await assert.rejects(store.read(), /could not be loaded/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the store refuses a relative directory", () => {
  assert.throws(() => new CreatorProfileStore("relative/dir"), /absolute/u);
});

test("export writes a valid file and import reads it back as a new revision", async () => {
  const root = await directory();
  try {
    const store = new CreatorProfileStore(join(root, "store"));
    const other = new CreatorProfileStore(join(root, "other"));
    await store.save(sample());
    await store.save({ ...(await store.read()), notes: "second state" });
    const file = join(root, "moved.json");
    await store.exportTo(file);
    assertCreatorProfile(JSON.parse(await readFile(file, "utf8")));
    assert.deepEqual((await readdir(root)).sort(), ["moved.json", "store"]);
    // Another PC: nothing stored yet, so the import is revision 1.
    const imported = await other.importFrom(file);
    assert.equal(imported.revision, 1);
    assert.equal(imported.notes, "second state");
    assert.deepEqual(
      { ...imported, revision: 0 },
      { ...(await store.read()), revision: 0 },
    );
    // Importing over an existing profile moves its revision up.
    const again = await other.importFrom(file);
    assert.equal(again.revision, 2);
    await assert.rejects(
      store.exportTo("relative.json"),
      /could not be exported/u,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("import rejects invalid files and changes nothing", async () => {
  const root = await directory();
  try {
    const store = new CreatorProfileStore(join(root, "store"));
    const kept = await store.save({ ...sample(), notes: "kept" });
    const before = await readFile(
      join(root, "store", "creator-profile.json"),
      "utf8",
    );
    const long = { ...sample(), notes: "n".repeat(2001) };
    const extra = { ...sample(), secret: "x" };
    const files: [string, string][] = [
      ["not-json.json", "{ nope"],
      ["empty.json", ""],
      ["array.json", "[]"],
      ["wrong-shape.json", JSON.stringify({ interfaceScale: 1 })],
      ["too-long.json", JSON.stringify(long)],
      ["extra-key.json", JSON.stringify(extra)],
      ["huge.json", " ".repeat(70_000)],
    ];
    for (const [name, text] of files) {
      const file = join(root, name);
      await writeFile(file, text);
      await assert.rejects(
        store.importFrom(file),
        /not a creator profile this app can read/u,
        name,
      );
    }
    await assert.rejects(
      store.importFrom(join(root, "missing.json")),
      /not a creator profile/u,
    );
    await assert.rejects(
      store.importFrom("relative.json"),
      /not a creator profile/u,
    );
    assert.equal(
      await readFile(join(root, "store", "creator-profile.json"), "utf8"),
      before,
    );
    assert.deepEqual(await store.read(), kept);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Magic Edit and "Edit my video"

function runFixture(
  defaultPreset?: () => Promise<"gentle" | "balanced" | "tight">,
) {
  const log: string[] = [];
  let busy = false;
  let view = { ...idleMagicWandView() };
  const deferred = new DeferredActions(2);
  const actions = createAppActions({
    provider: "claude",
    deferred,
    magic: {
      busy: () => busy,
      start: (_id, preset, who) => {
        log.push(`magic:${preset}:${who}`);
        busy = true;
        view = { ...view, status: "transcribing", preset, progress: 0 };
        return view;
      },
      stop: () => view,
      get: () => view,
    },
    chatIdle: () => true,
    currentStep: async () => "auto_edit",
    navigate: async () => undefined,
    ...(defaultPreset ? { defaultPreset } : {}),
    startFullEdit: async () => undefined,
  });
  return {
    actions,
    log,
    finish: () => {
      busy = false;
      view = { ...view, status: "failed", progress: null };
    },
  };
}
const waitUntil = async (check: () => boolean) => {
  for (let index = 0; index < 400 && !check(); index++)
    await new Promise((done) => setTimeout(done, 5));
  assert.ok(check(), "timed out");
};

test("Edit my video starts from the profile's preset; without one it is balanced", async () => {
  const withProfile = runFixture(async () =>
    resolveRoughCutPreset(null, sample()),
  );
  await withProfile.actions.startEditMyVideo!("project-1", "polished");
  await waitUntil(() => withProfile.log.length > 0);
  assert.deepEqual(withProfile.log, ["magic:tight:claude"]);
  withProfile.finish();

  const none = runFixture(async () => resolveRoughCutPreset(null, null));
  await none.actions.startEditMyVideo!("project-1", "polished");
  await waitUntil(() => none.log.length > 0);
  assert.deepEqual(none.log, ["magic:balanced:claude"]);
  none.finish();

  const unwired = runFixture();
  await unwired.actions.startEditMyVideo!("project-1", "polished");
  await waitUntil(() => unwired.log.length > 0);
  assert.deepEqual(unwired.log, ["magic:balanced:claude"]);
  unwired.finish();

  // A profile that cannot be read never stops the run.
  const broken = runFixture(async () => {
    throw new Error("unreadable");
  });
  await broken.actions.startEditMyVideo!("project-1", "polished");
  await waitUntil(() => broken.log.length > 0);
  assert.deepEqual(broken.log, ["magic:balanced:claude"]);
  broken.finish();
});

test("a preset chosen in the run still wins over the profile", async () => {
  const fixture = runFixture(async () => "tight");
  const answer = await fixture.actions.startMagicEdit("project-1", "gentle");
  assert.equal(answer.status, "queued");
  await waitUntil(() => fixture.log.length > 0);
  assert.deepEqual(fixture.log, ["magic:gentle:claude"]);
});

// ---------------------------------------------------------------------------
// Claude turn workspace

const emptyWorkspace = {
  timeline: { duration_us: 1, draft_sequence: 0, clips: [] },
  project: { name: "Demo" },
  transcripts: [],
  sourceNames: new Map<string, string>(),
  guides: {},
};

test("the Claude workspace gets creator-profile.md only for a non-default profile", async () => {
  const root = await directory();
  try {
    const file = join(root, "creator-profile.md");
    // No profile: no file.
    await writeClaudeWorkspace(root, {
      ...emptyWorkspace,
      creatorProfile: null,
    });
    assert.ok(!(await readdir(root)).includes("creator-profile.md"));
    await writeClaudeWorkspace(root, emptyWorkspace);
    assert.ok(!(await readdir(root)).includes("creator-profile.md"));

    // A default profile renders to null: still no file.
    await writeClaudeWorkspace(root, {
      ...emptyWorkspace,
      creatorProfile: renderCreatorProfile(defaultCreatorProfile()),
    });
    assert.ok(!(await readdir(root)).includes("creator-profile.md"));

    // A non-default profile: the plain text, read-only.
    const text = renderCreatorProfile(sample())!;
    await writeClaudeWorkspace(root, {
      ...emptyWorkspace,
      creatorProfile: text,
    });
    assert.equal(await readFile(file, "utf8"), text);
    const mode = (await stat(file)).mode & 0o222;
    assert.equal(mode, 0, "no write permission bit");
    // Rewritten when the profile changes, even though the old copy is read-only.
    const changed = renderCreatorProfile({
      ...sample(),
      notes: "Changed note.",
    })!;
    await writeClaudeWorkspace(root, {
      ...emptyWorkspace,
      creatorProfile: changed,
    });
    assert.equal(await readFile(file, "utf8"), changed);
    // Unchanged content leaves it alone.
    await writeClaudeWorkspace(root, {
      ...emptyWorkspace,
      creatorProfile: changed,
    });
    assert.equal(await readFile(file, "utf8"), changed);
    // The profile goes away: the stale copy is removed.
    await writeClaudeWorkspace(root, {
      ...emptyWorkspace,
      creatorProfile: null,
    });
    assert.ok(!(await readdir(root)).includes("creator-profile.md"));
    assert.ok(!(await readdir(root)).some((name) => name.endsWith(".tmp")));
  } finally {
    await chmod(join(root, "creator-profile.md"), 0o600).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
});
