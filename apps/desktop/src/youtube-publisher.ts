/**
 * Uploads a finished video or short clip to the person's own YouTube channel
 * (docs/59, docs/research/PUBLISHING_APIS.md). One upload runs at a time in
 * the main process; the window starts it, watches its view and may cancel.
 * Nothing is ever published without the person pressing the upload button,
 * and a video is sent as private (or unlisted) with a title, description and
 * tags the person saw and could edit.
 */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type {
  PublishKit,
  PublishRequest,
} from "../../../packages/domain/src/publish.ts";
import {
  resolveUploadOptions,
  youtubeBusy,
  youtubeVideoResource,
  youtubeVideoUrl,
  type YoutubeReceipt,
  type YoutubeUploadChoices,
  type YoutubeUploadState,
  type YoutubeUploadView,
} from "../../../packages/domain/src/youtube-upload.ts";
import {
  readYoutubeConfig,
  YoutubeError,
  type YoutubeAuth,
  type YoutubeClientConfig,
} from "./youtube-oauth.ts";
import {
  hashFileCached,
  mimeFor,
  resumableUpload,
  setThumbnail,
  type YoutubeLedger,
} from "./youtube-upload.ts";

export interface YoutubePublisherOptions {
  /** userData/youtube: where the person's client file lives. */
  directory: string;
  ledger: YoutubeLedger;
  auth: YoutubeAuth;
  /** The saved publishing text, or null before it is written. */
  kit(request: PublishRequest): Promise<PublishKit | null>;
  /** The exported file to upload, or null when nothing was exported. */
  videoFile(request: PublishRequest): Promise<string | null>;
  /** The saved thumbnail of a video, or null. */
  thumbnailFile(request: PublishRequest): Promise<string | null>;
  openPage(url: string): Promise<void>;
  now(): number;
}

interface Job {
  key: string;
  request: PublishRequest;
  controller: AbortController;
  view: YoutubeUploadView;
}

const largest = 256 * 1024 * 1024 * 1024;

export class YoutubePublisher {
  private readonly options: YoutubePublisherOptions;
  private active: Job | null = null;
  /** The upload being set up (before it is active) and a cancel that landed then. */
  private starting: string | null = null;
  private cancelWhileStarting: string | null = null;
  private readonly finished = new Map<string, YoutubeUploadView>();

  constructor(options: YoutubePublisherOptions) {
    this.options = options;
  }

  private key(request: PublishRequest): string {
    return `${request.project_id}:${request.subject_id}`;
  }

  private async baseView(
    request: PublishRequest,
    state: YoutubeUploadState,
    message: string | null,
  ): Promise<YoutubeUploadView> {
    const { connected, remembered } = await this.options.auth.connected();
    return {
      state,
      connected,
      remembered,
      progress: null,
      message,
      receipt: await this.options.ledger.latest(
        request.project_id,
        request.subject_id,
      ),
    };
  }

  async status(request: PublishRequest): Promise<YoutubeUploadView> {
    const key = this.key(request);
    if (this.active?.key === key) return this.active.view;
    const config = await readYoutubeConfig(this.options.directory);
    if (this.busy())
      return this.baseView(
        request,
        config ? "ready" : "not_set_up",
        "Another upload is still running.",
      );
    const last = this.finished.get(key);
    if (last) {
      const { connected, remembered } = await this.options.auth.connected();
      return {
        ...last,
        connected,
        remembered,
        receipt:
          (await this.options.ledger.latest(
            request.project_id,
            request.subject_id,
          )) ?? last.receipt,
      };
    }
    const view = await this.baseView(
      request,
      config ? "ready" : "not_set_up",
      null,
    );
    if (config && view.receipt)
      view.message = `Uploaded before as ${view.receipt.privacy}: ${view.receipt.url}`;
    return view;
  }

  /** Starts the upload and returns at once; the view shows how it goes. */
  async start(
    request: PublishRequest,
    choices: YoutubeUploadChoices | undefined,
    /** A specific exported file (the finish pipeline's); otherwise the newest export. */
    fileOverride?: string,
    /**
     * Never continue an earlier upload session: the finish pipeline only
     * ever continues a session it opened itself, so a session an earlier
     * upload opened with other choices is dropped and a new one is opened.
     */
    freshSession = false,
  ): Promise<YoutubeUploadView> {
    const key = this.key(request);
    if (this.active && this.busy())
      return this.active.key === key
        ? this.active.view
        : this.baseView(request, "failed", "Another upload is still running.");
    this.starting = key;
    this.cancelWhileStarting = null;
    try {
      return await this.begin(
        request,
        choices,
        fileOverride,
        freshSession,
        key,
      );
    } finally {
      this.starting = null;
      this.cancelWhileStarting = null;
    }
  }

