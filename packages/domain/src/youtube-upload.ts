/**
 * Direct YouTube upload through the YouTube Data API (docs/59, docs/research/
 * PUBLISHING_APIS.md). The renderer only says which video or clip to upload
 * and, optionally, how; the text comes from the saved publishing kit and the
 * file from the project's own exports, both resolved in the main process.
 * Nothing here carries a token, a client secret or a file path.
 */
import {
  assertPublishRequest,
  publishLimits,
  youtubeDescription,
  type PublishKit,
  type PublishRequest,
} from "./publish.ts";

export type YoutubePrivacy = "private" | "unlisted";
export const youtubePrivacies: readonly YoutubePrivacy[] = [
  "private",
  "unlisted",
];

/** What the person may choose for one upload; every key is optional. */
export interface YoutubeUploadChoices {
  privacy?: YoutubePrivacy;
  /** YouTube's numeric video category (22 People & Blogs, 28 Science & Technology ...). */
  category_id?: string;
  /** The "made for kids" declaration. Never inferred. */
  made_for_kids?: boolean;
  /** An ISO 8601 time to go public; the video stays private until then. */
  publish_at?: string | null;
  /** Send thumbnails/thumbnail.jpg after the upload (videos only). */
  thumbnail?: boolean;
  /** Upload again although the same file was already uploaded for this subject. */
  allow_duplicate?: boolean;
}

export interface YoutubeUploadRequest extends PublishRequest {
  options?: YoutubeUploadChoices;
}

/** The choices with every default filled in (main merges its settings file). */
export interface YoutubeUploadOptions {
  privacy: YoutubePrivacy;
  categoryId: string;
  madeForKids: boolean;
  publishAt: string | null;
  thumbnail: boolean;
  allowDuplicate: boolean;
}

export const youtubeDefaults: Readonly<YoutubeUploadOptions> = Object.freeze({
  privacy: "private",
  categoryId: "22",
  madeForKids: false,
  publishAt: null,
  thumbnail: true,
  allowDuplicate: false,
});

export type YoutubeUploadState =
  | "not_set_up"
  | "ready"
  | "connecting"
  | "checking"
  | "uploading"
  | "thumbnail"
  | "done"
  | "failed"
  | "cancelled";

export const youtubeUploadStates: readonly YoutubeUploadState[] = [
  "not_set_up",
  "ready",
  "connecting",
  "checking",
  "uploading",
  "thumbnail",
  "done",
  "failed",
  "cancelled",
];

/** True while the upload is running and the button means "cancel". */
export function youtubeBusy(state: YoutubeUploadState): boolean {
  return (
    state === "connecting" ||
    state === "checking" ||
    state === "uploading" ||
    state === "thumbnail"
  );
}

export interface YoutubeReceipt {
  video_id: string;
  url: string;
  title: string;
  privacy: YoutubePrivacy;
  publish_at: string | null;
  thumbnail_set: boolean;
  uploaded_at: string;
  file_name: string;
  size_bytes: number;
}

export interface YoutubeUploadView {
  state: YoutubeUploadState;
  /** A Google account is connected (a token is kept). */
  connected: boolean;
  /** The refresh token is kept across restarts (false: this session only). */
  remembered: boolean;
  /** Bytes sent and total, while checking or uploading. */
  progress: { sent: number; total: number } | null;
  /** A plain sentence about what is happening or what went wrong. */
  message: string | null;
  /** The most recent upload of this video or clip, if any. */
  receipt: YoutubeReceipt | null;
}

const videoIdShape = /^[A-Za-z0-9_-]{6,32}$/u;
const categoryShape = /^[0-9]{1,3}$/u;
const isoShape =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u;

export function youtubeVideoUrl(videoId: string): string {
  if (!videoIdShape.test(videoId)) throw new Error("Not a YouTube video id.");
  return `https://youtu.be/${videoId}`;
}

/** A publish time YouTube can schedule: valid ISO 8601 and in the future. */
export function validPublishAt(value: string, nowMs: number): boolean {
  if (!isoShape.test(value)) return false;
  const at = Date.parse(value);
  return Number.isFinite(at) && at >= nowMs + 5 * 60_000;
}

const choiceKeys = [
  "privacy",
  "category_id",
  "made_for_kids",
  "publish_at",
  "thumbnail",
  "allow_duplicate",
];

function assertChoices(value: unknown): asserts value is YoutubeUploadChoices {
  const bad = (): never => {
    throw new Error("Upload request could not be read.");
  };
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !Object.keys(value).every((key) => choiceKeys.includes(key))
  )
    return bad();
  const choices = value as Record<string, unknown>;
  if (
    choices.privacy !== undefined &&
    !youtubePrivacies.includes(choices.privacy as YoutubePrivacy)
  )
    bad();
  if (
    choices.category_id !== undefined &&
    !(
      typeof choices.category_id === "string" &&
      categoryShape.test(choices.category_id)
    )
  )
    bad();
  for (const key of ["made_for_kids", "thumbnail", "allow_duplicate"])
    if (choices[key] !== undefined && typeof choices[key] !== "boolean") bad();
  if (
    choices.publish_at !== undefined &&
    choices.publish_at !== null &&
    !(
      typeof choices.publish_at === "string" &&
      isoShape.test(choices.publish_at)
    )
  )
    bad();
}

