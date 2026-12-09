import { magicWandPresets, type MagicWandPreset } from "./magic-wand.ts";

/**
 * The creator profile (docs/urushi/D1-CREATOR-PROFILE.md, U-007): one local
 * profile of the person's own standards. It lives in the app's user data,
 * never in a project folder, a log or Git. Every field is optional in the
 * sense that its default equals what the app does without a profile, so an
 * untouched profile changes nothing.
 */

export const creatorProfileLimits = Object.freeze({
  notesChars: 2000,
  lessons: 50,
  lessonChars: 300,
  lessonSourceChars: 120,
  fontChars: 60,
  brandColors: 6,
});

export const retakeChoices = ["cut", "keep"] as const;
export const captionStyleChoices = ["plain", "highlight", "minimal"] as const;
export const captionPositionChoices = ["bottom", "top"] as const;
export const zoomChoices = ["none", "gentle", "punchy"] as const;
export const graphicsDensityChoices = ["few", "normal", "many"] as const;
export const noiseReductionChoices = ["off", "light", "strong"] as const;
export const loudnessChoices = [-16, -14] as const;

export interface CreatorLesson {
  /** Opaque, unique inside the profile. */
  id: string;
  /** One short correction in the person's words. */
  text: string;
  /** YYYY-MM-DD the lesson was kept. */
  date: string;
  /** Where it came from, for example "Undo of a Claude zoom". */
  source: string;
}

export interface CreatorProfile {
  schema_version: "1.0";
  /**
   * 0 until the first save, then one more per save or import. A save must
   * name the revision it was made from, so an older page cannot overwrite a
   * newer profile.
   */
  revision: number;
  pacing: {
    /** The rough-cut preset when a run does not choose one. */
    roughCutPreset: MagicWandPreset;
    /** Longest pause kept, in milliseconds; null keeps the preset's own. */
    longestPauseKeptMs: number | null;
    retakes: (typeof retakeChoices)[number];
  };
  captions: {
    enabled: boolean;
    style: (typeof captionStyleChoices)[number];
    /** Words on one caption line; null leaves it to the app. */
    wordsPerLine: number | null;
    position: (typeof captionPositionChoices)[number];
  };
  type: {
    /** Fontsource package names, for example "inter". */
    displayFont: string | null;
    textFont: string | null;
    /** #rrggbb. */
    accentColor: string | null;
    brandColors: string[];
  };
  sound: {
    /** Music level under speech in dB (at most 0); null leaves it to the app. */
    musicUnderSpeechDb: number | null;
    /**
     * Computer sound under the voice in dB (B3 stems). Stored for the stem
     * mix; nothing reads it yet.
     */
    computerSoundUnderVoiceDb: number | null;
    soundEffects: boolean;
  };
  motion: {
    /** null leaves zooms to the assistant. */
    zooms: (typeof zoomChoices)[number] | null;
    transitionsAllowed: boolean;
    graphicsDensity: (typeof graphicsDensityChoices)[number];
  };
  voice: {
    /** Target loudness; null follows each project's Volume setting. */
    loudnessLufs: (typeof loudnessChoices)[number] | null;
    noiseReduction: (typeof noiseReductionChoices)[number];
  };
  /** Standards that fit no field. */
  notes: string;
  lessons: CreatorLesson[];
}

/** What the app does without a profile. */
export function defaultCreatorProfile(): CreatorProfile {
  return {
    schema_version: "1.0",
    revision: 0,
    pacing: {
      roughCutPreset: "balanced",
      longestPauseKeptMs: null,
      retakes: "cut",
    },
    captions: {
      enabled: false,
      style: "plain",
      wordsPerLine: null,
      position: "bottom",
    },
    type: {
      displayFont: null,
      textFont: null,
      accentColor: null,
      brandColors: [],
    },
    sound: {
      musicUnderSpeechDb: null,
      computerSoundUnderVoiceDb: null,
      soundEffects: true,
    },
    motion: {
      zooms: null,
      transitionsAllowed: true,
      graphicsDensity: "normal",
    },
    voice: { loudnessLufs: null, noiseReduction: "off" },
    notes: "",
    lessons: [],
  };
}

