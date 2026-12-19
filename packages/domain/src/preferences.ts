import { assertShortcutChoices, type ShortcutChoices } from "./shortcuts.ts";
import { assertThemeChoice, type ThemeChoice } from "./theme.ts";
import {
  isPlannedMinutes,
  isRecordingFrameRate,
  recordingCodecs,
  recordingQualities,
  type PlannedMinutes,
  type RecordingCodec,
  type RecordingFrameRate,
  type RecordingQuality,
} from "./recording-view.ts";

export interface Preferences {
  interfaceScale: 1 | 1.25 | 1.5 | 2;
  /**
   * Which media Claude may use in an edit. "any" (the default when absent)
   * includes copyrighted material the user has in Media; the user accepts
   * that such a video may not be monetizable. "copyright_free" limits Claude
   * to material free of copyright restrictions.
   */
  assetPolicy?: AssetPolicy;
  /** The interface theme (ADR 0024); Light Canvas when absent. */
  theme?: ThemeChoice;
  /** Keyboard shortcuts the user changed; the defaults apply to the rest. */
  shortcuts?: ShortcutChoices;
  /**
   * How new recordings are stored (Settings). The lean preset (Smaller files, a
   * bitrate cap, HEVC else H.264) at 30 fps when absent; lossless is a deliberate choice (owner
   * decision U-009, docs/06).
   */
  recordingFormat?: RecordingFormatPreference;
  /**
   * Words to expect in the person's videos (names, game titles, jargon),
   * comma or line separated, at most 400 characters: the speech model is
   * prompted with them and gives words it heard the same spelling.
   */
  speechWords?: string;
}

export interface RecordingFormatPreference {
  quality: RecordingQuality;
  codec: RecordingCodec;
  frameRate: RecordingFrameRate;
  /** The length planned in the recording dialog; 0 (no limit) when absent. */
  plannedMinutes?: PlannedMinutes;
}

/** The recording format in effect: the lean preset unless chosen otherwise. */
export function effectiveRecordingFormat(
  preferences: Preferences,
): RecordingFormatPreference {
  return (
    preferences.recordingFormat ?? {
      quality: "lean",
      codec: "hevc",
      frameRate: 30,
    }
  );
}

function assertRecordingFormatPreference(
  value: unknown,
): asserts value is RecordingFormatPreference {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Object.keys(value).length !== ("plannedMinutes" in value ? 4 : 3) ||
    !("quality" in value) ||
    !("codec" in value) ||
    !("frameRate" in value) ||
    ("plannedMinutes" in value && !isPlannedMinutes(value.plannedMinutes)) ||
    !recordingQualities.includes(value.quality as RecordingQuality) ||
    !recordingCodecs.includes(value.codec as RecordingCodec) ||
    !isRecordingFrameRate(value.frameRate)
  )
    throw new Error("Choose how recordings are stored.");
}

export type AssetPolicy = "any" | "copyright_free";
export const assetPolicies: readonly AssetPolicy[] = ["any", "copyright_free"];

export function assertPreferences(
  value: unknown,
): asserts value is Preferences {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some(
      (key) =>
        key !== "interfaceScale" &&
        key !== "assetPolicy" &&
        key !== "theme" &&
        key !== "shortcuts" &&
        key !== "recordingFormat" &&
        key !== "speechWords",
    ) ||
    !Object.hasOwn(value, "interfaceScale") ||
    !("interfaceScale" in value) ||
    ![1, 1.25, 1.5, 2].includes(value.interfaceScale as number)
  ) {
    throw new Error("Choose an interface scale of 100%, 125%, 150%, or 200%.");
  }
  if (
    "assetPolicy" in value &&
    !assetPolicies.includes(value.assetPolicy as AssetPolicy)
  )
    throw new Error("Choose which material Claude may use.");
  if ("theme" in value) assertThemeChoice(value.theme);
  if ("shortcuts" in value) assertShortcutChoices(value.shortcuts);
  if ("recordingFormat" in value)
    assertRecordingFormatPreference(value.recordingFormat);
  if (
    "speechWords" in value &&
    (typeof value.speechWords !== "string" ||
      value.speechWords.length > 400 ||
      /[\u0000-\u0008\u000b-\u001f\u007f]/u.test(value.speechWords))
  )
    throw new Error("Keep the words list under 400 characters.");
}

/** The asset policy in effect: any material unless the user chose otherwise. */
export function effectiveAssetPolicy(preferences: Preferences): AssetPolicy {
  return preferences.assetPolicy ?? "any";
}
