import {
  assertCodexView,
  assertCodexSelection,
} from "../../../packages/domain/src/codex-view.ts";
import {
  assertClaudeFullEditRequest,
  assertClaudeSelection,
  assertClaudeThreadProjectRequest,
  assertClaudeThreadSendRequest,
  assertClaudeThreadView,
  assertClaudeView,
} from "../../../packages/domain/src/claude-view.ts";
import { assertDeviceLoginDetails } from "../../../packages/domain/src/codex-device-login.ts";
import {
  assertApiProviderConnectRequest,
  assertApiProviderModelRequest,
  assertApiProviderRequest,
  assertApiProvidersView,
} from "../../../packages/domain/src/api-providers.ts";
import {
  assertApiThreadProjectRequest,
  assertApiThreadSendRequest,
  assertApiThreadView,
} from "../../../packages/domain/src/api-thread-view.ts";
import {
  assertTranscriptionJobRequest,
  assertTranscriptionProjectRequest,
  assertTranscriptionProjectView,
  assertTranscriptionStopRequest,
} from "../../../packages/domain/src/transcription.ts";
import {
  assertEditSummaryProjectRequest,
  assertEditSummaryUndoRequest,
  assertEditSummaryView,
} from "../../../packages/domain/src/edit-summary.ts";
import {
  assertCreatorProfile,
  assertCreatorProfileExport,
  assertCreatorProfileImport,
} from "../../../packages/domain/src/creator-profile.ts";
import {
  assertLessonDismissRequest,
  assertLessonKeepRequest,
  assertLessonProposal,
  assertLessonProposals,
} from "../../../packages/domain/src/lesson-proposals.ts";
import {
  assertProjectOverviewRequest,
  assertProjectOverviewView,
} from "../../../packages/domain/src/project-overview.ts";
import {
  assertPlanGetRequest,
  assertPlanLinkSuggestions,
  assertPlanUpdateRequest,
  assertProjectPlan,
} from "../../../packages/domain/src/project-plan.ts";
import { assertPreferences } from "../../../packages/domain/src/preferences.ts";
import {
  assertPublishProposalAcceptRequest,
  assertPublishProposalRequest,
  assertPublishProposalView,
  assertPublishThumbnailRenderRequest,
  assertPublishThumbnailRenderView,
} from "../../../packages/domain/src/publish-proposal.ts";
import {
  assertPublishRequest,
  assertPublishSaveRequest,
  assertPublishThumbnailRequest,
  assertPublishView,
} from "../../../packages/domain/src/publish.ts";
import {
  assertYoutubeUploadRequest,
  assertYoutubeUploadView,
} from "../../../packages/domain/src/youtube-upload.ts";
import {
  assertRedditCommunityList,
  assertRedditCopyRequest,
  assertRedditOpenRequest,
  assertRedditPackageRequest,
  assertRedditPackagesView,
} from "../../../packages/domain/src/reddit-communities.ts";
import {
  assertShortcutStatus,
  isShortcutId,
} from "../../../packages/domain/src/shortcuts.ts";
import {
  assertMagicWandProjectRequest,
  assertMagicWandStartRequest,
  assertMagicWandView,
} from "../../../packages/domain/src/magic-wand-view.ts";
import {
  assertCaptionSettings,
  assertCaptionSettingsRequest,
  assertCaptionSettingsUpdate,
} from "../../../packages/domain/src/captions.ts";
import {
  assertAudioSettings,
  assertAudioSettingsRequest,
  assertAudioSettingsUpdate,
} from "../../../packages/domain/src/audio-settings.ts";
import {
  assertWaveformRequest,
  assertWaveformView,
} from "../../../packages/domain/src/waveform-view.ts";
import {
  assertSoundAddRequest,
  assertSoundRemoveRequest,
  assertSoundUpdateRequest,
  assertSoundsRequest,
  assertSoundsView,
} from "../../../packages/domain/src/sound-view.ts";
import {
  assertCameraAlignView,
  assertCameraOffsetRequest,
  assertCameraRequest,
  assertCameraView,
} from "../../../packages/domain/src/camera-view.ts";
import {
  assertAudioTracksRequest,
  assertAudioTracksSetRequest,
  assertAudioTracksView,
} from "../../../packages/domain/src/audio-tracks-view.ts";
import {
  assertShortClipRequest,
  assertShortClipsView,
  assertShortExportRequest,
  assertShortExportAllRequest,
  assertShortLibraryRequest,
  assertShortProjectRequest,
} from "../../../packages/domain/src/short-clips-view.ts";
import {
  assertPlaybackProjectRequest,
  assertPlaybackView,
} from "../../../packages/domain/src/playback-view.ts";
import {
  assertRecordingCheckView,
  assertRecordingLevelsRequest,
  assertRecordingLevelsView,
} from "../../../packages/domain/src/recording-check.ts";
import {
  assertCameraPreviewRequest,
  assertCameraPreviewView,
  assertRecordingDevices,
  assertRecordingStartRequest,
  assertRecordingRegionRequest,
  assertInterruptedTakes,
  assertInterruptedTakeRequest,
  assertRecordingRegionResult,
  assertRecordingFolderView,
  assertRecordingView,
} from "../../../packages/domain/src/recording-view.ts";
import { assertRecordingMarkRequest } from "../../../packages/domain/src/recording-markers.ts";
import {
  assertObsConnectRequest,
  assertObsView,
} from "../../../packages/domain/src/obs-bridge.ts";
import {
  assertOpenscreenSourcesView,
  assertOpenscreenStartRequest,
  assertOpenscreenView,
} from "../../../packages/domain/src/openscreen.ts";
import { assertRecordingTestView } from "../../../packages/domain/src/recording-test.ts";
import {
  assertExportProjectRequest,
  assertExportStartRequest,
  assertExportView,
} from "../../../packages/domain/src/export-view.ts";
import {
  assertFinishProjectRequest,
  assertFinishRunRequest,
  assertFinishStartRequest,
  assertFinishView,
  assertFinishViewOrNull,
} from "../../../packages/domain/src/finish-view.ts";
import {
  assertRenderQueueEnqueueRequest,
  assertRenderQueueJobRequest,
  assertRenderQueueRequest,
  assertRenderQueueView,
} from "../../../packages/domain/src/render-queue-view.ts";
import {
  assertProjectDraftView,
  assertProjectDraftIntegrityView,
  assertProjectFrameRequest,
  assertProjectFrameResult,
  assertProjectStripRequest,
  assertProjectStripResult,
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
  assertProjectRequest,
  assertTwoSourceProjectRequest,
  assertProjectNavigation,
  assertProjectRename,
  assertProjectRelinkRequest,
  assertProjectRelinkResult,
  assertProjectSourceIssues,
  assertProjectView,
  assertProjectList,
} from "../../../packages/domain/src/project-view.ts";
import { contextBridge, ipcRenderer } from "electron";
import { channels } from "./bridge.ts";
import type { DesktopBridge, Reply } from "./bridge.ts";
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

