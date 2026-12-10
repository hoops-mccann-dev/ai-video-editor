import type {
  DraftOperationRecord,
  DraftOrigin,
  DraftTransactionRecord,
} from "./draft-transaction.ts";
import { creatorProfileLimits } from "./creator-profile.ts";

/**
 * Lesson proposals (docs/urushi/D1-CREATOR-PROFILE.md): when the person undoes
 * an edit an AI route made, the app may offer one short sentence to keep in
 * the creator profile. Nothing is stored until the person keeps it. The
 * sentence is made deterministically from the kind of change; no model is
 * asked.
 */

export const lessonProposalLimit = 10;

export interface LessonProposal {
  /** Opaque, unique among the pending proposals. */
  id: string;
  /** What was undone, in plain words, for example "Undo of a Claude zoom at 0:42". */
  description: string;
  /** The proposed lesson sentence; the person may edit it before keeping it. */
  text: string;
  /** The "where it came from" text stored with the lesson. */
  source: string;
}

export interface LessonKeepRequest {
  id: string;
  /** The edited sentence; absent keeps the proposed one. */
  text?: string;
}

export interface LessonDismissRequest {
  id: string;
}

const routeNames: Partial<Record<DraftOrigin, string>> = {
  claude: "a Claude",
  codex: "a Codex",
  api_provider: "an assistant",
};

/** Whether an undone transaction came from a model route (not manual or Magic Edit). */
export function isAiOrigin(origin: DraftOrigin): boolean {
  return origin in routeNames;
}