  private async begin(
    request: PublishRequest,
    choices: YoutubeUploadChoices | undefined,
    fileOverride: string | undefined,
    freshSession: boolean,
    key: string,
  ): Promise<YoutubeUploadView> {
    const config = await readYoutubeConfig(this.options.directory);
    if (!config)
      return this.baseView(
        request,
        "not_set_up",
        "Direct upload needs your own Google client. See the YouTube upload guide.",
      );
    const fail = (message: string) => this.baseView(request, "failed", message);
    const kit = await this.options.kit(request);
    if (!kit) return fail("Write the text first.");
    const file = fileOverride ?? (await this.options.videoFile(request));
    if (!file)
      return fail(
        request.kind === "video"
          ? "Export the video first (Export step), then upload it."
          : "Export this clip first, then upload it.",
      );
    let resolved;
    try {
      resolved = resolveUploadOptions(
        choices,
        config.defaults,
        request.kind,
        this.options.now(),
      );
      youtubeVideoResource(kit, resolved);
    } catch (error) {
      return fail(
        error instanceof Error ? error.message : "The upload could not start.",
      );
    }
    const job: Job = {
      key,
      request,
      controller: new AbortController(),
      view: await this.baseView(request, "connecting", null),
    };
    this.active = job;
    this.finished.delete(key);
    // A cancel that arrived while this was being set up still counts.
    if (this.cancelWhileStarting === key) job.controller.abort();
    void this.run(job, config, kit, file, resolved, freshSession).finally(
      () => {
        if (this.active === job) this.active = null;
      },
    );
    return job.view;
  }

  async cancel(request: PublishRequest): Promise<YoutubeUploadView> {
    const key = this.key(request);
    if (this.active?.key === key) this.active.controller.abort();
    else if (this.starting === key) this.cancelWhileStarting = key;
    return this.status(request);
  }

  /** Ends the Google connection: asks Google to drop it and forgets the token. */
  async disconnect(request: PublishRequest): Promise<YoutubeUploadView> {
    this.active?.controller.abort();
    const config = await readYoutubeConfig(this.options.directory);
    await this.options.auth.disconnect(config);
    this.finished.clear();
    return this.baseView(
      request,
      config ? "ready" : "not_set_up",
      "Disconnected from Google.",
    );
  }

  private set(
    job: Job,
    state: YoutubeUploadState,
    message: string | null,
    progress: { sent: number; total: number } | null = null,
  ): void {
    job.view = { ...job.view, state, message, progress };
  }