function assertCopied(value: unknown): void {
  const result = value as { copied?: unknown };
  if (
    !result ||
    typeof result !== "object" ||
    Object.keys(result).join() !== "copied" ||
    result.copied !== true
  )
    throw new Error("Invalid copy result");
}

function assertOpened(value: unknown): void {
  const result = value as { opened?: unknown };
  if (
    !result ||
    typeof result !== "object" ||
    Object.keys(result).join() !== "opened" ||
    result.opened !== true
  )
    throw new Error("Invalid open result");
}

async function invoke<T>(
  channel: string,
  request: unknown,
  validate: (value: unknown) => void,
): Promise<Reply<T>> {
  const result: unknown = await ipcRenderer.invoke(channel, request);
  return reply(result, validate);
}
function reply<T>(
  result: unknown,
  validate: (value: unknown) => void,
): Reply<T> {
  if (!result || typeof result !== "object" || !("ok" in result))
    throw new Error("Invalid desktop response");
  if (
    result.ok === false &&
    Object.keys(result).sort().join() === "message,ok" &&
    "message" in result &&
    typeof result.message === "string" &&
    result.message.length > 0 &&
    result.message.length <= 240
  ) {
    return { ok: false, message: result.message };
  }
  if (
    result.ok !== true ||
    Object.keys(result).sort().join() !== "ok,value" ||
    !("value" in result)
  )
    throw new Error("Invalid desktop response");
  validate(result.value);
  return { ok: true, value: result.value as T };
}
const bridge: DesktopBridge = {
  getApiThread: (request) => {
    assertApiThreadProjectRequest(request);
    return invoke(channels.apiThreadGet, request, assertApiThreadView);
  },
  openApiThread: (request) => {
    assertApiThreadProjectRequest(request);
    return invoke(channels.apiThreadOpen, request, assertApiThreadView);
  },
  sendApiThread: (request) => {
    assertApiThreadSendRequest(request);
    return invoke(channels.apiThreadSend, request, assertApiThreadView);
  },
  interruptApiThread: (request) => {
    assertApiThreadProjectRequest(request);
    return invoke(channels.apiThreadInterrupt, request, assertApiThreadView);
  },
  getTranscription: (request) => {
    assertTranscriptionJobRequest(request);
    return invoke(
      channels.transcriptionGet,
      request,
      assertTranscriptionProjectView,
    );
  },
  startTranscription: (request) => {
    assertTranscriptionProjectRequest(request);
    return invoke(
      channels.transcriptionStart,
      request,
      assertTranscriptionProjectView,
    );
  },
  stopTranscription: (request) => {
    assertTranscriptionStopRequest(request);
    return invoke(
      channels.transcriptionStop,
      request,
      assertTranscriptionProjectView,
    );
  },
  getApiProviders: () =>
    invoke(channels.apiProvidersGet, undefined, assertApiProvidersView),
  connectApiProvider: (request) => {
    assertApiProviderConnectRequest(request);
    return invoke(
      channels.apiProvidersConnect,
      request,
      assertApiProvidersView,
    );
  },
  removeApiProvider: (request) => {
    assertApiProviderRequest(request);
    return invoke(channels.apiProvidersRemove, request, assertApiProvidersView);
  },
  selectApiProviderModel: (request) => {
    assertApiProviderModelRequest(request);
    return invoke(
      channels.apiProvidersSelectModel,
      request,
      assertApiProvidersView,
    );
  },
  getClaude: () => invoke(channels.claudeGet, undefined, assertClaudeView),
  checkClaude: () => invoke(channels.claudeCheck, undefined, assertClaudeView),
  signInClaude: () =>
    invoke(channels.claudeSignIn, undefined, assertClaudeView),
  cancelClaudeSignIn: () =>
    invoke(channels.claudeCancelSignIn, undefined, assertClaudeView),
  signOutClaude: () =>
    invoke(channels.claudeSignOut, undefined, assertClaudeView),
  selectClaudeModel: (value) => {
    assertClaudeSelection(value);
    return invoke(channels.claudeSelect, value, assertClaudeView);
  },
  selectClaudeRoughCutModel: (value) => {
    assertClaudeSelection(value);
    return invoke(channels.claudeSelectRoughCut, value, assertClaudeView);
  },
  openClaudeInstallGuide: () =>
    invoke(channels.claudeInstallGuide, undefined, (value) => {
      if (value !== null) throw new Error("Invalid install guide response");
    }),
  getClaudeThread: (request) => {
    assertClaudeThreadProjectRequest(request);
    return invoke(channels.claudeThreadGet, request, assertClaudeThreadView);
  },
  openClaudeThread: (request) => {
    assertClaudeThreadProjectRequest(request);
    return invoke(channels.claudeThreadOpen, request, assertClaudeThreadView);
  },
  sendClaudeThread: (request) => {
    assertClaudeThreadSendRequest(request);
    return invoke(channels.claudeThreadSend, request, assertClaudeThreadView);
  },
  interruptClaudeThread: (request) => {
    assertClaudeThreadProjectRequest(request);
    return invoke(
      channels.claudeThreadInterrupt,
      request,
      assertClaudeThreadView,
    );
  },
  startClaudeFullEdit: (request) => {
    assertClaudeFullEditRequest(request);
    return invoke(
      channels.claudeFullEditStart,
      request,
      assertClaudeThreadView,
    );
  },
  undoClaudeFullEdit: (request) => {
    assertClaudeThreadProjectRequest(request);
    return invoke(channels.claudeFullEditUndo, request, assertClaudeThreadView);
  },
  getCodex: () => invoke(channels.codexGet, undefined, assertCodexView),
  reconnectCodex: () =>
    invoke(channels.codexReconnect, undefined, assertCodexView),
  loginCodex: () => invoke(channels.codexLogin, undefined, assertCodexView),
  loginCodexDeviceCode: () =>
    invoke(channels.codexDeviceLogin, undefined, assertDeviceLoginDetails),
  openCodexDeviceVerification: () =>
    invoke(channels.codexDeviceVerification, undefined, (value) => {
      if (value !== null)
        throw new Error("Invalid device verification response");
    }),
  cancelCodexLogin: () =>
    invoke(channels.codexCancelLogin, undefined, assertCodexView),
  logoutCodex: () => invoke(channels.codexLogout, undefined, assertCodexView),
  selectCodexModel: (value) => {
    assertCodexSelection(value);
    return invoke(channels.codexSelect, value, assertCodexView);
  },
  getCodexThread: (request) => {
    assertCodexThreadProjectRequest(request);
    return invoke(channels.codexThreadGet, request, assertCodexThreadView);
  },
  openCodexThread: (request) => {
    assertCodexThreadProjectRequest(request);
    return invoke(channels.codexThreadOpen, request, assertCodexThreadView);
  },
  sendCodexThread: (request) => {
    assertCodexThreadSendRequest(request);
    return invoke(channels.codexThreadSend, request, assertCodexThreadView);
  },
  interruptCodexThread: (request) => {
    assertCodexThreadProjectRequest(request);
    return invoke(
      channels.codexThreadInterrupt,
      request,
      assertCodexThreadView,
    );
  },
  getPlayback: (request) => {
    assertPlaybackProjectRequest(request);
    return invoke(channels.playbackGet, request, assertPlaybackView);
  },
  applyManualGraphic: (request) => {
    assertManualGraphicRequest(request);
    return invoke(
      channels.projectManualGraphic,
      request,
      assertProjectDraftView,
    );
  },
  removeManualGraphic: (request) => {
    assertManualGraphicRemoveRequest(request);
    return invoke(
      channels.projectManualGraphicRemove,
      request,
      assertProjectDraftView,
    );
  },
  applyManualLayout: (request) => {
    assertManualLayoutRequest(request);
    return invoke(
      channels.projectManualLayout,
      request,
      assertProjectDraftView,
    );
  },
  removeManualLayout: (request) => {
    assertManualLayoutRemoveRequest(request);
    return invoke(
      channels.projectManualLayoutRemove,
      request,
      assertProjectDraftView,
    );
  },
  getCamera: (request) => {
    assertCameraRequest(request);
    return invoke(channels.cameraGet, request, assertCameraView);
  },
  chooseCamera: (request) => {
    assertCameraRequest(request);
    return invoke(channels.cameraChoose, request, assertCameraView);
  },
  setCameraOffset: (request) => {
    assertCameraOffsetRequest(request);
    return invoke(channels.cameraOffset, request, assertCameraView);
  },
  alignCamera: (request) => {
    assertCameraRequest(request);
    return invoke(channels.cameraAlign, request, assertCameraAlignView);
  },
  getAudioTracks: (request) => {
    assertAudioTracksRequest(request);
    return invoke(channels.audioTracksGet, request, assertAudioTracksView);
  },
  setAudioTracks: (request) => {
    assertAudioTracksSetRequest(request);
    return invoke(channels.audioTracksSet, request, assertAudioTracksView);
  },
  removeCamera: (request) => {
    assertCameraRequest(request);
    return invoke(channels.cameraRemove, request, assertCameraView);
  },
  applyManualTransition: (request) => {
    assertManualTransitionRequest(request);
    return invoke(
      channels.projectManualTransition,
      request,
      assertProjectDraftView,
    );
  },
  removeManualTransition: (request) => {
    assertManualTransitionRemoveRequest(request);
    return invoke(
      channels.projectManualTransitionRemove,
      request,
      assertProjectDraftView,
    );
  },
  applyManualSpeed: (request) => {
    assertManualSpeedRequest(request);
    return invoke(channels.projectManualSpeed, request, assertProjectDraftView);
  },
  applyManualZoom: (request) => {
    assertManualZoomRequest(request);
    return invoke(channels.projectManualZoom, request, assertProjectDraftView);
  },
  applyManualColdOpen: (request) => {
    assertManualColdOpenRequest(request);
    return invoke(
      channels.projectManualColdOpen,
      request,
      assertProjectDraftView,
    );
  },
  removeManualZoom: (request) => {
    assertManualZoomRemoveRequest(request);
    return invoke(
      channels.projectManualZoomRemove,
      request,
      assertProjectDraftView,
    );
  },
  getAudioSettings: (request) => {
    assertAudioSettingsRequest(request);
    return invoke(channels.audioGet, request, assertAudioSettings);
  },
  setAudioSettings: (request) => {
    assertAudioSettingsUpdate(request);
    return invoke(channels.audioSet, request, assertAudioSettings);
  },
  getSounds: (request) => {
    assertSoundsRequest(request);
    return invoke(channels.soundsGet, request, assertSoundsView);
  },
  getWaveform: (request) => {
    assertWaveformRequest(request);
    return invoke(channels.waveformGet, request, assertWaveformView);
  },
  addSound: (request) => {
    assertSoundAddRequest(request);
    return invoke(channels.soundsAdd, request, assertSoundsView);
  },
  updateSound: (request) => {
    assertSoundUpdateRequest(request);
    return invoke(channels.soundsUpdate, request, assertSoundsView);
  },
  removeSound: (request) => {
    assertSoundRemoveRequest(request);
    return invoke(channels.soundsRemove, request, assertSoundsView);
  },
  getShortClips: (request) => {
    assertShortProjectRequest(request);
    return invoke(channels.shortsGet, request, assertShortClipsView);
  },
  findShortClips: (request) => {
    assertShortProjectRequest(request);
    return invoke(channels.shortsFind, request, assertShortClipsView);
  },
  discardShortClip: (request) => {
    assertShortClipRequest(request);
    return invoke(channels.shortsDiscard, request, assertShortClipsView);
  },
  exportShortClip: (request) => {
    assertShortExportRequest(request);
    return invoke(channels.shortsExport, request, assertShortClipsView);
  },
  cancelShortClip: (request) => {
    assertShortProjectRequest(request);
    return invoke(channels.shortsCancel, request, assertShortClipsView);
  },
  exportAllShortClips: (request) => {
    assertShortExportAllRequest(request);
    return invoke(channels.shortsExportAll, request, assertShortClipsView);
  },
  revealShortClip: (request) => {
    assertShortLibraryRequest(request);
    return invoke(channels.shortsReveal, request, assertShortClipsView);
  },
  forgetShortClip: (request) => {
    assertShortLibraryRequest(request);
    return invoke(channels.shortsForget, request, assertShortClipsView);
  },
  pickShortClips: (request) => {
    assertShortProjectRequest(request);
    return invoke(channels.shortsPick, request, assertShortClipsView);
  },
  getCaptionSettings: (request) => {
    assertCaptionSettingsRequest(request);
    return invoke(channels.captionsGet, request, assertCaptionSettings);
  },
  setCaptionSettings: (request) => {
    assertCaptionSettingsUpdate(request);
    return invoke(channels.captionsSet, request, assertCaptionSettings);
  },
  getRecordingDevices: () =>
    invoke(channels.recordingDevices, undefined, assertRecordingDevices),
  getCameraPreview: (request) => {
    assertCameraPreviewRequest(request);
    return invoke(
      channels.recordingCameraPreview,
      request,
      assertCameraPreviewView,
    );
  },
  checkRecording: (request) => {
    assertRecordingStartRequest(request);
    return invoke(channels.recordingCheck, request, assertRecordingCheckView);
  },
  getRecordingLevels: (request) => {
    assertRecordingLevelsRequest(request);
    return invoke(channels.recordingLevels, request, assertRecordingLevelsView);
  },
  getRecording: () =>
    invoke(channels.recordingGet, undefined, assertRecordingView),
  getInterruptedRecordings: () =>
    invoke(channels.recordingInterrupted, undefined, assertInterruptedTakes),
  recoverRecording: (request) => {
    assertInterruptedTakeRequest(request);
    return invoke(channels.recordingRecover, request, assertRecordingView);
  },
  discardInterruptedRecording: (request) => {
    assertInterruptedTakeRequest(request);
    return invoke(
      channels.recordingDiscardInterrupted,
      request,
      assertInterruptedTakes,
    );
  },
  pickRecordingRegion: (request) => {
    assertRecordingRegionRequest(request);
    return invoke(
      channels.recordingPickRegion,
      request,
      assertRecordingRegionResult,
    );
  },
  chooseRecordingsFolder: () =>
    invoke(
      channels.recordingChooseFolder,
      undefined,
      assertRecordingFolderView,
    ),
  resetRecordingsFolder: () =>
    invoke(channels.recordingResetFolder, undefined, assertRecordingFolderView),
  startRecording: (request) => {
    assertRecordingStartRequest(request);
    return invoke(channels.recordingStart, request, assertRecordingView);
  },
  markRecording: (request) => {
    assertRecordingMarkRequest(request);
    return invoke(channels.recordingMark, request, assertRecordingView);
  },
  getObs: () => invoke(channels.obsStatus, undefined, assertObsView),
  connectObs: (request) => {
    assertObsConnectRequest(request);
    return invoke(channels.obsConnect, request, assertObsView);
  },
  disconnectObs: () => invoke(channels.obsDisconnect, undefined, assertObsView),
  startObs: () => invoke(channels.obsStart, undefined, assertObsView),
  stopObs: () => invoke(channels.obsStop, undefined, assertObsView),
  pauseObs: () => invoke(channels.obsPause, undefined, assertObsView),
  resumeObs: () => invoke(channels.obsResume, undefined, assertObsView),
  markObs: (request) => {
    assertRecordingMarkRequest(request);
    return invoke(channels.obsMark, request, assertObsView);
  },
  getOpenscreen: () =>
    invoke(channels.openscreenStatus, undefined, assertOpenscreenView),
  getOpenscreenSources: () =>
    invoke(channels.openscreenSources, undefined, assertOpenscreenSourcesView),
  startOpenscreen: (request) => {
    assertOpenscreenStartRequest(request);
    return invoke(channels.openscreenStart, request, assertOpenscreenView);
  },
  stopOpenscreen: () =>
    invoke(channels.openscreenStop, undefined, assertOpenscreenView),
  testRecording: (request) => {
    assertRecordingStartRequest(request);
    return invoke(channels.recordingTest, request, assertRecordingTestView);
  },
  clearRecordingTest: () =>
    invoke(channels.recordingTestClear, undefined, assertRecordingTestView),
  pauseRecording: () =>
    invoke(channels.recordingPause, undefined, assertRecordingView),
  resumeRecording: () =>
    invoke(channels.recordingResume, undefined, assertRecordingView),
  stopRecording: () =>
    invoke(channels.recordingStop, undefined, assertRecordingView),
  cancelRecording: () =>
    invoke(channels.recordingCancel, undefined, assertRecordingView),
  getMagicWand: (request) => {
    assertMagicWandProjectRequest(request);
    return invoke(channels.magicGet, request, assertMagicWandView);
  },
  startMagicWand: (request) => {
    assertMagicWandStartRequest(request);
    return invoke(channels.magicStart, request, assertMagicWandView);
  },
  stopMagicWand: (request) => {
    assertMagicWandProjectRequest(request);
    return invoke(channels.magicStop, request, assertMagicWandView);
  },
  getExport: (request) => {
    assertExportProjectRequest(request);
    return invoke(channels.exportGet, request, assertExportView);
  },
  startExport: (request) => {
    assertExportStartRequest(request);
    return invoke(channels.exportStart, request, assertExportView);
  },
  cancelExport: (request) => {
    assertExportProjectRequest(request);
    return invoke(channels.exportCancel, request, assertExportView);
  },
  resetExport: (request) => {
    assertExportProjectRequest(request);
    return invoke(channels.exportReset, request, assertExportView);
  },
  revealExport: (request) => {
    assertExportProjectRequest(request);
    return invoke(channels.exportReveal, request, (value) => {
      if (value !== null) throw new Error("Invalid export response");
    });
  },
  openExport: (request) => {
    assertExportProjectRequest(request);
    return invoke(channels.exportOpen, request, (value) => {
      if (value !== null) throw new Error("Invalid export response");
    });
  },
  listProjects: () =>
    invoke(channels.projectList, undefined, assertProjectList),
  createProject: (request) => {
    assertProjectRequest(request);
    return invoke(channels.projectCreate, request, assertProjectView);
  },
  createTwoSourceProject: (request) => {
    assertTwoSourceProjectRequest(request);
    return invoke(channels.projectCreateTwo, request, assertProjectView);
  },
  openProject: (request) => {
    assertProjectRequest(request);
    return invoke(channels.projectOpen, request, assertProjectView);
  },
  closeProject: (request) => {
    assertProjectRequest(request);
    return invoke(channels.projectClose, request, (value) => {
      if (value !== null) throw new Error("Invalid response");
    });
  },
  navigateProject: (request) => {
    assertProjectNavigation(request);
    return invoke(channels.projectNavigate, request, assertProjectView);
  },
  renameProject: (request) => {
    assertProjectRename(request);
    return invoke(channels.projectRename, request, assertProjectView);
  },
  deleteProject: (request) => {
    assertProjectRequest(request);
    return invoke(channels.projectDelete, request, (value) => {
      if (value !== null) throw new Error("Invalid response");
    });
  },
  listProjectSourceIssues: () =>
    invoke(channels.projectSourceIssues, undefined, assertProjectSourceIssues),
  relinkProjectSource: (request) => {
    assertProjectRelinkRequest(request);
    return invoke(channels.projectRelink, request, assertProjectRelinkResult);
  },
  verifyDraftIntegrity: (request) => {
    assertProjectRequest(request);
    return invoke(
      channels.projectIntegrityCheck,
      request,
      assertProjectDraftIntegrityView,
    );
  },
  getEditSummary: (request) => {
    assertEditSummaryProjectRequest(request);
    return invoke(channels.editSummaryGet, request, assertEditSummaryView);
  },
  undoEditSummary: (request) => {
    assertEditSummaryUndoRequest(request);
    return invoke(channels.editSummaryUndo, request, assertProjectDraftView);
  },
  putBackEditSummary: (request) => {
    assertEditSummaryProjectRequest(request);
    return invoke(channels.editSummaryPutBack, request, assertProjectDraftView);
  },
  readProjectFrame: (request) => {
    assertProjectFrameRequest(request);
    return invoke(channels.projectFrame, request, assertProjectFrameResult);
  },
  readProjectStrip: (request) => {
    assertProjectStripRequest(request);
    return invoke(channels.projectStrip, request, assertProjectStripResult);
  },
  applyManualTrim: (request) => {
    assertManualTrimRequest(request);
    return invoke(channels.projectManualTrim, request, assertProjectDraftView);
  },
  applyManualSplit: (request) => {
    assertManualSplitRequest(request);
    return invoke(channels.projectManualSplit, request, assertProjectDraftView);
  },
  applyManualRangeCut: (request) => {
    assertManualRangeCutRequest(request);
    return invoke(
      channels.projectManualRangeCut,
      request,
      assertProjectDraftView,
    );
  },
  applyManualRestoreRange: (request) => {
    assertManualRestoreRangeRequest(request);
    return invoke(
      channels.projectManualRestoreRange,
      request,
      assertProjectDraftView,
    );
  },
  correctTranscriptWord: (request) => {
    assertManualTranscriptCorrectionRequest(request);
    return invoke(
      channels.projectTranscriptCorrection,
      request,
      assertProjectDraftView,
    );
  },
  cutTranscriptWords: (request) => {
    assertManualTranscriptCutRequest(request);
    return invoke(
      channels.projectTranscriptCut,
      request,
      assertProjectDraftView,
    );
  },
  undoManualEdit: (request) => {
    assertManualUndoRequest(request);
    return invoke(channels.projectManualUndo, request, assertProjectDraftView);
  },
  redoManualEdit: (request) => {
    assertManualRedoRequest(request);
    return invoke(channels.projectManualRedo, request, assertProjectDraftView);
  },
  onProjectDraftChanged: (listener) => {
    if (typeof listener !== "function")
      throw new Error("Invalid project listener");
    const receive = (_event: Electron.IpcRendererEvent, value: unknown) => {
      listener(reply(value, assertProjectDraftView));
    };
    ipcRenderer.on(channels.projectDraftChanged, receive);
    return () =>
      ipcRenderer.removeListener(channels.projectDraftChanged, receive);
  },
  onProjectStageChanged: (listener) => {
    if (typeof listener !== "function")
      throw new Error("Invalid project listener");
    const receive = (_event: Electron.IpcRendererEvent, value: unknown) => {
      listener(reply(value, assertProjectView));
    };
    ipcRenderer.on(channels.projectStageChanged, receive);
    return () =>
      ipcRenderer.removeListener(channels.projectStageChanged, receive);
  },
  getRenderQueue: (request) => {
    assertRenderQueueRequest(request);
    return invoke(channels.renderQueueGet, request, assertRenderQueueView);
  },
  enqueueRenders: (request) => {
    assertRenderQueueEnqueueRequest(request);
    return invoke(channels.renderQueueEnqueue, request, assertRenderQueueView);
  },
  cancelRender: (request) => {
    assertRenderQueueJobRequest(request);
    return invoke(channels.renderQueueCancel, request, assertRenderQueueView);
  },
  cancelAllRenders: (request) => {
    assertRenderQueueRequest(request);
    return invoke(
      channels.renderQueueCancelAll,
      request,
      assertRenderQueueView,
    );
  },
  clearFinishedRenders: (request) => {
    assertRenderQueueRequest(request);
    return invoke(channels.renderQueueClear, request, assertRenderQueueView);
  },
  revealRender: (request) => {
    assertRenderQueueJobRequest(request);
    return invoke(channels.renderQueueReveal, request, assertRenderQueueView);
  },
  onRenderQueueChanged: (listener) => {
    if (typeof listener !== "function")
      throw new Error("Invalid render queue listener");
    const receive = (_event: Electron.IpcRendererEvent, value: unknown) => {
      listener(reply(value, assertRenderQueueView));
    };
    ipcRenderer.on(channels.renderQueueChanged, receive);
    return () =>
      ipcRenderer.removeListener(channels.renderQueueChanged, receive);
  },
  getPublish: (request) => {
    assertPublishRequest(request);
    return invoke(channels.publishGet, request, assertPublishView);
  },
  draftPublish: (request) => {
    assertPublishRequest(request);
    return invoke(channels.publishDraft, request, assertPublishView);
  },
  savePublish: (request) => {
    assertPublishSaveRequest(request);
    return invoke(channels.publishSave, request, assertPublishView);
  },
  showPublishFolder: (request) => {
    assertPublishRequest(request);
    return invoke(channels.publishFolder, request, assertPublishView);
  },
  savePublishThumbnail: (request) => {
    assertPublishThumbnailRequest(request);
    return invoke(channels.publishThumbnail, request, assertPublishView);
  },
  openYoutube: (request) => {
    assertPublishRequest(request);
    return invoke(channels.publishStudio, request, assertPublishView);
  },
  startPublishProposal: (request) => {
    assertPublishProposalRequest(request);
    return invoke(
      channels.publishProposeStart,
      request,
      assertPublishProposalView,
    );
  },
  getPublishProposal: (request) => {
    assertPublishProposalRequest(request);
    return invoke(channels.publishProposal, request, assertPublishProposalView);
  },
  acceptPublishProposal: (request) => {
    assertPublishProposalAcceptRequest(request);
    return invoke(
      channels.publishProposalAccept,
      request,
      assertPublishProposalView,
    );
  },
  renderPublishThumbnail: (request) => {
    assertPublishThumbnailRenderRequest(request);
    return invoke(
      channels.publishThumbnailRender,
      request,
      assertPublishThumbnailRenderView,
    );
  },
  usePublishThumbnail: (request) => {
    assertPublishThumbnailRenderRequest(request);
    return invoke(channels.publishThumbnailUse, request, assertPublishView);
  },
  getYoutubeUpload: (request) => {
    assertPublishRequest(request);
    return invoke(
      channels.publishYoutubeStatus,
      request,
      assertYoutubeUploadView,
    );
  },
  startYoutubeUpload: (request) => {
    assertYoutubeUploadRequest(request);
    return invoke(
      channels.publishYoutubeUpload,
      request,
      assertYoutubeUploadView,
    );
  },
  cancelYoutubeUpload: (request) => {
    assertPublishRequest(request);
    return invoke(
      channels.publishYoutubeCancel,
      request,
      assertYoutubeUploadView,
    );
  },
  disconnectYoutube: (request) => {
    assertPublishRequest(request);
    return invoke(
      channels.publishYoutubeDisconnect,
      request,
      assertYoutubeUploadView,
    );
  },
  startFinish: (request) => {
    assertFinishStartRequest(request);
    return invoke(channels.finishStart, request, assertFinishView);
  },
  getFinish: (request) => {
    assertFinishProjectRequest(request);
    return invoke(channels.finishGet, request, assertFinishViewOrNull);
  },
  approveFinish: (request) => {
    assertFinishRunRequest(request);
    return invoke(channels.finishApprove, request, assertFinishView);
  },
  cancelFinish: (request) => {
    assertFinishRunRequest(request);
    return invoke(channels.finishCancel, request, assertFinishView);
  },
  onFinishChanged: (listener) => {
    if (typeof listener !== "function")
      throw new Error("Invalid finish listener");
    const receive = (_event: Electron.IpcRendererEvent, value: unknown) => {
      listener(reply(value, assertFinishView));
    };
    ipcRenderer.on(channels.finishChanged, receive);
    return () => ipcRenderer.removeListener(channels.finishChanged, receive);
  },
  getRedditCommunities: () =>
    invoke(channels.redditCommunitiesGet, undefined, assertRedditCommunityList),
  saveRedditCommunities: (value) => {
    assertRedditCommunityList(value);
    return invoke(
      channels.redditCommunitiesSave,
      value,
      assertRedditCommunityList,
    );
  },
  getRedditPackages: (request) => {
    assertRedditPackageRequest(request);
    return invoke(channels.redditPackages, request, assertRedditPackagesView);
  },
  copyRedditPackage: (request) => {
    assertRedditCopyRequest(request);
    return invoke(channels.redditCopy, request, assertCopied);
  },
  openRedditSubmit: (request) => {
    assertRedditOpenRequest(request);
    return invoke(channels.redditOpenSubmit, request, assertOpened);
  },
  getShortcutStatus: () =>
    invoke(channels.shortcutStatus, undefined, assertShortcutStatus),
  onShortcut: (listener) => {
    if (typeof listener !== "function")
      throw new Error("Invalid shortcut listener");
    const receive = (_event: Electron.IpcRendererEvent, value: unknown) => {
      if (isShortcutId(value)) listener(value);
    };
    ipcRenderer.on(channels.shortcutFired, receive);
    return () => ipcRenderer.removeListener(channels.shortcutFired, receive);
  },
  getPreferences: () =>
    invoke(channels.preferencesGet, undefined, assertPreferences),
  setPreferences: (value) => {
    assertPreferences(value);
    return invoke(channels.preferencesSet, value, assertPreferences);
  },
  getCreatorProfile: () =>
    invoke(channels.creatorProfileGet, undefined, assertCreatorProfile),
  saveCreatorProfile: (value) => {
    assertCreatorProfile(value);
    return invoke(channels.creatorProfileSave, value, assertCreatorProfile);
  },
  exportCreatorProfile: () =>
    invoke(
      channels.creatorProfileExport,
      undefined,
      assertCreatorProfileExport,
    ),
  importCreatorProfile: () =>
    invoke(
      channels.creatorProfileImport,
      undefined,
      assertCreatorProfileImport,
    ),
  listLessonProposals: () =>
    invoke(
      channels.creatorProfileLessonProposals,
      undefined,
      assertLessonProposals,
    ),
  keepLessonProposal: (request) => {
    assertLessonKeepRequest(request);
    return invoke(
      channels.creatorProfileLessonKeep,
      request,
      assertCreatorProfile,
    );
  },
  dismissLessonProposal: (request) => {
    assertLessonDismissRequest(request);
    return invoke(
      channels.creatorProfileLessonDismiss,
      request,
      assertLessonProposals,
    );
  },
  onLessonProposal: (listener) => {
    if (typeof listener !== "function")
      throw new Error("Invalid lesson listener");
    const receive = (_event: Electron.IpcRendererEvent, value: unknown) => {
      assertLessonProposal(value);
      listener(value);
    };
    ipcRenderer.on(channels.creatorProfileLessonProposed, receive);
    return () =>
      ipcRenderer.removeListener(
        channels.creatorProfileLessonProposed,
        receive,
      );
  },
  getProjectOverview: (request) => {
    assertProjectOverviewRequest(request);
    return invoke(channels.projectOverview, request, assertProjectOverviewView);
  },
  getPlan: (request) => {
    assertPlanGetRequest(request);
    return invoke(channels.planGet, request, assertProjectPlan);
  },
  updatePlan: (request) => {
    assertPlanUpdateRequest(request);
    return invoke(channels.planUpdate, request, assertProjectPlan);
  },
  suggestPlanLinks: (request) => {
    assertPlanGetRequest(request);
    return invoke(
      channels.planSuggestLinks,
      request,
      assertPlanLinkSuggestions,
    );
  },
  listMedia: () => invoke(channels.list, undefined, assertMediaList),
  importVideo: () =>
    invoke(channels.import, undefined, (value) => {
      if (value !== null) assertMediaSummary(value);
    }),
  readFrame: (request) => {
    assertFrameRequest(request);
    return invoke(channels.frame, request, assertMediaFrame);
  },
  readThumbnail: (request) => {
    assertThumbnailRequest(request);
    return invoke(channels.thumbnail, request, assertThumbnail);
  },
  cancelImport: () =>
    invoke(channels.cancel, undefined, (value) => {
      if (value !== null) throw new Error("Invalid response");
    }),
};
contextBridge.exposeInMainWorld("desktop", Object.freeze(bridge));
