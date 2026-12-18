import { DesktopCodex } from "./codex.ts";
import { ShortcutService } from "./shortcuts.ts";
import { RecordingExtras } from "./recording-extras.ts";
import { physicalFromDip } from "../../../packages/recorder/src/pointer-track.ts";
import {
  ObsBridge,
  ObsError,
} from "../../../packages/recorder/src/obs-bridge.ts";
import {
  assertObsConnectRequest,
  assertObsView,
  obsDefaultPort,
} from "../../../packages/domain/src/obs-bridge.ts";
import { obsRecordingImporter } from "./obs-import.ts";
import {
  OpenscreenError,
  OpenscreenRecorder,
} from "../../../packages/recorder/src/openscreen.ts";
import {
  assertOpenscreenSourcesView,
  assertOpenscreenStartRequest,
  assertOpenscreenView,
} from "../../../packages/domain/src/openscreen.ts";
import { openscreenRecordingImporter } from "./openscreen-import.ts";
import {
  assertRecordingMarkRequest,
  markersOnTimeline,
} from "../../../packages/domain/src/recording-markers.ts";
import {
  assertRecordingTestView,
  type RecordingTestView,
} from "../../../packages/domain/src/recording-test.ts";
import { organizedFolder, Publisher, type ProjectFolder } from "./publish.ts";
import {
  readYoutubeConfig,
  SecretVault,
  YoutubeAuth,
} from "./youtube-oauth.ts";
import { hashFileCached, YoutubeLedger } from "./youtube-upload.ts";
import { FinishPipeline, sleepUnlessAborted } from "./finish.ts";
import {
  assertFinishProjectRequest,
  assertFinishRunRequest,
  assertFinishStartRequest,
  assertFinishViewOrNull,
  finishMessages,
  type FinishView,
} from "../../../packages/domain/src/finish-view.ts";
import { RedditCommunityStore, RedditPackager } from "./reddit-communities.ts";
import { YoutubePublisher } from "./youtube-publisher.ts";
import {
  assertYoutubeUploadRequest,
  assertYoutubeUploadView,
  type YoutubeUploadView,
} from "../../../packages/domain/src/youtube-upload.ts";
import {
  assertRedditCopyRequest,
  assertRedditOpenRequest,
  assertRedditPackageRequest,
  assertRedditPackagesView,
} from "../../../packages/domain/src/reddit-communities.ts";
import {
  assertPublishRequest,
  assertPublishSaveRequest,
  assertPublishThumbnailRequest,
  assertPublishView,
  type PublishRequest,
  type PublishView,
} from "../../../packages/domain/src/publish.ts";
import {
  MediaToolsError,
  pathWithMediaTools,
  resolveMediaTools,
} from "./media-tools.ts";
import { ClaudeUserError, DesktopClaude } from "./claude.ts";
import {
  assertClaudeFullEditRequest,
  assertClaudeThreadProjectRequest,
  assertClaudeThreadSendRequest,
  assertClaudeThreadView,
  assertClaudeView,
} from "../../../packages/domain/src/claude-view.ts";
import { DesktopApiProviders } from "./api-providers.ts";
import { ApiProviderThreads } from "./api-thread.ts";
import { ProviderKeyStore } from "./provider-keys.ts";
import { ApiProviderClient } from "../../../packages/api-providers/src/client.ts";
import { appIdentity } from "../../../packages/domain/src/app-identity.ts";
import {
  assertApiProviderConnectRequest,
  assertApiProviderModelRequest,
  assertApiProviderRequest,
  assertApiProvidersView,
  apiProviderIds,
} from "../../../packages/domain/src/api-providers.ts";
import { assertCodexView } from "../../../packages/domain/src/codex-view.ts";
import {
  assertApiThreadProjectRequest,
  assertApiThreadSendRequest,
  assertApiThreadView,
} from "../../../packages/domain/src/api-thread-view.ts";
import {
  assertDeviceLoginDetails,
  CODEX_DEVICE_VERIFICATION_URL,
} from "../../../packages/domain/src/codex-device-login.ts";
import type { DraftEditIntent } from "../../../packages/domain/src/draft-transaction.ts";
import { PreferencesStore } from "./preferences.ts";
import { CreatorProfileStore } from "./creator-profile.ts";
import { LessonProposals } from "./lesson-proposals.ts";
import {
  assertLessonDismissRequest,
  assertLessonKeepRequest,
} from "../../../packages/domain/src/lesson-proposals.ts";
import { ProjectPlanStore } from "./project-plan.ts";
import { DesktopPlanAssistant } from "./plan-assistant.ts";
import { planShotsFor } from "./plan-recording.ts";
import { DesktopTranscriptionManager } from "./transcription.ts";
import { ProjectStore } from "../../../packages/project-store/src/store.ts";
import {
  DraftTransactionError,
  DraftTransactionStore,
  type DraftReadResult,
} from "../../../packages/project-store/src/transactions.ts";
import {
  CodexMcpBroker,
  resolveCodexMcpScript,
} from "../../../packages/codex-tools/src/broker.ts";
import {
  CodexVideoEditToolError,
  CodexVideoEditToolService,
  type CameraCatalog,
  type LayoutPlanner,
  appActionToolNames,
  planToolNames,
  type CodexVideoEditToolName,
  type ZoomTargeter,
} from "../../../packages/codex-tools/src/service.ts";
import {
  nativeChildReadOnlyToolNames,
  type DynamicToolAccess,
} from "../../../packages/codex-bridge/src/dynamic-tools.ts";
import {
  assertProjectFrameRequest,
  assertProjectStripRequest,
  assertProjectRequest,
  assertProjectNavigation,
  assertProjectRename,
  assertProjectRelinkRequest,
  assertProjectSourceIssues,
  assertProjectList,
  assertTwoSourceProjectRequest,
  assertManualTrimRequest,
  assertManualSplitRequest,
  assertManualRangeCutRequest,
  assertManualZoomRequest,
  assertManualZoomRemoveRequest,
  assertManualColdOpenRequest,
  assertManualSpeedRequest,
  assertManualGraphicRequest,
  assertManualGraphicRemoveRequest,
  assertManualLayoutRemoveRequest,
  assertManualLayoutRequest,
  assertManualTransitionRequest,
  assertManualTransitionRemoveRequest,
  assertManualRestoreRangeRequest,
  assertManualTranscriptCorrectionRequest,
  assertManualTranscriptCutRequest,
  assertManualUndoRequest,
  assertManualRedoRequest,
  type ProjectStage,
  type ProjectView,
} from "../../../packages/domain/src/project-view.ts";
import { assertPreferences } from "../../../packages/domain/src/preferences.ts";
import {
  assertCreatorProfile,
  renderCreatorProfile,
  resolveRoughCutPreset,
} from "../../../packages/domain/src/creator-profile.ts";
import {
  assertPlanGetRequest,
  assertPlanUpdateRequest,
  renderProjectPlan,
  suggestMarkerLinks,
} from "../../../packages/domain/src/project-plan.ts";
import {
  assertTranscriptionJobRequest,
  assertTranscriptionProjectRequest,
  assertTranscriptionStopRequest,
} from "../../../packages/domain/src/transcription.ts";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  net,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
} from "electron";
import type { IpcMainInvokeEvent } from "electron";
import { createReadStream, existsSync, mkdirSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { channels, assertEmptyRequest } from "./bridge.ts";
import {
  assertFrameRequest,
  assertThumbnail,
  assertThumbnailRequest,
  assertMediaFrame,
  assertMediaList,
  assertMediaSummary,
} from "../../../packages/domain/src/library.ts";
import {
  assertCodexThreadProjectRequest,
  assertCodexThreadSendRequest,
  assertCodexThreadView,
} from "../../../packages/domain/src/codex-thread-view.ts";
import { MediaLibrary } from "../../../packages/media-engine/src/library.ts";
import { MediaError } from "../../../packages/media-engine/src/process.ts";
import {
  assertExportProjectRequest,
  assertExportStartRequest,
  assertExportView,
  exportIssues,
} from "../../../packages/domain/src/export-view.ts";
import { DesktopExports, folderLabel, planDraft } from "./export.ts";
import { RenderQueue } from "./render-queue.ts";
import {
  assertRenderQueueEnqueueRequest,
  assertRenderQueueJobRequest,
  assertRenderQueueRequest,
  assertRenderQueueView,
} from "../../../packages/domain/src/render-queue-view.ts";
import { EditSummary, EditSummaryError } from "./edit-summary.ts";
import {
  assertEditSummaryProjectRequest,
  assertEditSummaryUndoRequest,
} from "../../../packages/domain/src/edit-summary.ts";
import { ProjectOverview } from "./project-overview.ts";
import {
  assertProjectOverviewRequest,
  assertProjectOverviewView,
} from "../../../packages/domain/src/project-overview.ts";
import { DesktopMagicWand } from "./magic-wand.ts";
import {
  StoryPassEditor,
  DeferredActions,
  createAppActions,
  type ApiStory,
} from "./story-pass.ts";
import { DesktopRecorder, RecordingError } from "./recording.ts";
import { DesktopPlaybackProxies } from "./playback-proxies.ts";
import { DesktopStemPreviews } from "./stem-previews.ts";
import { CaptionSettingsStore } from "./caption-settings.ts";
import { ProjectSettingsStore } from "./project-settings.ts";
import { removeProjectSideFiles } from "./project-removal.ts";
import { DesktopWaveforms } from "./waveforms.ts";
import {
  assertWaveformRequest,
  waveformLimits,
  type WaveformView,
} from "../../../packages/domain/src/waveform-view.ts";
import {
  assertSoundAddRequest,
  assertSoundRemoveRequest,
  assertSoundUpdateRequest,
  assertSoundsRequest,
  assertSoundsView,
  type SoundsView,
} from "../../../packages/domain/src/sound-view.ts";
import {
  assertCameraAlignView,
  assertCameraOffsetRequest,
  assertCameraRequest,
  assertCameraView,
  idleCameraView,
  type CameraView,
} from "../../../packages/domain/src/camera-view.ts";
import {
  buildSoundLayer,
  SoundBuildError,
  soundIntervals,
} from "../../../packages/domain/src/sounds.ts";
import {
  SoundAssetError,
  SoundAssetStore,
} from "../../../packages/project-store/src/sounds.ts";
import { CameraLinks } from "./camera-links.ts";
import { plannedWithCameras } from "../../../packages/domain/src/camera-sources.ts";
import { alignCameraFiles } from "./camera-alignment.ts";
import { AudioTrackMaps } from "./audio-track-maps.ts";
import {
  assertAudioTracksRequest,
  assertAudioTracksSetRequest,
  assertAudioTracksView,
} from "../../../packages/domain/src/audio-tracks-view.ts";
import { planLayouts } from "../../../packages/domain/src/layout-plan.ts";
import type { CameraSource } from "../../../packages/media-engine/src/camera-layer.ts";
import { type LayoutChange } from "../../../packages/domain/src/layouts.ts";
import { analyzeScreenActivity } from "../../../packages/media-engine/src/screen-activity.ts";
import { zoomForTarget } from "../../../packages/domain/src/screen-activity.ts";
import { sourceAt, timelineAt } from "../../../packages/domain/src/speed.ts";
import type { ActivityTarget } from "../../../packages/domain/src/screen-activity.ts";
import { decodeEnergyTrack } from "../../../packages/media-engine/src/audio-energy.ts";
import { probeSoundFile } from "../../../packages/media-engine/src/sound-probe.ts";
import { sweepPartialExports, sweepTemporaryFolders } from "./private-notes.ts";
import { roughCutTools } from "./rough-cut-playbook.ts";
import { shortsPickTools } from "./shorts-pick-playbook.ts";
import { planRunTools } from "./plan-playbook.ts";
import { publishRunRequest, publishRunTools } from "./publish-playbook.ts";
import {
  assertPublishProposalAcceptRequest,
  assertPublishProposalRequest,
  assertPublishProposalView,
  assertPublishThumbnailRenderRequest,
  assertPublishThumbnailRenderView,
  type PublishProposalView,
} from "../../../packages/domain/src/publish-proposal.ts";
import {
  writeClaudeWorkspace,
  type WorkspaceTimeline,
} from "./claude-workspace.ts";
import { claudeGuides } from "./claude-guides.ts";
import { effectiveAssetPolicy } from "../../../packages/domain/src/preferences.ts";
import {
  cachedPackageFile,
  serveComposition,
  storeComposition,
} from "./composition-server.ts";
import { importComposition, packageFile } from "./composition-import.ts";
import { mirrorUserSkills, userSkillsDirectory } from "./claude-skills.ts";
import type { LocalTranscript } from "../../../packages/domain/src/transcription.ts";
import {
  assertAudioSettings,
  assertAudioSettingsRequest,
  assertAudioSettingsUpdate,
  defaultAudioSettings,
} from "../../../packages/domain/src/audio-settings.ts";
import { DesktopShortClips, ShortClipError } from "./short-clips.ts";
import { resolveEngine } from "../../../packages/media-engine/src/engine-client.ts";
import { ensureFaceModel } from "../../../packages/media-engine/src/face-model.ts";
import {
  assertShortClipRequest,
  assertShortClipsView,
  assertShortExportRequest,
  assertShortExportAllRequest,
  assertShortLibraryRequest,
  shortIssues,
  assertShortProjectRequest,
} from "../../../packages/domain/src/short-clips-view.ts";
import {
  assertCaptionSettingsRequest,
  assertCaptionSettingsUpdate,
  buildCaptionCues,
  captionSourceWords,
  captionWordsForDraft,
  collapseStutter,
} from "../../../packages/domain/src/captions.ts";
import {
  assertPlaybackProjectRequest,
  assertPlaybackView,
} from "../../../packages/domain/src/playback-view.ts";
import { assertRecordingLevelsRequest } from "../../../packages/domain/src/recording-check.ts";
import {
  assertRecordingStartRequest,
  assertRecordingRegionRequest,
  assertInterruptedTakeRequest,
  assertCameraPreviewRequest,
  assertRecordingRegionResult,
  assertRecordingFolderView,
  assertRecordingView,
} from "../../../packages/domain/src/recording-view.ts";
import {
  assertMagicWandProjectRequest,
  assertMagicWandStartRequest,
  assertMagicWandView,
  type MagicWandProvider,
} from "../../../packages/domain/src/magic-wand-view.ts";
import {
  DesktopProjectRuntime,
  committedDraftView,
  invokeWithProjectDraftRefresh,
} from "./project-runtime.ts";
import type { ProjectDraftNotice } from "./project-runtime.ts";
import type { ClipSpeed } from "../../../packages/domain/src/speed.ts";
import { zoomSourceRange } from "../../../packages/domain/src/zoom.ts";
import {
  coldOpenLengthUs,
  effectiveClips,
  effectiveDurationUs,
  bodyViewClips,
} from "../../../packages/domain/src/cold-open.ts";
import { graphicAnchor } from "../../../packages/domain/src/graphics.ts";
import { cutAt } from "../../../packages/domain/src/transitions.ts";
import { renderGraphicsTrack } from "./graphics-render.ts";
import { renderDraftFrames } from "./frame-render.ts";
import { renderConcept, ThumbnailRenderError } from "./thumbnail-render.ts";
import { checkComposition } from "./composition-check.ts";
import { toolCallTimeoutMs } from "../../../packages/codex-tools/src/frames.ts";

const origin = `${appIdentity.urlScheme}://app`;
/** The only page a sealed composition frame may load: a sealed page by hash. */
const compositionFrameUrl = new RegExp(
  `^${appIdentity.urlScheme}://composition/[a-f0-9]{64}[.]html$`,
  "u",
);

/**
 * Downloads one exact pinned jsDelivr file (a composition library or a
 * Fontsource font); callers validate the URL and cache the bytes.
 */
async function fetchPinnedFile(address: string): Promise<Buffer> {
  const limit = 8 * 1024 * 1024;
  const response = await net.fetch(address, {
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("content-length") ?? 0) > limit
  )
    throw new Error("File unavailable");
  // Read the body as it arrives and stop at the limit, whatever the headers
  // claim.
  const chunks: Buffer[] = [];
  let received = 0;
  for await (const chunk of response.body) {
    received += chunk.length;
    if (received > limit) throw new Error("File too large");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** Sealed HyperFrames compositions, stored by hash (ADR 0021). */
const compositionsRoot = () =>
  path.join(app.getPath("userData"), "compositions");
const page = `${origin}/index.html`;
class UserFacingError extends Error {}
let window: BrowserWindow | undefined;
let importing: AbortController | undefined;
let relinking: AbortController | undefined;
const frameRequests = new Set<AbortController>();
let quitting = false;
let codex: DesktopCodex | undefined;
let mcpBroker: CodexMcpBroker | undefined;
let claude: DesktopClaude | undefined;
let claudeBroker: CodexMcpBroker | undefined;
let transcription: DesktopTranscriptionManager | undefined;
let exports: DesktopExports | undefined;
let renderQueue: RenderQueue | undefined;
let magicWandBusy: (projectId: string) => boolean = () => false;
/** Resolves a playable source of the active project; set once services start. */
let resolvePlaybackSource:
  | ((
      projectId: string,
      sourceId: string,
    ) => Promise<{ path: string; mime: string } | null>)
  | undefined;
/** Resolves a project audio file for the preview; set once services start. */
let resolveSoundPreview:
  | ((
      projectId: string,
      assetId: string,
    ) => Promise<{ path: string; mime: string } | null>)
  | undefined;
let servicesClosed = false;
let recorder: DesktopRecorder | undefined;
// The optional OBS bridge (B6); undefined until the handlers are set up.
let obsBridge: ObsBridge | undefined;
// OpenScreen as a recorder (ADR 0034); undefined until the handlers are set up.
let openscreenRecorder: OpenscreenRecorder | undefined;
let playbackProxies: DesktopPlaybackProxies | undefined;
let stemPreviews: DesktopStemPreviews | undefined;
let waveforms: DesktopWaveforms | undefined;
let shortClips: DesktopShortClips | undefined;
let finishPipeline: FinishPipeline | undefined;
let shortcutService: ShortcutService | undefined;
app.on("will-quit", () => {
  shortcutService?.release();
  // A second instance quits before it is ready, when shortcuts cannot be touched.
  if (app.isReady()) globalShortcut.unregisterAll();
});
app.on("before-quit", (event) => {
  quitting = true;
  if (
    !servicesClosed &&
    (codex ||
      mcpBroker ||
      claude ||
      claudeBroker ||
      transcription ||
      exports ||
      renderQueue ||
      finishPipeline ||
      recorder)
  ) {
    event.preventDefault();
    void Promise.allSettled([
      Promise.resolve().then(() => codex?.close()),
      Promise.resolve().then(() => mcpBroker?.close()),
      Promise.resolve()
        .then(() => claude?.close())
        .then(() => claudeBroker?.close()),
      Promise.resolve().then(() => transcription?.close()),
      Promise.resolve()
        .then(() => finishPipeline?.close())
        .then(() => renderQueue?.close())
        .then(() => exports?.close()),
      Promise.resolve().then(() => recorder?.cancel()),
      Promise.resolve().then(() => obsBridge?.disconnect()),
      Promise.resolve().then(() => openscreenRecorder?.dispose()),
      // The dialog's camera picture and level meters never outlive the app.
      Promise.resolve().then(() => recorder?.close()),
      Promise.resolve().then(() => playbackProxies?.close()),
      Promise.resolve().then(() => stemPreviews?.close()),
      Promise.resolve().then(() => waveforms?.close()),
      Promise.resolve().then(() => shortClips?.close()),
    ]).then(() => {
      servicesClosed = true;
      app.quit();
    });
  }
});
app.setName(appIdentity.slug);
// Reopen prior installs from their existing data directory; new installs use
// the new product slug. This avoids moving or duplicating private project data.
const appDataPath = app.getPath("appData");
const legacyUserDataPath = path.join(
  appDataPath,
  appIdentity.legacyUserDataDirectory,
);
const userDataPath = existsSync(legacyUserDataPath)
  ? legacyUserDataPath
  : path.join(appDataPath, appIdentity.slug);
mkdirSync(userDataPath, { recursive: true });
app.setPath("userData", userDataPath);
app.enableSandbox();
// Compositions may draw with WebGL (three.js, shaders). A machine without a
// usable GPU (or with a blocked driver) gets Chromium's software renderer
// instead of no WebGL at all, so previews and exports still work.
app.commandLine.appendSwitch("enable-unsafe-swiftshader");
protocol.registerSchemesAsPrivileged([
  {
    scheme: appIdentity.urlScheme,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      // Sealed compositions (opaque-origin frames) load ES modules and fetch
      // pinned package files from the composition host: cross-origin
      // requests, which the host answers with CORS headers.
      corsEnabled: true,
      // Range requests let the preview <video> seek inside a source.
      stream: true,
    },
  },
]);

function assertSender(event: IpcMainInvokeEvent): void {
  if (
    !window ||
    event.sender !== window.webContents ||
    event.senderFrame !== window.webContents.mainFrame ||
    event.senderFrame.url !== page
  ) {
    throw new Error("Untrusted request");
  }
}
function register(
  channel: string,
  work: (request: unknown) => Promise<unknown>,
): void {
  ipcMain.handle(channel, async (event, request: unknown) => {
    assertSender(event);
    try {
      return { ok: true, value: await work(request) };
    } catch (error) {
      // The person sees a plain message; the cause goes to the log only.
      if (!(
        error instanceof UserFacingError || error instanceof ClaudeUserError
      ))
        console.error(`[${channel}]`, error);
      return {
        ok: false,
        message:
          error instanceof UserFacingError || error instanceof ClaudeUserError
            ? error.message
            : "This operation could not finish. Check the file is available and try again.",
      };
    }
  });
}

/**
 * Streams an immutable source of the active project to the preview player,
 * with byte ranges. Nothing outside the project's managed sources is served.
 */
async function servePlaybackSource(
  projectId: string,
  sourceId: string,
  request: Request,
  resolve = resolvePlaybackSource,
): Promise<Response> {
  const notFound = () => new Response("Not found", { status: 404 });
  const resolved = await resolve?.(projectId, sourceId).catch(() => null);
  if (!resolved) return notFound();
  let size: number;
  try {
    const info = await stat(resolved.path);
    if (!info.isFile()) return notFound();
    size = info.size;
  } catch {
    return notFound();
  }
  const range = /^bytes=(\d*)-(\d*)$/u.exec(request.headers.get("range") ?? "");
  let start = 0;
  let end = size - 1;
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(size - 1, Number(range[2]));
    } else start = Math.max(0, size - Number(range[2]));
    if (!Number.isSafeInteger(start) || start > end || start >= size)
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${size}` },
      });
  }
  const stream = createReadStream(resolved.path, { start, end });
  return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
    status: range ? 206 : 200,
    headers: {
      "Content-Type": resolved.mime,
      "Content-Length": String(end - start + 1),
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
      ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
    },
  });
}

/**
 * Shows the area picker over one display and resolves to the dragged area
 * as fractions of the display, or null. Only one picker is open at a time.
 */
let picking: Promise<{
  x: number;
  y: number;
  width: number;
  height: number;
} | null> | null = null;
function pickArea(display: Electron.Display) {
  if (picking) return picking;
  const overlay = new BrowserWindow({
    ...display.bounds,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    title: "Choose an area",
    webPreferences: {
      preload: path.join(app.getAppPath(), "region-preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
    },
  });
  overlay.setAlwaysOnTop(true, "screen-saver");
  overlay.removeMenu();
  overlay.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  overlay.webContents.on("will-navigate", (event) => event.preventDefault());
  const regionPage = `${origin}/region.html`;
  picking = new Promise((resolve) => {
    let settled = false;
    const settle = (
      value: {
        x: number;
        y: number;
        width: number;
        height: number;
      } | null,
    ) => {
      if (settled) return;
      settled = true;
      ipcMain.removeListener("region:done", done);
      picking = null;
      if (!overlay.isDestroyed()) overlay.destroy();
      resolve(value);
    };
    const done = (event: Electron.IpcMainEvent, value: unknown) => {
      if (
        event.sender !== overlay.webContents ||
        event.senderFrame?.url !== regionPage
      )
        return;
      const area = value as Record<string, unknown> | null;
      const valid =
        area !== null &&
        typeof area === "object" &&
        ["x", "y", "width", "height"].every(
          (key) =>
            typeof area[key] === "number" &&
            Number.isFinite(area[key]) &&
            (area[key] as number) >= 0 &&
            (area[key] as number) <= 1,
        );
      settle(
        valid
          ? {
              x: area.x as number,
              y: area.y as number,
              width: area.width as number,
              height: area.height as number,
            }
          : null,
      );
    };
    ipcMain.on("region:done", done);
    overlay.on("closed", () => settle(null));
    overlay.once("ready-to-show", () => {
      overlay.show();
      overlay.focus();
    });
    void overlay.loadURL(regionPage).catch(() => settle(null));
  });
  return picking;
}

async function start(): Promise<void> {
  // The verified bundled FFmpeg/ffprobe (Windows installs) or the system pair.
  const mediaTools = await resolveMediaTools(process.resourcesPath);
  const toolsPath = pathWithMediaTools(mediaTools, process.env.PATH);
  if (toolsPath !== undefined) process.env.PATH = toolsPath;
  const mediaExecutables = {
    ffmpeg: mediaTools.ffmpeg,
    ffprobe: mediaTools.ffprobe,
  };
  const files = new Map([
    ["/index.html", ["index.html", "text/html; charset=utf-8"]],
    ["/renderer.js", ["renderer.js", "text/javascript; charset=utf-8"]],
    ["/style.css", ["style.css", "text/css; charset=utf-8"]],
    ["/logo.png", ["logo.png", "image/png"]],
    ["/region.html", ["region.html", "text/html; charset=utf-8"]],
    ["/region.js", ["region.js", "text/javascript; charset=utf-8"]],
    ["/region.css", ["region.css", "text/css; charset=utf-8"]],
    ["/stage.html", ["stage.html", "text/html; charset=utf-8"]],
    ["/stage.css", ["stage.css", "text/css; charset=utf-8"]],
  ]);
  // Fail before opening a product window if any required packaged resource is absent.
  // The packaged editing service is verified (hashed) while everything else
  // starts; it is awaited where the assistants need it.
  const editingScript = resolveCodexMcpScript(process.resourcesPath);
  editingScript.catch(() => undefined);
  // The preload and renderer files are read together, not one after another.
  const [preload, ...loaded] = await Promise.all([
    readFile(path.join(app.getAppPath(), "preload.cjs")),
    ...[...files.values()].map(([filename]) =>
      readFile(path.join(app.getAppPath(), "renderer", filename!)),
    ),
  ]);
  if (!preload!.length) throw new Error("Required preload is empty");
  const assets = new Map<string, { bytes: Buffer; mime: string }>();
  for (const [index, [route, [, mime]]] of [...files].entries()) {
    const bytes = loaded[index]!;
    if (!bytes.length) throw new Error("Required renderer resource is empty");
    assets.set(route, { bytes, mime: mime! });
  }
  // Sealed HyperFrames compositions and their pinned libraries (ADR 0021).
  const compositionPackaged = {
    runtime: await readFile(
      path.join(
        app.getAppPath(),
        "renderer",
        "vendor",
        "hyperframes-runtime.js",
      ),
    ),
    bridge: await readFile(
      path.join(app.getAppPath(), "renderer", "stage-bridge.js"),
    ),
  };
  protocol.handle(appIdentity.urlScheme, async (request) => {
    const url = new URL(request.url);
    if (url.host === "composition") {
      if (request.method !== "GET" || url.search)
        return new Response("Not found", { status: 404 });
      return serveComposition(url.pathname, {
        scheme: appIdentity.urlScheme,
        compositions: compositionsRoot(),
        libraryCache: path.join(app.getPath("userData"), "library-cache"),
        packaged: compositionPackaged,
        fetchLibrary: fetchPinnedFile,
      });
    }
    const media =
      // The optional last segment only makes the player load the file again.
      /^\/media\/([A-Za-z0-9][A-Za-z0-9._-]{1,127})\/([A-Za-z0-9][A-Za-z0-9._-]{1,127})(?:\/[a-z0-9]{1,16})?$/u.exec(
        url.pathname,
      );
    if (media && url.host === "app" && !url.search && request.method === "GET")
      return servePlaybackSource(media[1]!, media[2]!, request);
    // The dialog's test take: only the one copy main made, for the player.
    const testTake =
      /^\/recording-test\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/(preview)$/u.exec(
        url.pathname,
      );
    if (
      testTake &&
      url.host === "app" &&
      !url.search &&
      request.method === "GET"
    )
      return servePlaybackSource(
        testTake[1]!,
        testTake[2]!,
        request,
        async (id) => recorder?.testPlayback(id) ?? null,
      );
    const sound =
      /^\/sounds\/([A-Za-z0-9][A-Za-z0-9._-]{1,127})\/([A-Za-z0-9][A-Za-z0-9._-]{1,127})$/u.exec(
        url.pathname,
      );
    if (sound && url.host === "app" && !url.search && request.method === "GET")
      return servePlaybackSource(
        sound[1]!,
        sound[2]!,
        request,
        resolveSoundPreview,
      );
    // A rendered thumbnail concept of the open project (the version segment
    // only makes the picture load again after a new render).
    const thumbnail =
      /^\/thumbnails\/([A-Za-z0-9_-]{1,80})\/([0-2])\/[a-z0-9]{1,16}$/u.exec(
        url.pathname,
      );
    if (
      thumbnail &&
      url.host === "app" &&
      !url.search &&
      request.method === "GET"
    ) {
      if (activeProjectId !== thumbnail[1])
        return new Response("Not found", { status: 404 });
      try {
        const file = await publisher.drawnConceptFile(
          {
            schema_version: "1.0",
            project_id: thumbnail[1]!,
            kind: "video",
            subject_id: thumbnail[1]!,
          },
          Number(thumbnail[2]),
        );
        if (!file) return new Response("Not found", { status: 404 });
        return new Response(new Uint8Array(await readFile(file)), {
          headers: {
            "Content-Type": "image/jpeg",
            "Cache-Control": "no-store",
          },
        });
      } catch {
        return new Response("Not found", { status: 404 });
      }
    }
    const asset = assets.get(url.pathname);
    if (request.method !== "GET" || url.host !== "app" || url.search || !asset)
      return new Response("Not found", { status: 404 });
    return new Response(new Uint8Array(asset.bytes), {
      headers: {
        "Content-Type": asset.mime,
        "Content-Security-Policy":
          url.pathname === "/stage.html"
            ? // Graphics: their own inline styles and data: images; no
              // scripts, network, forms or navigation. The only frames are
              // sealed compositions, which run in their own opaque origin.
              `default-src 'none'; script-src 'none'; style-src 'self' 'unsafe-inline'; img-src data:; font-src 'self'; frame-src ${appIdentity.urlScheme}://composition; base-uri 'none'; form-action 'none'`
            : "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'",
      },
    });
  });
  // Only the player's full-screen button is allowed, and only for the app's
  // own main page, never for a frame inside it (the sealed graphics and
  // compositions); every other permission stays denied.
  const ownPage = (url: string | undefined) =>
    !!url && url.startsWith(`${appIdentity.urlScheme}://`);
  session.defaultSession.setPermissionRequestHandler(
    (_contents, permission, callback, details) =>
      callback(
        permission === "fullscreen" &&
          details.isMainFrame === true &&
          ownPage(details.requestingUrl),
      ),
  );
  session.defaultSession.setPermissionCheckHandler(
    (_contents, permission, requestingOrigin) =>
      permission === "fullscreen" && ownPage(requestingOrigin),
  );
  session.defaultSession.on("will-download", (event) => event.preventDefault());
  // The app's pages (and the sealed compositions in them) never reach the
  // network: they load packaged content over the app scheme only. This
  // default-deny filter sits under each page's Content Security Policy as a
  // second layer, for channels a policy may not cover (preconnect, WebSocket,
  // WebRTC signalling). The main process's own downloads of pinned package
  // files (net.fetch) belong to no page and pass.
  session.defaultSession.webRequest.onBeforeRequest(
    {
      urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*", "ftp://*/*"],
    },
    (details, callback) =>
      callback({ cancel: details.webContentsId !== undefined }),
  );
  app.on("web-contents-created", (_event, contents) => {
    // No WebRTC connection can be made, so no address can leak through ICE.
    contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
    // Nothing in any window, the hidden export and check windows included,
    // navigates a frame away from the app's own pages.
    contents.on("will-frame-navigate", (event) => {
      if (!event.url.startsWith(`${appIdentity.urlScheme}://`))
        event.preventDefault();
    });
  });
  const preferences = new PreferencesStore(
    path.join(app.getPath("userData"), "preferences"),
  );
  // The creator profile (D1): private standards, in main's user data only.
  const creatorProfiles = new CreatorProfileStore(
    path.join(app.getPath("userData"), "creator-profile"),
  );
  let committedScale = 1;
  // The global (recording) shortcuts; the window handles the others itself.
  shortcutService = new ShortcutService(globalShortcut, (id) => {
    // A marker is dropped by main itself, so it lands even when the window
    // is busy or hidden behind the game being recorded.
    // While an OBS recording is being kept, the mark goes to OBS (and its
    // chapter); otherwise to Urushi's own take.
    if (id === "record.mark") {
      if (obsBridge?.active()) void obsBridge.mark(null).catch(() => undefined);
      else void recorder?.mark(null).catch(() => undefined);
    }
    if (!window || window.isDestroyed()) return;
    // Starting from another program brings the window forward first.
    if (id === "record.start") {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
    window.webContents.send(channels.shortcutFired, id);
  });
  try {
    const stored = await preferences.read();
    committedScale = stored.interfaceScale;
    shortcutService.apply(stored.shortcuts);
  } catch {
    shortcutService.apply(undefined);
    /* Renderer reports the read failure through validated IPC. */
  }
  register(channels.preferencesGet, async (request) => {
    assertEmptyRequest(request);
    return preferences.read();
  });
  register(channels.preferencesSet, async (request) => {
    assertPreferences(request);
    const value = await preferences.write(request);
    committedScale = value.interfaceScale;
    window?.webContents.setZoomFactor(value.interfaceScale);
    shortcutService?.apply(value.shortcuts);
    return value;
  });
  // The store's messages are fixed plain sentences (no profile content), so
  // the person sees them as they are.
  const profileWork = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      throw new UserFacingError(
        error instanceof Error && error.message
          ? error.message.slice(0, 200)
          : "The creator profile could not be used.",
      );
    }
  };
  register(channels.creatorProfileGet, async (request) => {
    assertEmptyRequest(request);
    return profileWork(() => creatorProfiles.read());
  });
  register(channels.creatorProfileSave, async (request) => {
    assertCreatorProfile(request);
    return profileWork(() => creatorProfiles.save(request));
  });
  register(channels.creatorProfileExport, async (request) => {
    assertEmptyRequest(request);
    if (!window) throw new UserFacingError("The window is not available.");
    const chosen = await dialog.showSaveDialog(window, {
      title: "Export creator profile",
      defaultPath: "creator-profile.json",
      filters: [{ name: "Creator profile", extensions: ["json"] }],
      properties: ["createDirectory", "showOverwriteConfirmation"],
    });
    if (chosen.canceled || !chosen.filePath) return { exported: false };
    const file = chosen.filePath;
    await profileWork(() => creatorProfiles.exportTo(file));
    return { exported: true };
  });
  register(channels.creatorProfileImport, async (request) => {
    assertEmptyRequest(request);
    if (!window) throw new UserFacingError("The window is not available.");
    const chosen = await dialog.showOpenDialog(window, {
      title: "Import creator profile",
      filters: [{ name: "Creator profile", extensions: ["json"] }],
      properties: ["openFile"],
    });
    if (chosen.canceled || !chosen.filePaths[0]) return null;
    const file = chosen.filePaths[0];
    return profileWork(() => creatorProfiles.importFrom(file));
  });
  const lessonProposals = new LessonProposals(creatorProfiles, {
    onProposal: (proposal) => {
      if (!window || window.isDestroyed()) return;
      window.webContents.send(channels.creatorProfileLessonProposed, proposal);
    },
  });
  register(channels.creatorProfileLessonProposals, async (request) => {
    assertEmptyRequest(request);
    return lessonProposals.list();
  });
  register(channels.creatorProfileLessonKeep, async (request) => {
    assertLessonKeepRequest(request);
    return profileWork(() => lessonProposals.keep(request.id, request.text));
  });
  register(channels.creatorProfileLessonDismiss, async (request) => {
    assertLessonDismissRequest(request);
    return profileWork(async () => lessonProposals.dismiss(request.id));
  });
  register(channels.shortcutStatus, async (request) => {
    assertEmptyRequest(request);
    return shortcutService?.status() ?? { unavailable: [] };
  });
  const userData = app.getPath("userData");
  const cameraLinks = new CameraLinks(path.join(userData, "camera-links"));
  // A recording's markers and separate sound files, by its library id.
  const recordingExtras = new RecordingExtras(
    path.join(userData, "recording-extras"),
  );
  const library = new MediaLibrary(
    path.join(userData, "media-library"),
    mediaExecutables,
  );
  // Imported files with several audio tracks (an OBS recording): which are
  // the microphone and computer sound, kept as separate sound files.
  const audioTrackMaps = new AudioTrackMaps({
    root: path.join(userData, "audio-track-maps"),
    ffmpeg: mediaExecutables.ffmpeg,
    staging: path.join(userData, "audio-track-staging"),
    extras: recordingExtras,
    library,
  });
  const projectRoot = path.join(userData, "project-store");
  const projects = new ProjectStore(projectRoot, library);
  const drafts = new DraftTransactionStore(projectRoot, projects);
  // The project plan (D2): plan.json beside the draft, never part of it.
  const projectPlans = new ProjectPlanStore(projectRoot, {
    templateDirectory: path.join(process.resourcesPath, "plan-templates"),
  });
  // The plan's messages are fixed plain sentences (no plan content).
  const planWork = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      throw new UserFacingError(
        error instanceof Error && error.message
          ? error.message.slice(0, 200)
          : "The plan could not be used.",
      );
    }
  };
  register(channels.planGet, async (request) => {
    assertPlanGetRequest(request);
    return planWork(() => projectPlans.get(request));
  });
  register(channels.planUpdate, async (request) => {
    assertPlanUpdateRequest(request);
    return planWork(() => projectPlans.update(request));
  });
  // Read-only: markers whose note names a shot, offered as links (U-011).
  register(channels.planSuggestLinks, async (request) => {
    assertPlanGetRequest(request);
    return planWork(async () => {
      const plan = await projectPlans.get(request);
      if (plan.shots.length === 0) return { suggestions: [] };
      const { project } = await drafts.snapshotWithProject(request.project_id);
      const sources =
        project.schema_version === "1.1" ? project.sources : [project.source];
      const markers = await recordingExtras.markersFor(
        sources.map((source) => source.source_id),
      );
      return {
        suggestions: suggestMarkerLinks(
          plan,
          sources.map((source) => ({
            source_id: source.source_id,
            duration_us: source.duration_us,
            markers: markers
              .filter((marker) => marker.sourceId === source.source_id)
              .map((marker) => ({ time_us: marker.timeUs, note: marker.note })),
          })),
        ),
      };
    });
  });
  // The project's music and sound effects: copied in, hashed, never changed.
  const soundAssets = new SoundAssetStore(projectRoot, (file, signal) =>
    probeSoundFile(file, {
      ...(signal ? { signal } : {}),
    }),
  );
  const markersForTool = (ids: string[]) => recordingExtras.markersFor(ids);
  // Claude's plan tools: the plan store plus the project's takes. The plan is
  // project data beside the draft, so these never reach the transaction engine.
  const planAssistant = new DesktopPlanAssistant(
    projectPlans,
    async (projectId) => {
      const { project } = await drafts.snapshotWithProject(projectId);
      const sources =
        project.schema_version === "1.1" ? project.sources : [project.source];
      const markers = await markersForTool(
        sources.map((source) => source.source_id),
      ).catch(() => []);
      return sources.map((source, index) => ({
        source_id: source.source_id,
        name: `recording ${index + 1}`,
        duration_us: source.duration_us,
        markers: markers
          .filter((marker) => marker.sourceId === source.source_id)
          .map((marker) => ({ time_us: marker.timeUs, note: marker.note })),
      }));
    },
  );
  // A recording's separate microphone and computer sound files, once their
  // size and hash match what was recorded; null when it has none.
  const stemFiles = async (sourceId: string) => {
    const stems = await recordingExtras.verifiedStems(sourceId);
    return stems
      ? {
          microphonePath: stems.microphonePath,
          computerSoundPath: stems.computerSoundPath,
        }
      : null;
  };
  const projectRuntime = new DesktopProjectRuntime(
    drafts,
    library,
    markersForTool,
    async (ids) => {
      for (const id of ids) if (await recordingExtras.hasStems(id)) return true;
      return false;
    },
  );
  const captionSettings = new CaptionSettingsStore(
    path.join(userData, "caption-settings"),
  );
  const audioSettings = new ProjectSettingsStore(
    path.join(userData, "audio-settings"),
    assertAudioSettings,
    defaultAudioSettings,
  );
  // Caption and audio choices are part of the draft, so they share Undo with
  // every other edit. Projects whose draft has none yet keep the per-project
  // choice saved by earlier versions (read only) until the first change.
  const sameSettings = (a: object, b: object) =>
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(
      ([key, value]) => (b as Record<string, unknown>)[key] === value,
    );
  const effectiveCaptions = async (projectId: string) =>
    (await drafts.snapshot(projectId)).draft.timeline.captions ??
    (await captionSettings.get(projectId));
  const effectiveAudio = async (projectId: string) =>
    (await drafts.snapshot(projectId)).draft.timeline.audio ??
    (await audioSettings.get(projectId));
  const setDraftPresentation = async <T extends object>(
    projectId: string,
    kind: "captions" | "audio",
    settings: T,
  ): Promise<T> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { draft } = await drafts.snapshot(projectId);
      const current =
        kind === "captions"
          ? await effectiveCaptions(projectId)
          : await effectiveAudio(projectId);
      if (sameSettings(current, settings)) return settings;
      try {
        await invokeWithProjectDraftRefresh({
          toolName:
            kind === "captions" ? "captions.configure" : "audio.configure",
          projectId,
          activeProjectId: () => activeProjectId,
          drafts,
          notify: publishDraftNotice,
          work: () =>
            drafts.applyManual({
              schema_version: "1.0",
              request_id: randomUUID(),
              project_id: projectId,
              draft_id: draft.draft_id,
              base_revision_id: draft.base_revision_id,
              expected_sequence: draft.draft_sequence,
              expected_timeline_sha256: draft.timeline_sha256,
              pass_group: { pass_group_id: randomUUID(), kind },
              reason:
                kind === "captions" ? "Change captions." : "Change audio.",
              operations: [
                kind === "captions"
                  ? { type: "set_captions", captions: settings as never }
                  : { type: "set_audio", audio: settings as never },
              ],
            }),
        });
        return settings;
      } catch (error) {
        if (error instanceof DraftTransactionError && error.code === "stale")
          continue;
        if (error instanceof DraftTransactionError)
          throw new UserFacingError(error.message);
        throw error;
      }
    }
    throw new UserFacingError("The draft changed. Try again.");
  };
  register(channels.audioGet, async (request) => {
    assertAudioSettingsRequest(request);
    return effectiveAudio(request.project_id);
  });
  register(channels.audioSet, async (request) => {
    assertAudioSettingsUpdate(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project before changing audio.");
    return setDraftPresentation(request.project_id, "audio", request.settings);
  });
  /** The Sound card: the draft's layers, where they play and their files. */
  const soundsView = async (projectId: string): Promise<SoundsView> => {
    const { draft } = await drafts.snapshot(projectId);
    const sounds = draft.timeline.sounds ?? [];
    const assets = new Map(
      (await soundAssets.list(projectId)).map((asset) => [
        asset.asset_id,
        asset,
      ]),
    );
    const placed = soundIntervals(
      sounds,
      effectiveClips(draft.timeline).map((clip) => ({
        sourceId: clip.source_id,
        timelineStartUs: clip.timeline_start_us,
        timelineEndUs: clip.timeline_end_us,
        sourceStartUs: clip.source_start_us,
        sourceEndUs: clip.source_end_us,
        ...(clip.speed ? { speed: clip.speed } : {}),
        ...(clip.cold_open ? { coldOpen: true as const } : {}),
      })),
      effectiveDurationUs(draft.timeline),
    );
    const view: SoundsView = {
      schema_version: "1.0",
      project_id: projectId,
      layers: sounds.map((sound) => {
        const interval = placed.find((item) => item.soundId === sound.sound_id);
        return {
          sound_id: sound.sound_id,
          name: sound.name,
          kind: sound.kind,
          file_name: assets.get(sound.asset_id)?.name ?? sound.name,
          asset_id: sound.asset_id,
          asset_start_us: sound.asset_start_us,
          fade_in_us: interval?.fadeInUs ?? sound.fade_in_us,
          fade_out_us: interval?.fadeOutUs ?? sound.fade_out_us,
          gain_db: sound.gain_db,
          duck_db: sound.duck_db,
          loop: sound.loop,
          timeline_range: interval
            ? { start_us: interval.startUs, end_us: interval.endUs }
            : null,
        };
      }),
    };
    assertSoundsView(view);
    return view;
  };
  /** One undoable manual change to the draft's sound layers. */
  const changeSounds = async (
    projectId: string,
    reason: string,
    operation: (
      draft: Awaited<ReturnType<typeof drafts.snapshot>>["draft"],
    ) => DraftEditIntent | null,
  ): Promise<void> => {
    if (activeProjectId !== projectId)
      throw new UserFacingError("Open this project before changing sound.");
    for (let attempt = 0; attempt < 3; attempt++) {
      const { draft } = await drafts.snapshot(projectId);
      const next = operation(draft);
      if (!next) return;
      try {
        await invokeWithProjectDraftRefresh({
          toolName: "sound.set",
          projectId,
          activeProjectId: () => activeProjectId,
          drafts,
          notify: publishDraftNotice,
          work: () =>
            drafts.applyManual({
              schema_version: "1.0",
              request_id: randomUUID(),
              project_id: projectId,
              draft_id: draft.draft_id,
              base_revision_id: draft.base_revision_id,
              expected_sequence: draft.draft_sequence,
              expected_timeline_sha256: draft.timeline_sha256,
              pass_group: { pass_group_id: randomUUID(), kind: "audio" },
              reason,
              operations: [next],
            }),
        });
        return;
      } catch (error) {
        if (error instanceof DraftTransactionError && error.code === "stale")
          continue;
        if (error instanceof DraftTransactionError)
          throw new UserFacingError(error.message);
        throw error;
      }
    }
    throw new UserFacingError("The draft changed. Try again.");
  };
  register(channels.waveformGet, async (request) => {
    assertWaveformRequest(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project first.");
    const { project } = await drafts.snapshotWithProject(request.project_id);
    const sources =
      project.schema_version === "1.1" ? project.sources : [project.source];
    const probes =
      project.schema_version === "1.1"
        ? project.source_probes
        : [project.source_probe];
    const index = sources.findIndex(
      (source) => source.source_id === request.source_id,
    );
    if (index < 0)
      throw new UserFacingError("This recording is not in the project.");
    const source = sources[index]!;
    const streams =
      (probes[index] as { streams?: { codec_type?: unknown }[] }).streams ?? [];
    const empty: WaveformView = {
      schema_version: "1.0",
      project_id: request.project_id,
      source_id: request.source_id,
      peaks_per_second: waveformLimits.peaksPerSecond,
      count: 0,
      peaks: "",
    };
    // A recording with separate sound files shows their mix; otherwise its
    // own audio. Without audio there is nothing to draw.
    const stems = await stemFiles(request.source_id);
    if (!stems && !streams.some((stream) => stream.codec_type === "audio"))
      return empty;
    let summary;
    try {
      summary = await waveforms!.get(request.source_id, {
        paths: stems
          ? [stems.microphonePath, stems.computerSoundPath]
          : [source.managed_path],
        identity: source.sha256,
      });
    } catch {
      throw new UserFacingError("The sound picture could not be made.");
    }
    return {
      ...empty,
      count: summary.count,
      peaks: Buffer.from(
        summary.data.buffer,
        summary.data.byteOffset,
        summary.data.byteLength,
      ).toString("base64"),
    };
  });
  register(channels.soundsGet, async (request) => {
    assertSoundsRequest(request);
    return soundsView(request.project_id);
  });
  let addingSound = false;
  register(channels.soundsAdd, async (request) => {
    assertSoundAddRequest(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project before adding sound.");
    if (addingSound || !window)
      throw new UserFacingError("A sound is already being added.");
    addingSound = true;
    try {
      const selected = await dialog.showOpenDialog(window, {
        title: request.kind === "music" ? "Add music" : "Add sound effect",
        properties: ["openFile"],
        filters: [
          {
            name: "Audio",
            extensions: ["mp3", "wav", "flac", "ogg", "m4a", "aac", "opus"],
          },
        ],
      });
      const file = selected.filePaths[0];
      if (selected.canceled || !file) return soundsView(request.project_id);
      let asset;
      try {
        asset = await soundAssets.import(request.project_id, file);
      } catch (error) {
        if (error instanceof SoundAssetError)
          throw new UserFacingError(error.message);
        throw error;
      }
      await changeSounds(request.project_id, "Add sound.", (draft) => {
        try {
          return {
            type: "set_sound",
            sound: buildSoundLayer(
              {
                name: asset.name,
                kind: request.kind,
                asset,
                // Sound belongs to the edit itself: after the cold open.
                startUs: Math.min(
                  Math.max(
                    0,
                    request.start_us -
                      coldOpenLengthUs(
                        draft.timeline.cold_open,
                        draft.timeline.clips,
                      ),
                  ),
                  Math.max(0, draft.timeline.duration_us - 1),
                ),
              },
              draft.timeline,
              () => `sound-${randomUUID().replaceAll("-", "")}`,
            ),
          };
        } catch (error) {
          if (error instanceof SoundBuildError)
            throw new UserFacingError(error.message);
          throw error;
        }
      });
      return soundsView(request.project_id);
    } finally {
      addingSound = false;
    }
  });
  register(channels.soundsUpdate, async (request) => {
    assertSoundUpdateRequest(request);
    await changeSounds(request.project_id, "Change sound.", (draft) => {
      const current = draft.timeline.sounds?.find(
        (item) => item.sound_id === request.sound_id,
      );
      if (!current) throw new UserFacingError("That sound was removed.");
      if (
        current.gain_db === request.gain_db &&
        current.duck_db === request.duck_db
      )
        return null;
      return {
        type: "set_sound",
        sound: {
          ...current,
          gain_db: request.gain_db,
          duck_db: request.duck_db,
        },
      };
    });
    return soundsView(request.project_id);
  });
  register(channels.soundsRemove, async (request) => {
    assertSoundRemoveRequest(request);
    await changeSounds(request.project_id, "Remove sound.", (draft) =>
      draft.timeline.sounds?.some((item) => item.sound_id === request.sound_id)
        ? { type: "remove_sound", sound_id: request.sound_id }
        : null,
    );
    return soundsView(request.project_id);
  });
  /** Captions for the current draft when they are on and a transcript exists. */
  const draftCaptions = async (projectId: string, withColdOpen = true) => {
    const settings = await effectiveCaptions(projectId);
    if (!settings.enabled) return null;
    const view = await transcription!.get({
      schema_version: "1.0",
      project_id: projectId,
      job_id: null,
    });
    if (view.results.length === 0) return null;
    const project = await projectRuntime.view(projectId);
    // A picture of a window of the draft (the assistant's frames) and short
    // clips use the draft's own time, without the cold open (ADR 0033).
    const cues = buildCaptionCues(
      captionWordsForDraft(
        captionSourceWords(view.results, project.transcriptEdits ?? []),
        withColdOpen
          ? (project.clips ?? [])
          : bodyViewClips(project.clips ?? []),
      ),
    );
    return cues.length ? { cues, settings } : null;
  };
  // The Rust engine is optional until it is proven in the packaged app; a
  // missing or damaged one leaves the TypeScript pipeline in charge.
  const clipsEngine = await resolveEngine(
    process.resourcesPath,
    app.isPackaged ? undefined : process.env.URUSHI_ENGINE,
  ).catch(() => null);
  // Everything made for a project lives in VideosUrushi<project> (docs/59).
  const ensureFolder = (projectName: string, kind: ProjectFolder): string => {
    const folder = organizedFolder(app.getPath("videos"), projectName, kind);
    mkdirSync(folder, { recursive: true });
    return folder;
  };
  const draftWordsOf = async (projectId: string, withColdOpen = false) => {
    const project = await projectRuntime.view(projectId);
    const view = await transcription!.get({
      schema_version: "1.0",
      project_id: projectId,
      job_id: null,
    });
    return {
      words:
        view.results.length === 0
          ? null
          : collapseStutter(
              captionWordsForDraft(
                captionSourceWords(view.results, project.transcriptEdits ?? []),
                withColdOpen
                  ? (project.clips ?? [])
                  : bodyViewClips(project.clips ?? []),
              ),
            ),
      sequence: project.draft.sequence,
      timelineSha256: project.draft.timelineSha256,
    };
  };
  shortClips = new DesktopShortClips({
    ...mediaExecutables,
    root: path.join(userData, "short-clips"),
    engine: clipsEngine,
    faceModel: (signal) =>
      ensureFaceModel(path.join(userData, "models"), signal),
    camera: (projectId, sourceId) => cameraSourceFor(projectId, sourceId),
    renderGraphics: (request) =>
      renderGraphicsTrack(request, `${origin}/stage.html`),
    drafts,
    draftWords: (projectId) => draftWordsOf(projectId),
    captionSettings: effectiveCaptions,
    audioSettings: effectiveAudio,
    stems: (_projectId, sourceId) => stemFiles(sourceId),
    defaultDirectory: (projectName) => ensureFolder(projectName, "Shorts"),
    chooseFolder: async (defaultPath) => {
      if (!window) return null;
      const chosen = await dialog.showOpenDialog(window, {
        title: "Export all clips to a folder",
        defaultPath,
        properties: ["openDirectory", "createDirectory"],
      });
      return chosen.canceled || !chosen.filePaths[0]
        ? null
        : chosen.filePaths[0];
    },
    reveal: (file) => shell.showItemInFolder(file),
    pickRunning: (projectId) => claude?.runKind(projectId) === "shorts_pick",
    startPick: async (projectId) => {
      if (!claude || (await claude.settled()).status !== "signed_in")
        throw new ShortClipError(shortIssues.pickSignIn);
      if (claude.runKind(projectId))
        throw new ShortClipError(shortIssues.pickBusy);
      try {
        await claude.startShortsPick(projectId);
      } catch (error) {
        throw new ShortClipError(
          error instanceof ClaudeUserError
            ? error.message
            : shortIssues.pickFailed,
        );
      }
    },
    chooseDestination: async (defaultPath) => {
      if (!window) return null;
      const chosen = await dialog.showSaveDialog(window, {
        title: "Export short clip",
        defaultPath,
        filters: [{ name: "MP4 video", extensions: ["mp4"] }],
        properties: ["createDirectory", "showOverwriteConfirmation"],
      });
      return chosen.canceled || !chosen.filePath ? null : chosen.filePath;
    },
  });
  const shorts = async (projectId: string, work: () => Promise<unknown>) => {
    if (activeProjectId !== projectId)
      throw new UserFacingError("Open this project before making clips.");
    try {
      const value = await work();
      assertShortClipsView(value);
      return value;
    } catch (error) {
      if (error instanceof ShortClipError)
        throw new UserFacingError(error.message);
      throw error;
    }
  };
  register(channels.shortsGet, async (request) => {
    assertShortProjectRequest(request);
    return shorts(request.project_id, () =>
      shortClips!.view(request.project_id),
    );
  });
  register(channels.shortsFind, async (request) => {
    assertShortProjectRequest(request);
    return shorts(request.project_id, () =>
      shortClips!.find(request.project_id),
    );
  });
  register(channels.shortsDiscard, async (request) => {
    assertShortClipRequest(request);
    return shorts(request.project_id, () =>
      shortClips!.discard(request.project_id, request.clip_id),
    );
  });
  register(channels.shortsExport, async (request) => {
    assertShortExportRequest(request);
    return shorts(request.project_id, () => shortClips!.export(request));
  });
  register(channels.shortsExportAll, async (request) => {
    assertShortExportAllRequest(request);
    return shorts(request.project_id, () => shortClips!.exportAll(request));
  });
  register(channels.shortsReveal, async (request) => {
    assertShortLibraryRequest(request);
    return shorts(request.project_id, () =>
      shortClips!.reveal(request.project_id, request.export_id),
    );
  });
  register(channels.shortsForget, async (request) => {
    assertShortLibraryRequest(request);
    return shorts(request.project_id, () =>
      shortClips!.forget(request.project_id, request.export_id),
    );
  });
  register(channels.shortsPick, async (request) => {
    assertShortProjectRequest(request);
    return shorts(request.project_id, () =>
      shortClips!.pick(request.project_id),
    );
  });
  register(channels.shortsCancel, async (request) => {
    assertShortProjectRequest(request);
    return shorts(request.project_id, () =>
      shortClips!.cancel(request.project_id),
    );
  });
  register(channels.captionsGet, async (request) => {
    assertCaptionSettingsRequest(request);
    return effectiveCaptions(request.project_id);
  });
  register(channels.captionsSet, async (request) => {
    assertCaptionSettingsUpdate(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project before changing captions.");
    return setDraftPresentation(
      request.project_id,
      "captions",
      request.settings,
    );
  });
  recorder = new DesktopRecorder({
    ...mediaExecutables,
    // Computer sound on Windows comes from the bundled engine (WASAPI loopback).
    ...(process.platform === "win32" && clipsEngine
      ? { loopback: { executable: clipsEngine, args: ["loopback"] } }
      : {}),
    root: path.join(userData, "recordings"),
    // The recordings folder the person chose lives in main's preferences.
    folder: {
      read: () => preferences.readRecordingsFolder(),
      write: (folder) => preferences.writeRecordingsFolder(folder),
    },
    pickFolder: async () => {
      if (!window) return null;
      const chosen = await dialog.showOpenDialog(window, {
        title: "Choose where recordings are saved",
        properties: ["openDirectory", "createDirectory"],
      });
      return chosen.canceled ? null : (chosen.filePaths[0] ?? null);
    },
    platform: process.platform,
    env: process.env,
    importFile: (file, adopt) =>
      library.importFile(file, undefined, adopt ? { adopt } : {}),
    onCamera: (screenMediaId, cameraMediaId) =>
      cameraLinks.rememberPending(screenMediaId, cameraMediaId),
    onCapture: (mediaId, capture) => recordingExtras.keep(mediaId, capture),
    // The pointer of a screen take, in the physical pixels the display list
    // uses (docs/36): Windows converts per monitor itself.
    cursorPoint: () => {
      const point = screen.getCursorScreenPoint();
      return process.platform === "win32"
        ? screen.dipToScreenPoint(point)
        : physicalFromDip(point, screen.getAllDisplays());
    },
    // "Recording for" a shot of the active project's plan (D2).
    planShots: planShotsFor(projectPlans, () => activeProjectId ?? null),
    displays: () =>
      screen.getAllDisplays().map((display, index) => {
        // Capture uses physical pixels; Windows maps per-monitor DPI itself.
        const bounds =
          process.platform === "win32"
            ? screen.dipToScreenRect(null, display.bounds)
            : {
                x: Math.round(display.bounds.x * display.scaleFactor),
                y: Math.round(display.bounds.y * display.scaleFactor),
                width: Math.round(display.bounds.width * display.scaleFactor),
                height: Math.round(display.bounds.height * display.scaleFactor),
              };
        return {
          id: `display-${index + 1}`,
          label:
            display.label && display.label.length <= 200
              ? display.label
              : `Display ${index + 1}`,
          ...bounds,
          primary: display.id === screen.getPrimaryDisplay().id,
        };
      }),
    // Captures stop by themselves if this app quits or crashes.
    supervisor: {
      executable: process.execPath,
      script: path.join(
        process.resourcesPath,
        "capture",
        "capture-supervisor.cjs",
      ),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    },
    pickArea: (displayId) => {
      const displays = screen.getAllDisplays();
      const index = /^display-(\d{1,2})$/u.exec(displayId);
      // The synthetic test display is shown over the primary display.
      const display = index
        ? displays[Number(index[1]) - 1]
        : screen.getPrimaryDisplay();
      return display ? pickArea(display) : Promise.resolve(null);
    },
  });
  const recording = async (work: () => Promise<unknown>) => {
    try {
      const value = await work();
      assertRecordingView(value);
      return value;
    } catch (error) {
      if (error instanceof RecordingError)
        throw new UserFacingError(error.message);
      throw error;
    }
  };
  register(channels.recordingDevices, async (request) => {
    assertEmptyRequest(request);
    return recorder!.devices();
  });
  register(channels.recordingCameraPreview, async (request) => {
    assertCameraPreviewRequest(request);
    return recorder!.cameraPreview(request.camera_id);
  });
  register(channels.recordingCheck, async (request) => {
    assertRecordingStartRequest(request);
    return recorder!.check(request);
  });
  register(channels.recordingLevels, async (request) => {
    assertRecordingLevelsRequest(request);
    return recorder!.levels(request);
  });
  register(channels.recordingGet, async (request) => {
    assertEmptyRequest(request);
    return recording(async () => recorder!.get());
  });
  register(channels.recordingInterrupted, async (request) => {
    assertEmptyRequest(request);
    return recorder!.interrupted();
  });
  register(channels.recordingRecover, async (request) => {
    assertInterruptedTakeRequest(request);
    return recording(() => recorder!.recover(request.take_id));
  });
  register(channels.recordingDiscardInterrupted, async (request) => {
    assertInterruptedTakeRequest(request);
    return recorder!.discardInterrupted(request.take_id);
  });
  const recordingFolder = async (work: () => Promise<unknown>) => {
    try {
      const value = await work();
      assertRecordingFolderView(value);
      return value;
    } catch (error) {
      if (error instanceof RecordingError)
        throw new UserFacingError(error.message);
      throw error;
    } finally {
      window?.focus();
    }
  };
  register(channels.recordingChooseFolder, async (request) => {
    assertEmptyRequest(request);
    return recordingFolder(() => recorder!.chooseFolder());
  });
  register(channels.recordingResetFolder, async (request) => {
    assertEmptyRequest(request);
    return recordingFolder(() => recorder!.resetFolder());
  });
  register(channels.recordingPickRegion, async (request) => {
    assertRecordingRegionRequest(request);
    try {
      const value = { region: await recorder!.pickRegion(request.display_id) };
      assertRecordingRegionResult(value);
      return value;
    } catch (error) {
      if (error instanceof RecordingError)
        throw new UserFacingError(error.message);
      throw error;
    } finally {
      window?.focus();
    }
  });
  // During a take the window shrinks to a small bar in a corner and is kept
  // out of the capture, so the controls are never in the middle of the
  // recorded screen. Everything is put back when the take ends.
  let beforeRecording: {
    bounds: Electron.Rectangle;
    maximized: boolean;
    minimum: [number, number];
  } | null = null;
  const collapseForRecording = () => {
    if (!window || beforeRecording) return;
    beforeRecording = {
      bounds: window.getNormalBounds(),
      maximized: window.isMaximized(),
      minimum: window.getMinimumSize() as [number, number],
    };
    if (window.isMaximized()) window.unmaximize();
    const area = screen.getDisplayMatching(window.getBounds()).workArea;
    const width = Math.round(380 * committedScale);
    const height = Math.round(96 * committedScale);
    window.setMinimumSize(1, 1);
    window.setResizable(false);
    window.setContentProtection(true);
    window.setAlwaysOnTop(true, "screen-saver");
    window.setBounds({
      width,
      height,
      x: area.x + area.width - width - 16,
      y: area.y + area.height - height - 16,
    });
  };
  const restoreAfterRecording = () => {
    const saved = beforeRecording;
    beforeRecording = null;
    if (!window || !saved) return;
    window.setAlwaysOnTop(false);
    window.setContentProtection(false);
    window.setResizable(true);
    window.setMinimumSize(...saved.minimum);
    window.setBounds(saved.bounds);
    if (saved.maximized) window.maximize();
    window.focus();
  };
  register(channels.recordingStart, async (request) => {
    assertRecordingStartRequest(request);
    collapseForRecording();
    // Let the bar settle on screen before the first frame is captured.
    await new Promise((resolve) => setTimeout(resolve, 250));
    try {
      return await recording(() => recorder!.start(request));
    } catch (error) {
      restoreAfterRecording();
      throw error;
    }
  });
  register(channels.recordingMark, async (request) => {
    assertRecordingMarkRequest(request);
    return recording(() => recorder!.mark(request.note ?? null));
  });
  // The five-second test take of the New recording dialog. The window stays
  // where it is, but is kept out of the capture the way a take's bar is, so
  // the test picture shows what a real take would.
  register(channels.recordingTest, async (request) => {
    assertRecordingStartRequest(request);
    const protect = !beforeRecording;
    if (protect) window?.setContentProtection(true);
    try {
      const value = await recorder!.testTake(request);
      assertRecordingTestView(value);
      return value;
    } catch (error) {
      if (error instanceof RecordingError)
        throw new UserFacingError(error.message);
      throw error;
    } finally {
      if (protect && !beforeRecording) window?.setContentProtection(false);
    }
  });
  register(channels.recordingTestClear, async (request) => {
    assertEmptyRequest(request);
    await recorder!.clearTest();
    return {
      status: "cancelled",
      take_id: null,
      message: "",
      microphone_peak_db: null,
      computer_sound_peak_db: null,
    } satisfies RecordingTestView;
  });
  register(channels.recordingPause, async (request) => {
    assertEmptyRequest(request);
    return recording(() => recorder!.pause());
  });
  register(channels.recordingResume, async (request) => {
    assertEmptyRequest(request);
    return recording(() => recorder!.resume());
  });
  register(channels.recordingStop, async (request) => {
    assertEmptyRequest(request);
    try {
      return await recording(() => recorder!.stop());
    } finally {
      restoreAfterRecording();
    }
  });
  register(channels.recordingCancel, async (request) => {
    assertEmptyRequest(request);
    try {
      return await recording(() => recorder!.cancel());
    } finally {
      restoreAfterRecording();
    }
  });
  // The optional OBS bridge (B6). Off until the person connects; loopback
  // only; the OBS WebSocket password is sealed like the YouTube token.
  const obsVault = new SecretVault(path.join(userData, "obs"), safeStorage);
  let obsSessionPassword: string | null = null;
  const obs = new ObsBridge({
    savedPassword: async () =>
      obsSessionPassword ?? (await obsVault.get("obs-password")),
    importRecording: obsRecordingImporter({
      library,
      extras: recordingExtras,
      tracks: audioTrackMaps,
    }),
  });
  obsBridge = obs;
  const obsWork = async (work: () => Promise<unknown>) => {
    try {
      const value = await work();
      assertObsView(value);
      return value;
    } catch (error) {
      if (error instanceof ObsError) throw new UserFacingError(error.message);
      throw error;
    }
  };
  register(channels.obsStatus, async (request) => {
    assertEmptyRequest(request);
    return obsWork(() => obs.status());
  });
  register(channels.obsConnect, async (request) => {
    assertObsConnectRequest(request);
    return obsWork(async () => {
      const view = await obs.connect({
        port: request.port ?? obsDefaultPort,
        password: request.password ?? null,
      });
      // A password is kept only after OBS accepted it.
      if (request.password) {
        obsSessionPassword = request.password;
        if (request.remember)
          await obsVault.set("obs-password", request.password);
        return { ...view, password_saved: true };
      }
      return view;
    });
  });
  register(channels.obsDisconnect, async (request) => {
    assertEmptyRequest(request);
    return obsWork(() => obs.disconnect());
  });
  register(channels.obsStart, async (request) => {
    assertEmptyRequest(request);
    return obsWork(() => obs.start());
  });
  register(channels.obsStop, async (request) => {
    assertEmptyRequest(request);
    return obsWork(() => obs.stop());
  });
  register(channels.obsPause, async (request) => {
    assertEmptyRequest(request);
    return obsWork(() => obs.pause());
  });
  register(channels.obsResume, async (request) => {
    assertEmptyRequest(request);
    return obsWork(() => obs.resume());
  });
  register(channels.obsMark, async (request) => {
    assertRecordingMarkRequest(request);
    return obsWork(() => obs.mark(request.note ?? null));
  });
  // OpenScreen as a recorder (ADR 0034): its windowless command line, with
  // the project files of each take in a folder Urushi owns.
  const openscreen = new OpenscreenRecorder({
    workRoot: path.join(userData, "openscreen"),
    importRecording: openscreenRecordingImporter({ library }),
  });
  openscreenRecorder = openscreen;
  const openscreenWork = async (
    work: () => Promise<unknown>,
    check: (v: unknown) => void,
  ) => {
    try {
      const value = await work();
      check(value);
      return value;
    } catch (error) {
      if (error instanceof OpenscreenError)
        throw new UserFacingError(error.message);
      throw error;
    }
  };
  register(channels.openscreenStatus, async (request) => {
    assertEmptyRequest(request);
    return openscreenWork(() => openscreen.status(), assertOpenscreenView);
  });
  register(channels.openscreenSources, async (request) => {
    assertEmptyRequest(request);
    return openscreenWork(
      () => openscreen.sources(),
      assertOpenscreenSourcesView,
    );
  });
  register(channels.openscreenStart, async (request) => {
    assertOpenscreenStartRequest(request);
    return openscreenWork(
      () => openscreen.start(request),
      assertOpenscreenView,
    );
  });
  register(channels.openscreenStop, async (request) => {
    assertEmptyRequest(request);
    return openscreenWork(() => openscreen.stop(), assertOpenscreenView);
  });
  // Leftovers of an export or picture render that was interrupted last time.
  void sweepTemporaryFolders().catch(() => undefined);
  void sweepPartialExports(path.join(userData, "exports")).catch(
    () => undefined,
  );
  exports = new DesktopExports({
    ...mediaExecutables,
    camera: (projectId, sourceId) => cameraSourceFor(projectId, sourceId),
    renderGraphics: (request) =>
      renderGraphicsTrack(request, `${origin}/stage.html`),
    captions: draftCaptions,
    audio: effectiveAudio,
    stems: (_projectId, sourceId) => stemFiles(sourceId),
    soundFile: async (projectId, assetId, sha256) =>
      (await soundAssets.resolve(projectId, assetId, sha256)).path,
    drafts,
    recordRoot: path.join(userData, "exports"),
    defaultDirectory: (projectName) => ensureFolder(projectName, "Video"),
    chooseDestination: async ({ defaultPath, profile }) => {
      if (!window) return null;
      const lossless = profile === "lossless_master";
      const chosen = await dialog.showSaveDialog(window, {
        title: lossless
          ? "Export lossless master"
          : profile === "smaller_mp4"
            ? "Export smaller file"
            : "Export for YouTube",
        defaultPath,
        filters: lossless
          ? [{ name: "Matroska video (lossless)", extensions: ["mkv"] }]
          : [{ name: "MP4 video", extensions: ["mp4"] }],
        properties: ["createDirectory", "showOverwriteConfirmation"],
      });
      return chosen.canceled || !chosen.filePath ? null : chosen.filePath;
    },
    chooseFolder: async ({ defaultPath }) => {
      if (!window) return null;
      const chosen = await dialog.showOpenDialog(window, {
        title: "Export the video and its clips to a folder",
        defaultPath,
        properties: ["openDirectory", "createDirectory"],
      });
      return chosen.canceled || !chosen.filePaths[0]
        ? null
        : chosen.filePaths[0];
    },
    clips: {
      targets: (projectId, folder, options) =>
        shortClips!.queueTargets(projectId, folder, options),
      render: (projectId, clip, options, signal, onProgress) =>
        shortClips!.renderQueued(projectId, clip, options, signal, onProgress),
      busy: () => shortClips!.busy(),
    },
    showInFolder: (file) => shell.showItemInFolder(file),
    openFile: async (file) => {
      const failure = await shell.openPath(file);
      if (failure) throw new UserFacingError("The video could not be opened.");
    },
  });
  playbackProxies = new DesktopPlaybackProxies({
    ffmpeg: mediaExecutables.ffmpeg,
    root: path.join(userData, "playback-proxies"),
  });
  // Recordings with separate microphone and computer sound files play their
  // mixed preview copy (docs/15); the export mixes the files itself.
  stemPreviews = new DesktopStemPreviews({
    ffmpeg: mediaExecutables.ffmpeg,
    root: path.join(userData, "stem-previews"),
    stems: (sourceId) => stemFiles(sourceId),
  });
  waveforms = new DesktopWaveforms({
    ffmpeg: mediaExecutables.ffmpeg,
    root: path.join(userData, "waveforms"),
  });
  const playbackSources = async (projectId: string) => {
    const { project } = await drafts.snapshotWithProject(projectId);
    const sources =
      project.schema_version === "1.1" ? project.sources : [project.source];
    const probes =
      project.schema_version === "1.1"
        ? project.source_probes
        : [project.source_probe];
    const found = sources.map((source, index) => ({
      id: source.source_id,
      sha256: source.sha256,
      path: source.managed_path,
      probe: probes[index] as unknown,
    }));
    // Each recording's camera plays from its own copy like any source, under
    // the id `camera-<recording>`.
    for (const source of sources) {
      const link = await cameraLinks.forSource(projectId, source.source_id);
      if (!link) continue;
      const media = await library.verifiedSource(link.mediaId);
      found.push({
        id: `camera-${source.source_id}`.slice(0, 128),
        sha256: media.sha256,
        path: media.managedPath,
        probe: media.probe as unknown,
      });
    }
    return found;
  };
  register(channels.playbackGet, async (request) => {
    assertPlaybackProjectRequest(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project before playing it.");
    const value = await playbackProxies!.view(
      await playbackSources(request.project_id),
    );
    assertPlaybackView(value);
    return value;
  });
  const verifiedSoundPreviews = new Map<
    string,
    { path: string; size: number; mtimeMs: number }
  >();
  resolveSoundPreview = async (projectId, assetId) => {
    if (activeProjectId !== projectId) return null;
    // Hashing a long file for every byte-range request would stall playback:
    // verify once, and again only when the file's size or time changes.
    const key = `${projectId}/${assetId}`;
    const known = verifiedSoundPreviews.get(key);
    let file: { path: string };
    const info = known ? await stat(known.path).catch(() => null) : null;
    if (known && info?.size === known.size && info.mtimeMs === known.mtimeMs)
      file = known;
    else {
      file = await soundAssets.resolve(projectId, assetId);
      const after = await stat(file.path);
      verifiedSoundPreviews.set(key, {
        path: file.path,
        size: after.size,
        mtimeMs: after.mtimeMs,
      });
    }
    const extension = path.extname(file.path).toLowerCase();
    const mime =
      {
        ".mp3": "audio/mpeg",
        ".wav": "audio/wav",
        ".flac": "audio/flac",
        ".ogg": "audio/ogg",
        ".opus": "audio/ogg",
        ".m4a": "audio/mp4",
        ".aac": "audio/aac",
      }[extension] ?? "application/octet-stream";
    return { path: file.path, mime };
  };
  resolvePlaybackSource = async (projectId, sourceId) => {
    if (activeProjectId !== projectId) return null;
    const { project } = await drafts.snapshotWithProject(projectId);
    if (sourceId.startsWith("camera-")) {
      const all =
        project.schema_version === "1.1" ? project.sources : [project.source];
      const owner = all.find(
        (item) => `camera-${item.source_id}`.slice(0, 128) === sourceId,
      );
      if (!owner) return null;
      const link = await cameraLinks.forSource(projectId, owner.source_id);
      if (!link) return null;
      const media = await library.verifiedSource(link.mediaId);
      const format = (media.probe as { format?: { format_name?: unknown } })
        .format?.format_name;
      const name = typeof format === "string" ? format : "";
      return playbackProxies!.resolve(
        {
          sha256: media.sha256,
          path: media.managedPath,
          probe: media.probe as unknown,
        },
        name.includes("mp4")
          ? "video/mp4"
          : name.includes("matroska")
            ? "video/x-matroska"
            : "application/octet-stream",
      );
    }
    const sources =
      project.schema_version === "1.1" ? project.sources : [project.source];
    const probes =
      project.schema_version === "1.1"
        ? project.source_probes
        : [project.source_probe];
    const index = sources.findIndex((source) => source.source_id === sourceId);
    if (index < 0) return null;
    const format = (probes[index] as { format?: { format_name?: unknown } })
      .format?.format_name;
    const name = typeof format === "string" ? format : "";
    const mime = name.includes("mp4")
      ? "video/mp4"
      : name.includes("webm")
        ? "video/webm"
        : name.includes("matroska")
          ? "video/x-matroska"
          : "application/octet-stream";
    // Sources Chromium cannot decode are served through their playback copy.
    const resolved = await playbackProxies!.resolve(
      {
        sha256: sources[index]!.sha256,
        path: sources[index]!.managed_path,
        probe: probes[index] as unknown,
      },
      mime,
    );
    if (!resolved) return null;
    // A recording with separate sound files plays them mixed at the
    // project's computer sound level; anything else plays as it is.
    const level = (await effectiveAudio(projectId)).computerSoundDb ?? 0;
    // Part gains of this recording go into the mixed copy in source time.
    const gains = (
      (await drafts.snapshot(projectId)).draft.timeline.gains ?? []
    )
      .filter((gain) => gain.source_id === sourceId)
      .map((gain) => ({
        startUs: gain.source_start_us,
        endUs: gain.source_end_us,
        gainDb: gain.gain_db,
        rampIn: true,
        rampOut: true,
      }));
    return stemPreviews!.resolve(sourceId, resolved, level, gains);
  };
  const activeExportProject = (projectId: string) => {
    if (activeProjectId !== projectId)
      throw new UserFacingError("Open this project before exporting.");
  };
  register(channels.exportGet, async (request) => {
    assertExportProjectRequest(request);
    activeExportProject(request.project_id);
    const value = exports!.get(request.project_id);
    assertExportView(value);
    return value;
  });
  register(channels.exportStart, async (request) => {
    assertExportStartRequest(request);
    activeExportProject(request.project_id);
    // The draft is checked by itself before every export and says nothing
    // unless something is wrong (ADR 0031).
    if (!exports!.busy(request.project_id))
      try {
        await projectRuntime.verifyDraftIntegrity(request.project_id);
      } catch {
        throw new UserFacingError(exportIssues.integrity);
      }
    try {
      const value = await exports!.start(request.project_id, request);
      assertExportView(value);
      return value;
    } catch (error) {
      if (error instanceof MediaError) throw new UserFacingError(error.message);
      throw error;
    }
  });
  register(channels.exportCancel, async (request) => {
    assertExportProjectRequest(request);
    const value = exports!.cancel(request.project_id);
    assertExportView(value);
    return value;
  });
  register(channels.exportReset, async (request) => {
    assertExportProjectRequest(request);
    const value = exports!.reset(request.project_id);
    assertExportView(value);
    return value;
  });
  register(channels.exportReveal, async (request) => {
    assertExportProjectRequest(request);
    exports!.reveal(request.project_id);
    return null;
  });
  register(channels.exportOpen, async (request) => {
    assertExportProjectRequest(request);
    await exports!.openResult(request.project_id);
    return null;
  });
  // The render queue: explicit enqueue, one export at a time, kept across a
  // restart (an export a quit interrupted comes back as interrupted).
  renderQueue = await RenderQueue.open({
    file: path.join(userData, "render-queue.json"),
    folderLabel,
    reveal: (file) => shell.showItemInFolder(file),
    projectName: async (projectId) =>
      (await drafts.snapshotWithProject(projectId)).project.project.name,
    run: async (work, signal, onProgress) => {
      try {
        await projectRuntime.verifyDraftIntegrity(work.projectId);
      } catch {
        return {
          state: "failed",
          fileName: null,
          message: exportIssues.integrity,
        };
      }
      const view = await exports!.renderInFolder(
        work.projectId,
        work.request,
        work.folder,
        signal,
        (progress) => {
          if (progress.phase && progress.fraction !== null)
            onProgress(progress.phase, progress.fraction);
        },
      );
      if (view.status === "completed")
        return {
          state: "done",
          fileName: view.result!.fileName,
          message: view.message,
        };
      return {
        state: view.message === exportIssues.cancelled ? "cancelled" : "failed",
        fileName: null,
        message: view.message,
      };
    },
  });
  renderQueue.subscribe((view) => {
    if (window && !window.isDestroyed())
      window.webContents.send(channels.renderQueueChanged, {
        ok: true,
        value: view,
      });
  });
  const queueWork = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof MediaError) throw new UserFacingError(error.message);
      throw error;
    }
  };
  register(channels.renderQueueGet, async (request) => {
    assertRenderQueueRequest(request);
    const value = renderQueue!.get();
    assertRenderQueueView(value);
    return value;
  });
  register(channels.renderQueueEnqueue, async (request) => {
    assertRenderQueueEnqueueRequest(request);
    // One folder for the whole batch, chosen through the system dialog; the
    // user adding the exports is the explicit export action.
    if (!window) return renderQueue!.get();
    const first = await queueWork(() =>
      drafts.snapshotWithProject(request.jobs[0]!.project_id),
    ).catch(() => {
      throw new UserFacingError("This project could not be found.");
    });
    const chosen = await dialog.showOpenDialog(window, {
      title: "Export to a folder",
      defaultPath: ensureFolder(first.project.project.name, "Video"),
      properties: ["openDirectory", "createDirectory"],
    });
    if (chosen.canceled || !chosen.filePaths[0]) return renderQueue!.get();
    return queueWork(() =>
      renderQueue!.enqueue(request.jobs, chosen.filePaths[0]!),
    );
  });
  register(channels.renderQueueCancel, async (request) => {
    assertRenderQueueJobRequest(request);
    return renderQueue!.cancel(request.job_id);
  });
  register(channels.renderQueueCancelAll, async (request) => {
    assertRenderQueueRequest(request);
    return renderQueue!.cancelAll();
  });
  register(channels.renderQueueReveal, async (request) => {
    assertRenderQueueJobRequest(request);
    return renderQueue!.reveal(request.job_id);
  });
  register(channels.renderQueueClear, async (request) => {
    assertRenderQueueRequest(request);
    return renderQueue!.clear();
  });
  transcription = new DesktopTranscriptionManager({
    projects,
    library,
    userData,
    workerPath: path.join(app.getAppPath(), "transcription-worker.mjs"),
  });
  let activeProjectId: string | undefined;
  const activeAutoEditProject = async (projectId: string): Promise<void> => {
    if (activeProjectId !== projectId)
      throw new UserFacingError("Open this project before transcribing.");
    const project = await projectRuntime.view(projectId);
    if (activeProjectId !== projectId)
      throw new UserFacingError("The active project changed. Try again.");
    if (project.stage !== "auto_edit")
      throw new UserFacingError("Switch to Magic Edit to transcribe locally.");
  };
  const activeTranscriptProject = async (projectId: string): Promise<void> => {
    if (activeProjectId !== projectId)
      throw new UserFacingError(
        "Open this project before reading its transcript.",
      );
    const project = await projectRuntime.view(projectId);
    if (activeProjectId !== projectId)
      throw new UserFacingError("The active project changed. Try again.");
    if (project.stage !== "auto_edit" && project.stage !== "edit")
      throw new UserFacingError(
        "Switch to Magic Edit or Refine to view the transcript.",
      );
  };
  const readTranscriptForTool = async (projectId: string) => {
    await activeTranscriptProject(projectId);
    const value = await transcription!.get({
      schema_version: "1.0",
      project_id: projectId,
      job_id: null,
    });
    if (activeProjectId !== projectId)
      throw new UserFacingError(
        "The active project changed. Refresh the transcript.",
      );
    return value;
  };
  const publishDraftNotice = (notice: ProjectDraftNotice): void => {
    if (!window || window.isDestroyed()) return;
    window.webContents.send(channels.projectDraftChanged, notice);
  };
  // Rendered pictures for media.get_frames, through the export compositor.
  // One render at a time keeps offscreen graphics and FFmpeg work bounded.
  let frameQueue: Promise<unknown> = Promise.resolve();
  const renderFramesForTool = (
    projectId: string,
    timesUs: number[],
    maxWidth: number,
    layout: "frames" | "sheet" = "frames",
  ) => {
    // The assistant stops waiting after the tool-call limit; a render it
    // gave up on stops too instead of holding up the next request.
    const signal = AbortSignal.timeout(toolCallTimeoutMs);
    const work = frameQueue.then(() =>
      renderDraftFrames({
        ...mediaExecutables,
        drafts,
        projectId,
        timesUs,
        maxWidth,
        signal,
        sheet: layout === "sheet",
        captions: () => draftCaptions(projectId, false),
        renderGraphics: (request) =>
          renderGraphicsTrack(request, `${origin}/stage.html`),
        camera: (project, source) => cameraSourceFor(project, source),
      }),
    );
    frameQueue = work.catch(() => undefined);
    return work;
  };
  const invokeCodexTool = async (
    name: unknown,
    input: unknown,
    access: DynamicToolAccess = "project_editor",
  ) => {
    if (!activeProjectId) throw new CodexVideoEditToolError("inactive_project");
    if (
      access === "native_child_read_only" &&
      !nativeChildReadOnlyToolNames.has(name as CodexVideoEditToolName)
    ) {
      throw new CodexVideoEditToolError("tool_not_available");
    }
    const projectId = activeProjectId;
    // Magic Edit's story pass only reads, cuts and looks; it never decorates
    // and never starts other actions.
    if (
      storyEditor.restricted(projectId, "codex") &&
      !roughCutTools.has(name as string)
    )
      throw new CodexVideoEditToolError("tool_not_available");
    return invokeWithProjectDraftRefresh({
      toolName: name,
      projectId,
      activeProjectId: () => activeProjectId,
      work: () =>
        new CodexVideoEditToolService(
          projectId,
          drafts,
          "codex",
          readTranscriptForTool,
          renderFramesForTool,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          appActionsFor("codex"),
          markersForTool,
        ).invoke(name, input),
      drafts,
      notify: publishDraftNotice,
    });
  };
  mcpBroker = await CodexMcpBroker.open(
    path.join(userData, "mcp-runtime"),
    invokeCodexTool,
  );
  const mcpRuntime = mcpBroker.runtime(process.execPath, await editingScript);
  // The creator profile and the plan as text. Codex fixes its instructions
  // when a conversation opens, so only a newly opened thread gets them.
  const planTextFor = (projectId: string) =>
    planAssistant.view(projectId).then(({ plan, takes }) =>
      renderProjectPlan(
        plan,
        takes.map((take) => ({
          id: take.source_id,
          name: take.name,
          duration_us: take.duration_us,
        })),
      ),
    );
  codex = new DesktopCodex(
    process.resourcesPath,
    userData,
    (url) => shell.openExternal(url),
    {
      mcpRuntime,
      dynamicToolInvoker: invokeCodexTool,
      creatorProfileText: async () => {
        const profile = await creatorProfiles.readIfAny();
        return profile ? renderCreatorProfile(profile) : null;
      },
      planText: planTextFor,
    },
  );
  // Claude reaches the same guarded tool service through its own broker, so
  // every Claude transaction is attributed to the Claude origin.
  // Magic Edit's story pass runs with the connection the user chose (Claude
  // gives the best results; Codex and the API providers use the same guarded
  // cutting tools). Each transaction is attributed to that connection.
  const apiStory: { current?: ApiStory } = {};
  const storyEditor = new StoryPassEditor({
    claude: () => claude,
    codex: () => codex,
    api: () => apiStory.current,
  });
  const magicWand = new DesktopMagicWand(
    transcription!,
    async (projectId, name, input) => {
      if (activeProjectId !== projectId)
        throw new CodexVideoEditToolError("inactive_project");
      return invokeWithProjectDraftRefresh({
        toolName: name,
        projectId,
        activeProjectId: () => activeProjectId,
        work: () =>
          new CodexVideoEditToolService(
            projectId,
            drafts,
            "magic_wand",
            readTranscriptForTool,
          ).invoke(name, input),
        drafts,
        notify: publishDraftNotice,
      });
    },
    storyEditor,
    {
      tightener: {
        async energy(projectId, sourceId) {
          const { project } = await drafts.snapshotWithProject(projectId);
          const sources =
            project.schema_version === "1.1"
              ? project.sources
              : [project.source];
          const source = sources.find((item) => item.source_id === sourceId);
          if (!source) return null;
          return decodeEnergyTrack({
            ffmpeg: mediaExecutables.ffmpeg,
            path: source.managed_path,
          });
        },
        async applyRanges(projectId, draft, ranges) {
          if (activeProjectId !== projectId)
            throw new CodexVideoEditToolError("inactive_project");
          await invokeWithProjectDraftRefresh({
            toolName: "cut.delete_ranges",
            projectId,
            activeProjectId: () => activeProjectId,
            drafts,
            notify: publishDraftNotice,
            work: () =>
              drafts.applyMagicWand({
                schema_version: "1.0",
                request_id: randomUUID(),
                project_id: projectId,
                draft_id: draft.draft_id,
                base_revision_id: draft.base_revision_id,
                expected_sequence: draft.draft_sequence,
                expected_timeline_sha256: draft.timeline_sha256,
                pass_group: {
                  pass_group_id: randomUUID(),
                  kind: "spoken_cut",
                },
                reason: "Tighten pauses and fillers.",
                operations: ranges.map((range) => ({
                  type: "ripple_delete" as const,
                  start_us: range.start_us,
                  end_us: range.end_us,
                })),
              }),
          });
        },
      },
    },
  );
  magicWandBusy = (projectId) => magicWand.busy(projectId);
  // What the assistant may do in the app from a chat: the same code the
  // buttons run. Export and cleanup are not offered to any assistant.
  const deferredActions = new DeferredActions();
  const stepOf = async (projectId: string) =>
    (await projectRuntime.view(projectId)).stage;
  const navigateForChat = async (
    projectId: string,
    stage: ProjectStage,
  ): Promise<void> => {
    if (activeProjectId !== projectId)
      throw new UserFacingError("Open this project first.");
    if (stage !== "auto_edit" && transcription!.isRunning(projectId))
      throw new UserFacingError(
        "Stop local transcription before leaving Magic Edit.",
      );
    if (stage !== "auto_edit" && stage !== "edit" && magicWand.busy(projectId))
      throw new UserFacingError(
        "Magic Edit is running. Stop it before leaving Magic Edit.",
      );
    if ((await stepOf(projectId)) === stage) return;
    await projects.navigate(projectId, stage);
    const view = await projectRuntime.view(projectId);
    if (window && !window.isDestroyed())
      window.webContents.send(channels.projectStageChanged, {
        ok: true,
        value: view,
      });
  };
  const appActionsFor = (provider: MagicWandProvider) =>
    createAppActions({
      provider,
      magic: magicWand,
      deferred: deferredActions,
      // The conversation cannot take a second turn until its reply is over.
      chatIdle: async (projectId) => {
        try {
          const status =
            provider === "claude"
              ? claude?.getThread(projectId).status
              : provider === "codex"
                ? codex?.getThread(projectId).status
                : (await apiStory.current?.threads.get(projectId, provider))
                    ?.status;
          return !(
            status === "running" ||
            status === "starting" ||
            status === "interrupting"
          );
        } catch {
          return true;
        }
      },
      currentStep: stepOf,
      navigate: navigateForChat,
      // "Edit my video" has no preset in its run: the creator profile's.
      defaultPreset: async () =>
        resolveRoughCutPreset(null, await creatorProfiles.readIfAny()),
      ...(provider === "claude"
        ? {
            startFullEdit: async (
              projectId: string,
              level: "tidy" | "polished" | "bold",
            ) => {
              if (!claude)
                throw new UserFacingError("Claude is not available.");
              await claude.startFullEdit(projectId, {
                goal: "",
                audience: "",
                style: "",
                level,
              });
            },
            stopFullEdit: async (projectId: string) => {
              if (claude?.runKind(projectId) !== "full_edit") return false;
              await claude.interruptThread(projectId);
              return true;
            },
          }
        : {}),
    });
  register(channels.magicGet, async (request) => {
    assertMagicWandProjectRequest(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project before using Magic Edit.");
    const value = magicWand.get(request.project_id);
    assertMagicWandView(value);
    return value;
  });
  register(channels.magicStart, async (request) => {
    assertMagicWandStartRequest(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project before using Magic Edit.");
    const value = magicWand.start(
      request.project_id,
      request.preset,
      request.provider,
    );
    assertMagicWandView(value);
    return value;
  });
  register(channels.magicStop, async (request) => {
    assertMagicWandProjectRequest(request);
    const value = magicWand.stop(request.project_id);
    assertMagicWandView(value);
    return value;
  });
  // A HyperFrames composition from Claude's workspace, sealed and stored by
  // hash so the stage can play it (ADR 0021).
  const importCompositionForClaude = async (
    projectId: string,
    relativePath: string,
  ) => {
    if (!claude) throw new Error("Claude is unavailable");
    const imported = await importComposition(
      claude.workspaceFor(projectId),
      relativePath,
      {
        // Pinned package files (fonts, stylesheets), cached with the libraries.
        fetchPackage: (url) => {
          const pinned = packageFile(url);
          if (!pinned) throw new Error("Not a pinned package file");
          return cachedPackageFile(
            path.join(app.getPath("userData"), "library-cache"),
            pinned,
            fetchPinnedFile,
          );
        },
      },
    );
    await storeComposition(compositionsRoot(), imported.sha256, imported.html);
    return { sha256: imported.sha256 };
  };
  // composition.check: the sealed composition in the stage at the video's
  // size, audited and pictured; it shares the picture queue.
  const checkCompositionForClaude = async (
    projectId: string,
    relativePath: string,
    timesUs: number[] | null,
    cellWidth: number,
  ) => {
    const { sha256 } = await importCompositionForClaude(
      projectId,
      relativePath,
    );
    const signal = AbortSignal.timeout(toolCallTimeoutMs);
    const work = frameQueue.then(async () => {
      if (signal.aborted) throw new Error("Cancelled.");
      const snapshot = await drafts.snapshot(projectId);
      const frameUs = Math.ceil(
        (snapshot.draft.timeline.frame_rate.denominator * 1_000_000) /
          snapshot.draft.timeline.frame_rate.numerator,
      );
      const { plan } = await planDraft(
        drafts,
        mediaExecutables.ffprobe,
        projectId,
        {
          startUs: 0,
          endUs: Math.min(snapshot.draft.timeline.duration_us, frameUs),
        },
      );
      return checkComposition({
        stageUrl: `${origin}/stage.html`,
        sha256,
        width: plan.format.video.width,
        height: plan.format.video.height,
        timesUs,
        cellWidth,
        ffmpeg: mediaExecutables.ffmpeg,
        signal,
      });
    });
    frameQueue = work.catch(() => undefined);
    return work;
  };
  // Where things happen on screen, per recording (by hash): the evidence for
  // zooms. A recording is analysed once per app run.
  const cameraSourceFor = async (
    projectId: string,
    sourceId: string,
  ): Promise<CameraSource | null> => {
    const link = await cameraLinks.forSource(projectId, sourceId);
    if (!link) return null;
    const media = await library.verifiedSource(link.mediaId);
    const streams = media.probe.streams as Record<string, unknown>[];
    const video = streams.find((stream) => stream.codec_type === "video");
    if (!video) return null;
    return {
      path: media.managedPath,
      width: Number(video.width),
      height: Number(video.height),
      offsetUs: link.offsetUs,
    };
  };
  const layoutPlanner: LayoutPlanner = {
    async plan(projectId) {
      const service = new CodexVideoEditToolService(
        projectId,
        drafts,
        "claude",
      );
      const summary = (await service.invoke("timeline.get_summary", {
        schema_version: "1.0",
        project_id: projectId,
      })) as {
        duration_us: number;
        clips: {
          source_id: string;
          source_start_us: number;
          source_end_us: number;
          timeline_start_us: number;
          timeline_end_us: number;
          speed?: number;
        }[];
      };
      const events = await zoomTargeter.targets(
        projectId,
        0,
        Number.MAX_SAFE_INTEGER,
        400,
      );
      // The speech, in edit time: where each sentence starts and the span.
      const view = await transcription!
        .get({ schema_version: "1.0", project_id: projectId, job_id: null })
        .catch(() => null);
      const sentenceStarts: number[] = [];
      let first = Infinity;
      let last = -Infinity;
      for (const result of view?.results ?? [])
        for (const segment of result.transcript.segments) {
          for (const clip of summary.clips) {
            if (clip.source_id !== result.source_id) continue;
            const at = (us: number) =>
              us >= clip.source_start_us && us < clip.source_end_us
                ? timelineAt(clip, us)
                : null;
            const start = at(segment.start_us);
            if (start !== null) sentenceStarts.push(start);
            const spokenStart = at(segment.start_us);
            const spokenEnd = at(
              Math.max(segment.start_us, segment.end_us - 1),
            );
            if (spokenStart !== null) first = Math.min(first, spokenStart);
            if (spokenEnd !== null) last = Math.max(last, spokenEnd);
          }
        }
      sentenceStarts.sort((a, b) => a - b);
      const sources = (await drafts.snapshotWithProject(projectId)).project;
      const screen =
        sources.schema_version === "1.1" ? sources.sources[0]! : sources.source;
      // The camera of each recording of the edit; the plan is shaped around
      // the first one's picture and kept only where a camera exists.
      const withCamera = new Set<string>();
      let camera: CameraSource | null = null;
      for (const clip of summary.clips) {
        if (withCamera.has(clip.source_id)) continue;
        const found = await cameraSourceFor(projectId, clip.source_id);
        if (!found) continue;
        withCamera.add(clip.source_id);
        camera ??= found;
      }
      const planned = planLayouts({
        durationUs: summary.duration_us,
        activity: events.map((item) => ({
          startUs: item.start_us,
          endUs: item.end_us,
          x: item.x,
          y: item.y,
          width: item.width,
          height: item.height,
          score: item.score,
        })),
        sentenceStarts,
        speech:
          Number.isFinite(first) && last > first
            ? { startUs: first, endUs: last }
            : null,
        geometry: {
          canvasAspect:
            Number((screen as { width?: number }).width ?? 16) /
            Number((screen as { height?: number }).height ?? 9),
          cameraAspect: camera ? camera.width / camera.height : 16 / 9,
        },
      });
      return {
        changes: plannedWithCameras(
          planned.map((item) => ({ ...item, at_us: item.atUs })),
          summary.clips,
          withCamera,
        ).map((item) => ({
          at_us: item.atUs,
          kind: item.kind,
          ...(item.corner ? { corner: item.corner } : {}),
          ...(item.size ? { size: item.size } : {}),
          ...(item.shape ? { shape: item.shape } : {}),
          reason: item.reason,
        })),
        activity_places: events.length,
      };
    },
  };
  const cameraCatalog: CameraCatalog = {
    has: async (projectId, sourceId) =>
      (await cameraLinks.forSource(projectId, sourceId)) !== null,
  };
  const activityBySource = new Map<string, Promise<ActivityTarget[]>>();
  const zoomTargeter: ZoomTargeter = {
    async targets(projectId, startUs, endUs, limit = 40) {
      const { project } = await drafts.snapshotWithProject(projectId);
      const sources =
        project.schema_version === "1.1" ? project.sources : [project.source];
      const summary = (await new CodexVideoEditToolService(
        projectId,
        drafts,
        "claude",
      ).invoke("timeline.get_summary", {
        schema_version: "1.0",
        project_id: projectId,
      })) as {
        clips: {
          source_id: string;
          source_start_us: number;
          source_end_us: number;
          timeline_start_us: number;
          timeline_end_us: number;
          speed?: number;
        }[];
      };
      const found: Awaited<ReturnType<ZoomTargeter["targets"]>> = [];
      for (const source of sources) {
        const clips = summary.clips.filter(
          (clip) => clip.source_id === source.source_id,
        );
        if (clips.length === 0) continue;
        let analysis = activityBySource.get(source.sha256);
        if (!analysis) {
          analysis = analyzeScreenActivity({
            ffmpeg: mediaExecutables.ffmpeg,
            path: source.managed_path,
          });
          activityBySource.set(source.sha256, analysis);
          analysis.catch(() => activityBySource.delete(source.sha256));
        }
        for (const target of await analysis) {
          const zoom = zoomForTarget(target);
          for (const clip of clips) {
            const from = Math.max(target.startUs, clip.source_start_us);
            const to = Math.min(target.endUs, clip.source_end_us);
            if (to <= from) continue;
            const start = timelineAt(clip, from);
            const end = Math.min(clip.timeline_end_us, timelineAt(clip, to));
            if (end <= startUs || start >= endUs) continue;
            found.push({
              start_us: start,
              end_us: end,
              x: Math.round(target.x * 1000) / 1000,
              y: Math.round(target.y * 1000) / 1000,
              width: Math.round(target.width * 1000) / 1000,
              height: Math.round(target.height * 1000) / 1000,
              center_x: zoom.centerX,
              center_y: zoom.centerY,
              suggested_scale: zoom.scale,
              score: target.score,
            });
          }
        }
      }
      return found
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .sort((a, b) => a.start_us - b.start_us);
    },
  };
  // The project workspace Claude works in (ADR 0021): the committed edit as
  // files. Writes for one project run one at a time, newest last.
  const workspaceWrites = new Map<string, Promise<void>>();
  const writeWorkspace = async (projectId: string, directory: string) => {
    const service = new CodexVideoEditToolService(projectId, drafts, "claude");
    const request = { schema_version: "1.0" as const, project_id: projectId };
    const timeline = (await service.invoke(
      "timeline.get_summary",
      request,
    )) as WorkspaceTimeline;
    const project = (await service.invoke("project.get_summary", request)) as {
      sources: Array<{ source_id: string }>;
    };
    // The frame compositions play in: the exported video's size and rate.
    let frame: { width: number; height: number; frame_rate: string } | null =
      null;
    try {
      const rate = (await drafts.snapshot(projectId)).draft.timeline.frame_rate;
      const { plan } = await planDraft(
        drafts,
        mediaExecutables.ffprobe,
        projectId,
        {
          startUs: 0,
          endUs: Math.min(
            timeline.duration_us,
            Math.ceil((rate.denominator * 1_000_000) / rate.numerator),
          ),
        },
      );
      const video = plan.format.video;
      frame = {
        width: video.width,
        height: video.height,
        frame_rate: `${video.frameRate.numerator}/${video.frameRate.denominator}`,
      };
    } catch {
      // Left out when the sources cannot be probed.
    }
    let transcripts: LocalTranscript[] = [];
    try {
      const view = await transcription!.get({ ...request, job_id: null });
      if (view.job.status === "completed")
        transcripts = view.results.map((result) => result.transcript);
    } catch {
      // No transcript yet: edit.md says so.
    }
    await writeClaudeWorkspace(directory, {
      timeline,
      project: frame ? { ...project, frame } : project,
      transcripts,
      sourceNames: new Map(
        project.sources.map((source, index) => [
          source.source_id,
          `recording ${index + 1}`,
        ]),
      ),
      guides: claudeGuides,
      // Null removes the file: no profile, or one equal to the defaults.
      creatorProfile: await creatorProfiles
        .readIfAny()
        .then((profile) => (profile ? renderCreatorProfile(profile) : null)),
      // Null removes the file: no plan yet, an empty one or an unreadable one.
      plan: await planAssistant.view(projectId).then(
        ({ plan, takes }) =>
          renderProjectPlan(
            plan,
            takes.map((take) => ({
              id: take.source_id,
              name: take.name,
              duration_us: take.duration_us,
            })),
          ),
        () => null,
      ),
    });
  };
  const refreshClaudeWorkspace = (
    projectId: string,
    directory: string,
    required = false,
  ): Promise<void> => {
    const next = (workspaceWrites.get(projectId) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => writeWorkspace(projectId, directory));
    workspaceWrites.set(projectId, next);
    return required ? next : next.catch(() => undefined);
  };
  const invokeClaudeTool = async (name: unknown, input: unknown) => {
    if (!activeProjectId) throw new CodexVideoEditToolError("inactive_project");
    const projectId = activeProjectId;
    // Captured before the call so an edit that lands after Stop still
    // belongs to its full edit.
    const run = claude?.fullEditRun(projectId) ?? null;
    // A rough cut only reads, cuts and looks; it never decorates.
    if (
      claude?.runKind(projectId) === "rough_cut" &&
      !roughCutTools.has(name as string)
    )
      throw new CodexVideoEditToolError("tool_not_available");
    // A full edit runs on its own; it does not start other edits.
    if (run && typeof name === "string" && appActionToolNames.has(name))
      throw new CodexVideoEditToolError("tool_not_available");
    // A full edit runs on the timeline alone; the plan is not its business.
    if (run && typeof name === "string" && planToolNames.has(name))
      throw new CodexVideoEditToolError("tool_not_available");
    // A Plan run reads, looks and works on the plan; it never edits.
    if (
      claude?.runKind(projectId) === "plan" &&
      !planRunTools.has(name as string)
    )
      throw new CodexVideoEditToolError("tool_not_available");
    // The publishing run only reads, looks and proposes; it never edits.
    if (
      claude?.runKind(projectId) === "publish" &&
      !publishRunTools.has(name as string)
    )
      throw new CodexVideoEditToolError("tool_not_available");
    // Choosing clips only reads, looks and proposes; it never edits.
    if (
      claude?.runKind(projectId) === "shorts_pick" &&
      !shortsPickTools.has(name as string)
    )
      throw new CodexVideoEditToolError("tool_not_available");
    const target =
      input && typeof input === "object"
        ? (input as { target_transaction_id?: unknown }).target_transaction_id
        : undefined;
    // During a full edit Claude may only undo its own edits, so Undo all can
    // always restore what was there before the run.
    if (
      run &&
      name === "timeline.undo" &&
      !claude!.fullEditIncludes(projectId, target)
    )
      throw new CodexVideoEditToolError("edit_conflict");
    const value = await invokeWithProjectDraftRefresh({
      toolName: name,
      projectId,
      activeProjectId: () => activeProjectId,
      work: () =>
        new CodexVideoEditToolService(
          projectId,
          drafts,
          "claude",
          readTranscriptForTool,
          renderFramesForTool,
          importCompositionForClaude,
          checkCompositionForClaude,
          soundAssets,
          {
            propose: (id, proposals) => shortClips!.propose(id, proposals),
          },
          zoomTargeter,
          cameraCatalog,
          layoutPlanner,
          appActionsFor("claude"),
          markersForTool,
          planAssistant,
          { propose: (id, proposal) => publisher.propose(id, proposal) },
        ).invoke(name, input),
      drafts,
      notify: publishDraftNotice,
    });
    // A full edit's Undo all needs every edit its tools applied.
    if (
      run &&
      value &&
      typeof value === "object" &&
      (value as { status?: unknown }).status === "committed"
    ) {
      if (name === "timeline.undo") claude?.recordUndo(projectId, target, run);
      else
        claude?.recordCommit(
          projectId,
          (value as { transaction_id?: unknown }).transaction_id,
          run,
        );
    }
    // Claude reads the edit from its workspace; keep it current.
    if (
      claude &&
      value &&
      typeof value === "object" &&
      (value as { status?: unknown }).status === "committed"
    )
      void refreshClaudeWorkspace(projectId, claude.workspaceFor(projectId));
    return value;
  };
  claudeBroker = await CodexMcpBroker.open(
    path.join(userData, "claude-mcp-runtime"),
    invokeClaudeTool,
  );
  const claudeMcpRuntime = claudeBroker.runtime(
    process.execPath,
    await editingScript,
  );
  claude = new DesktopClaude(userData, {
    platform: process.platform,
    env: process.env,
    prepareWorkspace: (projectId, directory) => {
      // A new turn has read nothing of the plan yet.
      planAssistant.beginTurn(projectId);
      return refreshClaudeWorkspace(projectId, directory, true);
    },
    assetPolicy: async () =>
      effectiveAssetPolicy(
        await new PreferencesStore(
          path.join(app.getPath("userData"), "preferences"),
        ).read(),
      ),
    // The user's own Claude Code skills, mirrored into the app's profile.
    userSkills: async () =>
      (
        await mirrorUserSkills(
          userSkillsDirectory(process.env, app.getPath("home")),
          path.join(userData, "claude", "skills-plugin"),
        )
      )?.directory ?? null,
    openExternal: (url) => shell.openExternal(url),
    mcpRuntime: () => claudeMcpRuntime,
    history: {
      newest: async (projectId) =>
        (await drafts.snapshot(projectId)).undo_transaction_id,
      undo: async (projectId, transactionId) => {
        const { draft } = await drafts.snapshot(projectId);
        await invokeWithProjectDraftRefresh({
          toolName: "timeline.undo",
          projectId,
          activeProjectId: () => activeProjectId,
          drafts,
          notify: publishDraftNotice,
          work: () =>
            drafts.undoManual({
              schema_version: "1.0",
              request_id: randomUUID(),
              project_id: projectId,
              draft_id: draft.draft_id,
              base_revision_id: draft.base_revision_id,
              expected_sequence: draft.draft_sequence,
              expected_timeline_sha256: draft.timeline_sha256,
              target_transaction_id: transactionId,
              reason: "Undo the full AI edit.",
            }),
        });
      },
    },
  });
  const apiClient = new ApiProviderClient();
  const apiProviders = new DesktopApiProviders(
    new ProviderKeyStore(path.join(userData, "api-provider-keys"), safeStorage),
    apiClient,
  );
  const apiThreads = new ApiProviderThreads(
    userData,
    apiProviders,
    apiClient,
    async (projectId, name, input, provider) => {
      if (activeProjectId !== projectId)
        throw new CodexVideoEditToolError("inactive_project");
      // Magic Edit's story pass only reads and cuts.
      if (storyEditor.restricted(projectId, "api") && !roughCutTools.has(name))
        throw new CodexVideoEditToolError("tool_not_available");
      return invokeWithProjectDraftRefresh({
        toolName: name,
        projectId,
        activeProjectId: () => activeProjectId,
        work: () =>
          new CodexVideoEditToolService(
            projectId,
            drafts,
            "api_provider",
            readTranscriptForTool,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            appActionsFor(provider),
            markersForTool,
          ).invoke(name, input),
        drafts,
        notify: publishDraftNotice,
      });
    },
    // The creator profile's text, only when it differs from the defaults.
    async () => {
      const profile = await creatorProfiles.readIfAny();
      return profile ? renderCreatorProfile(profile) : null;
    },
    // The project's plan as text, read-only for the API providers.
    planTextFor,
  );
  apiStory.current = { providers: apiProviders, threads: apiThreads };
  register(channels.apiProvidersGet, async (request) => {
    assertEmptyRequest(request);
    const value = await apiProviders.get();
    assertApiProvidersView(value);
    return value;
  });
  register(channels.apiProvidersConnect, async (request) => {
    assertApiProviderConnectRequest(request);
    const value = await apiProviders.connect(request);
    assertApiProvidersView(value);
    return value;
  });
  register(channels.apiProvidersRemove, async (request) => {
    assertApiProviderRequest(request);
    if (activeProjectId) {
      const turn = await apiThreads.get(activeProjectId, request.provider);
      if (turn.status === "running")
        await apiThreads.interrupt(activeProjectId, request.provider);
    }
    const value = await apiProviders.remove(request);
    assertApiProvidersView(value);
    return value;
  });
  register(channels.apiProvidersSelectModel, async (request) => {
    assertApiProviderModelRequest(request);
    const value = await apiProviders.selectModel(request);
    assertApiProvidersView(value);
    return value;
  });
  for (const [channel, operation] of [
    [channels.codexGet, () => codex!.get()],
    [channels.codexReconnect, () => codex!.reconnect()],
    [channels.codexLogin, () => codex!.login()],
    [channels.codexCancelLogin, () => codex!.cancelLogin()],
    [channels.codexLogout, () => codex!.logout()],
  ] as const)
    register(channel, async (request) => {
      assertEmptyRequest(request);
      const value = await operation();
      assertCodexView(value);
      return value;
    });
  register(channels.codexDeviceLogin, async (request) => {
    assertEmptyRequest(request);
    const value = await codex!.loginDevice();
    assertDeviceLoginDetails(value);
    return value;
  });
  register(channels.codexDeviceVerification, async (request) => {
    assertEmptyRequest(request);
    if (!codex!.deviceLoginPending())
      throw new UserFacingError("Start device sign-in first.");
    await shell.openExternal(CODEX_DEVICE_VERIFICATION_URL);
    return null;
  });
  register(channels.codexSelect, async (request) => {
    const value = await codex!.select(request);
    assertCodexView(value);
    return value;
  });
  const claudeView = async (work: () => Promise<unknown>) => {
    const value = await work();
    assertClaudeView(value);
    return value;
  };
  register(channels.claudeGet, async (request) => {
    assertEmptyRequest(request);
    return claudeView(() => claude!.get());
  });
  register(channels.claudeCheck, async (request) => {
    assertEmptyRequest(request);
    return claudeView(() => claude!.check());
  });
  register(channels.claudeSignIn, async (request) => {
    assertEmptyRequest(request);
    return claudeView(() => claude!.signIn());
  });
  register(channels.claudeCancelSignIn, async (request) => {
    assertEmptyRequest(request);
    return claudeView(() => claude!.cancelSignIn());
  });
  register(channels.claudeSignOut, async (request) => {
    assertEmptyRequest(request);
    return claudeView(() => claude!.signOut());
  });
  register(channels.claudeSelect, async (request) =>
    claudeView(() => claude!.select(request as never)),
  );
  register(channels.claudeSelectRoughCut, async (request) =>
    claudeView(() => claude!.selectRoughCut(request as never)),
  );
  register(channels.claudeInstallGuide, async (request) => {
    assertEmptyRequest(request);
    await claude!.openInstallGuide();
    return null;
  });
  register(channels.projectList, async (request) => {
    assertEmptyRequest(request);
    // One project that cannot be read (a missing source, a file from a newer
    // version) must not hide the others: Home would look empty and the work
    // would seem lost, although it is all still on disk.
    const views = await Promise.all(
      (await projects.list()).map((snapshot) =>
        projectRuntime.view(snapshot.project.project_id).then(
          (view) => view,
          (error: unknown) => {
            console.error(
              "A project could not be listed",
              snapshot.project.project_id,
              error instanceof Error ? error.message : "unknown error",
            );
            return null;
          },
        ),
      ),
    );
    const value = views.filter(
      (view): view is NonNullable<typeof view> => view !== null,
    );
    assertProjectList(value);
    return value;
  });
  // A project with running work cannot lose focus: its turn's tools would
  // otherwise resolve against another project's draft.
  const assertProjectIdle = async (projectId: string): Promise<void> => {
    if (magicWandBusy(projectId))
      throw new UserFacingError("Stop Magic Edit before leaving this project.");
    if (shortClips?.busy(projectId))
      throw new UserFacingError(
        "Wait for the clip to finish exporting or cancel it before leaving this project.",
      );
    if (exports!.busy(projectId))
      throw new UserFacingError(
        "Wait for the export to finish or cancel it before leaving this project.",
      );
    if (transcription!.isRunning(projectId))
      throw new UserFacingError(
        "Stop local transcription before closing this project.",
      );
    if (
      ["opening", "starting", "running", "interrupting"].includes(
        codex!.getThread(projectId).status,
      )
    )
      throw new UserFacingError(
        "Stop the running Codex turn before leaving this project.",
      );
    if (claude!.busy(projectId))
      throw new UserFacingError(
        "Stop the running Claude turn before leaving this project.",
      );
    for (const provider of apiProviderIds) {
      const turn = await apiThreads.get(projectId, provider);
      if (turn.status === "running" || turn.status === "interrupting")
        throw new UserFacingError(
          "Stop the running provider turn before leaving this project.",
        );
    }
  };
  const assertCanLeaveActive = async (nextId?: string): Promise<void> => {
    if (activeProjectId !== undefined && activeProjectId !== nextId)
      await assertProjectIdle(activeProjectId);
  };
  register(channels.projectCreate, async (request) => {
    assertProjectRequest(request);
    await assertCanLeaveActive();
    const created = await projects.createFromMedia(request.id);
    // A recording made with a camera brings its camera along.
    const camera = await cameraLinks.takePending(request.id);
    if (camera)
      await cameraLinks.set(created.project.project_id, {
        sourceId: request.id,
        mediaId: camera,
        offsetUs: 0,
      });
    const value = await projectRuntime.view(created.project.project_id);
    activeProjectId = value.id;
    return value;
  });
  register(channels.projectCreateTwo, async (request) => {
    assertTwoSourceProjectRequest(request);
    await assertCanLeaveActive();
    const created = await projects
      .createFromTwoMedia(request.firstId, request.secondId)
      .catch((error: unknown) => {
        // Two videos join only when their format matches; say which part
        // differs instead of a generic failure (converting is not built).
        const cause = error instanceof Error ? error.message : "";
        if (cause.startsWith("Mixed "))
          throw new UserFacingError(
            cause.includes("frame rates")
              ? "These two videos have different frame rates, so they cannot be joined in one project yet. Edit each in its own project."
              : cause.includes("dimensions")
                ? "These two videos have different picture sizes, so they cannot be joined in one project yet. Edit each in its own project."
                : cause.includes("audio")
                  ? "These two videos have different sound formats, so they cannot be joined in one project yet. Edit each in its own project."
                  : "These two videos have different picture formats, so they cannot be joined in one project yet. Edit each in its own project.",
          );
        throw error;
      });
    // Each recording made with a camera brings its own camera along.
    for (const recordingId of [request.firstId, request.secondId]) {
      const camera = await cameraLinks.takePending(recordingId);
      if (camera)
        await cameraLinks.set(created.project.project_id, {
          sourceId: recordingId,
          mediaId: camera,
          offsetUs: 0,
        });
    }
    const value = await projectRuntime.view(created.project.project_id);
    activeProjectId = value.id;
    return value;
  });
  register(channels.projectOpen, async (request) => {
    assertProjectRequest(request);
    await assertCanLeaveActive(request.id);
    await projects.open(request.id);
    const value = await projectRuntime.view(request.id);
    activeProjectId = value.id;
    return value;
  });
  register(channels.projectClose, async (request) => {
    assertProjectRequest(request);
    if (activeProjectId === request.id) {
      await assertProjectIdle(request.id);
      await codex!.closeThread(request.id);
      await claude!.closeThread(request.id);
      await Promise.all(
        apiProviderIds.map((provider) =>
          apiThreads.close(request.id, provider),
        ),
      );
      await transcription!.closeProject(request.id);
      activeProjectId = undefined;
    }
    return null;
  });
  register(channels.projectRename, async (request) => {
    assertProjectRename(request);
    await projects.rename(request.id, request.name);
    return projectRuntime.view(request.id);
  });
  // Deleting is an explicit Home action on a closed project. Its sources
  // stay in Media; conversations and per-project choices go with it.
  register(channels.projectDelete, async (request) => {
    assertProjectRequest(request);
    if (activeProjectId === request.id)
      throw new UserFacingError("Close the project before deleting it.");
    await projects.open(request.id);
    await removeProjectSideFiles(userData, request.id);
    await projects.remove(request.id);
    return null;
  });
  // Projects whose video file was moved, renamed or changed stay on Home so
  // the person can find the file again (relink). Edits and Undo history are
  // not touched: they name the video by its recorded hash.
  const sourceIssues = async () =>
    (await projects.unavailable()).map((project) => ({
      id: project.projectId,
      name: project.name,
      sources: project.sources.map((source) => ({
        id: source.sourceId,
        name: source.name,
        state: source.state,
        sizeBytes: source.sizeBytes,
      })),
    }));
  register(channels.projectSourceIssues, async (request) => {
    assertEmptyRequest(request);
    const value = await sourceIssues();
    assertProjectSourceIssues(value);
    return value;
  });
  register(channels.projectRelink, async (request) => {
    assertProjectRelinkRequest(request);
    if (relinking || !window)
      throw new UserFacingError("Finding a video is already in progress.");
    const controller = new AbortController();
    relinking = controller;
    try {
      const missing = (await sourceIssues())
        .find((project) => project.id === request.id)
        ?.sources.find((source) => source.id === request.sourceId);
      if (!missing) throw new UserFacingError("This video is already found.");
      // The place it came from, or the same folder under another name, is
      // tried first; a file counts only when its content matches.
      let candidate: string | null;
      if (request.search === "folder") {
        // The person names a folder in main's own dialog; only a file whose
        // content hash matches is ever used.
        const chosen = await dialog.showOpenDialog(window, {
          title: `Search a folder for ${missing.name}`,
          properties: ["openDirectory"],
        });
        if (
          chosen.canceled ||
          !chosen.filePaths[0] ||
          controller.signal.aborted
        )
          return "cancelled";
        candidate = await library.searchFolderForSource(
          request.sourceId,
          chosen.filePaths[0],
          { signal: controller.signal },
        );
        if (!candidate) return "not_found";
      } else
        candidate = await library.findRelinkCandidate(
          request.sourceId,
          controller.signal,
        );
      if (!candidate) {
        const selected = await dialog.showOpenDialog(window, {
          title: `Find ${missing.name}`,
          properties: ["openFile"],
          filters: [
            { name: "Video", extensions: ["mkv", "mp4", "mov", "webm", "avi"] },
          ],
        });
        if (
          selected.canceled ||
          !selected.filePaths[0] ||
          controller.signal.aborted
        )
          return "cancelled";
        candidate = selected.filePaths[0];
      }
      try {
        await library.relinkSource(
          request.sourceId,
          candidate,
          controller.signal,
        );
      } catch (error) {
        if (error instanceof MediaError && error.code === "FIDELITY_MISMATCH")
          throw new UserFacingError(
            "That file is not the video this project was made from. Choose the original file.",
          );
        if (error instanceof MediaError && error.code === "INVALID_INPUT")
          throw new UserFacingError(error.message);
        throw error;
      }
      return "relinked";
    } finally {
      relinking = undefined;
    }
  });
  register(channels.projectNavigate, async (request) => {
    assertProjectNavigation(request);
    if (activeProjectId !== request.id) throw new Error("Inactive project");
    if (request.stage !== "auto_edit" && transcription!.isRunning(request.id))
      throw new UserFacingError(
        "Stop local transcription before leaving Magic Edit.",
      );
    await projects.navigate(request.id, request.stage);
    return projectRuntime.view(request.id);
  });
  register(channels.transcriptionGet, async (request) => {
    assertTranscriptionJobRequest(request);
    await activeTranscriptProject(request.project_id);
    return transcription!.get(request);
  });
  register(channels.transcriptionStart, async (request) => {
    assertTranscriptionProjectRequest(request);
    await activeAutoEditProject(request.project_id);
    return transcription!.start(request);
  });
  register(channels.transcriptionStop, async (request) => {
    assertTranscriptionStopRequest(request);
    await activeAutoEditProject(request.project_id);
    return transcription!.stop(request);
  });
  register(channels.projectIntegrityCheck, async (request) => {
    assertProjectRequest(request);
    if (activeProjectId !== request.id)
      throw new UserFacingError("Open this project to check its edit.");
    try {
      const value = await projectRuntime.verifyDraftIntegrity(request.id);
      if (activeProjectId !== request.id)
        throw new UserFacingError(
          "The active project changed. Run the check again.",
        );
      return value;
    } catch (error) {
      if (error instanceof UserFacingError) throw error;
      throw new UserFacingError(
        "Draft integrity could not be checked. Reopen the project and try again.",
      );
    }
  });
  // "What Magic Edit did" in Refine: rows from the draft's own records, and
  // an undo of a whole kind as ordinary history (ADR 0031).
  const editSummary = new EditSummary(drafts);
  const activeSummaryProject = (projectId: string) => {
    if (activeProjectId !== projectId)
      throw new UserFacingError("Open this project before editing it.");
  };
  const summaryEdit = async (
    projectId: string,
    work: () => Promise<DraftReadResult>,
  ) => {
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "timeline.undo",
        projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work,
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof EditSummaryError)
        throw new UserFacingError(error.message);
      if (error instanceof DraftTransactionError)
        throw new UserFacingError("The edit changed. Try again.");
      throw error;
    }
  };
  register(channels.editSummaryGet, async (request) => {
    assertEditSummaryProjectRequest(request);
    activeSummaryProject(request.project_id);
    return editSummary.view(request.project_id);
  });
  register(channels.editSummaryUndo, async (request) => {
    assertEditSummaryUndoRequest(request);
    activeSummaryProject(request.project_id);
    return summaryEdit(request.project_id, () =>
      editSummary.undoKind(request.project_id, request.kind),
    );
  });
  register(channels.editSummaryPutBack, async (request) => {
    assertEditSummaryProjectRequest(request);
    activeSummaryProject(request.project_id);
    return summaryEdit(request.project_id, () =>
      editSummary.putBack(request.project_id),
    );
  });
  const activeCodexProject = async (projectId: string) => {
    if (activeProjectId !== projectId) throw new Error("Inactive project");
    await drafts.snapshotWithProject(projectId);
  };
  register(channels.codexThreadGet, async (request) => {
    assertCodexThreadProjectRequest(request);
    await activeCodexProject(request.project_id);
    const value = codex!.getThread(request.project_id);
    assertCodexThreadView(value);
    return value;
  });
  register(channels.codexThreadOpen, async (request) => {
    assertCodexThreadProjectRequest(request);
    await activeCodexProject(request.project_id);
    const state = await codex!.get();
    if (state.account !== "signed_in")
      throw new UserFacingError("Sign in to Codex in Settings to continue.");
    if (!state.selection)
      throw new UserFacingError(
        "Choose a Codex model and reasoning level in Settings to continue.",
      );
    const value = await codex!.openThread(request.project_id);
    assertCodexThreadView(value);
    return value;
  });
  register(channels.codexThreadSend, async (request) => {
    assertCodexThreadSendRequest(request);
    await activeCodexProject(request.project_id);
    const value = await codex!.sendThread(request.project_id, request.text);
    assertCodexThreadView(value);
    return value;
  });
  register(channels.codexThreadInterrupt, async (request) => {
    assertCodexThreadProjectRequest(request);
    await activeCodexProject(request.project_id);
    const value = await codex!.interruptThread(request.project_id);
    assertCodexThreadView(value);
    return value;
  });
  register(channels.claudeThreadGet, async (request) => {
    assertClaudeThreadProjectRequest(request);
    await activeCodexProject(request.project_id);
    const value = await claude!.getThreadWithHistory(request.project_id);
    assertClaudeThreadView(value);
    return value;
  });
  register(channels.claudeFullEditStart, async (request) => {
    assertClaudeFullEditRequest(request);
    await activeCodexProject(request.project_id);
    const value = await claude!.startFullEdit(
      request.project_id,
      request.brief,
    );
    assertClaudeThreadView(value);
    return value;
  });
  register(channels.claudeFullEditUndo, async (request) => {
    assertClaudeThreadProjectRequest(request);
    await activeCodexProject(request.project_id);
    try {
      const value = await claude!.undoFullEdit(request.project_id);
      assertClaudeThreadView(value);
      return value;
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(error.message);
      throw error;
    }
  });
  register(channels.claudeThreadOpen, async (request) => {
    assertClaudeThreadProjectRequest(request);
    await activeCodexProject(request.project_id);
    const state = await claude!.settled();
    if (state.status === "signed_out" || state.status === "signing_in")
      throw new UserFacingError("Sign in to Claude in Settings to continue.");
    if (state.status !== "signed_in")
      throw new UserFacingError("Set up Claude in Settings to continue.");
    if (!state.selection)
      throw new UserFacingError(
        "Choose a Claude model in Settings to continue.",
      );
    const value = await claude!.openThread(request.project_id);
    assertClaudeThreadView(value);
    return value;
  });
  register(channels.claudeThreadSend, async (request) => {
    assertClaudeThreadSendRequest(request);
    await activeCodexProject(request.project_id);
    const value = await claude!.sendThread(request.project_id, request.text);
    assertClaudeThreadView(value);
    return value;
  });
  register(channels.claudeThreadInterrupt, async (request) => {
    assertClaudeThreadProjectRequest(request);
    await activeCodexProject(request.project_id);
    const value = await claude!.interruptThread(request.project_id);
    assertClaudeThreadView(value);
    return value;
  });
  // Publishing text for a finished video or a short clip (docs/59).
  const redditCommunities = new RedditCommunityStore(
    path.join(userData, "publish", "reddit-communities.json"),
  );
  const publisher = new Publisher({
    root: path.join(userData, "publish"),
    videos: () => app.getPath("videos"),
    context: async (request) => {
      const project = await projectRuntime.view(request.project_id);
      // The video plays its cold open first; a short clip is a window of the
      // draft's own time (ADR 0033).
      const words =
        (await draftWordsOf(request.project_id, request.kind === "video"))
          .words ?? [];
      if (request.kind === "video")
        return {
          projectName: project.name,
          name: project.name,
          durationUs: project.timeline.durationUs,
          words,
          // Markers from recording that are still in the edit.
          markers: markersOnTimeline(
            project.clips ?? [],
            project.markers ?? [],
          ).map((marker) => ({ timeUs: marker.timelineUs, note: marker.note })),
        };
      const clips = await shortClips!.view(request.project_id);
      const clip = clips.candidates.find((c) => c.id === request.subject_id);
      if (!clip) throw new UserFacingError("That clip is no longer there.");
      return {
        projectName: project.name,
        name: clip.title,
        durationUs: clip.endUs - clip.startUs,
        words: words
          .filter((w) => w.endUs > clip.startUs && w.startUs < clip.endUs)
          .map((w) => ({
            text: w.text,
            startUs: Math.max(0, w.startUs - clip.startUs),
            endUs: Math.max(0, w.endUs - clip.startUs),
          })),
      };
    },
    // The first API provider with a key and a model words the text.
    write: async (prompt) => {
      for (const provider of apiProviderIds) {
        const chosen = await apiProviders.selected(provider);
        if (!chosen) continue;
        const completion = await apiClient.complete(provider, chosen.key, {
          model: chosen.model,
          messages: [{ role: "user", content: prompt }],
          maxTokens: 3000,
        });
        return completion.content ?? null;
      }
      return null;
    },
    communities: async () =>
      (await redditCommunities.read()).communities.map((community) => ({
        name: community.name,
        flair: community.flair,
        titlePrefix: community.title_template.endsWith("{title}")
          ? community.title_template.slice(0, -"{title}".length).trim()
          : "",
        note: community.rules_note.replaceAll(/\s+/gu, " "),
      })),
    now: () => new Date().toISOString(),
    copy: (text) => clipboard.writeText(text),
    openPage: async (url) => {
      await shell.openExternal(url);
    },
    reveal: (target) => shell.showItemInFolder(target),
    // A thumbnail concept: the edit's frame (same renderer as media.get_frames)
    // with the overlay in the creator profile's display font and accent.
    renderThumbnail: async ({ projectId, timeUs, text }) => {
      const render = renderConcept({
        frame: async (at) => {
          const [frame] = await renderFramesForTool(projectId, [at], 1280);
          if (!frame)
            throw new UserFacingError("That frame could not be drawn.");
          return frame;
        },
        style: async () => (await creatorProfiles.readIfAny())?.type ?? null,
        ffmpeg: mediaExecutables.ffmpeg,
      });
      return render({ timeUs, text });
    },
  });
  const publishing = async (
    request: unknown,
    work: (value: PublishRequest) => Promise<PublishView>,
  ) => {
    assertPublishRequest(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project first.");
    const view = await work(request);
    assertPublishView(view);
    return view;
  };
  register(channels.publishGet, (request) =>
    publishing(request, (value) => publisher.view(value)),
  );
  register(channels.publishDraft, (request) =>
    publishing(request, (value) => publisher.draft(value)),
  );
  register(channels.publishSave, async (request) => {
    assertPublishSaveRequest(request);
    const { kit, ...rest } = request;
    return publishing(rest, (value) => publisher.save(value, kit));
  });
  register(channels.publishThumbnail, async (request) => {
    assertPublishThumbnailRequest(request);
    const { jpeg_base64: data, ...rest } = request;
    return publishing(rest, (value) =>
      publisher.saveThumbnail(value, Buffer.from(data, "base64")),
    );
  });
  register(channels.publishFolder, (request) =>
    publishing(request, (value) => publisher.showFolder(value)),
  );
  register(channels.publishStudio, (request) =>
    publishing(request, (value) => publisher.openStudio(value)),
  );
  // Claude's publishing package (D4): the run only proposes; the person
  // accepts it field by field into the saved publish text.
  const proposing = async (
    request: unknown,
    work: (value: PublishRequest) => Promise<PublishProposalView>,
  ) => {
    assertPublishProposalRequest(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project first.");
    const view = await work(request);
    assertPublishProposalView(view);
    return view;
  };
  const publishRunning = (projectId: string) =>
    claude?.runKind(projectId) === "publish";
  register(channels.publishProposeStart, (request) =>
    proposing(request, async (value) => {
      if (!claude || (await claude.settled()).status !== "signed_in")
        throw new UserFacingError("Sign in to Claude in Settings first.");
      if (claude.runKind(value.project_id))
        throw new UserFacingError("Claude is already working on this project.");
      const text = await publisher.runRequest(value.project_id);
      try {
        await claude.startPublishRun(value.project_id, publishRunRequest(text));
      } catch (error) {
        throw error instanceof ClaudeUserError
          ? new UserFacingError(error.message)
          : error;
      }
      return publisher.proposalView(value, true);
    }),
  );
  register(channels.publishProposal, (request) =>
    proposing(request, (value) =>
      publisher.proposalView(value, publishRunning(value.project_id)),
    ),
  );
  register(channels.publishProposalAccept, async (request) => {
    assertPublishProposalAcceptRequest(request);
    return proposing(request, () => publisher.acceptProposal(request));
  });
  // A proposal's thumbnail concept as a 1280x720 JPEG in the project's
  // Thumbnails folder; the window gets an app:// address, never a path.
  register(channels.publishThumbnailRender, async (request) => {
    assertPublishThumbnailRenderRequest(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project first.");
    const { concept_index: index, ...base } = request;
    let rendered: { bytes: number; version: string };
    try {
      rendered = await publisher.renderThumbnail(request);
    } catch (error) {
      if (error instanceof UserFacingError) throw error;
      throw new UserFacingError(
        error instanceof Error && !(error instanceof ThumbnailRenderError)
          ? error.message
          : "The thumbnail could not be drawn.",
      );
    }
    const value = {
      concept_index: index,
      width: 1280,
      height: 720,
      bytes: rendered.bytes,
      url: `${appIdentity.urlScheme}://app/thumbnails/${base.project_id}/${index}/${rendered.version}`,
    };
    assertPublishThumbnailRenderView(value);
    return value;
  });
  // The person chose a rendered concept: it becomes the upload thumbnail.
  register(channels.publishThumbnailUse, async (request) => {
    assertPublishThumbnailRenderRequest(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project first.");
    let view: PublishView;
    try {
      view = await publisher.useConcept(request);
    } catch (error) {
      if (error instanceof UserFacingError) throw error;
      throw new UserFacingError(
        error instanceof Error
          ? error.message
          : "The thumbnail could not be saved.",
      );
    }
    assertPublishView(view);
    return view;
  });
  // Direct upload to the person's own YouTube channel (docs/59). The window
  // can only name a video or clip; the text, file and sign-in stay in main.
  const youtubeDirectory = path.join(userData, "youtube");
  const youtube = new YoutubePublisher({
    directory: youtubeDirectory,
    ledger: new YoutubeLedger(path.join(userData, "publish")),
    auth: new YoutubeAuth(new SecretVault(youtubeDirectory, safeStorage)),
    kit: async (request) => (await publisher.view(request)).kit,
    videoFile: async (request) => {
      if (request.kind === "short")
        return shortClips!.exportedFile(request.project_id, request.subject_id);
      const records = path.join(userData, "exports", request.project_id);
      const names = (await readdir(records).catch(() => [] as string[]))
        .filter((name) => /^export-[\w-]+\.json$/u.test(name))
        .sort()
        .reverse();
      let newest: string | null = null;
      for (const name of names.slice(0, 20)) {
        try {
          const record = JSON.parse(
            await readFile(path.join(records, name), "utf8"),
          ) as { output_path?: unknown };
          const output = record.output_path;
          if (typeof output !== "string" || !(await stat(output)).isFile())
            continue;
          if (/\.(mp4|m4v)$/iu.test(output)) return output;
          newest ??= /\.(mkv|mov|webm|avi)$/iu.test(output) ? output : null;
        } catch {
          // An unreadable record or a moved file is skipped.
        }
      }
      return newest;
    },
    thumbnailFile: async (request) => {
      if (request.kind !== "video") return null;
      const project = await projectRuntime.view(request.project_id);
      const file = path.join(
        organizedFolder(app.getPath("videos"), project.name, "Thumbnails"),
        "thumbnail.jpg",
      );
      return (await stat(file).catch(() => null))?.isFile() ? file : null;
    },
    openPage: async (url) => {
      const target = new URL(url);
      const local = ["127.0.0.1", "localhost", "[::1]"].includes(
        target.hostname,
      );
      if (
        target.protocol !== "https:" &&
        !(target.protocol === "http:" && local)
      )
        throw new UserFacingError("That address cannot be opened.");
      await shell.openExternal(target.toString());
    },
    now: () => Date.now(),
  });
  const youtubeWork = async (
    request: unknown,
    work: (value: PublishRequest) => Promise<YoutubeUploadView>,
  ) => {
    assertPublishRequest(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project first.");
    const view = await work(request);
    assertYoutubeUploadView(view);
    return view;
  };
  register(channels.publishYoutubeStatus, (request) =>
    youtubeWork(request, (value) => youtube.status(value)),
  );
  register(channels.publishYoutubeUpload, async (request) => {
    assertYoutubeUploadRequest(request);
    const { options, ...rest } = request;
    return youtubeWork(rest, (value) => youtube.start(value, options));
  });
  register(channels.publishYoutubeCancel, (request) =>
    youtubeWork(request, (value) => youtube.cancel(value)),
  );
  register(channels.publishYoutubeDisconnect, (request) =>
    youtubeWork(request, (value) => youtube.disconnect(value)),
  );
  // Reddit post packages (E3, U-008): the app never posts. Copy uses the
  // clipboard; open shows the community's submit page in the person's browser.
  const redditPackager = new RedditPackager({
    store: redditCommunities,
    kit: async (projectId) =>
      (
        await publisher.view({
          schema_version: "1.0",
          project_id: projectId,
          kind: "video",
          subject_id: projectId,
        })
      ).kit,
    videoUrl: async (projectId) =>
      (
        await new YoutubeLedger(path.join(userData, "publish")).latest(
          projectId,
          projectId,
        )
      )?.url ?? null,
    copy: (text) => clipboard.writeText(text),
    openPage: (url) => shell.openExternal(url),
  });
  register(channels.redditCommunitiesGet, async () => redditCommunities.read());
  register(channels.redditCommunitiesSave, (request) =>
    redditCommunities.save(request),
  );
  register(channels.redditPackages, async (request) => {
    assertRedditPackageRequest(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project first.");
    const view = await redditPackager.packages(request.project_id);
    assertRedditPackagesView(view);
    return view;
  });
  register(channels.redditCopy, async (request) => {
    assertRedditCopyRequest(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project first.");
    return redditPackager.copy(request.project_id, request.name, request.part);
  });
  register(channels.redditOpenSubmit, async (request) => {
    assertRedditOpenRequest(request);
    return redditPackager.openSubmit(request.name);
  });
  // Finish and publish (U-013): one explicit request exports, writes the
  // text, draws the thumbnail, renders the proposed Shorts and prepares a
  // PRIVATE upload that waits for a separate approval. Nothing is posted.
  const finishRequest = (projectId: string): PublishRequest => ({
    schema_version: "1.0",
    project_id: projectId,
    kind: "video",
    subject_id: projectId,
  });
  const finishLedger = new YoutubeLedger(path.join(userData, "publish"));
  finishPipeline = await FinishPipeline.open({
    file: path.join(userData, "finish-runs.json"),
    queue: renderQueue!,
    exportFolder: async (projectId) =>
      ensureFolder((await projectRuntime.view(projectId)).name, "Video"),
    claude: {
      available: async (projectId) =>
        !!claude &&
        (await claude.settled()).status === "signed_in" &&
        !claude.runKind(projectId),
      startPublish: async (projectId) => {
        const text = await publisher.runRequest(projectId);
        await claude!.startPublishRun(projectId, publishRunRequest(text));
      },
      wait: async (projectId, signal) => {
        const deadline = Date.now() + 20 * 60_000;
        do await sleepUnlessAborted(500, signal);
        while (
          !signal.aborted &&
          claude?.runKind(projectId) &&
          Date.now() < deadline
        );
        // Out of time: stop Claude's run rather than leave it working.
        if (!signal.aborted && claude?.runKind(projectId))
          await claude.interruptThread(projectId).catch(() => undefined);
      },
      interrupt: async (projectId) => {
        if (claude?.runKind(projectId)) await claude.interruptThread(projectId);
      },
    },
    publish: {
      kit: async (projectId) =>
        (await publisher.view(finishRequest(projectId))).kit,
      baseline: (projectId) => publisher.baselineKit(finishRequest(projectId)),
      draft: async (projectId) => {
        await publisher.draft(finishRequest(projectId));
      },
      proposal: async (projectId) =>
        (await publisher.proposalView(finishRequest(projectId), false))
          .proposal,
      accept: async (projectId, proposalId, fields) => {
        await publisher.acceptProposal(
          {
            ...finishRequest(projectId),
            proposal_id: proposalId,
            fields,
          },
          // Re-checked against the saved text at the moment of writing.
          true,
        );
      },
      hasThumbnail: async (projectId) => {
        const project = await projectRuntime.view(projectId);
        const file = path.join(
          organizedFolder(app.getPath("videos"), project.name, "Thumbnails"),
          "thumbnail.jpg",
        );
        return !!(await stat(file).catch(() => null))?.isFile();
      },
      thumbnailFromConcept: async (projectId, proposalId, index) => {
        const request = finishRequest(projectId);
        await publisher.renderThumbnail({
          ...request,
          concept_index: index,
          proposal_id: proposalId,
        });
        const jpeg = await readFile(
          await publisher.conceptFile(request, index),
        );
        await publisher.saveThumbnail(request, jpeg);
      },
    },
    shorts: {
      count: async (projectId) =>
        (await shortClips!.view(projectId)).candidates.length,
      render: async (projectId, signal, onProgress) => {
        const options = {
          format: "vertical",
          framing: "fill",
          position: 0.5,
          captions: true,
          title: false,
          speed: 1,
        } as const;
        const folder = ensureFolder(
          (await projectRuntime.view(projectId)).name,
          "Shorts",
        );
        const targets = await shortClips!.queueTargets(
          projectId,
          folder,
          options,
        );
        for (const [index, target] of targets.entries())
          await shortClips!.renderQueued(
            projectId,
            { id: target.id, outputPath: target.outputPath },
            options,
            signal,
            (fraction) => onProgress((index + fraction) / targets.length),
          );
        return targets.length;
      },
    },
    upload: {
      prepare: async (projectId, file, signal) => {
        const request = finishRequest(projectId);
        if (!(await readYoutubeConfig(youtubeDirectory)))
          return { ready: false, message: finishMessages.noUploadClient };
        if (!(await youtube.status(request)).connected)
          return { ready: false, message: finishMessages.notConnected };
        if (!(await publisher.view(request)).kit)
          return { ready: false, message: "Write the publishing text first." };
        const info = await stat(file).catch(() => null);
        if (!info?.isFile())
          return { ready: false, message: "The exported video is gone." };
        const earlier = await finishLedger.duplicate(
          projectId,
          projectId,
          await hashFileCached(
            file,
            info.size,
            info.mtimeMs,
            signal,
            () => undefined,
          ),
        );
        if (earlier)
          return {
            ready: false,
            message: `This video is already on YouTube: ${earlier.url}`,
          };
        return { ready: true };
      },
      start: (projectId, file, choices) =>
        // Always a new private session, never one an earlier upload opened.
        youtube.start(finishRequest(projectId), choices, file, true),
      busy: () => youtube.busy(),
      status: (projectId) => youtube.status(finishRequest(projectId)),
      cancel: async (projectId) => {
        await youtube.cancel(finishRequest(projectId));
      },
    },
    log: (message) => console.error(`[finish] ${message}`),
    now: () => Date.now(),
    sleep: sleepUnlessAborted,
  });
  finishPipeline.subscribe((view) => {
    if (window && !window.isDestroyed())
      window.webContents.send(channels.finishChanged, {
        ok: true,
        value: view,
      });
  });
  const finishing = async (
    projectId: string,
    work: (pipeline: FinishPipeline) => Promise<FinishView | null>,
  ) => {
    if (activeProjectId !== projectId)
      throw new UserFacingError("Open this project first.");
    try {
      const view = await work(finishPipeline!);
      assertFinishViewOrNull(view);
      return view;
    } catch (error) {
      throw error instanceof UserFacingError
        ? error
        : new UserFacingError(
            error instanceof Error && error.message.length <= 300
              ? error.message
              : "Finishing could not start.",
          );
    }
  };
  register(channels.finishStart, async (request) => {
    assertFinishStartRequest(request);
    return finishing(request.project_id, (pipeline) => pipeline.start(request));
  });
  register(channels.finishGet, async (request) => {
    assertFinishProjectRequest(request);
    return finishing(request.project_id, async (pipeline) =>
      pipeline.get(request.project_id),
    );
  });
  register(channels.finishApprove, async (request) => {
    assertFinishRunRequest(request);
    return finishing(request.project_id, (pipeline) =>
      pipeline.approve(request.project_id, request.run_id),
    );
  });
  register(channels.finishCancel, async (request) => {
    assertFinishRunRequest(request);
    return finishing(request.project_id, (pipeline) =>
      pipeline.cancel(request.project_id, request.run_id),
    );
  });
  // D5: a read-only overview of tasks, takes, versions and deliverables,
  // assembled from the stores above; nothing is stored for it.
  const projectOverview = new ProjectOverview({
    project: async (projectId) => {
      const { project } = await drafts.snapshotWithProject(projectId);
      const sources =
        project.schema_version === "1.1" ? project.sources : [project.source];
      return {
        name: project.project.name,
        sources: sources.map((source) => ({
          id: source.source_id,
          duration_us: source.duration_us,
          created_at: source.created_at,
        })),
      };
    },
    source: async (sourceId) => {
      const named = (await library.list()).find((item) => item.id === sourceId);
      const health = await library.sourceHealth(sourceId);
      return { name: named?.name ?? health.name, health: health.state };
    },
    markerCounts: async (ids) => {
      const counts = new Map<string, number>();
      for (const marker of await recordingExtras.markersFor(ids))
        counts.set(marker.sourceId, (counts.get(marker.sourceId) ?? 0) + 1);
      return counts;
    },
    timings: async (ids) => {
      const found = new Map<
        string,
        { startedAt: string | null; endedAt: string | null }
      >();
      for (const id of ids) found.set(id, await recordingExtras.timing(id));
      return found;
    },
    plan: (projectId) =>
      projectPlans.get({ schema_version: "1.0", project_id: projectId }),
    records: async (projectId) =>
      (await drafts.appliedSnapshot(projectId)).applied,
    lessonsPending: () => lessonProposals.list().length,
    exportResult: (projectId) => {
      const view = exports?.get(projectId);
      return view?.status === "completed" && view.result ? view.result : null;
    },
    queueJobs: (projectId) =>
      (renderQueue?.get().jobs ?? []).filter(
        (job) => job.projectId === projectId,
      ),
    shorts: async (projectId) => (await shortClips!.view(projectId)).library,
    thumbnails: (projectId) =>
      publisher.thumbnailFiles({
        schema_version: "1.0",
        project_id: projectId,
        kind: "video",
        subject_id: projectId,
      }),
    publishKit: async (projectId) => {
      const view = await publisher.view({
        schema_version: "1.0",
        project_id: projectId,
        kind: "video",
        subject_id: projectId,
      });
      return view.kit ? { updated_at: view.kit.updatedAt } : null;
    },
    youtubeReceipt: async (projectId) =>
      (
        await youtube.status({
          schema_version: "1.0",
          project_id: projectId,
          kind: "video",
          subject_id: projectId,
        })
      ).receipt,
  });
  register(channels.projectOverview, async (request) => {
    assertProjectOverviewRequest(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project first.");
    const value = await projectOverview.view(request.project_id);
    assertProjectOverviewView(value);
    return value;
  });
  register(channels.apiThreadGet, async (request) => {
    assertApiThreadProjectRequest(request);
    await activeCodexProject(request.project_id);
    const value = await apiThreads.get(request.project_id, request.provider);
    assertApiThreadView(value);
    return value;
  });
  register(channels.apiThreadOpen, async (request) => {
    assertApiThreadProjectRequest(request);
    await activeCodexProject(request.project_id);
    if (!(await apiProviders.selected(request.provider)))
      throw new UserFacingError(
        "Connect and choose a provider model in Settings to continue.",
      );
    const value = await apiThreads.open(request.project_id, request.provider);
    assertApiThreadView(value);
    return value;
  });
  register(channels.apiThreadSend, async (request) => {
    assertApiThreadSendRequest(request);
    await activeCodexProject(request.project_id);
    const value = await apiThreads.send(
      request.project_id,
      request.provider,
      request.text,
    );
    assertApiThreadView(value);
    return value;
  });
  register(channels.apiThreadInterrupt, async (request) => {
    assertApiThreadProjectRequest(request);
    await activeCodexProject(request.project_id);
    const value = await apiThreads.interrupt(
      request.project_id,
      request.provider,
    );
    assertApiThreadView(value);
    return value;
  });
  register(channels.list, async (request) => {
    assertEmptyRequest(request);
    const value = await library.list();
    assertMediaList(value);
    return value;
  });
  register(channels.import, async (request) => {
    assertEmptyRequest(request);
    if (importing || !window) throw new Error("Import is already running");
    const controller = new AbortController();
    importing = controller;
    try {
      const selected = await dialog.showOpenDialog(window, {
        title: "Import video",
        properties: ["openFile"],
        filters: [
          { name: "Video", extensions: ["mkv", "mp4", "mov", "webm", "avi"] },
        ],
      });
      if (
        selected.canceled ||
        !selected.filePaths[0] ||
        controller.signal.aborted
      )
        return null;
      const value = await library.importFile(
        selected.filePaths[0],
        controller.signal,
      );
      assertMediaSummary(value);
      await audioTrackMaps.adopt(value.id);
      return value;
    } catch (error) {
      if (controller.signal.aborted) return null;
      throw error;
    } finally {
      importing = undefined;
    }
  });
  register(channels.frame, async (request) => {
    assertFrameRequest(request);
    if (frameRequests.size >= 2)
      throw new Error("Frame request already running");
    const controller = new AbortController();
    frameRequests.add(controller);
    try {
      const value = await library.frame(
        request.id,
        request.timeUs,
        controller.signal,
      );
      assertMediaFrame(value);
      return value;
    } finally {
      frameRequests.delete(controller);
    }
  });
  let thumbnailRequests = 0;
  register(channels.thumbnail, async (request) => {
    assertThumbnailRequest(request);
    // Cards ask for one picture each; a small bound keeps FFmpeg use modest.
    if (thumbnailRequests >= 4) throw new Error("Thumbnail queue is full");
    thumbnailRequests++;
    try {
      const value = await library.thumbnail(request.id);
      assertThumbnail(value);
      return value;
    } finally {
      thumbnailRequests--;
    }
  });
  register(channels.projectFrame, async (request) => {
    assertProjectFrameRequest(request);
    if (activeProjectId !== request.projectId)
      throw new Error("Inactive project");
    if (frameRequests.size >= 2)
      throw new Error("Frame request already running");
    const controller = new AbortController();
    frameRequests.add(controller);
    try {
      const value = await projectRuntime.frame(request, controller.signal);
      if (activeProjectId !== request.projectId)
        throw new Error("Inactive project");
      return value;
    } finally {
      frameRequests.delete(controller);
    }
  });
  // The filmstrip: one request at a time; a newer one replaces a running one,
  // so editing never queues pictures of a draft that no longer exists.
  let stripRequest: AbortController | undefined;
  register(channels.projectStrip, async (request) => {
    assertProjectStripRequest(request);
    if (activeProjectId !== request.projectId)
      throw new Error("Inactive project");
    stripRequest?.abort();
    const controller = new AbortController();
    stripRequest = controller;
    try {
      const value = await projectRuntime.strip(request, controller.signal);
      if (activeProjectId !== request.projectId)
        throw new Error("Inactive project");
      return value;
    } finally {
      if (stripRequest === controller) stripRequest = undefined;
    }
  });
  /**
   * The draft stores its own time; the played video also holds the cold open
   * first (ADR 0033). A position the renderer sends is in played time.
   */
  const bodyTime = async (
    projectId: string,
    ...positionsUs: number[]
  ): Promise<number[]> => {
    const { draft } = await drafts.snapshotWithProject(projectId);
    const length = coldOpenLengthUs(
      draft.timeline.cold_open,
      draft.timeline.clips,
    );
    if (positionsUs.some((us) => us < length))
      throw new UserFacingError(
        "The repeated start is edited in its own place in the video. Choose a position after it.",
      );
    return positionsUs.map((us) => us - length);
  };
  register(channels.projectManualTrim, async (request) => {
    assertManualTrimRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    const [trimAtUs] = await bodyTime(
      request.projectId,
      request.timelinePositionUs,
    );
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "cut.trim_edge",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "manual" },
            reason: "Manual trim.",
            operations: [
              {
                type: "trim",
                clip_id: request.clipId,
                edge: request.edge,
                timeline_position_us: trimAtUs!,
              },
            ],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(error.message);
      throw error;
    }
  });
  register(channels.projectManualSplit, async (request) => {
    assertManualSplitRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    const [splitAtUs] = await bodyTime(
      request.projectId,
      request.timelinePositionUs,
    );
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "timeline.split",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "manual" },
            reason: "Manual split.",
            operations: [
              {
                type: "split",
                clip_id: request.clipId,
                timeline_position_us: splitAtUs!,
              },
            ],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(error.message);
      throw error;
    }
  });
  register(channels.projectManualRangeCut, async (request) => {
    assertManualRangeCutRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    const [cutFromUs, cutToUs] = await bodyTime(
      request.projectId,
      request.startUs,
      request.endUs,
    );
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "timeline.ripple_delete",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "manual" },
            reason: "Manual range cut.",
            operations: [
              {
                type: "ripple_delete",
                start_us: cutFromUs!,
                end_us: cutToUs!,
              },
            ],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(error.message);
      throw error;
    }
  });
  register(channels.projectManualZoom, async (request) => {
    assertManualZoomRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    const { draft } = await drafts.snapshotWithProject(request.projectId);
    if (
      draft.draft_sequence !== request.expectedSequence ||
      draft.timeline_sha256 !== request.expectedTimelineSha256
    )
      throw new UserFacingError(
        "The draft changed. Check the zoom range and try again.",
      );
    // Map the output range to one source's time through the clip map. An
    // existing zoom keeps its own source range, including parts under cuts.
    const existing = request.zoomId
      ? draft.timeline.zooms?.find((zoom) => zoom.zoom_id === request.zoomId)
      : undefined;
    if (request.zoomId && !existing)
      throw new UserFacingError("That zoom was removed. Add it again.");
    const range =
      existing ??
      zoomSourceRange(
        effectiveClips(draft.timeline),
        request.startUs,
        request.endUs,
      );
    if (!range)
      throw new UserFacingError(
        "A zoom must stay within footage from one recording.",
      );
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "zoom.set",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "zoom" },
            reason: request.zoomId ? "Manual zoom change." : "Manual zoom.",
            operations: [
              {
                type: "set_zoom",
                zoom: {
                  zoom_id:
                    request.zoomId ??
                    `zoom-${randomUUID().replaceAll("-", "")}`,
                  source_id: range.source_id,
                  source_start_us: range.source_start_us,
                  source_end_us: range.source_end_us,
                  center_x: request.centerX,
                  center_y: request.centerY,
                  scale: request.scale,
                },
              },
            ],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(
          error.code === "conflict"
            ? "Zooms cannot overlap. Choose a range outside the other zoom."
            : error.message,
        );
      throw error;
    }
  });
  register(channels.projectManualGraphic, async (request) => {
    assertManualGraphicRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    const { draft } = await drafts.snapshotWithProject(request.projectId);
    if (
      draft.draft_sequence !== request.expectedSequence ||
      draft.timeline_sha256 !== request.expectedTimelineSha256
    )
      throw new UserFacingError("The draft changed. Try again.");
    const anchor = graphicAnchor(
      effectiveClips(draft.timeline),
      request.startUs,
    );
    if (!anchor)
      throw new UserFacingError(
        "Choose a time inside the edit for the graphic.",
      );
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "graphics.set",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "graphics" },
            reason: request.graphicId ? "Change a graphic." : "Add a graphic.",
            operations: [
              {
                type: "set_graphic",
                graphic: {
                  graphic_id:
                    request.graphicId ??
                    `graphic-${randomUUID().replaceAll("-", "")}`,
                  name: request.name,
                  source_id: anchor.source_id,
                  source_us: anchor.source_us,
                  duration_us: request.durationUs,
                  layer: request.layer,
                  html: request.html,
                  css: request.css,
                },
              },
            ],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(error.message);
      throw error;
    }
  });
  register(channels.projectManualGraphicRemove, async (request) => {
    assertManualGraphicRemoveRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "graphics.remove",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "graphics" },
            reason: "Remove a graphic.",
            operations: [
              { type: "remove_graphic", graphic_id: request.graphicId },
            ],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(error.message);
      throw error;
    }
  });
  register(channels.projectManualLayout, async (request) => {
    assertManualLayoutRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    const { draft } = await drafts.snapshotWithProject(request.projectId);
    if (
      draft.draft_sequence !== request.expectedSequence ||
      draft.timeline_sha256 !== request.expectedTimelineSha256
    )
      throw new UserFacingError("The draft changed. Try again.");
    const clip = effectiveClips(draft.timeline).find(
      (item) =>
        request.atUs >= item.timeline_start_us &&
        request.atUs < item.timeline_end_us,
    );
    if (!clip) throw new UserFacingError("There is no video at that point.");
    if (
      request.kind !== "screen" &&
      !(await cameraLinks.forSource(request.projectId, clip.source_id))
    )
      throw new UserFacingError(
        "Add a camera video first (Camera in More tools).",
      );
    const existing = request.layoutId
      ? draft.timeline.layouts?.find(
          (item) => item.layout_id === request.layoutId,
        )
      : undefined;
    if (request.layoutId && !existing)
      throw new UserFacingError("That layout change was removed.");
    const layout: LayoutChange = {
      layout_id:
        request.layoutId ?? `layout-${randomUUID().replaceAll("-", "")}`,
      // A change being edited keeps its moment.
      source_id: existing?.source_id ?? clip.source_id,
      source_us: existing?.source_us ?? sourceAt(clip, request.atUs),
      kind: request.kind,
      move_us: request.moveUs,
      ...(request.kind === "pip"
        ? {
            corner: request.corner,
            size: request.size,
            shape: request.shape,
          }
        : {}),
      ...(request.kind !== "screen"
        ? {
            face_zoom: request.faceZoom,
            focus_x: request.focusX,
            focus_y: request.focusY,
          }
        : {}),
    };
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "layout.set",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "layout" },
            reason: request.layoutId
              ? "Change a layout."
              : "Change the camera layout.",
            operations: [{ type: "set_layout", layout }],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(
          error.code === "conflict"
            ? "That is already the layout there."
            : error.message,
        );
      throw error;
    }
  });
  register(channels.projectManualLayoutRemove, async (request) => {
    assertManualLayoutRemoveRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "layout.remove",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "layout" },
            reason: "Remove a layout change.",
            operations: [
              { type: "remove_layout", layout_id: request.layoutId },
            ],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(error.message);
      throw error;
    }
  });
  /** The first recording of the project: the one a camera goes with. */
  const cameraScreenSource = async (projectId: string) => {
    const { project } = await drafts.snapshotWithProject(projectId);
    const sources =
      project.schema_version === "1.1" ? project.sources : [project.source];
    return sources[0]!.source_id;
  };
  /** The linked camera of every recording of the project, in order. */
  const cameraSources = async (projectId: string) => {
    const { project } = await drafts.snapshotWithProject(projectId);
    const sources =
      project.schema_version === "1.1" ? project.sources : [project.source];
    const found: CameraView["cameras"] = [];
    for (const source of sources) {
      const link = await cameraLinks.forSource(projectId, source.source_id);
      if (!link) continue;
      const media = await library.verifiedSource(link.mediaId);
      const video = (media.probe.streams as Record<string, unknown>[]).find(
        (stream) => stream.codec_type === "video",
      );
      found.push({
        source_id: source.source_id,
        offset_us: link.offsetUs,
        width: Number(video?.width ?? 1),
        height: Number(video?.height ?? 1),
      });
    }
    return found;
  };
  const cameraView = async (projectId: string): Promise<CameraView> => {
    const cameras = await cameraSources(projectId);
    const link = await cameraLinks.forSource(
      projectId,
      await cameraScreenSource(projectId),
    );
    if (!link) return { ...idleCameraView(projectId), cameras };
    const media = await library.verifiedSource(link.mediaId);
    const video = (media.probe.streams as Record<string, unknown>[]).find(
      (stream) => stream.codec_type === "video",
    );
    const view: CameraView = {
      schema_version: "1.0",
      project_id: projectId,
      linked: true,
      file_name: media.summary.name.slice(0, 255),
      offset_us: link.offsetUs,
      width: Number(video?.width ?? 1),
      height: Number(video?.height ?? 1),
      cameras,
    };
    assertCameraView(view);
    return view;
  };
  register(channels.cameraGet, async (request) => {
    assertCameraRequest(request);
    return cameraView(request.project_id);
  });
  let choosingCamera = false;
  register(channels.cameraChoose, async (request) => {
    assertCameraRequest(request);
    if (activeProjectId !== request.project_id)
      throw new UserFacingError("Open this project before adding a camera.");
    if (choosingCamera || !window)
      throw new UserFacingError("A camera video is already being added.");
    choosingCamera = true;
    try {
      const selected = await dialog.showOpenDialog(window, {
        title: "Add camera video",
        properties: ["openFile"],
        filters: [
          { name: "Video", extensions: ["mkv", "mp4", "mov", "webm", "avi"] },
        ],
      });
      const file = selected.filePaths[0];
      if (selected.canceled || !file) return cameraView(request.project_id);
      const media = await library.importFile(file);
      const sourceId = await cameraScreenSource(request.project_id);
      if (media.id === sourceId)
        throw new UserFacingError(
          "Choose the camera recording, not the screen recording.",
        );
      await cameraLinks.set(request.project_id, {
        sourceId,
        mediaId: media.id,
        offsetUs: 0,
      });
      // OBS starts a Source Record camera at about, not exactly, the same
      // time: line it up from the shared sound when there is any.
      await alignCameraLink(request.project_id).catch(() => undefined);
      return cameraView(request.project_id);
    } finally {
      choosingCamera = false;
    }
  });
  register(channels.cameraOffset, async (request) => {
    assertCameraOffsetRequest(request);
    const sourceId = await cameraScreenSource(request.project_id);
    const link = await cameraLinks.forSource(request.project_id, sourceId);
    if (!link) throw new UserFacingError("Add a camera video first.");
    await cameraLinks.set(request.project_id, {
      ...link,
      offsetUs: request.offset_us,
    });
    return cameraView(request.project_id);
  });
  /** Stores the offset found from the files' sound (or file times). */
  const alignCameraLink = async (projectId: string) => {
    const sourceId = await cameraScreenSource(projectId);
    const link = await cameraLinks.forSource(projectId, sourceId);
    if (!link) throw new UserFacingError("Add a camera video first.");
    const [screen, camera] = await Promise.all([
      library.verifiedSource(sourceId),
      library.verifiedSource(link.mediaId),
    ]);
    const found = await alignCameraFiles({
      ffmpeg: mediaExecutables.ffmpeg,
      screen: {
        managedPath: screen.managedPath,
        originalPath: screen.originalPath,
        durationUs: screen.summary.durationUs,
      },
      camera: {
        managedPath: camera.managedPath,
        originalPath: camera.originalPath,
        durationUs: camera.summary.durationUs,
      },
    });
    if (found.method !== "none")
      await cameraLinks.set(projectId, { ...link, offsetUs: found.offsetUs });
    const view = {
      schema_version: "1.0",
      project_id: projectId,
      method: found.method,
      offset_us: found.method === "none" ? link.offsetUs : found.offsetUs,
      confidence: found.confidence,
    };
    assertCameraAlignView(view);
    return view;
  };
  register(channels.cameraAlign, async (request) => {
    assertCameraRequest(request);
    return alignCameraLink(request.project_id);
  });
  register(channels.audioTracksGet, async (request) => {
    assertAudioTracksRequest(request);
    const view = await audioTrackMaps.view(request.media_id);
    assertAudioTracksView(view);
    return view;
  });
  register(channels.audioTracksSet, async (request) => {
    assertAudioTracksSetRequest(request);
    try {
      const view = await audioTrackMaps.set(request);
      assertAudioTracksView(view);
      return view;
    } catch (error) {
      if (
        error instanceof Error &&
        /^(Choose both|The microphone|That audio)/u.test(error.message)
      )
        throw new UserFacingError(error.message);
      throw error;
    }
  });
  register(channels.cameraRemove, async (request) => {
    assertCameraRequest(request);
    const sourceId = await cameraScreenSource(request.project_id);
    const { draft } = await drafts.snapshotWithProject(request.project_id);
    if (
      (draft.timeline.layouts ?? []).some(
        (item) => item.source_id === sourceId && item.kind !== "screen",
      )
    )
      throw new UserFacingError(
        "Remove the camera layout changes first, or undo them.",
      );
    await cameraLinks.remove(request.project_id, sourceId);
    return cameraView(request.project_id);
  });
  register(channels.projectManualTransition, async (request) => {
    assertManualTransitionRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    const { draft } = await drafts.snapshotWithProject(request.projectId);
    if (
      draft.draft_sequence !== request.expectedSequence ||
      draft.timeline_sha256 !== request.expectedTimelineSha256
    )
      throw new UserFacingError("The draft changed. Try again.");
    // A transition belongs to a cut: the first frame of an incoming clip
    // that does not continue the clip before it.
    const cut = cutAt(
      effectiveClips(draft.timeline).map((clip) => ({
        sourceId: clip.source_id,
        timelineStartUs: clip.timeline_start_us,
        timelineEndUs: clip.timeline_end_us,
        sourceStartUs: clip.source_start_us,
        sourceEndUs: clip.source_end_us,
        ...(clip.cold_open ? { coldOpen: true as const } : {}),
      })),
      request.atUs,
    );
    if (!cut) throw new UserFacingError("There is no cut at that point.");
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "transition.set",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "graphics" },
            reason: request.transitionId
              ? "Change a transition."
              : "Add a transition.",
            operations: [
              {
                type: "set_transition",
                transition: {
                  transition_id:
                    request.transitionId ??
                    `transition-${randomUUID().replaceAll("-", "")}`,
                  source_id: cut.sourceId,
                  source_us: cut.sourceUs,
                  kind: request.kind,
                  duration_us: request.durationUs,
                  color: request.color.toLowerCase(),
                },
              },
            ],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(
          error.code === "conflict"
            ? "That cut already has this transition."
            : error.message,
        );
      throw error;
    }
  });
  register(channels.projectManualTransitionRemove, async (request) => {
    assertManualTransitionRemoveRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "transition.remove",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "graphics" },
            reason: "Remove a transition.",
            operations: [
              {
                type: "remove_transition",
                transition_id: request.transitionId,
              },
            ],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(error.message);
      throw error;
    }
  });
  register(channels.projectManualSpeed, async (request) => {
    assertManualSpeedRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    const [speedFromUs, speedToUs] = await bodyTime(
      request.projectId,
      request.startUs,
      request.endUs,
    );
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "speed.set",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "speed" },
            reason:
              request.speed === 1
                ? "Manual normal speed."
                : `Manual ${request.speed}x speed.`,
            operations: [
              {
                type: "set_speed",
                start_us: speedFromUs!,
                end_us: speedToUs!,
                speed: request.speed as ClipSpeed,
              },
            ],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(
          error.code === "conflict"
            ? "That part already plays at this speed."
            : error.message,
        );
      throw error;
    }
  });
  register(channels.projectManualZoomRemove, async (request) => {
    assertManualZoomRemoveRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "zoom.remove",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "zoom" },
            reason: "Remove zoom.",
            operations: [{ type: "remove_zoom", zoom_id: request.zoomId }],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(error.message);
      throw error;
    }
  });
  register(channels.projectManualColdOpen, async (request) => {
    assertManualColdOpenRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    const { draft } = await drafts.snapshotWithProject(request.projectId);
    if (
      draft.draft_sequence !== request.expectedSequence ||
      draft.timeline_sha256 !== request.expectedTimelineSha256
    )
      throw new UserFacingError("The draft changed. Try again.");
    let operation: DraftEditIntent;
    if (request.range === null) {
      if (!draft.timeline.cold_open)
        throw new UserFacingError("There is no repeated start to remove.");
      operation = {
        type: "remove_cold_open",
        cold_open_id: draft.timeline.cold_open.cold_open_id,
      };
    } else {
      const length = coldOpenLengthUs(
        draft.timeline.cold_open,
        draft.timeline.clips,
      );
      if (request.range.startUs < length)
        throw new UserFacingError(
          "Mark a range in the edit itself, not in the repeated start.",
        );
      // The range is in the played video's time; the cold open is anchored
      // to the footage under it, within one recording.
      const range = zoomSourceRange(
        effectiveClips(draft.timeline),
        request.range.startUs,
        request.range.endUs,
      );
      if (!range)
        throw new UserFacingError(
          "The marked range must stay within footage from one recording.",
        );
      operation = {
        type: "set_cold_open",
        cold_open: {
          cold_open_id: draft.timeline.cold_open?.cold_open_id ?? "cold-open",
          source_id: range.source_id,
          source_start_us: range.source_start_us,
          source_end_us: range.source_end_us,
        },
      };
    }
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "cold_open.set",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "manual" },
            reason:
              request.range === null
                ? "Remove the repeated start."
                : "Play a part first as well.",
            operations: [operation],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(
          error.code === "conflict"
            ? "The repeated start must last 1 to 30 seconds and be footage that is still in the edit."
            : error.message,
        );
      throw error;
    }
  });
  register(channels.projectManualRestoreRange, async (request) => {
    assertManualRestoreRangeRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    let project: ProjectView;
    try {
      project = await projectRuntime.view(request.projectId);
    } catch {
      throw new UserFacingError("Reopen the project before restoring footage.");
    }
    if (project.stage !== "edit")
      throw new UserFacingError("Switch to Refine to restore a source range.");
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("The active project changed. Try again.");
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "cut.restore_range",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "manual" },
            reason: "Manual source-range restore.",
            operations: [
              {
                type: "restore_range",
                source_id: request.sourceId,
                source_start_us: request.sourceStartUs,
                source_end_us: request.sourceEndUs,
              },
            ],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(error.message);
      throw error;
    }
  });
  register(channels.projectTranscriptCorrection, async (request) => {
    assertManualTranscriptCorrectionRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError(
        "Open this project before correcting its transcript.",
      );
    let project: ProjectView;
    try {
      project = await projectRuntime.view(request.projectId);
    } catch {
      throw new UserFacingError(
        "Reopen the project before correcting its transcript.",
      );
    }
    if (project.stage !== "edit")
      throw new UserFacingError(
        "Switch to Refine to correct transcript wording.",
      );
    if (activeProjectId !== request.projectId)
      throw new UserFacingError(
        "The active project changed. Select the word again.",
      );
    const transcriptView = await transcription!.get({
      schema_version: "1.0",
      project_id: request.projectId,
      job_id: null,
    });
    const sourceResult = transcriptView.results.find(
      (result) =>
        result.source_id === request.sourceId &&
        result.transcript.transcript_id === request.transcriptId,
    );
    const sourceWord = sourceResult?.transcript.segments
      .flatMap((segment) => segment.words)
      .find((word) => word.word_id === request.wordId);
    if (!sourceWord)
      throw new UserFacingError(
        "That transcript word is no longer available. Refresh the transcript.",
      );
    const draft = await drafts.snapshot(request.projectId);
    const currentOverride = draft.draft.timeline.transcript_edits?.find(
      (edit) =>
        edit.source_id === request.sourceId &&
        edit.transcript_id === request.transcriptId &&
        edit.word_id === request.wordId,
    );
    const currentText = currentOverride?.replacement_text ?? sourceWord.text;
    if (currentText !== request.expectedText)
      throw new UserFacingError(
        "The transcript changed. Select the word again.",
      );
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "transcript.correct_word",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "manual" },
            reason: "Correct transcript wording; recorded audio is unchanged.",
            operations: [
              {
                type: "transcript_edit",
                source_id: request.sourceId,
                transcript_id: request.transcriptId,
                word_id: request.wordId,
                original_text: sourceWord.text,
                expected_text: request.expectedText,
                replacement_text: request.replacementText,
              },
            ],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(error.message);
      throw error;
    }
  });
  register(channels.projectTranscriptCut, async (request) => {
    assertManualTranscriptCutRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError(
        "Open this project before cutting transcript words.",
      );
    let project: ProjectView;
    try {
      project = await projectRuntime.view(request.projectId);
    } catch {
      throw new UserFacingError(
        "Reopen the project before cutting transcript words.",
      );
    }
    if (project.stage !== "edit")
      throw new UserFacingError(
        "Switch to Refine to cut selected transcript words.",
      );
    if (activeProjectId !== request.projectId)
      throw new UserFacingError(
        "The active project changed. Select the words again.",
      );
    const transcriptView = await transcription!.get({
      schema_version: "1.0",
      project_id: request.projectId,
      job_id: null,
    });
    const sourceResult = transcriptView.results.find(
      (result) =>
        result.source_id === request.sourceId &&
        result.transcript.transcript_id === request.transcriptId,
    );
    const words = sourceResult?.transcript.segments.flatMap(
      (segment) => segment.words,
    );
    const startIndex = words?.findIndex(
      (word) => word.word_id === request.startWordId,
    );
    const endIndex = words?.findIndex(
      (word) => word.word_id === request.endWordId,
    );
    if (
      !words ||
      startIndex === undefined ||
      endIndex === undefined ||
      startIndex < 0 ||
      endIndex < startIndex
    )
      throw new UserFacingError(
        "The selected transcript range is unavailable. Refresh it and try again.",
      );
    const firstWord = words[startIndex]!;
    const lastWord = words[endIndex]!;
    if (firstWord.start_us >= lastWord.end_us)
      throw new UserFacingError(
        "The selected transcript range has invalid timing.",
      );
    const draft = await drafts.snapshot(request.projectId);
    const clip = draft.draft.timeline.clips.find(
      (candidate) =>
        candidate.source_id === request.sourceId &&
        candidate.source_start_us <= firstWord.start_us &&
        candidate.source_end_us >= lastWord.end_us,
    );
    if (!clip)
      throw new UserFacingError(
        "The selected words are not one continuous visible source range. Choose a smaller range.",
      );
    if (clip.speed)
      throw new UserFacingError(
        "These words are in a sped-up part. Set it back to normal speed before cutting words.",
      );
    const startUs =
        clip.timeline_start_us + (firstWord.start_us - clip.source_start_us),
      endUs = clip.timeline_start_us + (lastWord.end_us - clip.source_start_us);
    if (startUs >= endUs || endUs > draft.draft.timeline.duration_us)
      throw new UserFacingError(
        "The selected transcript range is outside the current draft.",
      );
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "transcript.cut_words",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.applyManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            pass_group: { pass_group_id: randomUUID(), kind: "spoken_cut" },
            reason:
              "Remove the explicitly selected transcript words from the draft.",
            operations: [
              {
                type: "transcript_cut",
                source_id: request.sourceId,
                transcript_id: request.transcriptId,
                start_word_id: request.startWordId,
                end_word_id: request.endWordId,
                source_start_us: firstWord.start_us,
                source_end_us: lastWord.end_us,
                start_us: startUs,
                end_us: endUs,
              },
            ],
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(error.message);
      throw error;
    }
  });
  register(channels.projectManualUndo, async (request) => {
    assertManualUndoRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    try {
      // The transaction being undone, read first: it names which route made
      // the change, so an AI change can offer a lesson (D1).
      const undone = await drafts
        .appliedSnapshot(request.projectId)
        .then((snapshot) =>
          snapshot.applied.find(
            (item) => item.transaction_id === request.targetTransactionId,
          ),
        )
        .catch(() => undefined);
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "timeline.undo",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.undoManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            target_transaction_id: request.targetTransactionId,
            reason: "Undo last edit.",
          }),
      });
      if (undone) lessonProposals.recordUndo(undone);
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(error.message);
      throw error;
    }
  });
  register(channels.projectManualRedo, async (request) => {
    assertManualRedoRequest(request);
    if (activeProjectId !== request.projectId)
      throw new UserFacingError("Open this project before editing it.");
    try {
      const committed = await invokeWithProjectDraftRefresh({
        toolName: "timeline.redo",
        projectId: request.projectId,
        activeProjectId: () => activeProjectId,
        drafts,
        notify: publishDraftNotice,
        work: () =>
          drafts.redoManual({
            schema_version: "1.0",
            request_id: randomUUID(),
            project_id: request.projectId,
            draft_id: request.draftId,
            base_revision_id: request.baseRevisionId,
            expected_sequence: request.expectedSequence,
            expected_timeline_sha256: request.expectedTimelineSha256,
            target_transaction_id: request.targetTransactionId,
            reason: "Redo last undone edit.",
            kind: "redo",
          }),
      });
      return committedDraftView(committed);
    } catch (error) {
      if (error instanceof DraftTransactionError)
        throw new UserFacingError(error.message);
      throw error;
    }
  });
  register(channels.cancel, async (request) => {
    assertEmptyRequest(request);
    importing?.abort();
    return null;
  });
  window = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 760,
    minHeight: 560,
    show: false,
    title: appIdentity.displayName,
    backgroundColor: "#11131a",
    icon: path.join(app.getAppPath(), "icon-256.png"),
    webPreferences: {
      preload: path.join(app.getAppPath(), "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      zoomFactor: committedScale,
    },
  });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  // The only frames are the graphics stage and the sealed compositions in
  // it; nothing may navigate them elsewhere.
  window.webContents.on("will-frame-navigate", (event) => {
    if (
      !event.isMainFrame &&
      event.url !== `${origin}/stage.html` &&
      !compositionFrameUrl.test(event.url)
    )
      event.preventDefault();
  });
  window.webContents.on("will-attach-webview", (event) =>
    event.preventDefault(),
  );
  window.on("closed", () => {
    importing?.abort();
    for (const request of frameRequests) request.abort();
    window = undefined;
  });
  const startupWindow = window;
  let startupComplete = false;
  let rejectInitialRender: (error: Error) => void = () => undefined;
  const initialRenderFailure = new Promise<never>((_resolve, reject) => {
    rejectInitialRender = reject;
  });
  let recoveryOffered = false;
  let recovering = false;
  let rejectRecovery: ((error: Error) => void) | undefined;
  startupWindow.webContents.on("render-process-gone", (_event, details) => {
    if (
      quitting ||
      details.reason === "clean-exit" ||
      startupWindow.isDestroyed()
    )
      return;
    if (!startupComplete) {
      rejectInitialRender(new Error("Initial renderer failed"));
      return;
    }
    importing?.abort();
    for (const request of frameRequests) request.abort();
    if (recovering) {
      quitting = true;
      rejectRecovery?.(new Error("Recovery renderer failed"));
      app.quit();
      return;
    }
    recovering = true;
    const canReopen = !recoveryOffered;
    recoveryOffered = true;
    void (async () => {
      const choice = await dialog.showMessageBox(startupWindow, {
        type: "error",
        title: "Editor window stopped",
        message: canReopen
          ? "The editor window stopped unexpectedly."
          : "The editor window stopped again.",
        detail: canReopen
          ? "Reopen to load saved work. Changes still being saved may be unavailable."
          : "Close the app and restart it to try again.",
        buttons: canReopen ? ["Reopen window", "Close app"] : ["Close app"],
        defaultId: 0,
        cancelId: canReopen ? 1 : 0,
        noLink: true,
      });
      if (quitting || startupWindow.isDestroyed()) return;
      if (!canReopen || choice.response !== 0) {
        quitting = true;
        app.quit();
        return;
      }
      const recoveryFailed = new Promise<never>((_resolve, reject) => {
        rejectRecovery = reject;
      });
      await Promise.race([startupWindow.loadURL(page), recoveryFailed]);
      if (!startupWindow.isDestroyed()) {
        startupWindow.webContents.setZoomFactor(committedScale);
        startupWindow.show();
      }
    })()
      .catch(async () => {
        if (!quitting && !startupWindow.isDestroyed())
          await showStartupFailure();
      })
      .finally(() => {
        rejectRecovery = undefined;
        recovering = false;
      });
  });
  const rendered = new Promise<void>((resolve) => {
    startupWindow.once("ready-to-show", () => resolve());
  });
  await Promise.race([
    Promise.all([startupWindow.loadURL(page), rendered]),
    initialRenderFailure,
  ]);
  startupComplete = true;
  if (!startupWindow.isDestroyed()) {
    // Chromium may restore an origin zoom while loading. Apply the latest committed
    // preference (or the explicit 100% read-failure fallback) before showing it.
    startupWindow.webContents.setZoomFactor(committedScale);
    startupWindow.show();
    // Reading the microphone list starts a process; do it now, after the
    // first paint, so opening the recording dialog does not wait for it.
    recorder?.warm();
  }
}
async function showStartupFailure(error?: unknown): Promise<void> {
  if (quitting) return;
  const message =
    error instanceof MediaToolsError
      ? error.message
      : "The local application files could not be loaded. Reinstall the application and try again.";
  // Generic diagnostics contain no source paths, credentials or project details.
  console.error(`ai-video-editor: ${message}`);
  try {
    await dialog.showMessageBox({
      type: "error",
      title: `Could not open ${appIdentity.displayName}`,
      message,
      buttons: ["Close app"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
  } finally {
    quitting = true;
    await Promise.all([
      codex?.close(),
      mcpBroker?.close(),
      claude?.close().then(() => claudeBroker?.close()),
    ]);
    servicesClosed = true;
    app.exit(1);
  }
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(start).catch(showStartupFailure);
}
app.on("window-all-closed", () => app.quit());
