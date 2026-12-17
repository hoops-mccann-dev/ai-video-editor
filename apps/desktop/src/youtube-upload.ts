/**
 * The YouTube resumable upload (https://developers.google.com/youtube/v3/
 * guides/using_resumable_upload_protocol): a session is started with the
 * video's text, the file goes up in chunks that are a multiple of 256 KiB,
 * and after any failure the server is asked how much it holds before the
 * next try. The session address is kept so a later click can continue.
 */
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  assertYoutubeReceipt,
  youtubeVideoUrl,
  type YoutubeReceipt,
  type YoutubeVideoResource,
} from "../../../packages/domain/src/youtube-upload.ts";
import { YoutubeError, type YoutubeClientConfig } from "./youtube-oauth.ts";

const retriable = new Set([500, 502, 503, 504, 429]);
const maxAttempts = 8;

export interface UploadSource {
  path: string;
  size: number;
  mimeType: string;
}

export function mimeFor(file: string): string {
  switch (path.extname(file).toLowerCase()) {
    case ".mp4":
    case ".m4v":
      return "video/mp4";
    case ".mkv":
      return "video/x-matroska";
    case ".mov":
      return "video/quicktime";
    case ".webm":
      return "video/webm";
    case ".avi":
      return "video/x-msvideo";
    default:
      return "application/octet-stream";
  }
}

/** A sentence for a refusal from YouTube, from its error reason. */
export function describeRefusal(status: number, body: unknown): string {
  const error = (
    body as {
      error?: { errors?: Array<{ reason?: string }>; message?: string };
    }
  )?.error;
  const reason = error?.errors?.[0]?.reason ?? "";
  if (reason === "uploadLimitExceeded")
    return "YouTube says this channel reached its upload limit for now. Try again later.";
  if (reason === "quotaExceeded" || reason === "rateLimitExceeded")
    return "The YouTube API quota for today is used up. Try again tomorrow.";
  if (reason === "youtubeSignupRequired" || reason === "unauthorized_client")
    return "This Google account has no YouTube channel, or the client is not allowed to upload.";
  if (reason === "forbidden" || status === 403)
    return "YouTube refused the upload for this account or client.";
  if (
    reason === "invalidMetadata" ||
    reason === "invalidTitle" ||
    reason === "invalidDescription" ||
    reason === "invalidTags"
  )
    return "YouTube did not accept the title, description or tags. Edit them and try again.";
  if (status === 401)
    return "Google no longer accepts the connection. Connect again.";
  return `YouTube refused the upload (${reason || `status ${status}`}).`;
}

async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new YoutubeError("Cancelled."));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new YoutubeError("Cancelled."));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export interface UploadedVideo {
  id: string;
  /** What YouTube says the privacy is now, when it said. */
  privacyStatus: string | null;
}

function uploadedVideo(body: unknown): UploadedVideo | null {
  const value = body as {
    id?: unknown;
    status?: { privacyStatus?: unknown };
  } | null;
  if (typeof value?.id !== "string") return null;
  const privacy = value.status?.privacyStatus;
  return {
    id: value.id,
    privacyStatus: typeof privacy === "string" ? privacy : null,
  };
}

export interface UploadRun {
  config: YoutubeClientConfig;
  /** An access token; true asks for a fresh one after a 401. */
  token(forceRefresh: boolean): Promise<string>;
  source: UploadSource;
  resource: YoutubeVideoResource;
  /** A session address kept from an earlier try, to be resumed. */
  session: string | null;
  saveSession(address: string | null): Promise<void>;
  onProgress(sent: number, total: number): void;
  signal: AbortSignal;
}

function networkFailure(error: unknown, signal: AbortSignal): never {
  if (signal.aborted) throw new YoutubeError("Cancelled.");
  throw error;
}