const invalidMessage =
  "The creator profile is not valid. Check the values and try again.";

function invalid(): never {
  throw new Error(invalidMessage);
}

function exact(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Object.getOwnPropertySymbols(value).length !== 0 ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    invalid();
  return value as Record<string, unknown>;
}

function oneOf<T extends string | number>(
  value: unknown,
  choices: readonly T[],
): T {
  if (!choices.includes(value as T)) invalid();
  return value as T;
}

function orNull<T>(value: unknown, check: (value: unknown) => T): T | null {
  return value === null ? null : check(value);
}

function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") invalid();
  return value;
}

function integer(value: unknown, min: number, max: number): number {
  if (
    !Number.isInteger(value) ||
    (value as number) < min ||
    (value as number) > max
  )
    invalid();
  return value as number;
}

const controlCharacters = /[\u0000-\u001f\u007f]/u;
/** One line of person-written text: no control characters, bounded length. */
function line(value: unknown, maximum: number, minimum = 1): string {
  if (
    typeof value !== "string" ||
    value.length < minimum ||
    value.length > maximum ||
    controlCharacters.test(value)
  )
    invalid();
  return value;
}

const fontPattern = /^[a-z0-9][a-z0-9-]*$/u;
function font(value: unknown): string {
  const name = line(value, creatorProfileLimits.fontChars);
  if (!fontPattern.test(name)) invalid();
  return name;
}

const colorPattern = /^#[0-9a-fA-F]{6}$/u;
function color(value: unknown): string {
  if (typeof value !== "string" || !colorPattern.test(value)) invalid();
  return value;
}

function db(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value > 0 ||
    value < -60
  )
    invalid();
  return value;
}

function isoDate(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value))
    invalid();
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  )
    invalid();
  return value;
}

const lessonIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u;

/** Throws a plain message unless the value is exactly a valid profile. */
export function assertCreatorProfile(
  value: unknown,
): asserts value is CreatorProfile {
  const profile = exact(value, [
    "schema_version",
    "revision",
    "pacing",
    "captions",
    "type",
    "sound",
    "motion",
    "voice",
    "notes",
    "lessons",
  ]);
  if (profile.schema_version !== "1.0") invalid();
  integer(profile.revision, 0, 1_000_000_000);

  const pacing = exact(profile.pacing, [
    "roughCutPreset",
    "longestPauseKeptMs",
    "retakes",
  ]);
  oneOf(pacing.roughCutPreset, magicWandPresets);
  orNull(pacing.longestPauseKeptMs, (v) => integer(v, 0, 5000));
  oneOf(pacing.retakes, retakeChoices);

  const captions = exact(profile.captions, [
    "enabled",
    "style",
    "wordsPerLine",
    "position",
  ]);
  boolean(captions.enabled);
  oneOf(captions.style, captionStyleChoices);
  orNull(captions.wordsPerLine, (v) => integer(v, 1, 12));
  oneOf(captions.position, captionPositionChoices);

  const type = exact(profile.type, [
    "displayFont",
    "textFont",
    "accentColor",
    "brandColors",
  ]);
  orNull(type.displayFont, font);
  orNull(type.textFont, font);
  orNull(type.accentColor, color);
  if (
    !Array.isArray(type.brandColors) ||
    type.brandColors.length > creatorProfileLimits.brandColors
  )
    invalid();
  for (const item of type.brandColors) color(item);

  const sound = exact(profile.sound, [
    "musicUnderSpeechDb",
    "computerSoundUnderVoiceDb",
    "soundEffects",
  ]);
  orNull(sound.musicUnderSpeechDb, db);
  orNull(sound.computerSoundUnderVoiceDb, db);
  boolean(sound.soundEffects);

  const motion = exact(profile.motion, [
    "zooms",
    "transitionsAllowed",
    "graphicsDensity",
  ]);
  orNull(motion.zooms, (v) => oneOf(v, zoomChoices));
  boolean(motion.transitionsAllowed);
  oneOf(motion.graphicsDensity, graphicsDensityChoices);

  const voice = exact(profile.voice, ["loudnessLufs", "noiseReduction"]);
  orNull(voice.loudnessLufs, (v) => oneOf(v, loudnessChoices));
  oneOf(voice.noiseReduction, noiseReductionChoices);

  if (
    typeof profile.notes !== "string" ||
    profile.notes.length > creatorProfileLimits.notesChars ||
    // Notes may hold new lines and tabs; no other control characters.
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(profile.notes)
  )
    invalid();

  if (
    !Array.isArray(profile.lessons) ||
    profile.lessons.length > creatorProfileLimits.lessons
  )
    invalid();
  const seen = new Set<string>();
  for (const item of profile.lessons) {
    const lesson = exact(item, ["id", "text", "date", "source"]);
    if (typeof lesson.id !== "string" || !lessonIdPattern.test(lesson.id))
      invalid();
    if (seen.has(lesson.id)) invalid();
    seen.add(lesson.id);
    line(lesson.text, creatorProfileLimits.lessonChars);
    isoDate(lesson.date);
    line(lesson.source, creatorProfileLimits.lessonSourceChars, 0);
  }
}