function clock(us: number): string {
  const total = Math.max(0, Math.floor(us / 1_000_000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const two = (value: number) => String(value).padStart(2, "0");
  return hours > 0
    ? `${hours}:${two(minutes)}:${two(seconds)}`
    : `${minutes}:${two(seconds)}`;
}

interface Kind {
  /** Singular noun phrase with its article, as in "a zoom". */
  one: string;
  /** Plural noun, as in "zooms". */
  many: string;
  /** Output or source moment, when the change has one. */
  us: number | null;
  /** The operation removed something the AI had no business removing. */
  removal: boolean;
}

function kindOf(operation: DraftOperationRecord): Kind | null {
  switch (operation.operation_type) {
    case "zoom": {
      const effect =
        operation.zoom ??
        operation.before.find((item) => item.zoom_id === operation.zoom_id);
      return {
        one: "zoom",
        many: "zooms",
        us: effect?.source_start_us ?? null,
        removal: operation.action === "remove",
      };
    }
    case "graphic": {
      const effect =
        operation.graphic ??
        operation.before.find(
          (item) => item.graphic_id === operation.graphic_id,
        );
      return {
        one: "graphic",
        many: "graphics",
        us: effect?.source_us ?? null,
        removal: operation.action === "remove",
      };
    }
    case "transition": {
      const effect =
        operation.transition ??
        operation.before.find(
          (item) => item.transition_id === operation.transition_id,
        );
      return {
        one: "transition",
        many: "transitions",
        us: effect?.source_us ?? null,
        removal: operation.action === "remove",
      };
    }
    case "layout": {
      const effect =
        operation.layout ??
        operation.before.find((item) => item.layout_id === operation.layout_id);
      return {
        one: "camera change",
        many: "camera changes",
        us: effect?.source_us ?? null,
        removal: operation.action === "remove",
      };
    }
    case "sound": {
      const effect =
        operation.sound ??
        operation.before.find((item) => item.sound_id === operation.sound_id);
      const music = effect?.kind === "music";
      return {
        one: music ? "music layer" : "sound effect",
        many: music ? "music layers" : "sound effects",
        us: effect?.start.type === "source" ? effect.start.source_us : null,
        removal: operation.action === "remove",
      };
    }
    case "speed":
      return {
        one: "speed-up",
        many: "speed changes",
        us: operation.start_us,
        removal: false,
      };
    case "captions":
      return {
        one: "caption change",
        many: "caption changes",
        us: null,
        removal: false,
      };
    case "audio":
      return {
        one: "audio change",
        many: "audio changes",
        us: null,
        removal: false,
      };
    case "trim":
    case "split":
      return {
        one: "cut",
        many: "cuts",
        us: operation.timeline_position_us,
        removal: false,
      };
    case "ripple_delete":
    case "transcript_cut":
      return {
        one: "cut",
        many: "cuts",
        us: operation.start_us,
        removal: false,
      };
    case "restore":
      return {
        one: "restored part",
        many: "restored parts",
        us: operation.source_start_us,
        removal: false,
      };
    case "transcript_edit":
      return {
        one: "rewrite of the words",
        many: "rewrites of the words",
        us: null,
        removal: false,
      };
    default:
      return null;
  }
}

/**
 * The proposal text for a transaction the person just undid, or null when it
 * was not an AI route's work or has no usable kind. The id is assigned by the
 * caller.
 */
export function proposeLessonFromUndone(
  record: Pick<DraftTransactionRecord, "origin" | "operations">,
): Omit<LessonProposal, "id"> | null {
  const route = routeNames[record.origin];
  if (!route) return null;
  const first = record.operations[0];
  const kind = first ? kindOf(first) : null;
  if (!kind) return null;
  const at = kind.us === null ? "" : ` at ${clock(kind.us)}`;
  const description = `Undo of ${route} ${kind.removal ? "removal of a " : ""}${kind.one}${at}`;
  const like =
    kind.us === null
      ? `${kind.many} like that`
      : `${kind.many} like the one${at}`;
  const text = kind.removal
    ? `Do not remove ${like} unless asked.`
    : kind.one === "rewrite of the words"
      ? `Do not reword my words like the rewrite I undid unless asked.`
      : `Avoid ${like} unless asked.`;
  return {
    description: description.slice(0, creatorProfileLimits.lessonSourceChars),
    text: text.slice(0, creatorProfileLimits.lessonChars),
    source: description.slice(0, creatorProfileLimits.lessonSourceChars),
  };
}

const controlCharacters = /[\u0000-\u001f\u007f]/u;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u;

function exactKeys(value: unknown, keys: readonly string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid lesson request");
  const actual = Object.keys(value);
  if (actual.some((key) => !keys.includes(key)))
    throw new Error("Invalid lesson request");
  return value as Record<string, unknown>;
}

function checkId(value: unknown): string {
  if (typeof value !== "string" || !idPattern.test(value))
    throw new Error("Invalid lesson request");
  return value;
}

/** One lesson sentence the person typed: plain, non-empty and within the profile's limit. */
export function checkLessonText(value: unknown): string {
  if (typeof value !== "string") throw new Error("Invalid lesson text");
  const text = value.trim();
  if (
    text.length < 1 ||
    text.length > creatorProfileLimits.lessonChars ||
    controlCharacters.test(text)
  )
    throw new Error("Invalid lesson text");
  return text;
}

export function assertLessonKeepRequest(
  value: unknown,
): asserts value is LessonKeepRequest {
  const request = exactKeys(value, ["id", "text"]);
  checkId(request.id);
  if (request.text !== undefined) checkLessonText(request.text);
}

export function assertLessonDismissRequest(
  value: unknown,
): asserts value is LessonDismissRequest {
  const request = exactKeys(value, ["id"]);
  checkId(request.id);
}

export function assertLessonProposal(
  value: unknown,
): asserts value is LessonProposal {
  const item = exactKeys(value, ["id", "description", "text", "source"]);
  checkId(item.id);
  checkLessonText(item.text);
  for (const key of ["description", "source"] as const) {
    const field = item[key];
    if (
      typeof field !== "string" ||
      field.length < 1 ||
      field.length > creatorProfileLimits.lessonSourceChars ||
      controlCharacters.test(field)
    )
      throw new Error("Invalid lesson proposal");
  }
}

export function assertLessonProposals(
  value: unknown,
): asserts value is LessonProposal[] {
  if (!Array.isArray(value) || value.length > lessonProposalLimit)
    throw new Error("Invalid lesson proposals");
  for (const item of value) assertLessonProposal(item);
}