export function assertYoutubeUploadRequest(
  value: unknown,
): asserts value is YoutubeUploadRequest {
  if (!value || typeof value !== "object")
    throw new Error("Upload request could not be read.");
  const { options, ...request } = value as YoutubeUploadRequest;
  assertPublishRequest(request);
  if (options !== undefined) assertChoices(options);
}

export function assertYoutubeReceipt(
  value: unknown,
): asserts value is YoutubeReceipt {
  const receipt = value as YoutubeReceipt | null;
  const ok =
    !!receipt &&
    typeof receipt === "object" &&
    Object.keys(receipt).sort().join() ===
      "file_name,privacy,publish_at,size_bytes,thumbnail_set,title,uploaded_at,url,video_id" &&
    typeof receipt.video_id === "string" &&
    videoIdShape.test(receipt.video_id) &&
    receipt.url === `https://youtu.be/${receipt.video_id}` &&
    typeof receipt.title === "string" &&
    receipt.title.length <= 200 &&
    youtubePrivacies.includes(receipt.privacy) &&
    (receipt.publish_at === null ||
      (typeof receipt.publish_at === "string" &&
        isoShape.test(receipt.publish_at))) &&
    typeof receipt.thumbnail_set === "boolean" &&
    typeof receipt.uploaded_at === "string" &&
    receipt.uploaded_at.length <= 40 &&
    typeof receipt.file_name === "string" &&
    receipt.file_name.length <= 260 &&
    Number.isSafeInteger(receipt.size_bytes) &&
    receipt.size_bytes >= 0;
  if (!ok) throw new Error("Upload receipt could not be read.");
}

export function assertYoutubeUploadView(
  value: unknown,
): asserts value is YoutubeUploadView {
  const view = value as YoutubeUploadView | null;
  const ok =
    !!view &&
    typeof view === "object" &&
    Object.keys(view).sort().join() ===
      "connected,message,progress,receipt,remembered,state" &&
    youtubeUploadStates.includes(view.state) &&
    typeof view.connected === "boolean" &&
    typeof view.remembered === "boolean" &&
    (view.message === null ||
      (typeof view.message === "string" && view.message.length <= 300)) &&
    (view.progress === null ||
      (typeof view.progress === "object" &&
        Object.keys(view.progress).sort().join() === "sent,total" &&
        Number.isSafeInteger(view.progress.sent) &&
        Number.isSafeInteger(view.progress.total) &&
        view.progress.sent >= 0 &&
        view.progress.total >= view.progress.sent));
  if (!ok) throw new Error("Upload view could not be read.");
  if (view.receipt !== null) assertYoutubeReceipt(view.receipt);
}

/** Fills in what the request left out; publishing later needs private. */
export function resolveUploadOptions(
  request: YoutubeUploadChoices | undefined,
  saved: Partial<YoutubeUploadOptions>,
  kind: "video" | "short",
  nowMs: number,
): YoutubeUploadOptions {
  const merged: YoutubeUploadOptions = {
    privacy: request?.privacy ?? saved.privacy ?? youtubeDefaults.privacy,
    categoryId:
      request?.category_id ?? saved.categoryId ?? youtubeDefaults.categoryId,
    madeForKids:
      request?.made_for_kids ??
      saved.madeForKids ??
      youtubeDefaults.madeForKids,
    publishAt: request?.publish_at ?? null,
    thumbnail:
      kind === "video" && (request?.thumbnail ?? youtubeDefaults.thumbnail),
    allowDuplicate: request?.allow_duplicate ?? false,
  };
  if (merged.publishAt !== null) {
    if (merged.privacy !== "private")
      throw new Error("A video that goes public later is uploaded as private.");
    if (!validPublishAt(merged.publishAt, nowMs))
      throw new Error("Choose a publish time in the future.");
  }
  return merged;
}

/** `<` and `>` are not allowed in a YouTube title or description. */
function plain(text: string): string {
  return text.replaceAll(/[<>]/gu, "");
}

export interface YoutubeVideoResource {
  snippet: {
    title: string;
    description: string;
    tags: string[];
    categoryId: string;
  };
  status: {
    privacyStatus: YoutubePrivacy;
    selfDeclaredMadeForKids: boolean;
    publishAt?: string;
  };
}

/**
 * The `videos.insert` body for the saved text. Title, description and tags
 * are exactly what the person saw; only the characters YouTube refuses are
 * dropped.
 */
export function youtubeVideoResource(
  kit: PublishKit,
  options: YoutubeUploadOptions,
): YoutubeVideoResource {
  const title = plain(kit.youtube.title).trim().slice(0, publishLimits.title);
  if (!title) throw new Error("Write a title before uploading.");
  return {
    snippet: {
      title,
      description: plain(youtubeDescription(kit)).slice(
        0,
        publishLimits.description,
      ),
      tags: kit.youtube.tags.map(plain).filter(Boolean),
      categoryId: options.categoryId,
    },
    status: {
      privacyStatus: options.publishAt ? "private" : options.privacy,
      selfDeclaredMadeForKids: options.madeForKids,
      ...(options.publishAt ? { publishAt: options.publishAt } : {}),
    },
  };
}