  private async run(
    job: Job,
    config: YoutubeClientConfig,
    kit: PublishKit,
    file: string,
    options: ReturnType<typeof resolveUploadOptions>,
    freshSession: boolean,
  ): Promise<void> {
    const { ledger, auth } = this.options;
    const { request } = job;
    const subject = { kind: request.kind, id: request.subject_id };
    const signal = job.controller.signal;
    try {
      if (signal.aborted) throw new YoutubeError("Cancelled.");
      const connection = await auth.connected();
      if (!connection.connected) {
        this.set(
          job,
          "connecting",
          "Finish signing in to Google in your browser.",
        );
        await auth.connect(config, { openPage: this.options.openPage, signal });
        job.view = { ...job.view, ...(await auth.connected()) };
      }

      this.set(job, "checking", "Checking the file.");
      const info = await stat(file);
      if (!info.isFile() || info.size < 1 || info.size > largest)
        throw new YoutubeError("The exported file cannot be uploaded.");
      const pending = await ledger.pending(
        request.project_id,
        request.subject_id,
      );
      const same =
        pending !== null &&
        pending.file_path === file &&
        pending.size === info.size &&
        pending.mtime_ms === info.mtimeMs;
      const sha256 = same
        ? pending.sha256
        : await hashFileCached(file, info.size, info.mtimeMs, signal, (read) =>
            this.set(job, "checking", "Checking the file.", {
              sent: read,
              total: info.size,
            }),
          );
      if (!options.allowDuplicate) {
        const earlier = await ledger.duplicate(
          request.project_id,
          request.subject_id,
          sha256,
        );
        if (earlier) {
          job.view = { ...job.view, receipt: earlier };
          this.set(
            job,
            "failed",
            `This file is already on YouTube: ${earlier.url}. Export again if you changed the video.`,
          );
          this.finished.set(job.key, job.view);
          return;
        }
      }
      let session = same && !freshSession ? pending.session : null;
      const keep = async (address: string | null) => {
        session = address;
        await ledger.savePending(request.project_id, request.subject_id, {
          file_path: file,
          size: info.size,
          mtime_ms: info.mtimeMs,
          sha256,
          session: address,
        });
      };
      await keep(session);
      if (signal.aborted) throw new YoutubeError("Cancelled.");

      this.set(
        job,
        "uploading",
        session ? "Continuing the upload." : "Uploading to YouTube.",
        { sent: 0, total: info.size },
      );
      const uploadedVideo = await resumableUpload({
        config,
        token: (force) => auth.accessToken(config, signal, force),
        source: { path: file, size: info.size, mimeType: mimeFor(file) },
        resource: youtubeVideoResource(kit, options),
        session,
        saveSession: keep,
        onProgress: (sent, total) =>
          this.set(job, "uploading", "Uploading to YouTube.", { sent, total }),
        signal,
      });

      const videoId = uploadedVideo.id;
      const asked = options.publishAt ? "private" : options.privacy;
      // YouTube's own answer wins: a project it keeps private stays private.
      const privacy =
        uploadedVideo.privacyStatus === "private" ? "private" : asked;
      let thumbnailSet = false;
      let note = privacy !== asked ? " YouTube kept the video private." : "";
      const thumbPath = options.thumbnail
        ? await this.options.thumbnailFile(request)
        : null;
      if (thumbPath) {
        this.set(job, "thumbnail", "Sending the thumbnail.");
        const jpeg = await readFile(thumbPath).catch(() => null);
        const valid =
          jpeg !== null &&
          jpeg.length > 4 &&
          jpeg.length <= 2 * 1024 * 1024 &&
          jpeg[0] === 0xff &&
          jpeg[1] === 0xd8;
        if (valid) {
          const sent = await setThumbnail(
            config,
            await auth.accessToken(config, signal),
            videoId,
            jpeg,
            signal,
          );
          thumbnailSet = sent.ok;
          if (!sent.ok) note += ` ${sent.message}`;
        }
      }

      const receipt: YoutubeReceipt = {
        video_id: videoId,
        url: youtubeVideoUrl(videoId),
        title: youtubeVideoResource(kit, options).snippet.title,
        privacy,
        publish_at: options.publishAt,
        thumbnail_set: thumbnailSet,
        uploaded_at: new Date(this.options.now()).toISOString(),
        file_name: path.basename(file).slice(0, 255),
        size_bytes: info.size,
      };
      await ledger.add(request.project_id, subject, sha256, receipt);
      await ledger.clearPending(request.project_id, request.subject_id);
      job.view = { ...job.view, receipt };
      this.set(
        job,
        "done",
        `Uploaded as ${receipt.privacy}${receipt.publish_at ? `, public at ${receipt.publish_at}` : ""}: ${receipt.url}${note}`.slice(
          0,
          300,
        ),
      );
    } catch (error) {
      if (error instanceof YoutubeError && error.message === "Cancelled.") {
        await ledger
          .clearPending(request.project_id, request.subject_id)
          .catch(() => undefined);
        this.set(job, "cancelled", "Upload cancelled. Nothing was published.");
      } else {
        this.set(
          job,
          "failed",
          error instanceof YoutubeError
            ? error.message.slice(0, 300)
            : "The upload stopped. Click Upload again to continue where it stopped.",
        );
      }
    }
    job.view = { ...job.view, ...(await auth.connected()) };
    this.finished.set(job.key, job.view);
    if (this.finished.size > 20)
      this.finished.delete(this.finished.keys().next().value!);
  }

  /** True while an upload is in flight (the app asks before quitting). */
  busy(): boolean {
    return this.active !== null && youtubeBusy(this.active.view.state);
  }
}