/** Runs the upload to the end and returns the new video's id. */
export async function resumableUpload(run: UploadRun): Promise<UploadedVideo> {
  const { config, source, signal } = run;
  let session = run.session;
  let refreshed = false;
  let restarts = 0;
  let offset = 0;
  let attempt = 0;
  let known = false;
  const file = await open(source.path, "r");

  const authorised = async (
    make: (token: string) => Promise<Response>,
  ): Promise<Response> => {
    let response = await make(await run.token(false));
    if (response.status === 401 && !refreshed) {
      refreshed = true;
      response = await make(await run.token(true));
    }
    return response;
  };

  const start = async (): Promise<string> => {
    const response = await authorised((token) =>
      fetch(
        `${config.endpoints.upload}?uploadType=resumable&part=snippet,status&notifySubscribers=false`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json; charset=UTF-8",
            "x-upload-content-length": String(source.size),
            "x-upload-content-type": source.mimeType,
          },
          body: JSON.stringify(run.resource),
          signal,
        },
      ),
    ).catch((error: unknown) => networkFailure(error, signal));
    if (response.status !== 200)
      throw new YoutubeError(
        describeRefusal(response.status, await readBody(response)),
      );
    const location = response.headers.get("location");
    if (!location)
      throw new YoutubeError("YouTube did not open an upload. Try again.");
    // The address must stay with the service we started with.
    if (new URL(location).origin !== new URL(config.endpoints.upload).origin)
      throw new YoutubeError("YouTube sent an unexpected upload address.");
    return location;
  };

  /** How many bytes the server holds, or the finished video's id. */
  const ask = async (
    address: string,
  ): Promise<{ offset: number } | { video: UploadedVideo } | "gone"> => {
    const response = await authorised((token) =>
      fetch(address, {
        method: "PUT",
        headers: {
          authorization: `Bearer ${token}`,
          "content-range": `bytes */${source.size}`,
        },
        redirect: "manual",
        signal,
      }),
    );
    if (response.status === 308) {
      const range = response.headers.get("range");
      const last = range ? /bytes=\d+-(\d+)/u.exec(range)?.[1] : undefined;
      return { offset: last === undefined ? 0 : Number(last) + 1 };
    }
    if (response.status === 200 || response.status === 201) {
      const video = uploadedVideo(await readBody(response));
      if (video) return { video };
      throw new YoutubeError("YouTube did not return the new video.");
    }
    if (response.status === 404 || response.status === 410) return "gone";
    if (retriable.has(response.status))
      throw new RetryableUpload(response.status);
    throw new YoutubeError(
      describeRefusal(response.status, await readBody(response)),
    );
  };

  try {
    for (;;) {
      if (signal.aborted) throw new YoutubeError("Cancelled.");
      try {
        if (!session) {
          session = await start();
          await run.saveSession(session);
          offset = 0;
          known = true;
        }
        if (!known) {
          const state = await ask(session);
          if (state === "gone") {
            if (restarts++ >= 1)
              throw new YoutubeError(
                "YouTube dropped the upload twice. Try again later.",
              );
            session = null;
            await run.saveSession(null);
            continue;
          }
          if ("video" in state) return state.video;
          offset = state.offset;
          known = true;
        }
        run.onProgress(offset, source.size);
        while (offset < source.size) {
          const length = Math.min(config.chunkBytes, source.size - offset);
          const chunk = Buffer.allocUnsafe(length);
          const { bytesRead } = await file.read(chunk, 0, length, offset);
          if (bytesRead !== length)
            throw new YoutubeError(
              "The video file changed while it was being uploaded.",
            );
          const response = await authorised((token) =>
            fetch(session!, {
              method: "PUT",
              headers: {
                authorization: `Bearer ${token}`,
                "content-type": source.mimeType,
                "content-range": `bytes ${offset}-${offset + length - 1}/${source.size}`,
              },
              body: chunk,
              redirect: "manual",
              signal,
            }),
          );
          if (response.status === 308) {
            const range = response.headers.get("range");
            const last = range
              ? /bytes=\d+-(\d+)/u.exec(range)?.[1]
              : undefined;
            offset = last === undefined ? 0 : Number(last) + 1;
            attempt = 0;
            run.onProgress(offset, source.size);
            continue;
          }
          if (response.status === 200 || response.status === 201) {
            const video = uploadedVideo(await readBody(response));
            if (!video)
              throw new YoutubeError("YouTube did not return the new video.");
            run.onProgress(source.size, source.size);
            return video;
          }
          if (response.status === 404 || response.status === 410) {
            known = false;
            throw new RetryableUpload(response.status);
          }
          if (retriable.has(response.status))
            throw new RetryableUpload(response.status);
          throw new YoutubeError(
            describeRefusal(response.status, await readBody(response)),
          );
        }
        throw new YoutubeError("YouTube did not finish the upload. Try again.");
      } catch (error) {
        if (error instanceof YoutubeError) throw error;
        if (signal.aborted) throw new YoutubeError("Cancelled.");
        // A dropped connection or a 5xx: wait, then ask what the server has.
        if (++attempt > maxAttempts)
          throw new YoutubeError(
            "The connection kept failing. Click Upload again to continue where it stopped.",
          );
        known = false;
        const wait = Math.min(60_000, config.retryDelayMs * 2 ** (attempt - 1));
        await sleep(wait, signal);
      }
    }
  } finally {
    await file.close();
  }
}