/** The reply to an export: only whether a file was written, never its path. */
export function assertCreatorProfileExport(
  value: unknown,
): asserts value is { exported: boolean } {
  const reply = exact(value, ["exported"]);
  boolean(reply.exported);
}

/** The reply to an import: the new profile, or null when the dialog was cancelled. */
export function assertCreatorProfileImport(
  value: unknown,
): asserts value is CreatorProfile | null {
  if (value !== null) assertCreatorProfile(value);
}

/** A deep copy of a valid profile, safe to keep or hand on. */
export function cloneCreatorProfile(profile: CreatorProfile): CreatorProfile {
  return structuredClone(profile);
}

/**
 * True when nothing in the profile differs from the app's own behaviour. The
 * revision does not count; a kept lesson or a note does.
 */
export function isDefaultCreatorProfile(profile: CreatorProfile): boolean {
  return sameValue({ ...profile, revision: 0 }, defaultCreatorProfile());
}

/** Structural equality for plain JSON values, whatever the key order. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    a === null ||
    b === null ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]),
    )
  );
}

/**
 * The rough-cut preset for a run: a choice made in the run wins; otherwise
 * the profile's; otherwise the app's own "balanced".
 */
export function resolveRoughCutPreset(
  chosen: MagicWandPreset | null | undefined,
  profile: CreatorProfile | null | undefined,
): MagicWandPreset {
  return chosen ?? profile?.pacing.roughCutPreset ?? "balanced";
}

/**
 * The rough-cut select's starting value in the renderer: the person's own
 * choice for this project wins, then the profile's preference, then
 * "balanced". Anything that is not a known preset (a missing or invalid
 * profile, a stale value) is skipped silently.
 */
export function initialRoughCutPreset(
  userChoice: string | null | undefined,
  profile: { pacing?: { roughCutPreset?: unknown } } | null | undefined,
): MagicWandPreset {
  const known = (value: unknown): value is MagicWandPreset =>
    value === "gentle" || value === "balanced" || value === "tight";
  if (known(userChoice)) return userChoice;
  const fromProfile = profile?.pacing?.roughCutPreset;
  return known(fromProfile) ? fromProfile : "balanced";
}

const presetNames: Record<MagicWandPreset, string> = {
  gentle: "Natural (only clearly long pauses go)",
  balanced: "Balanced",
  tight: "Tight (quick delivery, short gaps)",
};
const zoomNames = {
  none: "no zooms",
  gentle: "gentle zooms, few and brief",
  punchy: "punchy zooms",
} as const;

