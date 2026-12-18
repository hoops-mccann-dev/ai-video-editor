import type {
  CodexView,
  CodexSelection,
} from "../../../packages/domain/src/codex-view.ts";
import type { DeviceLoginDetails } from "../../../packages/domain/src/codex-device-login.ts";
import type {
  ApiProviderConnectRequest,
  ApiProviderModelRequest,
  ApiProviderRequest,
  ApiProvidersView,
} from "../../../packages/domain/src/api-providers.ts";
import type { CreatorProfile } from "../../../packages/domain/src/creator-profile.ts";
import type {
  LessonDismissRequest,
  LessonKeepRequest,
  LessonProposal,
} from "../../../packages/domain/src/lesson-proposals.ts";
import type { Preferences } from "../../../packages/domain/src/preferences.ts";
import type {
  PlanGetRequest,
  PlanLinkSuggestions,
  PlanUpdateRequest,
  ProjectPlan,
} from "../../../packages/domain/src/project-plan.ts";
import type {
  PublishProposalAcceptRequest,
  PublishProposalView,
  PublishThumbnailRenderRequest,
  PublishThumbnailRenderView,
} from "../../../packages/domain/src/publish-proposal.ts";
import type {
  PublishRequest,
  PublishSaveRequest,
  PublishThumbnailRequest,
  PublishView,
} from "../../../packages/domain/src/publish.ts";
import type {
  YoutubeUploadRequest,
  YoutubeUploadView,
} from "../../../packages/domain/src/youtube-upload.ts";
import type {
  RedditCommunityList,
  RedditCopyRequest,
  RedditOpenRequest,
  RedditPackageRequest,
  RedditPackagesView,
} from "../../../packages/domain/src/reddit-communities.ts";
import type {
  ShortcutId,
  ShortcutStatus,
} from "../../../packages/domain/src/shortcuts.ts";
import type {
  MagicWandProjectRequest,
  MagicWandStartRequest,
  MagicWandView,
} from "../../../packages/domain/src/magic-wand-view.ts";
import type {
  CaptionSettings,
  CaptionSettingsRequest,
  CaptionSettingsUpdate,
} from "../../../packages/domain/src/captions.ts";
import type {
  AudioSettings,
  AudioSettingsRequest,
  AudioSettingsUpdate,
} from "../../../packages/domain/src/audio-settings.ts";
import type {
  WaveformRequest,
  WaveformView,
} from "../../../packages/domain/src/waveform-view.ts";
import type {
  SoundAddRequest,
  SoundRemoveRequest,
  SoundUpdateRequest,
  SoundsRequest,
  SoundsView,
} from "../../../packages/domain/src/sound-view.ts";
import type {
  CameraAlignView,
  CameraOffsetRequest,
  CameraRequest,
  CameraView,
} from "../../../packages/domain/src/camera-view.ts";
import type {
  AudioTracksRequest,
  AudioTracksSetRequest,
  AudioTracksView,
} from "../../../packages/domain/src/audio-tracks-view.ts";
import type {
  ShortClipRequest,
  ShortClipsView,
  ShortExportRequest,
  ShortExportAllRequest,
  ShortLibraryRequest,
  ShortProjectRequest,
} from "../../../packages/domain/src/short-clips-view.ts";
import type {
  RecordingCheckView,
  RecordingLevelsRequest,
  RecordingLevelsView,
} from "../../../packages/domain/src/recording-check.ts";
import type {
  PlaybackProjectRequest,
  PlaybackView,
} from "../../../packages/domain/src/playback-view.ts";
import type {
  CameraPreviewRequest,
  CameraPreviewView,
  RecordingDevices,
  RecordingStartRequest,
  RecordingRegionRequest,
  RecordingFolderView,
  InterruptedTakes,
  InterruptedTakeRequest,
  RecordingRegionResult,
  RecordingView,
} from "../../../packages/domain/src/recording-view.ts";
import type { RecordingMarkRequest } from "../../../packages/domain/src/recording-markers.ts";
import type {
  ObsConnectRequest,
  ObsView,
} from "../../../packages/domain/src/obs-bridge.ts";
import type {
  OpenscreenSourcesView,
  OpenscreenStartRequest,
  OpenscreenView,
} from "../../../packages/domain/src/openscreen.ts";
import type { RecordingTestView } from "../../../packages/domain/src/recording-test.ts";
import type {
  ExportProjectRequest,
  ExportStartRequest,
  ExportView,
} from "../../../packages/domain/src/export-view.ts";
import type {
  FinishProjectRequest,
  FinishRunRequest,
  FinishStartRequest,
  FinishView,
} from "../../../packages/domain/src/finish-view.ts";
import type {
  RenderQueueEnqueueRequest,
  RenderQueueJobRequest,
  RenderQueueRequest,
  RenderQueueView,
} from "../../../packages/domain/src/render-queue-view.ts";
import type {
  ProjectOverviewRequest,
  ProjectOverviewView,
} from "../../../packages/domain/src/project-overview.ts";
import type {
  EditSummaryProjectRequest,
  EditSummaryUndoRequest,
  EditSummaryView,
} from "../../../packages/domain/src/edit-summary.ts";
import type {
  ProjectDraftView,
  ProjectDraftIntegrityView,
  ProjectFrameRequest,
  ProjectStripRequest,
  ProjectStripResult,
  ProjectFrameResult,
  ProjectView,
  ProjectRequest,
  ProjectNavigation,
  ProjectRename,
  ProjectRelinkRequest,
  ProjectRelinkResult,
  ProjectSourceIssue,
  TwoSourceProjectRequest,
  ManualTrimRequest,
  ManualSplitRequest,
  ManualRangeCutRequest,
  ManualZoomRequest,
  ManualZoomRemoveRequest,
  ManualColdOpenRequest,
  ManualSpeedRequest,
  ManualGraphicRequest,
  ManualGraphicRemoveRequest,
  ManualLayoutRemoveRequest,
  ManualLayoutRequest,
  ManualTransitionRequest,
  ManualTransitionRemoveRequest,
  ManualRestoreRangeRequest,
  ManualTranscriptCorrectionRequest,
  ManualTranscriptCutRequest,
  ManualUndoRequest,
  ManualRedoRequest,
} from "../../../packages/domain/src/project-view.ts";
import type {
  FrameRequest,
  ThumbnailRequest,
  MediaFrame,
  MediaSummary,
} from "../../../packages/domain/src/library.ts";
import type {
  CodexThreadProjectRequest,
  CodexThreadSendRequest,
  CodexThreadView,
} from "../../../packages/domain/src/codex-thread-view.ts";
import type {
  ApiThreadProjectRequest,
  ApiThreadSendRequest,
  ApiThreadView,
} from "../../../packages/domain/src/api-thread-view.ts";
import type {
  TranscriptionJobRequest,
  TranscriptionProjectRequest,
  TranscriptionProjectView,
  TranscriptionStopRequest,
} from "../../../packages/domain/src/transcription.ts";