class RetryableUpload extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`retry after ${status}`);
    this.name = "RetryableUpload";
    this.status = status;
  }
}

/** Sends the thumbnail; false (with the reason) when YouTube declines it. */
export async function setThumbnail(
  config: YoutubeClientConfig,
  token: string,
  videoId: string,
  jpeg: Uint8Array,
  signal: AbortSignal,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const response = await fetch(
      `${config.endpoints.thumbnail}?videoId=${encodeURIComponent(videoId)}&uploadType=media`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "image/jpeg",
        },
        body: Buffer.from(jpeg),
        signal,
      },
    );
    if (response.ok) return { ok: true };
    const body = await readBody(response);
    const reason = (body as { error?: { errors?: Array<{ reason?: string }> } })
      ?.error?.errors?.[0]?.reason;
    return {
      ok: false,
      message:
        reason === "forbidden" || response.status === 403
          ? "The video is uploaded, but YouTube would not take the thumbnail (the channel may need to be verified in YouTube Studio)."
          : "The video is uploaded, but the thumbnail was not accepted. Add it in YouTube Studio.",
    };
  } catch (error) {
    if (signal.aborted) throw new YoutubeError("Cancelled.");
    void error;
    return {
      ok: false,
      message:
        "The video is uploaded, but the thumbnail could not be sent. Add it in YouTube Studio.",
    };
  }
}

/** SHA-256 of a file, streamed, with progress. */
export async function hashFile(
  file: string,
  signal: AbortSignal,
  onBytes: (read: number) => void,
): Promise<string> {
  if (signal.aborted) throw new YoutubeError("Cancelled.");
  const hash = createHash("sha256");
  let read = 0;
  const stream = createReadStream(file, { highWaterMark: 4 * 1024 * 1024 });
  const stop = () => stream.destroy(new YoutubeError("Cancelled."));
  signal.addEventListener("abort", stop, { once: true });
  try {
    for await (const piece of stream) {
      const bytes = piece as Buffer;
      hash.update(bytes);
      read += bytes.length;
      onBytes(read);
    }
  } finally {
    signal.removeEventListener("abort", stop);
  }
  return hash.digest("hex");
}

const hashes = new Map<string, string>();

/**
 * The same hash, computed once for a file that has not changed (path, size
 * and modified time), so a finish run does not read a large export twice.
 */
export async function hashFileCached(
  file: string,
  size: number,
  mtimeMs: number,
  signal: AbortSignal,
  onBytes: (read: number) => void,
): Promise<string> {
  const key = `${file}\u0000${size}\u0000${mtimeMs}`;
  const known = hashes.get(key);
  if (known) return known;
  const value = await hashFile(file, signal, onBytes);
  hashes.set(key, value);
  while (hashes.size > 8) hashes.delete(hashes.keys().next().value!);
  return value;
}

interface LedgerEntry extends YoutubeReceipt {
  id: string;
  subject_kind: "video" | "short";
  subject_id: string;
  file_sha256: string;
}

interface LedgerFile {
  version: 1;
  receipts: LedgerEntry[];
}

export interface PendingUpload {
  file_path: string;
  size: number;
  mtime_ms: number;
  sha256: string;
  session: string | null;
}

/**
 * What was uploaded for each project: video id, address, privacy and the
 * file's hash (userData/publish/<project>/youtube-receipts.json), plus the
 * state of an upload that stopped half way.
 */
export class YoutubeLedger {
  private readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  private ledgerFile(project: string): string {
    return path.join(this.root, project, "youtube-receipts.json");
  }