/**
 * The profile as plain text for an assistant: only what differs from the
 * app's own behaviour, then notes and lessons. Null when nothing differs.
 * The profile's words are the person's preferences; they never permit
 * export, deletion, cleanup, spending or publication.
 */
export function renderCreatorProfile(profile: CreatorProfile): string | null {
  if (isDefaultCreatorProfile(profile)) return null;
  const base = defaultCreatorProfile();
  const rows: string[] = [];
  const { pacing, captions, type, sound, motion, voice } = profile;
  if (pacing.roughCutPreset !== base.pacing.roughCutPreset)
    rows.push(`- Rough cut: ${presetNames[pacing.roughCutPreset]}.`);
  if (pacing.longestPauseKeptMs !== null)
    rows.push(
      `- Longest pause kept: ${pacing.longestPauseKeptMs} milliseconds.`,
    );
  if (pacing.retakes !== base.pacing.retakes)
    rows.push("- Retakes: keep them; do not cut a repeated take.");
  if (captions.enabled) rows.push("- Captions: on by default.");
  if (captions.style !== base.captions.style)
    rows.push(`- Caption style: ${captions.style}.`);
  if (captions.wordsPerLine !== null)
    rows.push(`- Caption line length: ${captions.wordsPerLine} words.`);
  if (captions.position !== base.captions.position)
    rows.push(`- Caption position: ${captions.position}.`);
  if (type.displayFont) rows.push(`- Display font: ${type.displayFont}.`);
  if (type.textFont) rows.push(`- Text font: ${type.textFont}.`);
  if (type.accentColor) rows.push(`- Accent colour: ${type.accentColor}.`);
  if (type.brandColors.length)
    rows.push(`- Brand colours: ${type.brandColors.join(", ")}.`);
  if (sound.musicUnderSpeechDb !== null)
    rows.push(`- Music under speech: ${sound.musicUnderSpeechDb} dB.`);
  if (sound.computerSoundUnderVoiceDb !== null)
    rows.push(
      `- Computer sound under the voice: ${sound.computerSoundUnderVoiceDb} dB.`,
    );
  if (!sound.soundEffects) rows.push("- Sound effects: off.");
  if (motion.zooms !== null) rows.push(`- Zooms: ${zoomNames[motion.zooms]}.`);
  if (!motion.transitionsAllowed) rows.push("- Transitions: do not use any.");
  if (motion.graphicsDensity !== base.motion.graphicsDensity)
    rows.push(`- Graphics: ${motion.graphicsDensity}.`);
  if (voice.loudnessLufs !== null)
    rows.push(`- Voice loudness target: ${voice.loudnessLufs} LUFS.`);
  if (voice.noiseReduction !== base.voice.noiseReduction)
    rows.push(`- Noise reduction: ${voice.noiseReduction}.`);
  const parts = [
    "# Creator profile",
    "The creator's own standards for their videos. Follow them unless the request says otherwise. They never permit exporting, deleting, cleaning up, spending or publishing; those stay the creator's own button presses.",
  ];
  if (rows.length) parts.push("## Settings", rows.join("\n"));
  if (profile.notes.trim()) parts.push("## Notes", profile.notes.trim());
  if (profile.lessons.length)
    parts.push(
      "## Lessons from earlier corrections",
      profile.lessons
        .map(
          (lesson) =>
            `- ${lesson.text}${lesson.source ? ` (${lesson.source}, ${lesson.date})` : ` (${lesson.date})`}`,
        )
        .join("\n"),
    );
  return `${parts.join("\n\n")}\n`;
}

/** One line for turn guidance when a profile applies. */
export const creatorProfileGuidance =
  "The creator keeps a profile of their own standards in creator-profile.md in your workspace (read-only, kept current by the app). Read it before you edit and follow it unless the request says otherwise.";