import type {
  ClaudeFullEditRequest,
  ClaudeSelection,
  ClaudeThreadProjectRequest,
  ClaudeThreadSendRequest,
  ClaudeThreadView,
  ClaudeView,
} from "../../../packages/domain/src/claude-view.ts";

export type Reply<T> = { ok: true; value: T } | { ok: false; message: string };
export interface DesktopBridge {
  getClaude(): Promise<Reply<ClaudeView>>;
  checkClaude(): Promise<Reply<ClaudeView>>;
  signInClaude(): Promise<Reply<ClaudeView>>;
  cancelClaudeSignIn(): Promise<Reply<ClaudeView>>;
  signOutClaude(): Promise<Reply<ClaudeView>>;
  selectClaudeModel(value: ClaudeSelection): Promise<Reply<ClaudeView>>;
  selectClaudeRoughCutModel(value: ClaudeSelection): Promise<Reply<ClaudeView>>;
  openClaudeInstallGuide(): Promise<Reply<null>>;
  getClaudeThread(
    request: ClaudeThreadProjectRequest,
  ): Promise<Reply<ClaudeThreadView>>;
  openClaudeThread(
    request: ClaudeThreadProjectRequest,
  ): Promise<Reply<ClaudeThreadView>>;
  sendClaudeThread(
    request: ClaudeThreadSendRequest,
  ): Promise<Reply<ClaudeThreadView>>;
  interruptClaudeThread(
    request: ClaudeThreadProjectRequest,
  ): Promise<Reply<ClaudeThreadView>>;
  startClaudeFullEdit(
    request: ClaudeFullEditRequest,
  ): Promise<Reply<ClaudeThreadView>>;
  undoClaudeFullEdit(
    request: ClaudeThreadProjectRequest,
  ): Promise<Reply<ClaudeThreadView>>;
  getApiThread(request: ApiThreadProjectRequest): Promise<Reply<ApiThreadView>>;
  openApiThread(
    request: ApiThreadProjectRequest,
  ): Promise<Reply<ApiThreadView>>;
  sendApiThread(request: ApiThreadSendRequest): Promise<Reply<ApiThreadView>>;
  interruptApiThread(
    request: ApiThreadProjectRequest,
  ): Promise<Reply<ApiThreadView>>;
  getTranscription(
    request: TranscriptionJobRequest,
  ): Promise<Reply<TranscriptionProjectView>>;
  startTranscription(
    request: TranscriptionProjectRequest,
  ): Promise<Reply<TranscriptionProjectView>>;
  stopTranscription(
    request: TranscriptionStopRequest,
  ): Promise<Reply<TranscriptionProjectView>>;
  getApiProviders(): Promise<Reply<ApiProvidersView>>;
  connectApiProvider(
    request: ApiProviderConnectRequest,
  ): Promise<Reply<ApiProvidersView>>;
  removeApiProvider(
    request: ApiProviderRequest,
  ): Promise<Reply<ApiProvidersView>>;
  selectApiProviderModel(
    request: ApiProviderModelRequest,
  ): Promise<Reply<ApiProvidersView>>;
  getCodex(): Promise<Reply<CodexView>>;
  reconnectCodex(): Promise<Reply<CodexView>>;
  loginCodex(): Promise<Reply<CodexView>>;
  loginCodexDeviceCode(): Promise<Reply<DeviceLoginDetails>>;
  openCodexDeviceVerification(): Promise<Reply<null>>;
  cancelCodexLogin(): Promise<Reply<CodexView>>;
  logoutCodex(): Promise<Reply<CodexView>>;
  selectCodexModel(value: CodexSelection): Promise<Reply<CodexView>>;
  getCodexThread(
    request: CodexThreadProjectRequest,
  ): Promise<Reply<CodexThreadView>>;
  openCodexThread(
    request: CodexThreadProjectRequest,
  ): Promise<Reply<CodexThreadView>>;
  sendCodexThread(
    request: CodexThreadSendRequest,
  ): Promise<Reply<CodexThreadView>>;
  interruptCodexThread(
    request: CodexThreadProjectRequest,
  ): Promise<Reply<CodexThreadView>>;
  getPlayback(request: PlaybackProjectRequest): Promise<Reply<PlaybackView>>;
  applyManualZoom(request: ManualZoomRequest): Promise<Reply<ProjectDraftView>>;
  applyManualGraphic(
    request: ManualGraphicRequest,
  ): Promise<Reply<ProjectDraftView>>;
  removeManualGraphic(
    request: ManualGraphicRemoveRequest,
  ): Promise<Reply<ProjectDraftView>>;
  applyManualLayout(
    request: ManualLayoutRequest,
  ): Promise<Reply<ProjectDraftView>>;
  removeManualLayout(
    request: ManualLayoutRemoveRequest,
  ): Promise<Reply<ProjectDraftView>>;
  getCamera(request: CameraRequest): Promise<Reply<CameraView>>;
  /** Opens a file dialog; resolves with the unchanged view when cancelled. */
  chooseCamera(request: CameraRequest): Promise<Reply<CameraView>>;
  setCameraOffset(request: CameraOffsetRequest): Promise<Reply<CameraView>>;
  /** Lines the camera up with the recording from their sound or file times. */
  alignCamera(request: CameraRequest): Promise<Reply<CameraAlignView>>;
  getAudioTracks(request: AudioTracksRequest): Promise<Reply<AudioTracksView>>;
  setAudioTracks(
    request: AudioTracksSetRequest,
  ): Promise<Reply<AudioTracksView>>;
  removeCamera(request: CameraRequest): Promise<Reply<CameraView>>;
  applyManualTransition(
    request: ManualTransitionRequest,
  ): Promise<Reply<ProjectDraftView>>;
  removeManualTransition(
    request: ManualTransitionRemoveRequest,
  ): Promise<Reply<ProjectDraftView>>;
  applyManualSpeed(
    request: ManualSpeedRequest,
  ): Promise<Reply<ProjectDraftView>>;
  removeManualZoom(
    request: ManualZoomRemoveRequest,
  ): Promise<Reply<ProjectDraftView>>;
  /** Plays a marked range first as well, or removes it (ADR 0033). */
  applyManualColdOpen(
    request: ManualColdOpenRequest,
  ): Promise<Reply<ProjectDraftView>>;
  getAudioSettings(
    request: AudioSettingsRequest,
  ): Promise<Reply<AudioSettings>>;
  setAudioSettings(request: AudioSettingsUpdate): Promise<Reply<AudioSettings>>;
  getSounds(request: SoundsRequest): Promise<Reply<SoundsView>>;
  /** Cached peak summary of a recording's audio for the timeline lane. */
  getWaveform(request: WaveformRequest): Promise<Reply<WaveformView>>;
  /** Opens a file dialog; resolves with the unchanged view when cancelled. */
  addSound(request: SoundAddRequest): Promise<Reply<SoundsView>>;
  updateSound(request: SoundUpdateRequest): Promise<Reply<SoundsView>>;
  removeSound(request: SoundRemoveRequest): Promise<Reply<SoundsView>>;
  getShortClips(request: ShortProjectRequest): Promise<Reply<ShortClipsView>>;
  findShortClips(request: ShortProjectRequest): Promise<Reply<ShortClipsView>>;
  discardShortClip(request: ShortClipRequest): Promise<Reply<ShortClipsView>>;
  exportShortClip(request: ShortExportRequest): Promise<Reply<ShortClipsView>>;
  cancelShortClip(request: ShortProjectRequest): Promise<Reply<ShortClipsView>>;
  exportAllShortClips(
    request: ShortExportAllRequest,
  ): Promise<Reply<ShortClipsView>>;
  revealShortClip(request: ShortLibraryRequest): Promise<Reply<ShortClipsView>>;
  forgetShortClip(request: ShortLibraryRequest): Promise<Reply<ShortClipsView>>;
  pickShortClips(request: ShortProjectRequest): Promise<Reply<ShortClipsView>>;
  getCaptionSettings(
    request: CaptionSettingsRequest,
  ): Promise<Reply<CaptionSettings>>;
  setCaptionSettings(
    request: CaptionSettingsUpdate,
  ): Promise<Reply<CaptionSettings>>;
  getRecordingDevices(): Promise<Reply<RecordingDevices>>;
  getCameraPreview(
    request: CameraPreviewRequest,
  ): Promise<Reply<CameraPreviewView>>;
  checkRecording(
    request: RecordingStartRequest,
  ): Promise<Reply<RecordingCheckView>>;
  getRecordingLevels(
    request: RecordingLevelsRequest,
  ): Promise<Reply<RecordingLevelsView>>;
  getRecording(): Promise<Reply<RecordingView>>;
  startRecording(request: RecordingStartRequest): Promise<Reply<RecordingView>>;
  pickRecordingRegion(
    request: RecordingRegionRequest,
  ): Promise<Reply<RecordingRegionResult>>;
  /** Opens a native folder dialog in main; the page never sends a path. */
  chooseRecordingsFolder(): Promise<Reply<RecordingFolderView>>;
  /** Goes back to the app's own recordings folder. */
  resetRecordingsFolder(): Promise<Reply<RecordingFolderView>>;
  getInterruptedRecordings(): Promise<Reply<InterruptedTakes>>;
  recoverRecording(
    request: InterruptedTakeRequest,
  ): Promise<Reply<RecordingView>>;
  discardInterruptedRecording(
    request: InterruptedTakeRequest,
  ): Promise<Reply<InterruptedTakes>>;
  /**
   * Drops a marker at the take's current media time, with an optional note of
   * at most 200 characters; the reply is the live view (its `markers` is the
   * count). Only while recording or paused, otherwise the view is unchanged.
   */
  markRecording(request: RecordingMarkRequest): Promise<Reply<RecordingView>>;
  /**
   * The optional OBS bridge (B6, docs/urushi/B6-OBS-BRIDGE.md): the person's
   * own OBS on this computer through obs-websocket v5. Off until connected;
   * the host is always 127.0.0.1 and the password never comes back in a view.
   */
  getObs(): Promise<Reply<ObsView>>;
  connectObs(request: ObsConnectRequest): Promise<Reply<ObsView>>;
  disconnectObs(): Promise<Reply<ObsView>>;
  startObs(): Promise<Reply<ObsView>>;
  /** Stops OBS's recording and returns once the finished file is imported. */
  stopObs(): Promise<Reply<ObsView>>;
  pauseObs(): Promise<Reply<ObsView>>;
  resumeObs(): Promise<Reply<ObsView>>;
  markObs(request: RecordingMarkRequest): Promise<Reply<ObsView>>;
  /**
   * OpenScreen as a recorder (ADR 0034): the person's installed OpenScreen,
   * driven through its windowless command line. Stopping returns once the
   * finished take is imported as a normal recording.
   */
  getOpenscreen(): Promise<Reply<OpenscreenView>>;
  getOpenscreenSources(): Promise<Reply<OpenscreenSourcesView>>;
  startOpenscreen(
    request: OpenscreenStartRequest,
  ): Promise<Reply<OpenscreenView>>;
  stopOpenscreen(): Promise<Reply<OpenscreenView>>;
  /**
   * Records a five-second test take with exactly these settings, measures it
   * and returns the one-line result; `take_id` names the copy the page plays
   * from `recording-test/<take_id>/preview`. The test is refused like a real
   * take (no room, a missing device), is never imported and its files are
   * deleted by `clearRecordingTest`, a new test or a real take.
   */
  testRecording(
    request: RecordingStartRequest,
  ): Promise<Reply<RecordingTestView>>;
  /** Stops a running test and deletes the test take's files. */
  clearRecordingTest(): Promise<Reply<RecordingTestView>>;
  pauseRecording(): Promise<Reply<RecordingView>>;
  resumeRecording(): Promise<Reply<RecordingView>>;
  stopRecording(): Promise<Reply<RecordingView>>;
  cancelRecording(): Promise<Reply<RecordingView>>;
  getMagicWand(request: MagicWandProjectRequest): Promise<Reply<MagicWandView>>;
  startMagicWand(request: MagicWandStartRequest): Promise<Reply<MagicWandView>>;
  stopMagicWand(
    request: MagicWandProjectRequest,
  ): Promise<Reply<MagicWandView>>;
  getExport(request: ExportProjectRequest): Promise<Reply<ExportView>>;
  startExport(request: ExportStartRequest): Promise<Reply<ExportView>>;
  cancelExport(request: ExportProjectRequest): Promise<Reply<ExportView>>;
  resetExport(request: ExportProjectRequest): Promise<Reply<ExportView>>;
  revealExport(request: ExportProjectRequest): Promise<Reply<null>>;
  openExport(request: ExportProjectRequest): Promise<Reply<null>>;
  getRenderQueue(request: RenderQueueRequest): Promise<Reply<RenderQueueView>>;
  /** Adds exports (after the user picks one folder); the explicit action. */
  enqueueRenders(
    request: RenderQueueEnqueueRequest,
  ): Promise<Reply<RenderQueueView>>;
  cancelRender(request: RenderQueueJobRequest): Promise<Reply<RenderQueueView>>;
  cancelAllRenders(
    request: RenderQueueRequest,
  ): Promise<Reply<RenderQueueView>>;
  clearFinishedRenders(
    request: RenderQueueRequest,
  ): Promise<Reply<RenderQueueView>>;
  /** Shows a finished export in its folder. */
  revealRender(request: RenderQueueJobRequest): Promise<Reply<RenderQueueView>>;
  onRenderQueueChanged(
    listener: (view: Reply<RenderQueueView>) => void,
  ): () => void;
  listProjects(): Promise<Reply<ProjectView[]>>;
  createProject(request: ProjectRequest): Promise<Reply<ProjectView>>;
  createTwoSourceProject(
    request: TwoSourceProjectRequest,
  ): Promise<Reply<ProjectView>>;
  openProject(request: ProjectRequest): Promise<Reply<ProjectView>>;
  closeProject(request: ProjectRequest): Promise<Reply<null>>;
  navigateProject(request: ProjectNavigation): Promise<Reply<ProjectView>>;
  renameProject(request: ProjectRename): Promise<Reply<ProjectView>>;
  deleteProject(request: ProjectRequest): Promise<Reply<null>>;
  listProjectSourceIssues(): Promise<Reply<ProjectSourceIssue[]>>;
  relinkProjectSource(
    request: ProjectRelinkRequest,
  ): Promise<Reply<ProjectRelinkResult>>;
  verifyDraftIntegrity(
    request: ProjectRequest,
  ): Promise<Reply<ProjectDraftIntegrityView>>;
  getEditSummary(
    request: EditSummaryProjectRequest,
  ): Promise<Reply<EditSummaryView>>;
  undoEditSummary(
    request: EditSummaryUndoRequest,
  ): Promise<Reply<ProjectDraftView>>;
  putBackEditSummary(
    request: EditSummaryProjectRequest,
  ): Promise<Reply<ProjectDraftView>>;
  readProjectFrame(
    request: ProjectFrameRequest,
  ): Promise<Reply<ProjectFrameResult>>;
  readProjectStrip(
    request: ProjectStripRequest,
  ): Promise<Reply<ProjectStripResult>>;
  applyManualTrim(request: ManualTrimRequest): Promise<Reply<ProjectDraftView>>;
  applyManualSplit(
    request: ManualSplitRequest,
  ): Promise<Reply<ProjectDraftView>>;
  applyManualRangeCut(
    request: ManualRangeCutRequest,
  ): Promise<Reply<ProjectDraftView>>;
  applyManualRestoreRange(
    request: ManualRestoreRangeRequest,
  ): Promise<Reply<ProjectDraftView>>;
  correctTranscriptWord(
    request: ManualTranscriptCorrectionRequest,
  ): Promise<Reply<ProjectDraftView>>;
  cutTranscriptWords(
    request: ManualTranscriptCutRequest,
  ): Promise<Reply<ProjectDraftView>>;
  undoManualEdit(request: ManualUndoRequest): Promise<Reply<ProjectDraftView>>;
  redoManualEdit(request: ManualRedoRequest): Promise<Reply<ProjectDraftView>>;
  onProjectDraftChanged(
    listener: (reply: Reply<ProjectDraftView>) => void,
  ): () => void;
  /** The assistant moved the app to another step. */
  onProjectStageChanged(
    listener: (reply: Reply<ProjectView>) => void,
  ): () => void;
  /** Which global shortcuts the system refused (another program owns them). */
  getShortcutStatus(): Promise<Reply<ShortcutStatus>>;
  /** A global shortcut was pressed while the app may be out of the way. */
  onShortcut(listener: (id: ShortcutId) => void): () => void;
  /** Publishing text (title, description, chapters, tags, posts) for a video or short. */
  getPublish(request: PublishRequest): Promise<Reply<PublishView>>;
  draftPublish(request: PublishRequest): Promise<Reply<PublishView>>;
  savePublish(request: PublishSaveRequest): Promise<Reply<PublishView>>;
  showPublishFolder(request: PublishRequest): Promise<Reply<PublishView>>;
  savePublishThumbnail(
    request: PublishThumbnailRequest,
  ): Promise<Reply<PublishView>>;
  openYoutube(request: PublishRequest): Promise<Reply<PublishView>>;
  /** Claude writes a publishing package (D4): start the run, read it, accept fields. */
  startPublishProposal(
    request: PublishRequest,
  ): Promise<Reply<PublishProposalView>>;
  getPublishProposal(
    request: PublishRequest,
  ): Promise<Reply<PublishProposalView>>;
  acceptPublishProposal(
    request: PublishProposalAcceptRequest,
  ): Promise<Reply<PublishProposalView>>;
  /** Renders a proposal's thumbnail concept to a 1280x720 JPEG; the answer carries an app:// URL, never a path. */
  renderPublishThumbnail(
    request: PublishThumbnailRenderRequest,
  ): Promise<Reply<PublishThumbnailRenderView>>;
  /** Makes a rendered concept the video's upload thumbnail (`thumbnail.jpg`). */
  usePublishThumbnail(
    request: PublishThumbnailRenderRequest,
  ): Promise<Reply<PublishView>>;
  /** Direct upload to the person's own YouTube channel (needs their own Google client). */
  getYoutubeUpload(request: PublishRequest): Promise<Reply<YoutubeUploadView>>;
  startYoutubeUpload(
    request: YoutubeUploadRequest,
  ): Promise<Reply<YoutubeUploadView>>;
  cancelYoutubeUpload(
    request: PublishRequest,
  ): Promise<Reply<YoutubeUploadView>>;
  disconnectYoutube(request: PublishRequest): Promise<Reply<YoutubeUploadView>>;
  /** Finish and publish (U-013): the explicit request; it never posts anything. */
  startFinish(request: FinishStartRequest): Promise<Reply<FinishView>>;
  getFinish(request: FinishProjectRequest): Promise<Reply<FinishView | null>>;
  /** Starts the one PRIVATE upload a finished run prepared. */
  approveFinish(request: FinishRunRequest): Promise<Reply<FinishView>>;
  cancelFinish(request: FinishRunRequest): Promise<Reply<FinishView>>;
  onFinishChanged(listener: (view: Reply<FinishView>) => void): () => void;
  /** The communities the person posts in (E3): the app never posts, it prepares packages. */
  getRedditCommunities(): Promise<Reply<RedditCommunityList>>;
  saveRedditCommunities(
    value: RedditCommunityList,
  ): Promise<Reply<RedditCommunityList>>;
  getRedditPackages(
    request: RedditPackageRequest,
  ): Promise<Reply<RedditPackagesView>>;
  copyRedditPackage(
    request: RedditCopyRequest,
  ): Promise<Reply<{ copied: true }>>;
  openRedditSubmit(
    request: RedditOpenRequest,
  ): Promise<Reply<{ opened: true }>>;
  getPreferences(): Promise<Reply<Preferences>>;
  setPreferences(value: Preferences): Promise<Reply<Preferences>>;
  /** The creator profile (D1): local standards Magic Edit and the assistant read. */
  getCreatorProfile(): Promise<Reply<CreatorProfile>>;
  /** Saves an edited profile; it must name the revision it was loaded at. */
  saveCreatorProfile(value: CreatorProfile): Promise<Reply<CreatorProfile>>;
  /** Writes the profile to a file chosen in a native dialog; false when cancelled. */
  exportCreatorProfile(): Promise<Reply<{ exported: boolean }>>;
  /** Replaces the profile with a validated file chosen in a native dialog; null when cancelled. */
  importCreatorProfile(): Promise<Reply<CreatorProfile | null>>;
  /** Lessons the app offers after an AI change was undone; nothing is stored until Keep. */
  listLessonProposals(): Promise<Reply<LessonProposal[]>>;
  /** Stores a proposed (or edited) lesson in the profile; returns the saved profile. */
  keepLessonProposal(
    request: LessonKeepRequest,
  ): Promise<Reply<CreatorProfile>>;
  /** Drops a proposal without storing it; returns the proposals still pending. */
  dismissLessonProposal(
    request: LessonDismissRequest,
  ): Promise<Reply<LessonProposal[]>>;
  /** A new lesson proposal appeared. */
  onLessonProposal(listener: (proposal: LessonProposal) => void): () => void;
  /** Read-only tasks, takes, versions and deliverables of a project (D5). */
  getProjectOverview(
    request: ProjectOverviewRequest,
  ): Promise<Reply<ProjectOverviewView>>;
  /** A project's plan (D2); an empty one at revision 0 when none was saved. */
  getPlan(request: PlanGetRequest): Promise<Reply<ProjectPlan>>;
  /** Applies one change to the plan; a stale base revision is refused. */
  updatePlan(request: PlanUpdateRequest): Promise<Reply<ProjectPlan>>;
  /**
   * Links the project's marker notes suggest (a note equal to a shot id or
   * title). Read-only: nothing is linked until the person accepts one.
   */
  suggestPlanLinks(
    request: PlanGetRequest,
  ): Promise<Reply<PlanLinkSuggestions>>;
  listMedia(): Promise<Reply<MediaSummary[]>>;
  importVideo(): Promise<Reply<MediaSummary | null>>;
  readFrame(request: FrameRequest): Promise<Reply<MediaFrame>>;
  readThumbnail(request: ThumbnailRequest): Promise<Reply<MediaFrame>>;
  cancelImport(): Promise<Reply<null>>;
}
export const channels = Object.freeze({
  playbackGet: "playback:get",
  projectManualZoom: "projects:manual-zoom",
  projectManualZoomRemove: "projects:manual-zoom-remove",
  projectManualColdOpen: "projects:manual-cold-open",
  projectManualSpeed: "projects:manual-speed",
  projectManualGraphic: "projects:manual-graphic",
  projectManualGraphicRemove: "projects:manual-graphic-remove",
  projectManualLayout: "projects:manual-layout",
  projectManualLayoutRemove: "projects:manual-layout-remove",
  cameraGet: "camera:get",
  cameraChoose: "camera:choose",
  cameraOffset: "camera:offset",
  cameraAlign: "camera:align",
  audioTracksGet: "media:audio-tracks",
  audioTracksSet: "media:audio-tracks-set",
  cameraRemove: "camera:remove",
  projectManualTransition: "projects:manual-transition",
  projectManualTransitionRemove: "projects:manual-transition-remove",
  audioGet: "audio:get",
  audioSet: "audio:set",
  soundsGet: "sounds:get",
  waveformGet: "waveform:get",
  soundsAdd: "sounds:add",
  soundsUpdate: "sounds:update",
  soundsRemove: "sounds:remove",
  shortsGet: "shorts:get",
  shortsFind: "shorts:find",
  shortsDiscard: "shorts:discard",
  shortsExport: "shorts:export",
  shortsCancel: "shorts:cancel",
  shortsExportAll: "shorts:export-all",
  shortsReveal: "shorts:reveal",
  shortsForget: "shorts:forget",
  shortsPick: "shorts:pick",
  captionsGet: "captions:get",
  captionsSet: "captions:set",
  recordingDevices: "recording:devices",
  recordingCameraPreview: "recording:camera-preview",
  recordingCheck: "recording:check",
  recordingLevels: "recording:levels",
  recordingGet: "recording:get",
  recordingStart: "recording:start",
  recordingPickRegion: "recording:pick-region",
  recordingChooseFolder: "recording:choose-folder",
  recordingResetFolder: "recording:reset-folder",
  recordingInterrupted: "recording:interrupted",
  recordingRecover: "recording:recover",
  recordingDiscardInterrupted: "recording:discard-interrupted",
  recordingMark: "recording:mark",
  obsStatus: "obs:status",
  obsConnect: "obs:connect",
  obsDisconnect: "obs:disconnect",
  obsStart: "obs:start",
  obsStop: "obs:stop",
  obsPause: "obs:pause",
  obsResume: "obs:resume",
  obsMark: "obs:mark",
  openscreenStatus: "openscreen:status",
  openscreenSources: "openscreen:sources",
  openscreenStart: "openscreen:start",
  openscreenStop: "openscreen:stop",
  recordingTest: "recording:test",
  recordingTestClear: "recording:test-clear",
  recordingPause: "recording:pause",
  recordingResume: "recording:resume",
  recordingStop: "recording:stop",
  recordingCancel: "recording:cancel",
  magicGet: "magic:get",
  magicStart: "magic:start",
  magicStop: "magic:stop",
  exportGet: "export:get",
  exportStart: "export:start",
  exportCancel: "export:cancel",
  exportReset: "export:reset",
  exportReveal: "export:reveal",
  exportOpen: "export:open",
  renderQueueGet: "render-queue:get",
  renderQueueEnqueue: "render-queue:enqueue",
  renderQueueCancel: "render-queue:cancel",
  renderQueueCancelAll: "render-queue:cancel-all",
  renderQueueClear: "render-queue:clear",
  renderQueueReveal: "render-queue:reveal",
  renderQueueChanged: "render-queue:changed",
  claudeGet: "claude:get",
  claudeCheck: "claude:check",
  claudeSignIn: "claude:sign-in",
  claudeCancelSignIn: "claude:cancel-sign-in",
  claudeSignOut: "claude:sign-out",
  claudeSelect: "claude:select",
  claudeSelectRoughCut: "claude:select-rough-cut",
  claudeInstallGuide: "claude:install-guide",
  claudeThreadGet: "claude-thread:get",
  claudeThreadOpen: "claude-thread:open",
  claudeThreadSend: "claude-thread:send",
  claudeThreadInterrupt: "claude-thread:interrupt",
  claudeFullEditStart: "claude-thread:full-edit",
  claudeFullEditUndo: "claude-thread:undo-full-edit",
  apiThreadGet: "api-thread:get",
  apiThreadOpen: "api-thread:open",
  apiThreadSend: "api-thread:send",
  apiThreadInterrupt: "api-thread:interrupt",
  transcriptionGet: "transcription:get",
  transcriptionStart: "transcription:start",
  transcriptionStop: "transcription:stop",
  apiProvidersGet: "api-providers:get",
  apiProvidersConnect: "api-providers:connect",
  apiProvidersRemove: "api-providers:remove",
  apiProvidersSelectModel: "api-providers:select-model",
  codexGet: "codex:get",
  codexReconnect: "codex:reconnect",
  codexLogin: "codex:login",
  codexDeviceLogin: "codex:device-login",
  codexDeviceVerification: "codex:device-verification",
  codexCancelLogin: "codex:cancel-login",
  codexLogout: "codex:logout",
  codexSelect: "codex:select",
  codexThreadGet: "codex-thread:get",
  codexThreadOpen: "codex-thread:open",
  codexThreadSend: "codex-thread:send",
  codexThreadInterrupt: "codex-thread:interrupt",
  projectList: "projects:list",
  projectCreate: "projects:create",
  projectCreateTwo: "projects:create-two",
  projectOpen: "projects:open",
  projectClose: "projects:close",
  projectNavigate: "projects:navigate",
  projectRename: "projects:rename",
  projectDelete: "projects:delete",
  projectSourceIssues: "projects:source-issues",
  projectRelink: "projects:relink",
  projectIntegrityCheck: "projects:verify-draft-integrity",
  editSummaryGet: "edit-summary:get",
  editSummaryUndo: "edit-summary:undo",
  editSummaryPutBack: "edit-summary:put-back",
  projectFrame: "projects:frame",
  projectStrip: "projects:strip",
  projectManualTrim: "projects:manual-trim",
  projectManualSplit: "projects:manual-split",
  projectManualRangeCut: "projects:manual-range-cut",
  projectManualRestoreRange: "projects:manual-restore-range",
  projectTranscriptCorrection: "projects:transcript-correction",
  projectTranscriptCut: "projects:transcript-cut",
  projectManualUndo: "projects:manual-undo",
  projectManualRedo: "projects:manual-redo",
  projectDraftChanged: "projects:draft-changed",
  projectStageChanged: "projects:stage-changed",
  publishGet: "publish:get",
  publishDraft: "publish:draft",
  publishSave: "publish:save",
  publishFolder: "publish:folder",
  publishThumbnail: "publish:thumbnail",
  publishStudio: "publish:studio",
  publishProposeStart: "publish:propose-start",
  publishProposal: "publish:proposal",
  publishProposalAccept: "publish:proposal-accept",
  publishThumbnailRender: "publish:thumbnail-render",
  publishThumbnailUse: "publish:thumbnail-use",
  publishYoutubeStatus: "publish:youtube-status",
  publishYoutubeUpload: "publish:youtube-upload",
  publishYoutubeCancel: "publish:youtube-cancel",
  publishYoutubeDisconnect: "publish:youtube-disconnect",
  finishStart: "finish:start",
  finishGet: "finish:get",
  finishApprove: "finish:approve",
  finishCancel: "finish:cancel",
  finishChanged: "finish:changed",
  redditCommunitiesGet: "reddit:communities-get",
  redditCommunitiesSave: "reddit:communities-save",
  redditPackages: "reddit:packages",
  redditCopy: "reddit:copy",
  redditOpenSubmit: "reddit:open-submit",
  shortcutStatus: "shortcuts:status",
  shortcutFired: "shortcuts:fired",
  preferencesGet: "preferences:get",
  preferencesSet: "preferences:set",
  creatorProfileGet: "creator-profile:get",
  creatorProfileSave: "creator-profile:save",
  creatorProfileExport: "creator-profile:export",
  creatorProfileImport: "creator-profile:import",
  creatorProfileLessonProposals: "creator-profile:lesson-proposals",
  creatorProfileLessonKeep: "creator-profile:lesson-keep",
  creatorProfileLessonDismiss: "creator-profile:lesson-dismiss",
  creatorProfileLessonProposed: "creator-profile:lesson-proposed",
  projectOverview: "project:overview",
  planGet: "plan:get",
  planUpdate: "plan:update",
  planSuggestLinks: "plan:suggest-links",
  list: "library:list",
  import: "library:import",
  frame: "library:frame",
  thumbnail: "library:thumbnail",
  cancel: "library:cancel",
});
export function assertEmptyRequest(value: unknown): void {
  if (value !== undefined) throw new Error("Unexpected request parameters");
}