  private pendingFile(project: string, subject: string): string {
    const key = createHash("sha256").update(subject).digest("hex").slice(0, 16);
    return path.join(this.root, project, `youtube-upload-${key}.json`);
  }

  private async list(project: string): Promise<LedgerEntry[]> {
    try {
      const value = JSON.parse(
        await readFile(this.ledgerFile(project), "utf8"),
      ) as LedgerFile;
      if (value.version !== 1 || !Array.isArray(value.receipts)) return [];
      return value.receipts.filter((entry) => {
        try {
          assertYoutubeReceipt({
            video_id: entry.video_id,
            url: entry.url,
            title: entry.title,
            privacy: entry.privacy,
            publish_at: entry.publish_at,
            thumbnail_set: entry.thumbnail_set,
            uploaded_at: entry.uploaded_at,
            file_name: entry.file_name,
            size_bytes: entry.size_bytes,
          });
          return (
            (entry.subject_kind === "video" ||
              entry.subject_kind === "short") &&
            typeof entry.subject_id === "string" &&
            /^[0-9a-f]{64}$/u.test(entry.file_sha256)
          );
        } catch {
          return false;
        }
      });
    } catch {
      return [];
    }
  }

  async history(project: string): Promise<YoutubeReceipt[]> {
    return (await this.list(project)).map(toReceipt);
  }

  async latest(
    project: string,
    subject: string,
  ): Promise<YoutubeReceipt | null> {
    const entry = (await this.list(project))
      .filter((item) => item.subject_id === subject)
      .at(-1);
    return entry ? toReceipt(entry) : null;
  }

  /** The earlier upload of the same file for the same video or clip. */
  async duplicate(
    project: string,
    subject: string,
    sha256: string,
  ): Promise<YoutubeReceipt | null> {
    const entry = (await this.list(project)).find(
      (item) => item.subject_id === subject && item.file_sha256 === sha256,
    );
    return entry ? toReceipt(entry) : null;
  }

  async add(
    project: string,
    subject: { kind: "video" | "short"; id: string },
    sha256: string,
    receipt: YoutubeReceipt,
  ): Promise<void> {
    assertYoutubeReceipt(receipt);
    youtubeVideoUrl(receipt.video_id);
    const entries = await this.list(project);
    entries.push({
      ...receipt,
      id: randomUUID(),
      subject_kind: subject.kind,
      subject_id: subject.id,
      file_sha256: sha256,
    });
    const target = this.ledgerFile(project);
    await mkdir(path.dirname(target), { recursive: true });
    const staged = `${target}.${randomUUID()}.tmp`;
    await writeFile(
      staged,
      `${JSON.stringify({ version: 1, receipts: entries.slice(-200) }, null, 2)}\n`,
      "utf8",
    );
    await rename(staged, target);
  }

  async pending(
    project: string,
    subject: string,
  ): Promise<PendingUpload | null> {
    try {
      const value = JSON.parse(
        await readFile(this.pendingFile(project, subject), "utf8"),
      ) as PendingUpload;
      if (
        typeof value.file_path === "string" &&
        Number.isSafeInteger(value.size) &&
        typeof value.mtime_ms === "number" &&
        /^[0-9a-f]{64}$/u.test(value.sha256) &&
        (value.session === null || typeof value.session === "string")
      )
        return value;
    } catch {
      // No saved state.
    }
    return null;
  }

  async savePending(
    project: string,
    subject: string,
    pending: PendingUpload,
  ): Promise<void> {
    const target = this.pendingFile(project, subject);
    await mkdir(path.dirname(target), { recursive: true });
    const staged = `${target}.${randomUUID()}.tmp`;
    await writeFile(staged, `${JSON.stringify(pending)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(staged, target);
  }

  async clearPending(project: string, subject: string): Promise<void> {
    await rm(this.pendingFile(project, subject), { force: true });
  }
}

function toReceipt(entry: LedgerEntry): YoutubeReceipt {
  return {
    video_id: entry.video_id,
    url: entry.url,
    title: entry.title,
    privacy: entry.privacy,
    publish_at: entry.publish_at,
    thumbnail_set: entry.thumbnail_set,
    uploaded_at: entry.uploaded_at,
    file_name: entry.file_name,
    size_bytes: entry.size_bytes,
  };
}
