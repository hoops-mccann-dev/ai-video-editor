import { setupCodexSettings } from "./codex-settings.ts";
import { setupShortcutsSettings } from "./shortcuts-settings.ts";
import { acceleratorFromEvent } from "../../../packages/domain/src/shortcuts.ts";
import {
  nextMarker,
  previousMarker,
} from "../../../packages/domain/src/marker-lane.ts";
import { iconElement, setupIcons } from "./icons.ts";
import { setupBrandMark } from "./brand-mark.ts";
import { setupTimelineStrip } from "./timeline-strip.ts";
import { coldOpenLimits } from "../../../packages/domain/src/cold-open.ts";
import { setupDidList, setupToolPopovers } from "./refine.ts";
import { setupCaptions } from "./captions-panel.ts";
import { setupShortsPanel } from "./shorts-panel.ts";
import { setupAudioPanel } from "./audio-panel.ts";
import { setupSoundPanel } from "./sound-panel.ts";
import { setupSoundPreview } from "./sound-preview.ts";
import { mediaRect, setupZoomPreview } from "./zoom-preview.ts";
import { setupGraphicsPreview } from "./graphics-preview.ts";
import { setupTransitionTools } from "./transition-tools.ts";
import { setupCameraTools } from "./camera-tools.ts";
import { setupCameraPreview } from "./camera-preview.ts";
import {
  zoomAt,
  zoomLimits,
  zoomWindow,
  type ZoomInterval,
} from "../../../packages/domain/src/zoom.ts";
import { setupExportPanel } from "./export-panel.ts";
import { setupDonePanel } from "./done-panel.ts";
import { setupPublishDialog } from "./publish-panel.ts";
import { setupPlayback } from "./playback.ts";
import { setupMagicPanel } from "./magic-panel.ts";
import { setupAutoPanel } from "./auto-panel.ts";
import {
  applyRememberedTheme,
  applyTheme,
  rememberTheme,
  setupThemeSettings,
} from "./theme-settings.ts";
import { defaultThemeChoice } from "../../../packages/domain/src/theme.ts";
import { setupRecordPanel } from "./record-panel.ts";
import { reconcileProjectDraft } from "./project-draft.ts";
import {
  pollTranscriptionView,
  transcriptionModelNote,
} from "./transcription-state.ts";
import { assertPreferences } from "../../../packages/domain/src/preferences.ts";
import {
  analyzeSpokenCandidates,
  createDefaultSpokenCandidatePolicy,
  spokenCandidateContext,
} from "../../../packages/domain/src/spoken-candidates.ts";
import type { DesktopBridge, Reply } from "../src/bridge.ts";
import type {
  MediaFrame,
  MediaSummary,
} from "../../../packages/domain/src/library.ts";
import { projectStages } from "../../../packages/domain/src/project-view.ts";
import type {
  ProjectDraftView,
  ProjectStage,
  ProjectView,
} from "../../../packages/domain/src/project-view.ts";
import type { CodexThreadView } from "../../../packages/domain/src/codex-thread-view.ts";
import type { ApiThreadView } from "../../../packages/domain/src/api-thread-view.ts";
import type { ApiProviderId } from "../../../packages/domain/src/api-providers.ts";
import type { MagicWandProvider } from "../../../packages/domain/src/magic-wand-view.ts";
import type { ClaudeThreadView } from "../../../packages/domain/src/claude-view.ts";
import type {
  SpokenCandidate,
  SpokenCandidateReport,
  SpokenCandidateWordExcerpt,
} from "../../../packages/domain/src/spoken-candidates.ts";
import { mapSourceTimeToOutputTime } from "../../../packages/domain/src/source-output-map.ts";
import type {
  TranscriptWord,
  TranscriptionProjectView,
  TranscriptionSourceResult,
} from "../../../packages/domain/src/transcription.ts";
applyRememberedTheme();
declare global {
  interface Window {
    desktop: DesktopBridge;
  }
}
/**
 * Pixel bytes of a frame. A preview frame is tens of megabytes of base64, so
 * the built-in decoder is used where Chromium has it.
 */
function framePixels(base64: string): Uint8ClampedArray<ArrayBuffer> {
  const native = (
    Uint8Array as unknown as {
      fromBase64?: (text: string) => Uint8Array<ArrayBuffer>;
    }
  ).fromBase64;
  if (native) {
    const bytes = native(base64);
    return new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.length);
  }
  const text = atob(base64);
  const bytes = new Uint8ClampedArray(text.length);
  for (let index = 0; index < text.length; index++)
    bytes[index] = text.charCodeAt(index);
  return bytes;
}

function element<T extends HTMLElement>(id: string): T {
  const value = document.getElementById(id);
  if (!value) throw new Error("Missing control");
  return value as T;
}
setupIcons();
setupBrandMark(element("brand-mark"));
const home = element("home"),
  viewer = element("viewer"),
  back = element<HTMLButtonElement>("back");
const importButton = element<HTMLButtonElement>("import"),
  addFootageButton = element<HTMLButtonElement>("add-footage"),
  appendProgress = element("append-progress"),
  progress = element("progress"),
  error = element("error");
const seek = element<HTMLInputElement>("seek"),
  canvas = element<HTMLCanvasElement>("frame");
const previous = element<HTMLButtonElement>("previous"),
  next = element<HTMLButtonElement>("next");
const editActions = element("edit-actions"),
  editClip = element("edit-clip"),
  trimStart = element<HTMLButtonElement>("trim-start"),
  trimEnd = element<HTMLButtonElement>("trim-end"),
  splitClip = element<HTMLButtonElement>("split-clip"),
  undoEdit = element<HTMLButtonElement>("undo-edit"),
  redoEdit = element<HTMLButtonElement>("redo-edit"),
  markerPrev = element<HTMLButtonElement>("marker-prev"),
  markerNext = element<HTMLButtonElement>("marker-next"),
  markInButton = element<HTMLButtonElement>("mark-in"),
  markOutButton = element<HTMLButtonElement>("mark-out"),
  cutSelection = element("cut-selection"),
  cutRangeButton = element<HTMLButtonElement>("cut-range"),
  clearMarksButton = element<HTMLButtonElement>("clear-marks"),
  restoreToggleButton = element<HTMLButtonElement>("restore-toggle"),
  restoreForm = element("restore-form"),
  restoreSource = element<HTMLSelectElement>("restore-source"),
  restoreSourceStart = element<HTMLInputElement>("restore-source-start"),
  restoreSourceEnd = element<HTMLInputElement>("restore-source-end"),
  restoreSubmit = element<HTMLButtonElement>("restore-submit"),
  restoreError = element("restore-error"),
  zoomAdd = element<HTMLButtonElement>("zoom-add"),
  zoomControls = element("zoom-controls"),
  zoomScale = element<HTMLSelectElement>("zoom-scale"),
  zoomTarget = element<HTMLButtonElement>("zoom-target"),
  zoomRemove = element<HTMLButtonElement>("zoom-remove"),
  zoomHint = element("zoom-hint"),
  coldOpenAdd = element<HTMLButtonElement>("cold-open-add"),
  coldOpenRemove = element<HTMLButtonElement>("cold-open-remove"),
  speedSelect = element<HTMLSelectElement>("speed"),
  speedScope = element("speed-scope");
const transitionTools = setupTransitionTools({
  add: element<HTMLButtonElement>("transition-add"),
  remove: element<HTMLButtonElement>("transition-remove"),
  kind: element<HTMLSelectElement>("transition-kind"),
  length: element<HTMLSelectElement>("transition-length"),
  position: () => Number(seek.value),
  busy: () => manualEditPending || navigating,
  time: (us) => time(us),
  run: (work, failure, seekUs) => runManualEdit(work, failure, seekUs),
});
const cameraTools = setupCameraTools({
  root: element("camera-tools"),
  add: element<HTMLButtonElement>("camera-add"),
  remove: element<HTMLButtonElement>("camera-remove"),
  layout: element<HTMLSelectElement>("camera-layout"),
  corner: element<HTMLSelectElement>("camera-corner"),
  size: element<HTMLSelectElement>("camera-size"),
  shape: element<HTMLSelectElement>("camera-shape"),
  apply: element<HTMLButtonElement>("camera-apply"),
  removeChange: element<HTMLButtonElement>("camera-remove-change"),
  earlier: element<HTMLButtonElement>("camera-earlier"),
  later: element<HTMLButtonElement>("camera-later"),
  status: element("camera-status"),
  position: () => Number(seek.value),
  busy: () => manualEditPending || navigating,
  time: (us) => time(us),
  project: () => activeProject,
  changed: (view) => {
    cameraPreview.setCamera(view);
    refreshZoom();
  },
  fail: (message) => showError(message),
  run: (work, failure, seekUs) => runManualEdit(work, failure, seekUs),
});
const autoEditActions = element("auto-edit-actions"),
  transcribeLocalButton = element<HTMLButtonElement>("transcribe-local"),
  stopTranscriptionButton = element<HTMLButtonElement>("stop-transcription"),
  transcriptionDisclosure = element("transcription-disclosure"),
  transcriptionProgress = element<HTMLProgressElement>(
    "transcription-progress",
  ),
  transcriptionStatus = element("transcription-status"),
  transcriptionError = element("transcription-error"),
  transcriptResults = element<HTMLDetailsElement>("transcript-results"),
  transcriptSummary = element("transcript-summary"),
  transcriptLanguageNote = element("transcript-language-note"),
  transcriptContent = element("transcript-content"),
  reviewSpeechCuesButton = element<HTMLButtonElement>("review-speech-cues"),
  speechCandidateResults = element<HTMLDetailsElement>(
    "speech-candidate-results",
  ),
  speechCandidateSummary = element("speech-candidate-summary"),
  speechCandidateError = element("speech-candidate-error"),
  speechCandidateContent = element("speech-candidate-content");
const transcriptLines = element("transcript-lines"),
  transcriptEmpty = element("transcript-empty"),
  transcriptSelectionText = element("transcript-selection-text"),
  transcriptEditSourceLabel = element("transcript-edit-source-label");
transcriptLines.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  const stamp = target.closest<HTMLElement>("[data-seek]");
  if (stamp) {
    requestFrame(Number(stamp.dataset.seek));
    return;
  }
  const word = target.closest<HTMLElement>("[data-word]");
  if (word) chooseTranscriptWord(word, event.shiftKey);
});
const transcriptEditPanel = element("transcript-edit-panel"),
  transcriptEditSource = element<HTMLSelectElement>("transcript-edit-source"),
  transcriptWordFilter = element<HTMLInputElement>("transcript-word-filter"),
  transcriptEditWord = element<HTMLSelectElement>("transcript-edit-word"),
  transcriptCutStart = element<HTMLSelectElement>("transcript-cut-start"),
  transcriptCutEnd = element<HTMLSelectElement>("transcript-cut-end"),
  transcriptCutButton = element<HTMLButtonElement>("transcript-cut-submit"),
  transcriptCorrectionInput = element<HTMLInputElement>(
    "transcript-correction-input",
  ),
  saveTranscriptCorrectionButton = element<HTMLButtonElement>(
    "save-transcript-correction",
  ),
  transcriptEditNote = element("transcript-edit-note"),
  transcriptCorrectionStatus = element("transcript-correction-status"),
  transcriptCorrectionError = element("transcript-correction-error"),
  transcriptCutStatus = element("transcript-cut-status"),
  transcriptCutError = element("transcript-cut-error");
let selected: MediaSummary | undefined;
let selectedButton: HTMLButtonElement | undefined;
let requestedTime: number | undefined;
let decoding = false;
let selectionGeneration = 0;
let seekGeneration = 0;
let activeProject: ProjectView | undefined;
let routeGeneration = 0;
let loadingHome = 0;
let navigating = false;
let addingFootage = false;
let manualEditPending = false;
/** Review's simple screen is showing, or the complete editor over it. */
let fullEditor = false;
let markHead: string | undefined;
let markInUs: number | undefined;
let markOutUs: number | undefined;
/** Waiting for a click on the preview to choose a zoom's target. */
let zoomPicking:
  | { head: string; startUs: number; endUs: number; zoom?: ZoomInterval }
  | undefined;
/** Length of a zoom added without marks, starting at the playhead. */
const defaultZoomUs = 2_000_000;
let restoreSourceProjectId: string | undefined;
let restoreHead: string | undefined;
let restoreRangeOpen = false;
let restoreRangeIssue: string | null = null;
let transcriptionView: TranscriptionProjectView | undefined;
let transcriptionErrorMessage: string | null = null;
let transcriptionRequestPending = false;
let transcriptionActionPending = false;
let transcriptionPollTimer: number | undefined;
let transcriptRenderKey = "";
let speechCandidateProjectId: string | undefined;
let speechCandidateContextKey: string | undefined;
let speechCandidateGroups:
  | Array<{
      result: TranscriptionSourceResult;
      report: SpokenCandidateReport;
    }>
  | undefined;
let speechCandidateIssue: string | null = null;
let transcriptEditSourceProjectId: string | undefined;
let transcriptWordRenderKey = "";
let transcriptCorrectionIssue: string | null = null;
let transcriptCorrectionMessage: string | null = null;
let transcriptCorrectionPending = false;
let transcriptCutIssue: string | null = null;
let transcriptCutMessage: string | null = null;
let transcriptCutPending = false;
/**
 * The steps shown in the step bar. Done is a screen, not a step: it follows
 * Export and every step then reads as finished.
 */
const stageLabels: Record<Exclude<ProjectStage, "done">, string> = {
  record_import: "Import",
  auto_edit: "Magic Edit",
  edit: "Review",
  clips: "Clips",
  export: "Export",
};
type StepStage = keyof typeof stageLabels;
const nextStepButton = element<HTMLButtonElement>("next-step-button");
const actionBar = element("action-bar"),
  actionSecondary = element<HTMLButtonElement>("action-secondary"),
  fullEditorBar = element("full-editor-bar"),
  fullEditorDone = element<HTMLButtonElement>("full-editor-done"),
  refineTools = element("refine-tools"),
  rtTrim = element<HTMLButtonElement>("rt-trim"),
  rtTrimStart = element<HTMLButtonElement>("rt-trim-start"),
  rtTrimEnd = element<HTMLButtonElement>("rt-trim-end"),
  rtSplit = element<HTMLButtonElement>("rt-split"),
  rtDelete = element<HTMLButtonElement>("rt-delete"),
  rtCaptions = element<HTMLButtonElement>("rt-captions"),
  rtMusic = element<HTMLButtonElement>("rt-music"),
  rtVolume = element<HTMLButtonElement>("rt-volume"),
  refineUndo = element<HTMLButtonElement>("refine-undo"),
  refineRedo = element<HTMLButtonElement>("refine-redo");
/** What the secondary button of the action bar does for the current step. */
let secondaryAction: (() => void) | undefined;
let nextStepTarget: ProjectStage | undefined;
nextStepButton.addEventListener("click", () => {
  if (nextStepTarget) void navigate(nextStepTarget);
});
const stageSelect = element<HTMLSelectElement>("stage-select");
const stageButtons = new Map<StepStage, HTMLButtonElement>();
for (const stage of Object.keys(stageLabels) as StepStage[]) {
  const button = document.createElement("button");
  // The name stays the stage's own; the number is decoration.
  button.setAttribute("aria-label", stageLabels[stage]);
  const number = document.createElement("span");
  number.className = "step-number";
  number.setAttribute("aria-hidden", "true");
  const text = document.createElement("span");
  text.className = "step-text";
  text.setAttribute("aria-hidden", "true");
  text.textContent = stageLabels[stage];
  button.append(number, text);
  button.addEventListener("click", () => {
    void navigate(stage);
  });
  element("stage-buttons").append(button);
  stageButtons.set(stage, button);
  const option = document.createElement("option");
  option.value = stage;
  option.textContent = stageLabels[stage];
  stageSelect.append(option);
}
stageSelect.addEventListener("change", () => {
  const value = stageSelect.value as ProjectStage;
  renderStage();
  void navigate(value);
});
/** Whether Magic Edit has changes in the open video. */
let magicEditRan = false;
/** A passed step has a check; Magic Edit only when it changed the video. */
function markSteps(): void {
  const order = [...projectStages];
  const current = activeProject ? order.indexOf(activeProject.stage) : -1;
  for (const [stage, button] of stageButtons) {
    const index = order.indexOf(stage);
    const done = index < current && (stage !== "auto_edit" || magicEditRan);
    button.classList.toggle("done", done);
    const number = button.querySelector(".step-number");
    if (number) number.textContent = done ? "✓" : String(index + 1);
  }
}
function renderStage(): void {
  if (activeProject?.stage !== "edit") fullEditor = false;
  viewer.dataset.stage = activeProject?.stage ?? "";
  viewer.dataset.editor =
    activeProject?.stage === "edit" ? (fullEditor ? "full" : "simple") : "";
  fullEditorBar.hidden = !fullEditor;
  element("project-navigation").hidden = !activeProject || fullEditor;
  addFootageButton.hidden =
    !activeProject || activeProject.stage !== "record_import";
  // Shown but off, with the reason, once more footage cannot be added.
  const footageLimit =
    activeProject?.sources !== undefined
      ? "This project already has two recordings, the most it can hold."
      : (activeProject?.draft.sequence ?? 0) !== 0
        ? "Footage can be added before the first edit."
        : "";
  addFootageButton.title = footageLimit;
  addFootageButton.disabled = addingFootage || navigating || !!footageLimit;
  stageSelect.disabled = navigating;
  if (activeProject && activeProject.stage !== "done")
    stageSelect.value = activeProject.stage;
  for (const [stage, button] of stageButtons) {
    button.disabled = navigating;
    if (activeProject?.stage === stage)
      button.setAttribute("aria-current", "step");
    else button.removeAttribute("aria-current");
  }
  markSteps();
  // One clear way forward from the steps that have nothing else to do.
  const forward =
    activeProject?.stage === "record_import"
      ? (["auto_edit", "Continue"] as const)
      : activeProject?.stage === "edit"
        ? (["clips", "Continue"] as const)
        : null;
  element("next-step").hidden = !forward;
  // The arrow is the app's own icon, centred by the button, not a text glyph
  // from a fallback font (which sat below the label).
  nextStepButton.textContent = forward?.[1] ?? "";
  if (forward) nextStepButton.append(iconElement("arrow-right"));
  nextStepButton.disabled = navigating;
  nextStepTarget = forward?.[0];
  const stage = activeProject?.stage;
  const secondary =
    stage === "edit" && !fullEditor
      ? ([openFullEditor, "Open full editor"] as const)
      : stage === "auto_edit"
        ? ([
            () => void navigate("edit"),
            (activeProject?.draft.sequence ?? 0) > 0 ? "Continue" : "Skip",
          ] as const)
        : stage === "clips"
          ? ([
              () => void navigate("export"),
              clipsSaved > 0 ? "Continue" : "Skip",
            ] as const)
          : undefined;
  secondaryAction = secondary?.[0];
  actionSecondary.hidden = !secondary;
  actionSecondary.textContent = secondary?.[1] ?? "";
  actionSecondary.disabled = navigating;
  // Each step's primary action sits in the bar; the panels show and hide them.
  element("auto-all-actions").hidden = stage !== "auto_edit";
  if (stage !== "export") {
    element("export-start").hidden = true;
    element("export-enqueue").hidden = true;
  }
  element("shorts-export-all").hidden = stage !== "clips";
  syncActionBar();
  renderEditTools();
  renderStagePanels();
  renderTranscriptionActions();
  renderTranscriptEditor();
}
/** The bar shows while any of its buttons does, and never in the full editor. */
function syncActionBar(): void {
  const showing = [...actionBar.querySelectorAll("button")].some((button) => {
    for (
      let node: HTMLElement | null = button;
      node && node !== actionBar;
      node = node.parentElement
    )
      if (node.hidden) return false;
    return true;
  });
  const hidden = fullEditor || !showing;
  if (actionBar.hidden !== hidden) actionBar.hidden = hidden;
}
new MutationObserver(syncActionBar).observe(actionBar, {
  attributes: true,
  attributeFilter: ["hidden"],
  subtree: true,
});
function openFullEditor(): void {
  if (activeProject?.stage !== "edit" || navigating) return;
  popovers.closeAll();
  fullEditor = true;
  // Every tool is in view: nothing is folded away in the complete editor.
  element<HTMLDetailsElement>("edit-more").open = true;
  element<HTMLDetailsElement>("transcript-edit-details").open = true;
  renderStage();
  fullEditorDone.focus();
}
function closeFullEditor(): void {
  fullEditor = false;
  renderStage();
  actionSecondary.focus();
}
actionSecondary.addEventListener("click", () => secondaryAction?.());
fullEditorDone.addEventListener("click", closeFullEditor);
/** The clips of the edit itself: without the repeats of the cold open. */
function bodyClips(project: ProjectView): NonNullable<ProjectView["clips"]> {
  return (project.clips ?? []).filter((clip) => !clip.coldOpen);
}
function currentClip(): NonNullable<ProjectView["clips"]>[number] | undefined {
  if (!activeProject?.clips) return undefined;
  const position = Number(seek.value);
  return bodyClips(activeProject).find(
    (clip) => position >= clip.timelineStartUs && position < clip.timelineEndUs,
  );
}
function currentHeadKey(project: ProjectView): string {
  return `${project.id}:${project.draft.id}:${project.draft.sequence}:${project.draft.timelineSha256}`;
}
function secondsTextToMicroseconds(value: string): number | undefined {
  const match = /^(?:(\d+)(?:\.(\d{1,6}))?|\.(\d{1,6}))$/u.exec(value.trim());
  if (!match) return undefined;
  const whole = BigInt(match[1] ?? "0"),
    fraction = BigInt((match[2] ?? match[3] ?? "").padEnd(6, "0") || "0"),
    total = whole * 1_000_000n + fraction;
  return total <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(total) : undefined;
}
function restoreSources(project: ProjectView): MediaSummary[] {
  return project.sources ?? [project.source];
}
function populateRestoreSources(project: ProjectView): void {
  if (restoreSourceProjectId === project.id) return;
  restoreSource.replaceChildren();
  for (const source of restoreSources(project)) {
    const option = document.createElement("option");
    option.value = source.id;
    option.textContent = source.name;
    restoreSource.append(option);
  }
  restoreSourceProjectId = project.id;
}
function publishVideo(project: ProjectView, opener: HTMLElement): void {
  publishDialog.open({
    projectId: project.id,
    kind: "video",
    subjectId: project.id,
    name: project.name,
    opener,
    pictureAtUs: Math.round(project.timeline.durationUs * 0.1),
  });
}
const exportPanel = setupExportPanel({
  completed: () => void navigate("done"),
  publish: publishVideo,
});
let pictureQueue: Promise<unknown> = Promise.resolve();
/** One picture at a time, so the player always finds a free frame reader. */
function projectPicture(timeUs: number): Promise<HTMLCanvasElement | null> {
  const project = activeProject?.id;
  const next = pictureQueue.then(() =>
    activeProject?.id === project ? readPicture(timeUs) : null,
  );
  pictureQueue = next.catch(() => undefined);
  return next;
}
/**
 * Small pictures for the clip cards, kept for the current draft: the list is
 * drawn again on every progress update and must not read them again.
 */
let clipPictureDraft = "";
const clipPictures = new Map<number, Promise<HTMLCanvasElement | null>>();
async function clipPicture(timeUs: number): Promise<HTMLCanvasElement | null> {
  const draft = activeProject?.draft.timelineSha256 ?? "";
  if (draft !== clipPictureDraft) {
    clipPictures.clear();
    clipPictureDraft = draft;
  }
  let small = clipPictures.get(timeUs);
  if (!small) {
    small = projectPicture(timeUs).then((full) => {
      if (full) return copyPicture(full, 640);
      if (clipPictureDraft === draft) clipPictures.delete(timeUs);
      return null;
    });
    clipPictures.set(timeUs, small);
  }
  const picture = await small;
  return picture ? copyPicture(picture, 640) : null;
}
function copyPicture(
  source: HTMLCanvasElement,
  maxWidth: number,
): HTMLCanvasElement {
  const scale = Math.min(1, maxWidth / source.width);
  const copy = document.createElement("canvas");
  copy.width = Math.round(source.width * scale);
  copy.height = Math.round(source.height * scale);
  copy.setAttribute("aria-hidden", "true");
  copy.getContext("2d")?.drawImage(source, 0, 0, copy.width, copy.height);
  return copy;
}
async function readPicture(timeUs: number): Promise<HTMLCanvasElement | null> {
  const project = activeProject;
  if (!project) return null;
  const at = Math.min(
    Math.max(0, Math.round(timeUs)),
    Math.max(0, project.timeline.durationUs - 1),
  );
  const reply = await window.desktop
    .readProjectFrame({
      projectId: project.id,
      draftId: project.draft.id,
      baseRevisionId: project.draft.baseRevisionId,
      expectedSequence: project.draft.sequence,
      expectedTimelineSha256: project.draft.timelineSha256,
      timelineTimeUs: at,
    })
    .catch(() => null);
  if (!reply?.ok || reply.value.status !== "ready") return null;
  const frame = reply.value.frame;
  const picture = document.createElement("canvas");
  picture.width = frame.width;
  picture.height = frame.height;
  picture.setAttribute("aria-hidden", "true");
  picture
    .getContext("2d")
    ?.putImageData(
      new ImageData(framePixels(frame.rgbaBase64), frame.width, frame.height),
      0,
      0,
    );
  return picture;
}
const publishDialog = setupPublishDialog({ picture: projectPicture });
const donePanel = setupDonePanel({
  publish: publishVideo,
  thumbnail: (mediaId, name) => thumbnail(mediaId, name),
  goTo: (stage) => void navigate(stage),
  home: () => back.click(),
  importAnother: () => {
    back.click();
    importButton.click();
  },
});
/** End of a short clip being previewed; playback stops there. */
let previewEndUs: number | undefined;
/** How many short clips this project has saved; Clips then offers Continue. */
let clipsSaved = 0;
const shortsPanel = setupShortsPanel({
  publish: (clipId, title, startUs, opener) => {
    const project = activeProject;
    if (!project) return;
    publishDialog.open({
      projectId: project.id,
      kind: "short",
      subjectId: clipId,
      name: title,
      opener,
      pictureAtUs: startUs + 200_000,
    });
  },
  saved: (count) => {
    if (count === clipsSaved) return;
    clipsSaved = count;
    renderStage();
  },
  picture: clipPicture,
  preview: (startUs, endUs) => {
    playback.stop();
    requestFrame(startUs);
    previewEndUs = endUs;
    // Play once the start frame is requested; playback reads the position.
    setTimeout(() => {
      if (!playback.playing()) playback.toggle();
    }, 50);
  },
});
/** The panels of the steps that are not Magic Edit or Review. */
function renderStagePanels(): void {
  // Export, Clips and the Done screen stay fully usable beside the assistant
  // and the source details: they have their own room (ADR 0031).
  exportPanel.render(activeProject, activeProject?.stage === "export");
  donePanel.render(activeProject, activeProject?.stage === "done");
  shortsPanel.render(activeProject, activeProject?.stage === "clips");
  element("clips-actions").hidden = activeProject?.stage !== "clips";
}
function transcriptionRunning(
  view: TranscriptionProjectView | undefined,
): boolean {
  return (
    !!view &&
    ["preparing", "downloading_model", "transcribing"].includes(view.job.status)
  );
}
function updateTranscriptionText(
  view: TranscriptionProjectView | undefined,
): void {
  const project = activeProject;
  const results = view && view.project_id === project?.id ? view.results : [];
  const key = `${project?.draft.sequence ?? -1}|${results
    .map((result) => `${result.source_id}:${result.transcript.transcript_id}`)
    .join("|")}`;
  if (key === transcriptRenderKey) return;
  transcriptRenderKey = key;
  transcriptContent.replaceChildren();
  if (results.length === 0) return;
  const sources = project?.sources ?? (project ? [project.source] : []);
  for (const result of results) {
    const block = document.createElement("section");
    const name = document.createElement("strong");
    const transcript = document.createElement("pre");
    name.textContent =
      sources.find((source) => source.id === result.source_id)?.name ??
      "Transcript";
    transcript.textContent =
      result.transcript.segments
        .map((segment) =>
          joinCorrectedTranscriptWords(
            result.source_id,
            result.transcript.transcript_id,
            segment.words,
          ),
        )
        .join(" ") || "No words were recognized.";
    block.append(name, transcript);
    transcriptContent.append(block);
  }
}
function correctedTranscriptWordText(
  sourceId: string,
  transcriptId: string,
  wordId: string,
  originalText: string,
): string {
  return (
    activeProject?.transcriptEdits?.find(
      (edit) =>
        edit.source_id === sourceId &&
        edit.transcript_id === transcriptId &&
        edit.word_id === wordId,
    )?.replacement_text ?? originalText
  );
}
function joinCorrectedTranscriptWords(
  sourceId: string,
  transcriptId: string,
  words: TranscriptionProjectView["results"][number]["transcript"]["segments"][number]["words"],
): string {
  return joinTranscriptTokens(
    words.map((word) =>
      correctedTranscriptWordText(
        sourceId,
        transcriptId,
        word.word_id,
        word.text,
      ),
    ),
  );
}
function joinOriginalTranscriptWords(words: readonly TranscriptWord[]): string {
  return joinTranscriptTokens(words.map((word) => word.text));
}
function joinTranscriptTokens(tokens: readonly string[]): string {
  let result = "";
  for (const text of tokens) {
    const token = text.trim();
    if (!token) continue;
    if (/^[,.;:!?…%)}\]»”’]+$/u.test(token) || /^[([{«“‘]/u.test(token))
      result = result.trimEnd() + token;
    else result = result ? `${result} ${token}` : token;
  }
  return result.trim();
}
function speechCandidateKey(
  view: TranscriptionProjectView | undefined,
): string | undefined {
  if (!view) return undefined;
  return [
    view.project_id,
    ...view.results.map(
      (result) =>
        `${result.source_id}:${result.transcript.transcript_id}:${result.analysis.source_sha256}:${result.transcript.language}`,
    ),
  ].join("|");
}
function speechCandidateLabel(candidate: SpokenCandidate): string {
  const kindLabels: Record<SpokenCandidate["kind"], string> = {
    filler: "Filler",
    false_start: "False start",
    repeated_take: "Repeated phrase",
    self_correction: "Possible correction",
    editor_cue: "Spoken editor cue",
    long_pause: "Long pause",
  };
  const disposition =
    candidate.disposition === "protected"
      ? "Protected"
      : candidate.disposition === "context_only"
        ? "Context only"
        : "Review";
  return `${kindLabels[candidate.kind]} · ${disposition}`;
}
function formatSpeechCandidateExcerpt(
  excerpt: SpokenCandidateWordExcerpt,
): string {
  const leading = joinOriginalTranscriptWords(excerpt.leadingWords);
  if (!excerpt.truncated) return leading;
  const trailing = joinOriginalTranscriptWords(excerpt.trailingWords);
  return [leading, trailing].filter(Boolean).join(" … ");
}
function speechCandidateExcerpts(
  result: TranscriptionSourceResult,
  candidate: SpokenCandidate,
): { matched: string; earlierOccurrence: string | null } {
  if (!candidate.start_word_id || !candidate.end_word_id)
    return {
      matched: "Silence context; no transcript words are attached.",
      earlierOccurrence: null,
    };
  const context = spokenCandidateContext(result.transcript, candidate);
  if (!context)
    return {
      matched: "Transcript context is unavailable.",
      earlierOccurrence: null,
    };
  return {
    matched:
      formatSpeechCandidateExcerpt(context.excerpt) ||
      "Transcript context is unavailable.",
    earlierOccurrence: context.earlierOccurrence
      ? formatSpeechCandidateExcerpt(context.earlierOccurrence) || null
      : null,
  };
}
function clearSpeechCandidateReview(): void {
  speechCandidateProjectId = undefined;
  speechCandidateContextKey = undefined;
  speechCandidateGroups = undefined;
  speechCandidateIssue = null;
  speechCandidateResults.open = false;
  speechCandidateResults.hidden = true;
  speechCandidateContent.replaceChildren();
  speechCandidateError.textContent = "";
  speechCandidateError.hidden = true;
}
function renderSpeechCandidateReview(
  view: TranscriptionProjectView | undefined,
): void {
  const project = activeProject;
  const currentView = view?.project_id === project?.id ? view : undefined;
  const currentKey = speechCandidateKey(currentView);
  if (
    speechCandidateProjectId !== undefined &&
    (speechCandidateProjectId !== project?.id ||
      (currentKey !== undefined && speechCandidateContextKey !== currentKey))
  )
    clearSpeechCandidateReview();

  const visible = project?.stage === "auto_edit";
  const completed =
    visible &&
    currentView?.job.status === "completed" &&
    currentView.results.length > 0;
  reviewSpeechCuesButton.hidden = !completed;
  reviewSpeechCuesButton.disabled =
    !completed || navigating || transcriptionActionPending;
  reviewSpeechCuesButton.textContent = speechCandidateGroups
    ? "Refresh speech cues"
    : "Review speech cues";

  const reportVisible =
    completed &&
    speechCandidateProjectId === project?.id &&
    speechCandidateContextKey === currentKey &&
    (speechCandidateGroups !== undefined || speechCandidateIssue !== null);
  speechCandidateResults.hidden = !reportVisible;
  speechCandidateError.textContent = speechCandidateIssue ?? "";
  speechCandidateError.hidden = !reportVisible || !speechCandidateIssue;
  if (!reportVisible || !speechCandidateGroups || !project) return;

  const candidateCount = speechCandidateGroups.reduce(
    (count, group) => count + group.report.candidates.length,
    0,
  );
  speechCandidateSummary.textContent = speechCandidateIssue
    ? "Speech cues unavailable"
    : candidateCount === 0
      ? "No configured review cues found"
      : `${candidateCount} review cue${candidateCount === 1 ? "" : "s"}`;
  speechCandidateContent.replaceChildren();
  const maximumVisibleCandidates = 120;
  let renderedCandidates = 0;
  for (const group of speechCandidateGroups) {
    if (renderedCandidates >= maximumVisibleCandidates) break;
    const sourceName =
      project?.sources?.find((source) => source.id === group.result.source_id)
        ?.name ??
      project?.source.name ??
      "Source";
    const sourceSection = document.createElement("section");
    sourceSection.className = "speech-candidate-source";
    const heading = document.createElement("strong");
    heading.textContent = sourceName;
    sourceSection.append(heading);

    const protectedCount = group.report.protected_words.length;
    if (protectedCount > 0) {
      const protectedSummary = document.createElement("p");
      protectedSummary.className = "speech-candidate-protection";
      protectedSummary.textContent = `${protectedCount} protected transcript word${protectedCount === 1 ? "" : "s"}.`;
      sourceSection.append(protectedSummary);
    }
    const warningMessages: Record<string, string> = {
      language_unidentified:
        "Language not identified; language-specific cues were skipped.",
      word_timing_estimated: "Word timings are local model estimates.",
      language_cues_skipped_mismatch:
        "Cue language did not match the transcript; language-specific cues were skipped.",
      silence_evidence_is_context_only:
        "Long silences are context only, not cut suggestions.",
    };
    for (const warning of group.report.warnings) {
      const item = document.createElement("p");
      item.className = "speech-candidate-warning";
      item.textContent =
        warningMessages[warning] ?? "Review transcript timing.";
      sourceSection.append(item);
    }

    const list = document.createElement("ol");
    list.className = "speech-candidate-list";
    for (const candidate of group.report.candidates) {
      if (renderedCandidates >= maximumVisibleCandidates) break;
      const item = document.createElement("li");
      item.className = "speech-candidate-item";
      const title = document.createElement("p");
      title.className = "speech-candidate-title";
      title.textContent = `${speechCandidateLabel(candidate)} · Source ${time(candidate.source_start_us)}–${time(candidate.source_end_us)}`;
      const excerpts = speechCandidateExcerpts(group.result, candidate);
      const excerpt = document.createElement("p");
      excerpt.className = "speech-candidate-excerpt";
      excerpt.textContent = excerpts.matched;
      item.append(title, excerpt);
      if (excerpts.earlierOccurrence) {
        const earlier = document.createElement("p");
        earlier.className = "speech-candidate-related";
        earlier.textContent = `Earlier transcript occurrence: ${excerpts.earlierOccurrence}`;
        item.append(earlier);
      }
      const outputTime = mapSourceTimeToOutputTime(
        bodyClips(project),
        project.timeline.durationUs,
        group.result.source_id,
        candidate.source_start_us,
      );
      if (outputTime === undefined) {
        const missing = document.createElement("span");
        missing.className = "speech-candidate-unavailable";
        missing.textContent = "Not visible in the current draft.";
        item.append(missing);
      } else {
        const preview = document.createElement("button");
        preview.type = "button";
        preview.textContent = "Preview";
        preview.setAttribute(
          "aria-label",
          `Preview ${speechCandidateLabel(candidate).toLowerCase()} at ${time(candidate.source_start_us)}`,
        );
        preview.addEventListener("click", () => {
          if (
            activeProject?.id === project.id &&
            activeProject.stage === "auto_edit"
          )
            requestFrame(outputTime);
        });
        item.append(preview);
      }
      list.append(item);
      renderedCandidates++;
    }
    if (group.report.candidates.length === 0) {
      const empty = document.createElement("p");
      empty.className = "speech-candidate-empty";
      empty.textContent = "No configured cues found for this source.";
      sourceSection.append(empty);
    } else sourceSection.append(list);
    speechCandidateContent.append(sourceSection);
  }
  if (candidateCount > maximumVisibleCandidates) {
    const limit = document.createElement("p");
    limit.className = "speech-candidate-limit";
    limit.textContent = `Showing the first ${maximumVisibleCandidates} of ${candidateCount} cues.`;
    speechCandidateContent.append(limit);
  }
}
function reviewSpeechCues(): void {
  const project = activeProject;
  const view =
    transcriptionView?.project_id === project?.id
      ? transcriptionView
      : undefined;
  if (
    !project ||
    project.stage !== "auto_edit" ||
    view?.job.status !== "completed" ||
    view.results.length === 0
  )
    return;
  const contextKey = speechCandidateKey(view);
  if (!contextKey) return;
  try {
    const groups = view.results.map((result) => ({
      result,
      report: analyzeSpokenCandidates(
        result.transcript,
        result.analysis,
        createDefaultSpokenCandidatePolicy(result.transcript.language),
      ),
    }));
    if (activeProject?.id !== project.id) return;
    speechCandidateProjectId = project.id;
    speechCandidateContextKey = contextKey;
    speechCandidateGroups = groups;
    speechCandidateIssue = null;
    transcriptResults.open = true;
    speechCandidateResults.open = true;
  } catch {
    speechCandidateProjectId = project.id;
    speechCandidateContextKey = contextKey;
    speechCandidateGroups = [];
    speechCandidateIssue =
      "Speech cues could not be analyzed. Refresh the transcript and try again.";
    transcriptResults.open = true;
    speechCandidateResults.open = true;
  }
  renderTranscriptionActions();
}
function transcriptEditResult(
  project: ProjectView,
  sourceId: string,
): TranscriptionProjectView["results"][number] | undefined {
  if (transcriptionView?.project_id !== project.id) return undefined;
  return transcriptionView.results.find((item) => item.source_id === sourceId);
}
function renderTranscriptWordChoices(force = false): void {
  const project = activeProject;
  if (!project || project.stage !== "edit") return;
  const sourceId = transcriptEditSource.value;
  const result = transcriptEditResult(project, sourceId);
  const key = [
    project.id,
    sourceId,
    result?.transcript.transcript_id ?? "missing",
    project.draft.sequence,
  ].join(":");
  if (!force && key === transcriptWordRenderKey) return;
  transcriptWordRenderKey = key;
  const previousWordId = transcriptEditWord.value;
  const previousStartId = transcriptCutStart.value;
  const previousEndId = transcriptCutEnd.value;
  const selects = [transcriptEditWord, transcriptCutStart, transcriptCutEnd];
  for (const select of selects) select.replaceChildren();
  for (const [select, label] of [
    [transcriptCutStart, "Select a start word"],
    [transcriptCutEnd, "Select an end word"],
  ] as const) {
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = label;
    select.append(placeholder);
  }
  if (!result) {
    for (const select of selects) {
      const empty = document.createElement("option");
      empty.value = "";
      empty.textContent = "No transcript for this source";
      select.append(empty);
      select.disabled = true;
    }
    transcriptCorrectionInput.value = "";
    return;
  }
  const allWords = result.transcript.segments.flatMap(
    (segment) => segment.words,
  );
  // Every word is a choice; the search narrows the readable lines instead.
  const matches = allWords;
  for (const word of matches.slice(0, 6000)) {
    const effectiveText = correctedTranscriptWordText(
      sourceId,
      result.transcript.transcript_id,
      word.word_id,
      word.text,
    );
    const visibleInDraft = bodyClips(project).some(
      (clip) =>
        clip.sourceId === sourceId &&
        word.start_us >= clip.sourceStartUs &&
        word.end_us <= clip.sourceEndUs,
    );
    for (const select of selects) {
      const option = document.createElement("option");
      option.value = word.word_id;
      option.textContent = `${time(word.start_us)} · ${effectiveText}${visibleInDraft === false ? " (cut from draft)" : ""}`;
      select.append(option);
    }
  }
  for (const select of selects) select.disabled = matches.length === 0;
  transcriptEditNote.textContent =
    "Text fixes do not change the audio. Undo covers them.";
  if (matches.some((word) => word.word_id === previousWordId))
    transcriptEditWord.value = previousWordId;
  else transcriptEditWord.selectedIndex = 0;
  if (matches.some((word) => word.word_id === previousStartId))
    transcriptCutStart.value = previousStartId;
  else transcriptCutStart.selectedIndex = 0;
  if (matches.some((word) => word.word_id === previousEndId))
    transcriptCutEnd.value = previousEndId;
  else transcriptCutEnd.selectedIndex = 0;
  const selected = allWords.find(
    (word) => word.word_id === transcriptEditWord.value,
  );
  transcriptCorrectionInput.value = selected
    ? correctedTranscriptWordText(
        sourceId,
        result.transcript.transcript_id,
        selected.word_id,
        selected.text,
      )
    : "";
}

function transcriptCutRange(
  project: ProjectView,
  result: TranscriptionProjectView["results"][number] | undefined,
  startWordId: string,
  endWordId: string,
): { startUs: number; endUs: number } | undefined {
  if (!result || !project.clips) return undefined;
  const words = result.transcript.segments.flatMap((segment) => segment.words);
  const startIndex = words.findIndex((word) => word.word_id === startWordId);
  const endIndex = words.findIndex((word) => word.word_id === endWordId);
  if (startIndex < 0 || endIndex < startIndex) return undefined;
  const first = words[startIndex]!;
  const last = words[endIndex]!;
  if (first.start_us >= last.end_us) return undefined;
  const clip = bodyClips(project).find(
    (item) =>
      item.sourceId === result.source_id &&
      item.sourceStartUs <= first.start_us &&
      item.sourceEndUs >= last.end_us,
  );
  // Word cuts map exactly only at normal speed.
  if (!clip || clip.speed) return undefined;
  const startUs = clip.timelineStartUs + (first.start_us - clip.sourceStartUs);
  const endUs = clip.timelineStartUs + (last.end_us - clip.sourceStartUs);
  if (
    startUs >= endUs ||
    endUs > project.timeline.durationUs ||
    (startUs === 0 && endUs === project.timeline.durationUs)
  )
    return undefined;
  return { startUs, endUs };
}

/** Where a recorded word plays in the edit, or undefined when it was cut. */
function wordTimelineUs(
  project: ProjectView,
  sourceId: string,
  startUs: number,
): number | undefined {
  const clip = bodyClips(project).find(
    (item) =>
      item.sourceId === sourceId &&
      startUs >= item.sourceStartUs &&
      startUs < item.sourceEndUs,
  );
  if (!clip) return undefined;
  const speed = (clip as { speed?: number }).speed ?? 1;
  return Math.round(
    clip.timelineStartUs + (startUs - clip.sourceStartUs) / speed,
  );
}
let transcriptLinesKey = "";
/** The transcript as text: a row per sentence, every word a button. */
function renderTranscriptLines(): void {
  const project = activeProject;
  if (!project || project.stage !== "edit" || !fullEditor) return;
  const sourceId = transcriptEditSource.value;
  const result = transcriptEditResult(project, sourceId);
  const several = transcriptEditSource.options.length > 1;
  transcriptEditSource.hidden = !several;
  transcriptEditSourceLabel.hidden = !several;
  transcriptEmpty.hidden = !!result;
  transcriptLines.hidden = !result;
  transcriptWordFilter.hidden = !result;
  if (!result) {
    transcriptLines.replaceChildren();
    transcriptLinesKey = "";
    markTranscriptSelection();
    return;
  }
  const needle = transcriptWordFilter.value.trim().toLowerCase();
  const key = [
    project.id,
    sourceId,
    result.transcript.transcript_id,
    project.draft.sequence,
    needle,
  ].join(":");
  if (key !== transcriptLinesKey) {
    transcriptLinesKey = key;
    const rows: HTMLElement[] = [];
    let index = 0;
    let shown = 0;
    for (const segment of result.transcript.segments) {
      const words = segment.words.map((word) => ({
        word,
        index: index++,
        text: correctedTranscriptWordText(
          sourceId,
          result.transcript.transcript_id,
          word.word_id,
          word.text,
        ),
      }));
      if (
        needle &&
        !words.some((item) => item.text.toLowerCase().includes(needle))
      )
        continue;
      if (shown > 4000) break;
      const row = document.createElement("div");
      row.className = "transcript-line";
      const firstAt = words
        .map((item) => wordTimelineUs(project, sourceId, item.word.start_us))
        .find((at) => at !== undefined);
      const stamp = document.createElement("button");
      stamp.type = "button";
      stamp.className = "transcript-time";
      stamp.textContent =
        firstAt === undefined ? "cut" : time(firstAt).replace(/\.\d+$/u, "");
      stamp.disabled = firstAt === undefined;
      if (firstAt !== undefined) stamp.dataset.seek = String(firstAt);
      stamp.setAttribute(
        "aria-label",
        firstAt === undefined
          ? "Cut from the edit"
          : `Go to ${stamp.textContent}`,
      );
      const text = document.createElement("p");
      text.className = "transcript-text";
      for (const item of words) {
        const at = wordTimelineUs(project, sourceId, item.word.start_us);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "transcript-word";
        button.textContent = item.text;
        button.dataset.word = item.word.word_id;
        button.dataset.index = String(item.index);
        if (at === undefined) button.classList.add("cut");
        else button.dataset.at = String(at);
        if (needle && item.text.toLowerCase().includes(needle))
          button.classList.add("match");
        text.append(button, " ");
        shown++;
      }
      row.append(stamp, text);
      rows.push(row);
    }
    transcriptLines.replaceChildren(...rows);
  }
  markTranscriptSelection();
}
/** Shows the chosen words and says what Cut and Correct will act on. */
function markTranscriptSelection(): void {
  const start = transcriptLines.querySelector<HTMLElement>(
    `[data-word="${CSS.escape(transcriptCutStart.value)}"]`,
  );
  const end = transcriptLines.querySelector<HTMLElement>(
    `[data-word="${CSS.escape(transcriptCutEnd.value)}"]`,
  );
  const from = Number(start?.dataset.index ?? -1);
  const to = Number(end?.dataset.index ?? -1);
  let chosen = 0;
  for (const word of transcriptLines.querySelectorAll<HTMLElement>(
    ".transcript-word",
  )) {
    const index = Number(word.dataset.index);
    const inside = from >= 0 && to >= 0 && index >= from && index <= to;
    word.classList.toggle("chosen", inside);
    word.setAttribute("aria-pressed", String(inside));
    if (inside) chosen++;
  }
  transcriptSelectionText.textContent =
    chosen === 0
      ? "Click a word to choose it. Shift-click another to choose everything in between."
      : chosen === 1
        ? `Chosen: “${start?.textContent ?? ""}”`
        : `Chosen: ${chosen} words, “${start?.textContent ?? ""}” to “${end?.textContent ?? ""}”`;
}
function chooseTranscriptWord(target: HTMLElement, extend: boolean): void {
  const id = target.dataset.word;
  if (!id) return;
  const fire = (select: HTMLSelectElement) =>
    select.dispatchEvent(new Event("change"));
  const anchor = transcriptLines.querySelector<HTMLElement>(
    `[data-word="${CSS.escape(transcriptCutStart.value)}"]`,
  );
  if (extend && anchor) {
    const a = Number(anchor.dataset.index);
    const b = Number(target.dataset.index);
    const first = a <= b ? anchor : target;
    const last = a <= b ? target : anchor;
    transcriptCutStart.value = first.dataset.word!;
    transcriptCutEnd.value = last.dataset.word!;
  } else {
    transcriptCutStart.value = id;
    transcriptCutEnd.value = id;
    transcriptEditWord.value = id;
    fire(transcriptEditWord);
    if (target.dataset.at) requestFrame(Number(target.dataset.at));
  }
  fire(transcriptCutStart);
  fire(transcriptCutEnd);
}

function renderTranscriptEditor(): void {
  const project = activeProject;
  const visible = project?.stage === "edit" && fullEditor;
  transcriptEditPanel.hidden = !visible;
  const currentView =
    project && transcriptionView?.project_id === project.id
      ? transcriptionView
      : undefined;
  const sourceKey = project
    ? `${project.id}:${currentView?.results.map((item) => item.source_id).join(",") ?? ""}`
    : "";
  if (project && transcriptEditSourceProjectId !== sourceKey) {
    transcriptEditSourceProjectId = sourceKey;
    transcriptEditSource.replaceChildren();
    const sources = project.sources ?? [project.source];
    for (const source of sources) {
      const result = currentView?.results.some(
        (item) => item.source_id === source.id,
      );
      if (!result) continue;
      const option = document.createElement("option");
      option.value = source.id;
      option.textContent = source.name;
      transcriptEditSource.append(option);
    }
    transcriptWordFilter.value = "";
    transcriptCorrectionInput.value = "";
  }
  transcriptEditSource.disabled =
    !visible ||
    transcriptEditSource.options.length === 0 ||
    navigating ||
    transcriptCorrectionPending;
  transcriptWordFilter.disabled =
    !visible ||
    transcriptEditSource.options.length === 0 ||
    navigating ||
    transcriptCorrectionPending;
  if (visible) {
    renderTranscriptWordChoices();
    renderTranscriptLines();
  }
  const selectedWord = currentView?.results
    .find((item) => item.source_id === transcriptEditSource.value)
    ?.transcript.segments.flatMap((segment) => segment.words)
    .find((word) => word.word_id === transcriptEditWord.value);
  const currentText = selectedWord
    ? correctedTranscriptWordText(
        transcriptEditSource.value,
        currentView!.results.find(
          (item) => item.source_id === transcriptEditSource.value,
        )!.transcript.transcript_id,
        selectedWord.word_id,
        selectedWord.text,
      )
    : "";
  saveTranscriptCorrectionButton.disabled =
    !visible ||
    !selectedWord ||
    manualEditPending ||
    transcriptCorrectionPending ||
    navigating ||
    !transcriptCorrectionInput.value.trim() ||
    transcriptCorrectionInput.value.trim() === currentText;
  transcriptCorrectionInput.disabled =
    !visible ||
    !selectedWord ||
    navigating ||
    manualEditPending ||
    transcriptCorrectionPending;
  saveTranscriptCorrectionButton.textContent = transcriptCorrectionPending
    ? "Saving…"
    : "Save correction";
  transcriptCorrectionStatus.textContent = transcriptCorrectionMessage ?? "";
  transcriptCorrectionStatus.hidden = !visible || !transcriptCorrectionMessage;
  transcriptCorrectionError.textContent = transcriptCorrectionIssue ?? "";
  transcriptCorrectionError.hidden = !visible || !transcriptCorrectionIssue;
  const cutSourceResult = currentView?.results.find(
    (item) => item.source_id === transcriptEditSource.value,
  );
  const cutRange = project
    ? transcriptCutRange(
        project,
        cutSourceResult,
        transcriptCutStart.value,
        transcriptCutEnd.value,
      )
    : undefined;
  transcriptCutButton.disabled =
    !visible ||
    !cutRange ||
    manualEditPending ||
    transcriptCutPending ||
    navigating;
  transcriptCutButton.textContent = transcriptCutPending
    ? "Cutting…"
    : "Cut selected words";
  transcriptCutStatus.textContent = transcriptCutMessage ?? "";
  transcriptCutStatus.hidden = !visible || !transcriptCutMessage;
  transcriptCutError.textContent = transcriptCutIssue ?? "";
  transcriptCutError.hidden = !visible || !transcriptCutIssue;
}
function syncTranscriptionPolling(): void {
  if (
    (activeProject?.stage === "auto_edit" || activeProject?.stage === "edit") &&
    transcriptionView?.project_id === activeProject.id &&
    transcriptionRunning(transcriptionView)
  ) {
    if (transcriptionPollTimer === undefined)
      transcriptionPollTimer = window.setInterval(
        () => void loadTranscription(),
        900,
      );
  } else if (transcriptionPollTimer !== undefined) {
    window.clearInterval(transcriptionPollTimer);
    transcriptionPollTimer = undefined;
  }
}
const assistantProviderChoice = (): MagicWandProvider =>
  (
    ["claude", "codex", "deepseek", "openai", "gemini", "anthropic"] as const
  ).find(
    (name) => name === element<HTMLSelectElement>("assistant-provider").value,
  ) ?? "claude";
const magicPanel = setupMagicPanel(
  () => void loadTranscription(),
  assistantProviderChoice,
);
const autoPanel = setupAutoPanel({
  onFinished: () => void loadTranscription(),
  refine: () => void navigate("edit"),
  presetValue: () =>
    element<HTMLSelectElement>("magic-preset").value as
      "gentle" | "balanced" | "tight",
  provider: assistantProviderChoice,
});
function renderTranscriptionActions(): void {
  refreshCaptions();
  const project = activeProject;
  const visible = project?.stage === "auto_edit";
  magicPanel.render(project, visible);
  autoPanel.render(project, visible);
  const view =
    transcriptionView?.project_id === project?.id
      ? transcriptionView
      : undefined;
  const running = transcriptionRunning(view);
  autoEditActions.hidden = !visible;
  autoEditActions.setAttribute(
    "aria-busy",
    String(transcriptionActionPending || running),
  );
  transcribeLocalButton.disabled =
    !visible ||
    navigating ||
    transcriptionActionPending ||
    running ||
    view?.job.status === "completed";
  // Nothing is left to transcribe: the count below says so.
  transcribeLocalButton.hidden = view?.job.status === "completed";
  stopTranscriptionButton.hidden = !running;
  stopTranscriptionButton.disabled = !running || transcriptionActionPending;
  const modelNote = transcriptionModelNote(view);
  transcriptionDisclosure.hidden = modelNote === null;
  if (modelNote !== null) transcriptionDisclosure.textContent = modelNote;
  const downloadProgress = view?.job.status === "downloading_model";
  const progressVisible =
    running &&
    view?.job.progress_percent !== null &&
    view?.job.progress_percent !== undefined;
  transcriptionProgress.hidden = !progressVisible;
  transcriptionProgress.value = progressVisible
    ? (view?.job.progress_percent ?? 0)
    : 0;
  const failed =
    view?.job.status === "failed" || view?.job.status === "cancelled";
  const baseMessage = view?.job.message;
  transcriptionStatus.textContent =
    transcriptionErrorMessage === null && !failed && baseMessage
      ? view?.job.status === "completed"
        ? view.job.word_count === 0
          ? "No speech was found in the sound."
          : `Transcript complete · ${view.job.word_count} ${view.job.word_count === 1 ? "word" : "words"}.`
        : downloadProgress
          ? `${baseMessage} ${view?.job.progress_percent ?? 0}%`
          : view?.job.status === "transcribing"
            ? `${baseMessage} ${view.job.progress_percent ?? 0}%${view.job.source_count > 1 ? ` · ${view.job.completed_source_count} of ${view.job.source_count} videos done` : ""}`
            : baseMessage
      : "";
  transcriptionStatus.hidden = !transcriptionStatus.textContent;
  transcriptionError.textContent =
    transcriptionErrorMessage ?? (failed ? (baseMessage ?? "") : "");
  transcriptionError.hidden = !transcriptionError.textContent;
  const resultCount = view?.results.length ?? 0;
  transcriptResults.hidden = !visible || resultCount === 0;
  const wordCount = view?.job.word_count ?? 0;
  const languageUnknown =
    view?.results.some((result) => result.transcript.language === "und") ??
    false;
  transcriptSummary.textContent = `Transcript · ${wordCount} ${wordCount === 1 ? "word" : "words"}${languageUnknown ? " · language not identified" : ""}`;
  transcriptLanguageNote.hidden = !languageUnknown;
  updateTranscriptionText(view);
  renderSpeechCandidateReview(view);
  syncTranscriptionPolling();
}
async function loadTranscription(): Promise<void> {
  const project = activeProject;
  if (
    !project ||
    (project.stage !== "auto_edit" && project.stage !== "edit") ||
    transcriptionRequestPending
  )
    return;
  transcriptionRequestPending = true;
  const requestProjectId = project.id;
  try {
    const result = await pollTranscriptionView(
      requestProjectId,
      transcriptionView,
      window.desktop.getTranscription,
    );
    if (activeProject?.id !== requestProjectId) return;
    transcriptionView = result.view;
    transcriptionErrorMessage = result.issue;
  } finally {
    transcriptionRequestPending = false;
    renderTranscriptionActions();
    renderTranscriptEditor();
  }
}
async function startTranscription(): Promise<void> {
  const project = activeProject;
  if (
    !project ||
    project.stage !== "auto_edit" ||
    transcriptionActionPending ||
    transcriptionRunning(transcriptionView)
  )
    return;
  transcriptionActionPending = true;
  transcriptionErrorMessage = null;
  renderTranscriptionActions();
  try {
    const reply = await window.desktop.startTranscription({
      schema_version: "1.0",
      project_id: project.id,
    });
    if (activeProject?.id !== project.id) return;
    if (!reply.ok) transcriptionErrorMessage = reply.message;
    else transcriptionView = reply.value;
  } catch {
    if (activeProject?.id === project.id)
      transcriptionErrorMessage =
        "Local transcription could not start. Try again.";
  } finally {
    transcriptionActionPending = false;
    renderTranscriptionActions();
  }
}
async function stopTranscription(): Promise<void> {
  const project = activeProject;
  const jobId =
    transcriptionView && transcriptionView.project_id === project?.id
      ? transcriptionView.job.job_id
      : null;
  if (
    !project ||
    project.stage !== "auto_edit" ||
    !jobId ||
    !transcriptionRunning(transcriptionView) ||
    transcriptionActionPending
  )
    return;
  transcriptionActionPending = true;
  transcriptionErrorMessage = null;
  renderTranscriptionActions();
  try {
    const reply = await window.desktop.stopTranscription({
      schema_version: "1.0",
      project_id: project.id,
      job_id: jobId,
    });
    if (activeProject?.id !== project.id) return;
    if (!reply.ok) transcriptionErrorMessage = reply.message;
    else transcriptionView = reply.value;
  } catch {
    if (activeProject?.id === project.id)
      transcriptionErrorMessage =
        "Local transcription could not stop. Try again.";
  } finally {
    transcriptionActionPending = false;
    renderTranscriptionActions();
  }
}
async function saveTranscriptCorrection(): Promise<void> {
  const project = activeProject;
  const sourceId = transcriptEditSource.value;
  const result =
    project && project.stage === "edit"
      ? transcriptEditResult(project, sourceId)
      : undefined;
  const word = result?.transcript.segments
    .flatMap((segment) => segment.words)
    .find((candidate) => candidate.word_id === transcriptEditWord.value);
  if (
    !project ||
    project.stage !== "edit" ||
    !result ||
    !word ||
    manualEditPending ||
    transcriptCorrectionPending
  )
    return;
  const expectedText = correctedTranscriptWordText(
      sourceId,
      result.transcript.transcript_id,
      word.word_id,
      word.text,
    ),
    replacementText = transcriptCorrectionInput.value.trim();
  if (!replacementText || replacementText === expectedText) return;
  transcriptCorrectionPending = true;
  transcriptCorrectionIssue = null;
  transcriptCorrectionMessage = null;
  manualEditPending = true;
  renderStage();
  try {
    const reply = await window.desktop.correctTranscriptWord({
      schema_version: "1.0",
      projectId: project.id,
      draftId: project.draft.id,
      baseRevisionId: project.draft.baseRevisionId,
      expectedSequence: project.draft.sequence,
      expectedTimelineSha256: project.draft.timelineSha256,
      sourceId,
      transcriptId: result.transcript.transcript_id,
      wordId: word.word_id,
      expectedText,
      replacementText,
    });
    if (activeProject?.id !== project.id) return;
    if (!reply.ok) transcriptCorrectionIssue = reply.message;
    else {
      transcriptCorrectionMessage =
        "Transcript updated. Recorded audio is unchanged.";
      applyProjectDraft(reply, Number(seek.value));
    }
  } catch {
    if (activeProject?.id === project.id)
      transcriptCorrectionIssue =
        "The correction could not be saved. Pick the word again and retry.";
  } finally {
    transcriptCorrectionPending = false;
    manualEditPending = false;
    renderStage();
  }
}
async function cutSelectedTranscriptWords(): Promise<void> {
  const project = activeProject;
  const sourceId = transcriptEditSource.value;
  const result =
    project && project.stage === "edit"
      ? transcriptEditResult(project, sourceId)
      : undefined;
  const range = project
    ? transcriptCutRange(
        project,
        result,
        transcriptCutStart.value,
        transcriptCutEnd.value,
      )
    : undefined;
  if (
    !project ||
    project.stage !== "edit" ||
    !result ||
    !range ||
    manualEditPending ||
    transcriptCutPending
  )
    return;
  transcriptCutPending = true;
  transcriptCutIssue = null;
  transcriptCutMessage = null;
  manualEditPending = true;
  renderStage();
  try {
    const reply = await window.desktop.cutTranscriptWords({
      schema_version: "1.0",
      projectId: project.id,
      draftId: project.draft.id,
      baseRevisionId: project.draft.baseRevisionId,
      expectedSequence: project.draft.sequence,
      expectedTimelineSha256: project.draft.timelineSha256,
      sourceId,
      transcriptId: result.transcript.transcript_id,
      startWordId: transcriptCutStart.value,
      endWordId: transcriptCutEnd.value,
    });
    if (activeProject?.id !== project.id) return;
    if (!reply.ok) transcriptCutIssue = reply.message;
    else {
      applyProjectDraft(reply, range.startUs);
      transcriptCutMessage =
        "Selected transcript range removed from the draft. Check the join.";
    }
  } catch {
    if (activeProject?.id === project.id)
      transcriptCutIssue =
        "The selected words could not be cut. Refresh the transcript and try again.";
  } finally {
    transcriptCutPending = false;
    manualEditPending = false;
    renderStage();
  }
}
const timelineStrip = setupTimelineStrip({
  host: element("timeline-strip"),
  removeColdOpen: () => void submitColdOpen(null),
  seek: (us) => {
    playback.stop();
    requestFrame(us);
  },
  time,
  moved: (us, markers) => {
    markerPrev.disabled = previousMarker(markers, us) === undefined;
    markerNext.disabled = nextMarker(markers, us) === undefined;
  },
});
for (const [button, find] of [
  [markerPrev, previousMarker],
  [markerNext, nextMarker],
] as const)
  button.addEventListener("click", () => {
    const target = find(timelineStrip.markers(), Number(seek.value));
    if (!target) return;
    playback.stop();
    requestFrame(target.timelineUs);
  });
const captions = setupCaptions({
  preview: canvas.parentElement!,
  changed: () => renderTimeline(),
});
const zoomPreview = setupZoomPreview(canvas.parentElement!);
const graphicsPreview = setupGraphicsPreview(canvas.parentElement!);
const cameraPreview = setupCameraPreview(canvas.parentElement!);
const audioPanel = setupAudioPanel();
const soundPreview = setupSoundPreview({ projectId: () => activeProject?.id });
const soundPanel = setupSoundPanel({
  position: () => Number(seek.value),
  changed: (layers) => soundPreview.layers(layers),
});
function refreshZoom(us = Number(seek.value)): void {
  const project = selected?.previewAvailable ? activeProject : undefined;
  zoomPreview.render(project, us);
  graphicsPreview.render(project, us);
  cameraPreview.render(project, us, playback.playing());
}
function refreshCaptions(): void {
  refreshZoom();
  audioPanel.render(
    activeProject?.id,
    activeProject?.draft.sequence,
    activeProject?.separateSounds === true,
  );
  soundPanel.render(activeProject?.id, activeProject?.draft.sequence);
  captions.render(
    selected?.previewAvailable ? activeProject : undefined,
    transcriptionView,
    Number(seek.value),
  );
}
window.addEventListener("resize", () => captions.position(Number(seek.value)));
function renderTimeline(): void {
  refreshCaptions();
  const project = selected?.previewAvailable ? activeProject : undefined;
  const currentMarks = !!project && markHead === currentHeadKey(project);
  timelineStrip.render(
    project,
    {
      inUs: currentMarks ? markInUs : undefined,
      outUs: currentMarks ? markOutUs : undefined,
    },
    zoomPreview.intervals(),
    graphicsPreview.intervals(),
    cameraPreview.intervals(),
    captions.startUs(),
  );
  timelineStrip.playhead(Number(seek.value));
}
function renderEditTools(): void {
  renderTimeline();
  const project = activeProject;
  if (project && restoreHead && restoreHead !== currentHeadKey(project)) {
    restoreHead = undefined;
    restoreRangeOpen = false;
    restoreRangeIssue = null;
    restoreSourceStart.value = "";
    restoreSourceEnd.value = "";
  }
  if (!project || project.stage !== "edit" || !project.clips) {
    editActions.hidden = true;
    refineTools.hidden = true;
    didList.render(activeProject ?? undefined, false);
    popovers.closeAll();
    restoreRangeOpen = false;
    restoreHead = undefined;
    setZoomPicking(undefined);
    return;
  }
  populateRestoreSources(project);
  editActions.hidden = !fullEditor;
  refineTools.hidden = false;
  editActions.setAttribute("aria-busy", String(manualEditPending));
  const clip = currentClip(),
    position = Number(seek.value),
    interior =
      !!clip &&
      position > clip.timelineStartUs &&
      position < clip.timelineEndUs;
  const parts = bodyClips(project);
  const part =
    clip && parts.length > 1 ? `part ${parts.indexOf(clip) + 1}` : "clip";
  editClip.hidden = !clip || parts.length === 1;
  editClip.textContent = editClip.hidden
    ? ""
    : `Part ${parts.indexOf(clip!) + 1}`;
  trimStart.setAttribute("aria-label", `Trim start of ${part} to playhead`);
  trimEnd.setAttribute("aria-label", `Trim end of ${part} to playhead`);
  splitClip.setAttribute("aria-label", `Split ${part} at playhead`);
  trimStart.disabled = !interior || manualEditPending || navigating;
  trimEnd.disabled = !interior || manualEditPending || navigating;
  splitClip.disabled = !interior || manualEditPending || navigating;
  undoEdit.disabled =
    !project.draft.undoTransactionId || manualEditPending || navigating;
  redoEdit.disabled =
    !project.draft.redoTransactionId || manualEditPending || navigating;
  const currentMarks = markHead === currentHeadKey(project),
    inUs = currentMarks ? markInUs : undefined,
    outUs = currentMarks ? markOutUs : undefined;
  markInButton.disabled = manualEditPending || navigating;
  markOutButton.disabled = manualEditPending || navigating;
  cutRangeButton.disabled =
    inUs === undefined ||
    outUs === undefined ||
    inUs >= outUs ||
    outUs > project.timeline.durationUs ||
    (inUs === 0 && outUs === project.timeline.durationUs) ||
    manualEditPending ||
    navigating;
  clearMarksButton.disabled =
    (inUs === undefined && outUs === undefined) || manualEditPending;
  cutSelection.hidden = inUs === undefined && outUs === undefined;
  cutSelection.textContent = [
    inUs === undefined ? undefined : `In ${time(inUs)}`,
    outUs === undefined ? undefined : `Out ${time(outUs)}`,
  ]
    .filter(Boolean)
    .join(" · ");
  renderRefineTools(project, clip, interior);
  didList.render(project, !fullEditor);
  renderZoomTools(project, inUs, outUs);
  renderColdOpenTools(project, inUs, outUs);
  renderSpeedTools(project, inUs, outUs);
  transitionTools.render(project);
  cameraTools.render(project);
  restoreToggleButton.disabled = manualEditPending || navigating;
  restoreToggleButton.textContent = restoreRangeOpen
    ? "Cancel restore"
    : "Restore source range";
  restoreToggleButton.setAttribute("aria-expanded", String(restoreRangeOpen));
  restoreForm.hidden = !restoreRangeOpen;
  restoreForm.setAttribute("aria-busy", String(manualEditPending));
  restoreSource.disabled = manualEditPending || navigating;
  restoreSourceStart.disabled = manualEditPending || navigating;
  restoreSourceEnd.disabled = manualEditPending || navigating;
  const source = restoreSources(project).find(
      (candidate) => candidate.id === restoreSource.value,
    ),
    sourceStartUs = secondsTextToMicroseconds(restoreSourceStart.value),
    sourceEndUs = secondsTextToMicroseconds(restoreSourceEnd.value),
    overlapsVisible =
      source !== undefined &&
      sourceStartUs !== undefined &&
      sourceEndUs !== undefined &&
      bodyClips(project).some(
        (candidate) =>
          candidate.sourceId === source.id &&
          sourceStartUs < candidate.sourceEndUs &&
          sourceEndUs > candidate.sourceStartUs,
      );
  let validationIssue: string | null = null;
  if (
    (restoreSourceStart.value.trim() && sourceStartUs === undefined) ||
    (restoreSourceEnd.value.trim() && sourceEndUs === undefined)
  )
    validationIssue = "Use seconds with up to six decimal places.";
  else if (
    (restoreSourceStart.value.trim() || restoreSourceEnd.value.trim()) &&
    (sourceStartUs === undefined || sourceEndUs === undefined)
  )
    validationIssue = "Enter both source times to restore the interval.";
  else if (
    sourceStartUs !== undefined &&
    sourceEndUs !== undefined &&
    sourceStartUs >= sourceEndUs
  )
    validationIssue = "Source end must be after source start.";
  else if (
    source &&
    sourceEndUs !== undefined &&
    sourceEndUs > source.durationUs
  )
    validationIssue = "Source end exceeds the selected source duration.";
  else if (overlapsVisible)
    validationIssue = "That source interval is already visible in the draft.";
  restoreSubmit.disabled =
    !restoreRangeOpen ||
    !source ||
    sourceStartUs === undefined ||
    sourceEndUs === undefined ||
    validationIssue !== null ||
    manualEditPending ||
    navigating;
  restoreError.textContent = restoreRangeIssue ?? validationIssue ?? "";
  restoreError.hidden = !restoreRangeOpen || !restoreError.textContent;
}
/** A simple tool that cannot act now says why in plain words. */
function setRefineTool(button: HTMLButtonElement, reason: string | null): void {
  button.setAttribute("aria-disabled", String(reason !== null));
  button.classList.toggle("unavailable", reason !== null);
  if (reason !== null) button.title = reason;
  else button.removeAttribute("title");
}
function renderRefineTools(
  project: ProjectView,
  clip: ReturnType<typeof currentClip>,
  interior: boolean,
): void {
  const saving =
    manualEditPending || navigating ? "Saving the last change." : null;
  const place = "Move the playhead inside a part first.";
  const trim = saving ?? (interior ? null : place);
  setRefineTool(rtTrim, trim);
  setRefineTool(rtSplit, saving ?? (interior ? null : place));
  setRefineTool(
    rtDelete,
    saving ??
      (!clip
        ? "Move the playhead onto the part you want to delete."
        : bodyClips(project).length < 2
          ? "Split the video first, then delete the part you do not want."
          : null),
  );
  rtTrimStart.disabled = trim !== null;
  rtTrimEnd.disabled = trim !== null;
  for (const button of [rtCaptions, rtMusic, rtVolume])
    setRefineTool(button, navigating ? "Saving the last change." : null);
  refineUndo.disabled =
    !project.draft.undoTransactionId || manualEditPending || navigating;
  refineRedo.disabled =
    !project.draft.redoTransactionId || manualEditPending || navigating;
}
/** Runs a simple tool, or says why it cannot run now. */
function refineTool(button: HTMLButtonElement, run: () => void): void {
  button.addEventListener("click", () => {
    if (button.getAttribute("aria-disabled") === "true") {
      showToast(button.title);
      return;
    }
    run();
  });
}
const popovers = setupToolPopovers();
refineTool(rtSplit, () => void submitManualSplit());
refineTool(rtDelete, () => void submitDeletePart());
rtTrimStart.addEventListener("click", () => {
  popovers.closeAll();
  void submitManualTrim("start");
});
rtTrimEnd.addEventListener("click", () => {
  popovers.closeAll();
  void submitManualTrim("end");
});
// A tool that is not available keeps its pop-over closed and says why.
for (const tool of [rtTrim, rtCaptions, rtMusic, rtVolume])
  tool.addEventListener(
    "click",
    (event) => {
      if (tool.getAttribute("aria-disabled") !== "true") return;
      event.stopImmediatePropagation();
      showToast(tool.title);
    },
    true,
  );
refineUndo.addEventListener("click", () => void submitManualUndo());
refineRedo.addEventListener("click", () => void submitManualRedo());
const didList = setupDidList({
  known(changed) {
    if (magicEditRan === changed) return;
    magicEditRan = changed;
    markSteps();
  },
  apply: (reply) => applyProjectDraft(reply),
  busy: () => manualEditPending || navigating,
  fail: (message) => showError(message),
});
async function navigate(stage: ProjectStage): Promise<void> {
  playback.stop();
  if (
    !activeProject ||
    navigating ||
    manualEditPending ||
    stage === activeProject.stage
  )
    return;
  const project = activeProject,
    generation = routeGeneration;
  const origin = document.activeElement;
  navigating = true;
  renderStage();
  clearError();
  try {
    const reply = await window.desktop.navigateProject({
      id: project.id,
      stage,
    });
    if (generation !== routeGeneration || activeProject?.id !== project.id)
      return;
    if (!reply.ok) showError(reply.message);
    else {
      if (activeProject.stage !== reply.value.stage) {
        transcriptCutIssue = null;
        transcriptCutMessage = null;
      }
      activeProject = reply.value;
    }
  } catch {
    if (generation === routeGeneration)
      showError(
        "The stage could not be saved. Your previous stage is unchanged. Try again.",
      );
  } finally {
    if (generation === routeGeneration) {
      navigating = false;
      renderStage();
      if (
        activeProject?.stage === "auto_edit" ||
        activeProject?.stage === "edit"
      )
        void loadTranscription();
      if (
        !settingsDialog.open &&
        document.activeElement === document.body &&
        origin instanceof HTMLElement
      )
        origin.focus();
    }
  }
}
async function openProject(
  id: string,
  origin?: HTMLButtonElement,
): Promise<void> {
  const generation = ++routeGeneration;
  clearError();
  try {
    const reply = await window.desktop.openProject({ id });
    if (generation !== routeGeneration) return;
    if (!reply.ok) {
      showError(reply.message);
      return;
    }
    selectProject(reply.value, origin);
  } catch {
    if (generation === routeGeneration)
      showError("The project could not be opened. Try again.");
  }
}
function selectProject(project: ProjectView, origin?: HTMLButtonElement): void {
  transcriptionView = undefined;
  transcriptionErrorMessage = null;
  transcriptRenderKey = "";
  clearSpeechCandidateReview();
  transcriptEditSourceProjectId = undefined;
  transcriptWordRenderKey = "";
  transcriptCorrectionIssue = null;
  transcriptCorrectionMessage = null;
  transcriptCutIssue = null;
  transcriptCutMessage = null;
  transcriptCutPending = false;
  activeProject = project;
  fullEditor = false;
  clipsSaved = 0;
  restoreSourceProjectId = undefined;
  restoreHead = undefined;
  restoreRangeOpen = false;
  restoreRangeIssue = null;
  codexThreadView = undefined;
  apiThreadView = undefined;
  codexThreadIssue = null;
  navigating = false;
  select(project.source);
  selectedButton =
    origin ??
    document.querySelector<HTMLButtonElement>(
      `[data-project-id="${project.id}"]`,
    ) ??
    undefined;
  element("source-name").textContent = project.name;
  element("source-duration").textContent = shortClock(
    project.timeline.durationUs,
  );
  element<HTMLButtonElement>("codex-drawer-button").hidden = false;
  setCodexDrawer(false);
  renderStage();
  if (project.stage === "auto_edit" || project.stage === "edit")
    void loadTranscription();
  void watchPlayback(project.id);
}
let playbackWatch = 0;
/**
 * Sources Chromium cannot decode play through a playback copy that main
 * prepares in the background; Play waits for it. Frame preview is exact
 * throughout.
 */
async function watchPlayback(projectId: string): Promise<void> {
  const watch = ++playbackWatch;
  const status = element("playback-status");
  const showStatus = (text: string | null, title = "") => {
    status.textContent = text ?? "";
    status.hidden = !text;
    playButton.title = title;
  };
  showStatus(null);
  playButton.disabled = false;
  while (watch === playbackWatch && activeProject?.id === projectId) {
    const reply = await window.desktop
      .getPlayback({ schema_version: "1.0", project_id: projectId })
      .catch(() => null);
    if (watch !== playbackWatch || activeProject?.id !== projectId) return;
    if (!reply?.ok) {
      showStatus(null);
      return;
    }
    const view = reply.value;
    if (view.status === "ready") {
      playButton.disabled = false;
      showStatus(null);
      return;
    }
    playButton.disabled = true;
    if (view.status === "failed") {
      showStatus("Playback unavailable", view.message ?? "");
      return;
    }
    showStatus(
      `Preparing playback ${Math.round((view.progress ?? 0) * 100)}%`,
      "Preparing playback",
    );
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
}
async function createProject(
  media: MediaSummary,
  origin?: HTMLButtonElement,
): Promise<void> {
  const generation = ++routeGeneration;
  if (origin) origin.disabled = true;
  clearError();
  try {
    const reply = await window.desktop.createProject({ id: media.id });
    if (generation !== routeGeneration) return;
    if (!reply.ok) {
      await loadLibrary();
      if (generation !== routeGeneration) return;
      showError(reply.message);
      return;
    }
    // The new project opens at once; the home lists refresh behind it.
    selectProject(reply.value);
    void loadLibrary().catch(() => undefined);
  } catch {
    if (generation === routeGeneration)
      showError(
        "The project could not be created. Your video is kept. Try again.",
      );
  } finally {
    if (origin) origin.disabled = false;
  }
}
/** The message with its own close button. */
function fillError(message: string): void {
  const text = document.createElement("span");
  text.textContent = message;
  const close = document.createElement("button");
  close.type = "button";
  close.className = "icon-button";
  close.dataset.icon = "close";
  close.setAttribute("aria-label", "Close message");
  close.addEventListener("click", clearError);
  error.replaceChildren(text, close);
}
function showError(message: string): void {
  fillError(message);
  error.hidden = false;
  if (activeProject?.stage === "edit")
    error.scrollIntoView({ block: "nearest" });
}
function clearError(): void {
  error.hidden = true;
  error.textContent = "";
}
/** Whole-second duration for cards and summaries, e.g. 1:05 or 1:02:05. */
function cardTime(value: number): string {
  const total = Math.round(value / 1_000_000),
    hours = Math.floor(total / 3600),
    minutes = Math.floor((total % 3600) / 60),
    seconds = String(total % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}
const thumbnails = new Map<string, Promise<MediaFrame | null>>();
let thumbnailQueue: Promise<unknown> = Promise.resolve();
/** Cosmetic card picture; failures leave the placeholder in place. */
function thumbnail(mediaId: string, name: string): HTMLElement {
  const box = document.createElement("span");
  box.className = "thumb";
  box.append(iconElement("film"));
  let pending = thumbnails.get(mediaId);
  if (!pending) {
    pending = thumbnailQueue.then(async () => {
      try {
        const reply = await window.desktop.readThumbnail({ id: mediaId });
        return reply.ok ? reply.value : null;
      } catch {
        return null;
      }
    });
    thumbnailQueue = pending;
    thumbnails.set(mediaId, pending);
  }
  void pending.then((frame) => {
    if (!frame) return;
    const canvas = document.createElement("canvas");
    canvas.width = frame.width;
    canvas.height = frame.height;
    canvas.setAttribute("aria-hidden", "true");
    canvas.dataset.thumbnailFor = name;
    canvas
      .getContext("2d")
      ?.putImageData(
        new ImageData(framePixels(frame.rgbaBase64), frame.width, frame.height),
        0,
        0,
      );
    box.prepend(canvas);
  });
  return box;
}
/** A length for a label: 9:40 (minutes and seconds). */
function shortClock(us: number): string {
  const seconds = Math.round(us / 1_000_000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
function time(value: number): string {
  const seconds = value / 1_000_000;
  return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(3).padStart(6, "0")}`;
}
const projectDialog = element<HTMLDialogElement>("project-dialog"),
  projectNameInput = element<HTMLInputElement>("project-name");
let projectOptions: { project: ProjectView; opener: HTMLElement } | null = null;
let projectBusy = false;
function projectDialogError(message: string | null): void {
  const error = element("project-dialog-error");
  error.textContent = message ?? "";
  error.hidden = message === null;
}
function showProjectView(deleting: boolean): void {
  element("project-rename-view").hidden = deleting;
  element("project-delete-view").hidden = !deleting;
  element("project-dialog-title").textContent = deleting
    ? "Delete project?"
    : "Project";
  projectDialogError(null);
  (deleting ? element("project-delete-cancel") : projectNameInput).focus();
}
/** Rename and delete for a closed project on Home. */
function openProjectOptions(project: ProjectView, opener: HTMLElement): void {
  projectOptions = { project, opener };
  projectNameInput.value = project.name;
  element("project-delete-text").textContent =
    `"${project.name}" and its edits, conversations and project choices will be deleted. Your recordings stay in Media, and exported videos are not touched.`;
  projectDialog.showModal();
  showProjectView(false);
  projectNameInput.select();
}
function closeProjectOptions(): void {
  if (projectBusy) return;
  projectDialog.close();
}
projectDialog.addEventListener("close", () => {
  const opener = projectOptions?.opener;
  projectOptions = null;
  if (opener?.isConnected) opener.focus();
});
projectDialog.addEventListener("cancel", (event) => {
  if (projectBusy) event.preventDefault();
});
for (const id of ["project-dialog-close", "project-cancel"])
  element(id).addEventListener("click", closeProjectOptions);
projectNameInput.addEventListener("input", () => projectDialogError(null));
element("project-delete").addEventListener("click", () =>
  showProjectView(true),
);
element("project-delete-cancel").addEventListener("click", () =>
  showProjectView(false),
);
async function projectAction(
  work: (project: ProjectView) => Promise<Reply<unknown>>,
): Promise<void> {
  const current = projectOptions;
  if (!current || projectBusy) return;
  projectBusy = true;
  for (const control of projectDialog.querySelectorAll("button, input"))
    (control as HTMLButtonElement | HTMLInputElement).disabled = true;
  try {
    const reply = await work(current.project);
    if (!reply.ok) {
      projectDialogError(reply.message);
      return;
    }
    projectBusy = false;
    projectOptions = null;
    projectDialog.close();
    await loadLibrary();
    // Focus returns to the project's options, or to Import after a delete.
    const card = document.querySelector<HTMLElement>(
      `#projects [data-project-options="${current.project.id}"]`,
    );
    (card ?? element("import")).focus();
  } catch {
    projectDialogError("The project could not be changed. Try again.");
  } finally {
    projectBusy = false;
    for (const control of projectDialog.querySelectorAll("button, input"))
      (control as HTMLButtonElement | HTMLInputElement).disabled = false;
  }
}
element("project-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = projectNameInput.value.trim();
  if (!name || name.length > 160 || /[\x00-\x1f\x7f/\\]/u.test(name)) {
    projectDialogError("Use a name of up to 160 characters without slashes.");
    return;
  }
  if (name === projectOptions?.project.name) {
    closeProjectOptions();
    return;
  }
  void projectAction((project) =>
    window.desktop.renameProject({ id: project.id, name }),
  );
});
element("project-delete-confirm").addEventListener("click", () => {
  void projectAction((project) =>
    window.desktop.deleteProject({ id: project.id }),
  );
});
/** Finds the video of a project again; main checks the file's content. */
async function relinkProject(
  projectId: string,
  sourceId: string,
  button: HTMLButtonElement,
): Promise<void> {
  button.disabled = true;
  clearError();
  try {
    const reply = await window.desktop.relinkProjectSource({
      id: projectId,
      sourceId,
    });
    if (!reply.ok) {
      showError(reply.message);
      return;
    }
    // A second missing video, or a cancelled dialog, leaves the card as it is.
    await loadLibrary();
  } catch {
    showError("The video could not be found. Try again.");
  } finally {
    button.disabled = false;
  }
}
async function loadLibrary(): Promise<void> {
  const generation = ++loadingHome;
  const [reply, projects, issues] = await Promise.all([
    window.desktop.listMedia(),
    window.desktop.listProjects(),
    window.desktop.listProjectSourceIssues(),
  ]);
  if (generation !== loadingHome) return;
  if (!projects.ok) showError(projects.message);
  else {
    const list = element("projects");
    list.replaceChildren();
    const waiting = issues.ok ? issues.value : [];
    element("projects-section").hidden =
      projects.value.length === 0 && waiting.length === 0;
    // A project whose video was moved or renamed: one click finds it again.
    for (const waitingProject of waiting) {
      const row = document.createElement("li"),
        button = document.createElement("button"),
        body = document.createElement("span"),
        name = document.createElement("span"),
        detail = document.createElement("small"),
        first = waitingProject.sources[0]!;
      name.textContent = waitingProject.name;
      detail.textContent =
        first.state === "missing"
          ? `Video not found: ${first.name}. Find it to open the project.`
          : `Video changed: ${first.name}. Find the original to open the project.`;
      body.className = "card-body";
      body.append(name, detail);
      const picture = document.createElement("span");
      picture.className = "thumb";
      picture.append(iconElement("film"));
      button.append(picture, body);
      button.dataset.relinkProject = waitingProject.id;
      button.setAttribute(
        "aria-label",
        `Find the video for ${waitingProject.name}`,
      );
      button.addEventListener("click", () => {
        void relinkProject(waitingProject.id, first.id, button);
      });
      row.append(button);
      list.append(row);
    }
    for (const project of projects.value) {
      const row = document.createElement("li"),
        button = document.createElement("button"),
        body = document.createElement("span"),
        name = document.createElement("span"),
        detail = document.createElement("small");
      name.textContent = project.name;
      detail.textContent = [
        cardTime(project.timeline.durationUs),
        project.sources ? `${project.sources.length} sources` : undefined,
        project.stage === "done" ? "Done" : stageLabels[project.stage],
      ]
        .filter(Boolean)
        .join(" · ");
      body.className = "card-body";
      body.append(name, detail);
      button.append(thumbnail(project.source.id, project.name), body);
      button.dataset.projectId = project.id;
      button.addEventListener("click", () => {
        void openProject(project.id, button);
      });
      const options = document.createElement("button");
      options.type = "button";
      options.className = "card-options";
      options.dataset.icon = "more";
      options.dataset.projectOptions = project.id;
      options.setAttribute("aria-label", `Options for ${project.name}`);
      options.addEventListener("click", () =>
        openProjectOptions(project, options),
      );
      row.append(button, options);
      list.append(row);
    }
  }
  if (!reply.ok) {
    showError(reply.message);
    return;
  }
  const list = element("library");
  list.replaceChildren();
  element("library-section").hidden = reply.value.length === 0;
  for (const media of reply.value) {
    const row = document.createElement("li"),
      button = document.createElement("button");
    const body = document.createElement("span"),
      name = document.createElement("span"),
      detail = document.createElement("small");
    name.textContent = media.name;
    detail.textContent = `${media.width}×${media.height} · ${cardTime(media.durationUs)}`;
    body.className = "card-body";
    body.append(name, detail);
    button.append(thumbnail(media.id, media.name), body);
    button.dataset.mediaId = media.id;
    button.addEventListener("click", async () => {
      const previousProject = activeProject?.id;
      button.disabled = true;
      if (previousProject) {
        const closed = await window.desktop.closeProject({
          id: previousProject,
        });
        if (!closed.ok) {
          button.disabled = false;
          showError(closed.message);
          return;
        }
      }
      routeGeneration++;
      activeProject = undefined;
      navigating = false;
      selectedButton = button;
      select(media);
      renderStage();
      button.disabled = false;
    });
    const create = document.createElement("button");
    create.className = "create-project ghost";
    create.dataset.icon = "plus";
    create.textContent = "Create project";
    create.setAttribute("aria-label", `Create project from ${media.name}`);
    create.addEventListener("click", () => {
      void createProject(media, create);
    });
    row.append(button, create);
    list.append(row);
  }
}
function select(media: MediaSummary): void {
  playback.stop();
  selected = media;
  selectedButton =
    document.querySelector<HTMLButtonElement>(
      `[data-media-id="${media.id}"]`,
    ) ?? undefined;
  setInspector(false);
  setCodexDrawer(false);
  element<HTMLButtonElement>("codex-drawer-button").hidden = !activeProject;
  selectionGeneration++;
  requestedTime = undefined;
  clearError();
  canvas.width = 0;
  canvas.height = 0;
  canvas.parentElement!.classList.remove("loading");
  element("time").textContent = time(0);
  home.hidden = true;
  viewer.hidden = false;
  back.hidden = false;
  element("source-name").textContent = media.name;
  element("source-duration").textContent = shortClock(media.durationUs);
  if (media.width > 0 && media.height > 0)
    document.documentElement.style.setProperty(
      "--video-aspect",
      String(Number((media.width / media.height).toFixed(4))),
    );
  element("preview-label").textContent = activeProject
    ? "Project preview"
    : "Frame preview";
  canvas.setAttribute(
    "aria-label",
    activeProject ? "Project frame" : "Source frame",
  );
  seek.setAttribute(
    "aria-label",
    activeProject ? "Project position" : "Source position",
  );
  element("duration").textContent = ` / ${time(
    activeProject?.timeline.durationUs ?? media.durationUs,
  )}`;
  seek.max = String(
    Math.max(
      0,
      (activeProject?.timeline.durationUs ?? media.durationUs) -
        Math.ceil(frameInterval()),
    ),
  );
  seek.step = "1";
  seek.value = "0";
  canvas.hidden = !media.previewAvailable;
  const message = element("preview-message");
  message.hidden = media.previewAvailable;
  message.textContent =
    "This format has no verified preview yet. Your file is kept.";
  element("frame-controls").hidden = !media.previewAvailable;
  playButton.hidden = !activeProject || !media.previewAvailable;
  if (media.previewAvailable) requestFrame(0);
  back.focus();
}
function requestFrame(value: number): void {
  if (!selected?.previewAvailable) return;
  requestedTime = Math.min(Number(seek.max), Math.max(0, Math.round(value)));
  seekGeneration++;
  seek.value = String(requestedTime);
  const message = element("preview-message");
  message.textContent = "Reading frame…";
  message.hidden = false;
  // Keep the last decoded frame on screen; the reading notice only appears
  // as an overlay if the new frame is slow.
  const showing = canvas.width > 0 && !canvas.hidden;
  canvas.parentElement!.classList.toggle("loading", showing);
  if (!showing) canvas.hidden = true;
  previous.disabled = requestedTime === 0;
  next.disabled = requestedTime >= Number(seek.max);
  renderEditTools();
  if (!decoding) void decodeFrames();
}
function previewFailed(): void {
  canvas.hidden = true;
  canvas.parentElement!.classList.remove("loading");
  element("preview-message").textContent =
    "Move the position control to retry this frame.";
}
async function decodeFrames(): Promise<void> {
  decoding = true;
  try {
    while (selected && requestedTime !== undefined) {
      const requested = requestedTime,
        media = selected,
        project = activeProject,
        generation = selectionGeneration,
        seekVersion = seekGeneration;
      requestedTime = undefined;
      let frame: MediaFrame;
      if (project) {
        const reply = await window.desktop.readProjectFrame({
          projectId: project.id,
          draftId: project.draft.id,
          baseRevisionId: project.draft.baseRevisionId,
          expectedSequence: project.draft.sequence,
          expectedTimelineSha256: project.draft.timelineSha256,
          timelineTimeUs: requested,
        });
        if (
          generation !== selectionGeneration ||
          seekVersion !== seekGeneration
        )
          continue;
        if (!reply.ok) {
          showError(reply.message);
          previewFailed();
          continue;
        }
        if (reply.value.status === "stale") {
          applyProjectDraft({ ok: true, value: reply.value.draft });
          continue;
        }
        if (
          activeProject?.id !== reply.value.projectId ||
          activeProject.revisionId !== reply.value.baseRevisionId ||
          activeProject.draft.id !== reply.value.draftId ||
          activeProject.draft.sequence !== reply.value.draftSequence ||
          activeProject.draft.timelineSha256 !== reply.value.timelineSha256 ||
          requested !== reply.value.timelineTimeUs
        )
          continue;
        frame = reply.value.frame;
      } else {
        const reply = await window.desktop.readFrame({
          id: media.id,
          timeUs: requested,
        });
        if (
          generation !== selectionGeneration ||
          seekVersion !== seekGeneration
        )
          continue;
        if (!reply.ok) {
          showError(reply.message);
          previewFailed();
          continue;
        }
        frame = reply.value;
      }
      const bytes = framePixels(frame.rgbaBase64);
      canvas.width = frame.width;
      canvas.height = frame.height;
      canvas
        .getContext("2d")
        ?.putImageData(new ImageData(bytes, frame.width, frame.height), 0, 0);
      element("time").textContent = time(requested);
      canvas.hidden = false;
      refreshZoom(requested);
      canvas.parentElement!.classList.remove("loading");
      element("preview-message").hidden = true;
    }
  } catch {
    showError("The frame could not be shown. Select the video again to retry.");
  } finally {
    decoding = false;
    if (selected && requestedTime !== undefined) void decodeFrames();
  }
}
importButton.addEventListener("click", async () => {
  const generation = ++routeGeneration;
  clearError();
  importButton.disabled = true;
  progress.hidden = false;
  try {
    const reply = await window.desktop.importVideo();
    if (generation !== routeGeneration) {
      await loadLibrary();
      return;
    }
    if (!reply.ok) showError(reply.message);
    else if (reply.value) {
      element("progress-label").textContent = "Creating project…";
      element("cancel").hidden = true;
      await createProject(reply.value);
    }
  } catch {
    showError("Import could not finish. Please try again.");
  } finally {
    importButton.disabled = false;
    progress.hidden = true;
    element("progress-label").textContent = "Importing video…";
    element("cancel").hidden = false;
  }
});
addFootageButton.addEventListener("click", async () => {
  if (!activeProject || addingFootage || activeProject.sources) return;
  const project = activeProject,
    generation = routeGeneration;
  if (project.stage !== "record_import" || project.draft.sequence !== 0) return;
  addingFootage = true;
  appendProgress.hidden = false;
  renderStage();
  clearError();
  try {
    const imported = await window.desktop.importVideo();
    if (!imported.ok) {
      if (activeProject?.id === project.id) showError(imported.message);
      return;
    }
    if (!imported.value) return;
    if (generation !== routeGeneration || activeProject?.id !== project.id)
      return;
    const combined = await window.desktop.createTwoSourceProject({
      firstId: project.source.id,
      secondId: imported.value.id,
    });
    if (generation !== routeGeneration || activeProject?.id !== project.id)
      return;
    if (!combined.ok) {
      showError(
        `${combined.message} The imported footage remains in the source library.`,
      );
      return;
    }
    routeGeneration++;
    selectProject(combined.value);
    await loadLibrary();
  } catch {
    if (generation === routeGeneration && activeProject?.id === project.id)
      showError(
        "Footage could not be added. Anything already imported is kept.",
      );
  } finally {
    addingFootage = false;
    appendProgress.hidden = true;
    renderStage();
  }
});
setupRecordPanel({
  markShortcut: () => shortcutsSettings.map()["record.mark"],
  shortcut: (id) =>
    (shortcutsSettings.map() as Record<string, string | null | undefined>)[
      id
    ] ?? null,
  finished: async (media) => {
    routeGeneration++;
    await createProject(media);
  },
});
element("cancel").addEventListener("click", () => {
  void window.desktop.cancelImport();
});
back.addEventListener("click", async () => {
  if (manualEditPending) return;
  playback.stop();
  const previousProject = activeProject?.id;
  back.disabled = true;
  if (previousProject) {
    const closed = await window.desktop.closeProject({ id: previousProject });
    if (!closed.ok) {
      back.disabled = false;
      showError(closed.message);
      return;
    }
  }
  routeGeneration++;
  activeProject = undefined;
  playbackWatch++;
  navigating = false;
  renderStage();
  selected = undefined;
  selectionGeneration++;
  requestedTime = undefined;
  viewer.hidden = true;
  home.hidden = false;
  back.hidden = true;
  back.disabled = false;
  clearError();
  setInspector(false);
  setCodexDrawer(false);
  element<HTMLButtonElement>("codex-drawer-button").hidden = true;
  (selectedButton?.isConnected ? selectedButton : importButton).focus();
  // Keep cards current after stage persistence without stealing restored focus.
  const restoreProjectId = selectedButton?.dataset.projectId;
  const restoreMediaId = selectedButton?.dataset.mediaId;
  const restoreSelector = restoreProjectId
    ? `[data-project-id="${restoreProjectId}"]`
    : restoreMediaId
      ? `[data-media-id="${restoreMediaId}"]`
      : undefined;
  const homeGeneration = routeGeneration;
  const focused = document.activeElement;
  void loadLibrary()
    .then(() => {
      if (
        home.hidden ||
        !restoreSelector ||
        homeGeneration !== routeGeneration ||
        settingsDialog.open ||
        (document.activeElement !== document.body &&
          document.activeElement !== focused)
      )
        return;
      document.querySelector<HTMLButtonElement>(restoreSelector)?.focus();
    })
    .catch(() =>
      showError("Home could not be refreshed. Try reopening the application."),
    );
});
seek.addEventListener("input", () => {
  const value = Number(seek.value);
  playback.stop();
  requestFrame(value);
});
previous.addEventListener("click", () => {
  const value = Number(seek.value);
  playback.stop();
  if (selected) requestFrame(value - frameInterval());
});
next.addEventListener("click", () => {
  const value = Number(seek.value);
  playback.stop();
  if (selected) requestFrame(value + frameInterval());
});
const playButton = element<HTMLButtonElement>("play");
const playback = setupPlayback({
  container: canvas.parentElement!,
  canvas,
  project: () => activeProject,
  position: () => Number(seek.value),
  show: (us) => {
    seek.value = String(Math.min(Number(seek.max), Math.max(0, us)));
    element("time").textContent = time(us);
    timelineStrip.playhead(us);
    captions.position(us);
    refreshZoom(us);
    soundPreview.follow(us);
    if (previewEndUs !== undefined && us >= previewEndUs) {
      previewEndUs = undefined;
      playback.stop();
    }
    previous.disabled = us <= 0;
    next.disabled = us >= Number(seek.max);
  },
  stopped: (us) => {
    soundPreview.stop();
    requestFrame(us);
  },
  changed: (playing) => {
    if (!playing) soundPreview.stop();
    playButton.dataset.icon = playing ? "pause" : "play";
    playButton.setAttribute("aria-label", playing ? "Pause" : "Play");
    playButton.setAttribute("aria-pressed", String(playing));
  },
  failed: (message) => showError(message),
});
playButton.addEventListener("click", () => playback.toggle());
// Side panels start below the application bar, whatever height it wraps to.
const applicationBar = document.querySelector("header");
if (applicationBar)
  new ResizeObserver(() =>
    document.documentElement.style.setProperty(
      "--header-height",
      `${applicationBar.offsetHeight}px`,
    ),
  ).observe(applicationBar);
// A slide-over assistant stops above the action bar, so the step's way
// forward is never covered.
new ResizeObserver(() =>
  document.documentElement.style.setProperty(
    "--action-bar-space",
    `${actionBar.hidden ? 0 : actionBar.offsetHeight}px`,
  ),
).observe(actionBar);
element("fullscreen").addEventListener("click", () => {
  // The picture alone fills the screen; Esc leaves it.
  const picture = document.querySelector<HTMLElement>(".preview");
  void (
    document.fullscreenElement
      ? document.exitFullscreen()
      : picture?.requestFullscreen()
  )?.catch(() => undefined);
});
function frameInterval(): number {
  return activeProject
    ? (1_000_000 * activeProject.timeline.frameRate.denominator) /
        activeProject.timeline.frameRate.numerator
    : 1_000_000 / (selected?.frameRate ?? 1);
}
function applyProjectDraft(
  reply: Reply<ProjectDraftView>,
  preferredPositionUs = Number(seek.value),
  /**
   * The edit left the picture at the playhead as it was (a split does):
   * keep the frame on screen instead of reading it again.
   */
  keepFrame = false,
): void {
  if (!activeProject) return;
  // A changed draft invalidates the clip list being played.
  if (playback.playing()) {
    preferredPositionUs = Number(seek.value);
    playback.stop();
  }
  if (!reply.ok) {
    showError(reply.message);
    return;
  }
  const current = activeProject,
    changed = reply.value,
    reconciled = reconcileProjectDraft(current, changed);
  if (reconciled.status === "invalid") {
    showError("The saved edit could not be displayed. Reopen the project.");
    return;
  }
  if (reconciled.status !== "applied") return;
  transcriptCutIssue = null;
  transcriptCutMessage = null;
  activeProject = reconciled.value;
  element("duration").textContent = ` / ${time(changed.timeline.durationUs)}`;
  selectionGeneration++;
  requestedTime = undefined;
  const position = Math.min(
    preferredPositionUs,
    Math.max(0, changed.timeline.durationUs - Math.ceil(frameInterval())),
  );
  seek.max = String(
    Math.max(0, changed.timeline.durationUs - Math.ceil(frameInterval())),
  );
  clearError();
  if (
    keepFrame &&
    !decoding &&
    requestedTime === undefined &&
    canvas.width > 0 &&
    !canvas.hidden &&
    position === preferredPositionUs
  ) {
    // The frame on screen is still the right one: no "Reading frame…" and no
    // second decode, only the position controls follow the new draft.
    seek.value = String(position);
    previous.disabled = position === 0;
    next.disabled = position >= Number(seek.max);
  } else requestFrame(position);
  renderEditTools();
  renderStagePanels();
  renderTranscriptionActions();
  renderTranscriptEditor();
}
transcribeLocalButton.addEventListener("click", () => {
  void startTranscription();
});
reviewSpeechCuesButton.addEventListener("click", reviewSpeechCues);
stopTranscriptionButton.addEventListener("click", () => {
  void stopTranscription();
});
transcriptEditSource.addEventListener("change", () => {
  transcriptWordFilter.value = "";
  transcriptEditWord.value = "";
  transcriptCutStart.value = "";
  transcriptCutEnd.value = "";
  transcriptWordRenderKey = "";
  transcriptCorrectionIssue = null;
  transcriptCorrectionMessage = null;
  renderTranscriptEditor();
});
transcriptWordFilter.addEventListener("input", () => {
  transcriptWordRenderKey = "";
  renderTranscriptEditor();
});
transcriptEditWord.addEventListener("change", () => {
  transcriptCorrectionIssue = null;
  transcriptCorrectionMessage = null;
  transcriptWordRenderKey = "";
  renderTranscriptEditor();
});
transcriptCutStart.addEventListener("change", () => {
  transcriptCutIssue = null;
  transcriptCutMessage = null;
  renderTranscriptEditor();
});
transcriptCutEnd.addEventListener("change", () => {
  transcriptCutIssue = null;
  transcriptCutMessage = null;
  renderTranscriptEditor();
});
transcriptCorrectionInput.addEventListener("input", () => {
  renderTranscriptEditor();
});
saveTranscriptCorrectionButton.addEventListener("click", () => {
  void saveTranscriptCorrection();
});
transcriptCutButton.addEventListener("click", () => {
  void cutSelectedTranscriptWords();
});
async function submitManualTrim(edge: "start" | "end"): Promise<void> {
  const project = activeProject,
    clip = currentClip(),
    position = Number(seek.value),
    generation = routeGeneration;
  if (
    !project ||
    project.stage !== "edit" ||
    !clip ||
    position <= clip.timelineStartUs ||
    position >= clip.timelineEndUs ||
    manualEditPending
  )
    return;
  manualEditPending = true;
  back.disabled = true;
  renderEditTools();
  clearError();
  try {
    const reply = await window.desktop.applyManualTrim({
      schema_version: "1.0",
      projectId: project.id,
      draftId: project.draft.id,
      baseRevisionId: project.draft.baseRevisionId,
      expectedSequence: project.draft.sequence,
      expectedTimelineSha256: project.draft.timelineSha256,
      clipId: clip.id,
      edge,
      timelinePositionUs: position,
    });
    if (generation === routeGeneration && activeProject?.id === project.id)
      applyProjectDraft(reply);
  } catch {
    if (generation === routeGeneration && activeProject?.id === project.id)
      showError("The trim could not be saved. Try again.");
  } finally {
    manualEditPending = false;
    back.disabled = false;
    renderEditTools();
  }
}
async function submitManualSplit(): Promise<void> {
  const project = activeProject,
    clip = currentClip(),
    position = Number(seek.value),
    generation = routeGeneration;
  if (
    !project ||
    project.stage !== "edit" ||
    !clip ||
    position <= clip.timelineStartUs ||
    position >= clip.timelineEndUs ||
    manualEditPending
  )
    return;
  manualEditPending = true;
  back.disabled = true;
  renderEditTools();
  clearError();
  try {
    const reply = await window.desktop.applyManualSplit({
      schema_version: "1.0",
      projectId: project.id,
      draftId: project.draft.id,
      baseRevisionId: project.draft.baseRevisionId,
      expectedSequence: project.draft.sequence,
      expectedTimelineSha256: project.draft.timelineSha256,
      clipId: clip.id,
      timelinePositionUs: position,
    });
    if (generation === routeGeneration && activeProject?.id === project.id)
      applyProjectDraft(reply, position, true);
  } catch {
    if (generation === routeGeneration && activeProject?.id === project.id)
      showError("The split could not be saved. Try again.");
  } finally {
    manualEditPending = false;
    back.disabled = false;
    renderEditTools();
  }
}
function markBoundary(edge: "in" | "out"): void {
  const project = activeProject;
  if (!project || project.stage !== "edit" || manualEditPending || navigating)
    return;
  const head = currentHeadKey(project);
  if (markHead !== head) {
    markHead = head;
    markInUs = undefined;
    markOutUs = undefined;
  }
  const position = Number(seek.value);
  if (edge === "in") markInUs = position;
  else markOutUs = position;
  renderEditTools();
}
/** Review's Delete part: the whole part under the playhead, as a range cut. */
async function submitDeletePart(): Promise<void> {
  const clip = currentClip();
  if (!clip || !activeProject?.clips || bodyClips(activeProject).length < 2)
    return;
  const { timelineStartUs: startUs, timelineEndUs: endUs } = clip;
  await runManualEdit(
    (project) =>
      window.desktop.applyManualRangeCut({
        schema_version: "1.0",
        projectId: project.id,
        draftId: project.draft.id,
        baseRevisionId: project.draft.baseRevisionId,
        expectedSequence: project.draft.sequence,
        expectedTimelineSha256: project.draft.timelineSha256,
        startUs,
        endUs,
      }),
    "The part could not be deleted. Try again.",
    startUs,
  );
}
async function submitManualRangeCut(): Promise<void> {
  const project = activeProject,
    startUs = markInUs,
    endUs = markOutUs,
    generation = routeGeneration;
  if (
    !project ||
    project.stage !== "edit" ||
    markHead !== currentHeadKey(project) ||
    startUs === undefined ||
    endUs === undefined ||
    startUs >= endUs ||
    endUs > project.timeline.durationUs ||
    (startUs === 0 && endUs === project.timeline.durationUs) ||
    manualEditPending
  )
    return;
  manualEditPending = true;
  back.disabled = true;
  renderEditTools();
  clearError();
  try {
    const reply = await window.desktop.applyManualRangeCut({
      schema_version: "1.0",
      projectId: project.id,
      draftId: project.draft.id,
      baseRevisionId: project.draft.baseRevisionId,
      expectedSequence: project.draft.sequence,
      expectedTimelineSha256: project.draft.timelineSha256,
      startUs,
      endUs,
    });
    if (generation === routeGeneration && activeProject?.id === project.id) {
      applyProjectDraft(reply);
      if (reply.ok) requestFrame(startUs);
    }
  } catch {
    if (generation === routeGeneration && activeProject?.id === project.id)
      showError("The range cut could not be saved. Try again.");
  } finally {
    manualEditPending = false;
    back.disabled = false;
    renderEditTools();
  }
}
async function submitManualRestoreRange(): Promise<void> {
  const project = activeProject,
    sourceId = restoreSource.value,
    sourceStartUs = secondsTextToMicroseconds(restoreSourceStart.value),
    sourceEndUs = secondsTextToMicroseconds(restoreSourceEnd.value),
    source =
      project &&
      restoreSources(project).find((candidate) => candidate.id === sourceId),
    generation = routeGeneration;
  const overlapsVisible =
    project !== undefined &&
    sourceStartUs !== undefined &&
    sourceEndUs !== undefined &&
    bodyClips(project).some(
      (clip) =>
        clip.sourceId === sourceId &&
        sourceStartUs < clip.sourceEndUs &&
        sourceEndUs > clip.sourceStartUs,
    );
  if (
    !project ||
    project.stage !== "edit" ||
    !source ||
    sourceStartUs === undefined ||
    sourceEndUs === undefined ||
    sourceStartUs >= sourceEndUs ||
    sourceEndUs > source.durationUs ||
    overlapsVisible ||
    !restoreRangeOpen ||
    restoreHead !== currentHeadKey(project) ||
    manualEditPending
  )
    return;
  const requestedHead = currentHeadKey(project);
  manualEditPending = true;
  back.disabled = true;
  restoreRangeIssue = null;
  renderEditTools();
  clearError();
  try {
    const reply = await window.desktop.applyManualRestoreRange({
      schema_version: "1.0",
      projectId: project.id,
      draftId: project.draft.id,
      baseRevisionId: project.draft.baseRevisionId,
      expectedSequence: project.draft.sequence,
      expectedTimelineSha256: project.draft.timelineSha256,
      sourceId,
      sourceStartUs,
      sourceEndUs,
    });
    if (
      generation !== routeGeneration ||
      activeProject?.id !== project.id ||
      activeProject.stage !== "edit"
    )
      return;
    if (!reply.ok) {
      if (currentHeadKey(activeProject) !== requestedHead) {
        restoreRangeOpen = false;
        restoreHead = undefined;
        showError(
          "Draft changed during restore. Check the source range again.",
        );
      } else restoreRangeIssue = reply.message;
      return;
    }
    const returnedHead = `${reply.value.projectId}:${reply.value.draft.id}:${reply.value.draft.sequence}:${reply.value.draft.timelineSha256}`,
      activeHead = currentHeadKey(activeProject);
    if (activeHead !== requestedHead && activeHead !== returnedHead) {
      restoreRangeOpen = false;
      restoreHead = undefined;
      showError("Draft changed during restore. Check the source range again.");
      return;
    }
    const restoredClip = reply.value.clips?.find(
      (clip) =>
        clip.sourceId === sourceId &&
        clip.sourceStartUs <= sourceStartUs &&
        clip.sourceEndUs >= sourceEndUs,
    );
    restoreRangeOpen = false;
    restoreHead = undefined;
    restoreSourceStart.value = "";
    restoreSourceEnd.value = "";
    const restorePosition = restoredClip
      ? restoredClip.timelineStartUs +
        (sourceStartUs - restoredClip.sourceStartUs)
      : Number(seek.value);
    if (activeHead === returnedHead) {
      applyProjectDraft(reply);
      requestFrame(restorePosition);
    } else applyProjectDraft(reply, restorePosition);
  } catch {
    if (generation === routeGeneration && activeProject?.id === project.id) {
      if (currentHeadKey(activeProject) !== requestedHead) {
        restoreRangeOpen = false;
        restoreHead = undefined;
        showError(
          "Draft changed during restore. Check the source range again.",
        );
      } else
        restoreRangeIssue =
          "The range could not be restored. Check the times and retry.";
    }
  } finally {
    manualEditPending = false;
    back.disabled = false;
    renderEditTools();
  }
}
/**
 * One manual edit by an Edit tool: the busy state, the saved draft applied
 * (the player moves to `seekUs`), and a plain message when it cannot be saved.
 */
async function runManualEdit(
  work: (project: ProjectView) => Promise<Reply<ProjectDraftView>>,
  failure: string,
  seekUs: number,
): Promise<void> {
  const project = activeProject,
    generation = routeGeneration;
  if (!project || project.stage !== "edit" || manualEditPending) return;
  playback.stop();
  manualEditPending = true;
  back.disabled = true;
  renderEditTools();
  clearError();
  try {
    const reply = await work(project);
    if (generation === routeGeneration && activeProject?.id === project.id)
      applyProjectDraft(reply, seekUs);
  } catch {
    if (generation === routeGeneration && activeProject?.id === project.id)
      showError(failure);
  } finally {
    manualEditPending = false;
    back.disabled = false;
    renderEditTools();
  }
}
async function submitManualUndo(): Promise<void> {
  const project = activeProject,
    target = project?.draft.undoTransactionId,
    generation = routeGeneration;
  if (!project || project.stage !== "edit" || !target || manualEditPending)
    return;
  manualEditPending = true;
  back.disabled = true;
  renderEditTools();
  clearError();
  try {
    const reply = await window.desktop.undoManualEdit({
      schema_version: "1.0",
      projectId: project.id,
      draftId: project.draft.id,
      baseRevisionId: project.draft.baseRevisionId,
      expectedSequence: project.draft.sequence,
      expectedTimelineSha256: project.draft.timelineSha256,
      targetTransactionId: target,
    });
    if (generation === routeGeneration && activeProject?.id === project.id)
      applyProjectDraft(reply);
  } catch {
    if (generation === routeGeneration && activeProject?.id === project.id)
      showError("Undo could not be saved. Try again.");
  } finally {
    manualEditPending = false;
    back.disabled = false;
    renderEditTools();
  }
}
async function submitManualRedo(): Promise<void> {
  const project = activeProject,
    target = project?.draft.redoTransactionId,
    generation = routeGeneration;
  if (!project || project.stage !== "edit" || !target || manualEditPending)
    return;
  manualEditPending = true;
  back.disabled = true;
  renderEditTools();
  clearError();
  try {
    const reply = await window.desktop.redoManualEdit({
      schema_version: "1.0",
      projectId: project.id,
      draftId: project.draft.id,
      baseRevisionId: project.draft.baseRevisionId,
      expectedSequence: project.draft.sequence,
      expectedTimelineSha256: project.draft.timelineSha256,
      targetTransactionId: target,
    });
    if (generation === routeGeneration && activeProject?.id === project.id)
      applyProjectDraft(reply);
  } catch {
    if (generation === routeGeneration && activeProject?.id === project.id)
      showError("Redo could not be saved. Try again.");
  } finally {
    manualEditPending = false;
    back.disabled = false;
    renderEditTools();
  }
}
trimStart.addEventListener("click", () => void submitManualTrim("start"));
trimEnd.addEventListener("click", () => void submitManualTrim("end"));
splitClip.addEventListener("click", () => void submitManualSplit());
markInButton.addEventListener("click", () => markBoundary("in"));
markOutButton.addEventListener("click", () => markBoundary("out"));
cutRangeButton.addEventListener("click", () => void submitManualRangeCut());
restoreToggleButton.addEventListener("click", () => {
  const project = activeProject;
  if (!project || project.stage !== "edit" || manualEditPending || navigating)
    return;
  restoreRangeOpen = !restoreRangeOpen;
  restoreHead = restoreRangeOpen ? currentHeadKey(project) : undefined;
  restoreRangeIssue = null;
  if (restoreRangeOpen) {
    restoreSourceStart.value = "";
    restoreSourceEnd.value = "";
  }
  renderEditTools();
  if (restoreRangeOpen)
    requestAnimationFrame(() =>
      restoreForm.scrollIntoView({ block: "nearest" }),
    );
});
for (const input of [restoreSource, restoreSourceStart, restoreSourceEnd]) {
  input.addEventListener("input", () => {
    restoreRangeIssue = null;
    renderEditTools();
  });
  input.addEventListener("change", () => {
    restoreRangeIssue = null;
    renderEditTools();
  });
}
restoreSubmit.addEventListener("click", () => void submitManualRestoreRange());
clearMarksButton.addEventListener("click", () => {
  markHead = undefined;
  markInUs = undefined;
  markOutUs = undefined;
  renderEditTools();
});
/** The marked range, or the part under the playhead, that Speed changes. */
function speedRange(
  project: ProjectView,
  inUs: number | undefined,
  outUs: number | undefined,
): { startUs: number; endUs: number; marked: boolean } | undefined {
  if (inUs !== undefined && outUs !== undefined)
    return inUs < outUs && outUs <= project.timeline.durationUs
      ? { startUs: inUs, endUs: outUs, marked: true }
      : undefined;
  const clip = currentClip();
  return clip
    ? {
        startUs: clip.timelineStartUs,
        endUs: clip.timelineEndUs,
        marked: false,
      }
    : undefined;
}
function renderSpeedTools(
  project: ProjectView,
  inUs: number | undefined,
  outUs: number | undefined,
): void {
  const range = speedRange(project, inUs, outUs);
  const speeds = new Set(
    (project.clips ?? [])
      .filter(
        (clip) =>
          range &&
          clip.timelineStartUs < range.endUs &&
          clip.timelineEndUs > range.startUs,
      )
      .map((clip) => String(clip.speed ?? 1)),
  );
  let mixed = speedSelect.querySelector<HTMLOptionElement>(
    'option[value="mixed"]',
  );
  if (speeds.size > 1 && !mixed) {
    mixed = new Option("Mixed speeds", "mixed");
    mixed.disabled = true;
    speedSelect.prepend(mixed);
  }
  if (speeds.size <= 1) mixed?.remove();
  speedSelect.value = speeds.size === 1 ? [...speeds][0]! : "mixed";
  speedSelect.disabled = !range || manualEditPending || navigating;
  speedScope.textContent = range?.marked
    ? "Applies to the marked range."
    : "Applies to the part under the playhead.";
}
async function submitSpeed(speed: number): Promise<void> {
  const project = activeProject,
    generation = routeGeneration;
  if (!project || project.stage !== "edit" || manualEditPending) return;
  const currentMarks = markHead === currentHeadKey(project),
    range = speedRange(
      project,
      currentMarks ? markInUs : undefined,
      currentMarks ? markOutUs : undefined,
    );
  if (!range) return;
  playback.stop();
  manualEditPending = true;
  back.disabled = true;
  renderEditTools();
  clearError();
  try {
    const reply = await window.desktop.applyManualSpeed({
      schema_version: "1.0",
      projectId: project.id,
      draftId: project.draft.id,
      baseRevisionId: project.draft.baseRevisionId,
      expectedSequence: project.draft.sequence,
      expectedTimelineSha256: project.draft.timelineSha256,
      startUs: range.startUs,
      endUs: range.endUs,
      speed,
    });
    if (generation === routeGeneration && activeProject?.id === project.id) {
      if (reply.ok && range.marked) {
        markHead = undefined;
        markInUs = undefined;
        markOutUs = undefined;
      }
      applyProjectDraft(reply);
      if (reply.ok) requestFrame(range.startUs);
    }
  } catch {
    if (generation === routeGeneration && activeProject?.id === project.id)
      showError("The speed could not be saved. Try again.");
  } finally {
    manualEditPending = false;
    back.disabled = false;
    renderEditTools();
  }
}
speedSelect.addEventListener("change", () => {
  const speed = Number(speedSelect.value);
  if (Number.isInteger(speed)) void submitSpeed(speed);
});
/** Output range a new zoom covers: the marks, or two seconds from the playhead. */
function newZoomRange(
  project: ProjectView,
  inUs: number | undefined,
  outUs: number | undefined,
): { startUs: number; endUs: number } | undefined {
  if (inUs !== undefined && outUs !== undefined)
    return outUs - inUs >= zoomLimits.minDurationUs &&
      outUs <= project.timeline.durationUs
      ? { startUs: inUs, endUs: outUs }
      : undefined;
  const clip = currentClip(),
    startUs = Number(seek.value);
  if (!clip) return undefined;
  const endUs = Math.min(startUs + defaultZoomUs, clip.timelineEndUs);
  return endUs - startUs >= zoomLimits.minDurationUs
    ? { startUs, endUs }
    : undefined;
}
function zoomUnderPlayhead(): ZoomInterval | undefined {
  const us = Number(seek.value);
  return zoomPreview
    .intervals()
    .find((interval) => us >= interval.startUs && us < interval.endUs);
}
function setZoomPicking(next: typeof zoomPicking): void {
  zoomPicking = next;
  const preview = canvas.parentElement!;
  preview.classList.toggle("picking", next !== undefined);
  zoomHint.hidden = next === undefined;
  // The picture must be on screen, clear of the app bar, to be clicked.
  if (next !== undefined) preview.scrollIntoView({ block: "center" });
}
function renderZoomTools(
  project: ProjectView,
  inUs: number | undefined,
  outUs: number | undefined,
): void {
  if (zoomPicking && zoomPicking.head !== currentHeadKey(project))
    setZoomPicking(undefined);
  const busy = manualEditPending || navigating;
  const marked = inUs !== undefined && outUs !== undefined;
  zoomAdd.disabled =
    busy || zoomPicking !== undefined || !newZoomRange(project, inUs, outUs);
  zoomAdd.setAttribute(
    "aria-label",
    marked ? "Zoom the marked range" : "Zoom two seconds from the playhead",
  );
  zoomAdd.title = marked
    ? "Zoom the marked range (Z)"
    : "Zoom two seconds from the playhead (Z)";
  const zoom = zoomUnderPlayhead();
  zoomControls.hidden = !zoom;
  if (zoom) {
    const value = String(zoom.scale);
    if (![...zoomScale.options].some((option) => option.value === value))
      zoomScale.add(new Option(`${zoom.scale}×`, value));
    zoomScale.value = value;
  }
  zoomScale.disabled = busy || zoomPicking !== undefined;
  zoomTarget.disabled = busy || zoomPicking !== undefined;
  zoomRemove.disabled = busy || zoomPicking !== undefined;
}
/**
 * The marked range that Play first repeats at the start: inside the edit
 * itself (after any cold open already there) and 1 to 30 seconds long.
 */
function coldOpenRange(
  project: ProjectView,
  inUs: number | undefined,
  outUs: number | undefined,
): { startUs: number; endUs: number } | undefined {
  if (inUs === undefined || outUs === undefined) return undefined;
  const openEndUs = (project.clips ?? [])
    .filter((clip) => clip.coldOpen)
    .reduce((end, clip) => Math.max(end, clip.timelineEndUs), 0);
  const length = outUs - inUs;
  return inUs >= openEndUs &&
    outUs <= project.timeline.durationUs &&
    length >= coldOpenLimits.minUs &&
    length <= coldOpenLimits.maxUs
    ? { startUs: inUs, endUs: outUs }
    : undefined;
}
function renderColdOpenTools(
  project: ProjectView,
  inUs: number | undefined,
  outUs: number | undefined,
): void {
  const busy = manualEditPending || navigating;
  coldOpenAdd.disabled = busy || !coldOpenRange(project, inUs, outUs);
  coldOpenAdd.title =
    inUs === undefined || outUs === undefined
      ? "Mark 1 to 30 seconds, then play them at the very start as well"
      : "Also play the marked range at the very start";
  coldOpenRemove.hidden = !project.coldOpen;
  coldOpenRemove.disabled = busy;
}
async function submitColdOpen(
  range: { startUs: number; endUs: number } | null,
): Promise<void> {
  await runManualEdit(
    (project) =>
      window.desktop.applyManualColdOpen({
        schema_version: "1.0",
        projectId: project.id,
        draftId: project.draft.id,
        baseRevisionId: project.draft.baseRevisionId,
        expectedSequence: project.draft.sequence,
        expectedTimelineSha256: project.draft.timelineSha256,
        range,
      }),
    range
      ? "The cold open could not be added. Try again."
      : "The cold open could not be removed. Try again.",
    0,
  );
}
coldOpenAdd.addEventListener("click", () => {
  const project = activeProject;
  if (!project || project.stage !== "edit" || manualEditPending) return;
  const currentMarks = markHead === currentHeadKey(project),
    range = coldOpenRange(
      project,
      currentMarks ? markInUs : undefined,
      currentMarks ? markOutUs : undefined,
    );
  if (range) void submitColdOpen(range);
});
coldOpenRemove.addEventListener("click", () => void submitColdOpen(null));
function previewMedia(): HTMLCanvasElement | HTMLVideoElement {
  return (
    canvas.parentElement!.querySelector<HTMLVideoElement>(
      "video.preview-video:not([hidden])",
    ) ?? canvas
  );
}
/** Frame position under a click, as fractions of the full frame. */
function framePoint(event: MouseEvent): { x: number; y: number } | undefined {
  const media = previewMedia(),
    box = canvas.parentElement!.getBoundingClientRect(),
    rect = mediaRect(media);
  // The element's own box is untransformed; offsets are within .preview.
  const x =
      (event.clientX - box.left - media.offsetLeft - rect.left) / rect.width,
    y = (event.clientY - box.top - media.offsetTop - rect.top) / rect.height;
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return undefined;
  // Through an active zoom the picture shows only part of the frame.
  const zoom = zoomAt(zoomPreview.intervals(), Number(seek.value));
  const window = zoomWindow(zoom.scale, zoom.centerX, zoom.centerY);
  const round = (value: number) =>
    Math.round(Math.min(1, Math.max(0, value)) * 10_000) / 10_000;
  return {
    x: round(window.x + x * window.size),
    y: round(window.y + y * window.size),
  };
}
async function submitZoom(
  zoom: ZoomInterval | undefined,
  range: { startUs: number; endUs: number },
  center: { x: number; y: number },
  scale: number,
): Promise<void> {
  const project = activeProject,
    generation = routeGeneration;
  if (!project || project.stage !== "edit" || manualEditPending) return;
  manualEditPending = true;
  back.disabled = true;
  renderEditTools();
  clearError();
  try {
    const reply = await window.desktop.applyManualZoom({
      schema_version: "1.0",
      projectId: project.id,
      draftId: project.draft.id,
      baseRevisionId: project.draft.baseRevisionId,
      expectedSequence: project.draft.sequence,
      expectedTimelineSha256: project.draft.timelineSha256,
      zoomId: zoom?.zoomId ?? null,
      startUs: range.startUs,
      endUs: range.endUs,
      centerX: center.x,
      centerY: center.y,
      scale,
    });
    if (generation === routeGeneration && activeProject?.id === project.id) {
      if (reply.ok && !zoom) {
        markHead = undefined;
        markInUs = undefined;
        markOutUs = undefined;
      }
      applyProjectDraft(reply);
    }
  } catch {
    if (generation === routeGeneration && activeProject?.id === project.id)
      showError("The zoom could not be saved. Try again.");
  } finally {
    manualEditPending = false;
    back.disabled = false;
    renderEditTools();
  }
}
async function submitZoomRemove(zoom: ZoomInterval): Promise<void> {
  const project = activeProject,
    generation = routeGeneration;
  if (!project || project.stage !== "edit" || manualEditPending) return;
  manualEditPending = true;
  back.disabled = true;
  renderEditTools();
  clearError();
  try {
    const reply = await window.desktop.removeManualZoom({
      schema_version: "1.0",
      projectId: project.id,
      draftId: project.draft.id,
      baseRevisionId: project.draft.baseRevisionId,
      expectedSequence: project.draft.sequence,
      expectedTimelineSha256: project.draft.timelineSha256,
      zoomId: zoom.zoomId,
    });
    if (generation === routeGeneration && activeProject?.id === project.id)
      applyProjectDraft(reply);
  } catch {
    if (generation === routeGeneration && activeProject?.id === project.id)
      showError("The zoom could not be removed. Try again.");
  } finally {
    manualEditPending = false;
    back.disabled = false;
    renderEditTools();
  }
}
zoomAdd.addEventListener("click", () => {
  const project = activeProject;
  if (!project || project.stage !== "edit" || manualEditPending) return;
  const currentMarks = markHead === currentHeadKey(project),
    range = newZoomRange(
      project,
      currentMarks ? markInUs : undefined,
      currentMarks ? markOutUs : undefined,
    );
  if (!range) return;
  playback.stop();
  setZoomPicking({ head: currentHeadKey(project), ...range });
  renderEditTools();
});
zoomTarget.addEventListener("click", () => {
  const project = activeProject,
    zoom = zoomUnderPlayhead();
  if (!project || !zoom || manualEditPending) return;
  playback.stop();
  setZoomPicking({
    head: currentHeadKey(project),
    startUs: zoom.startUs,
    endUs: zoom.endUs,
    zoom,
  });
  renderEditTools();
});
zoomScale.addEventListener("change", () => {
  const zoom = zoomUnderPlayhead(),
    scale = Number(zoomScale.value);
  if (!zoom || !Number.isFinite(scale) || scale === zoom.scale) return;
  void submitZoom(zoom, zoom, { x: zoom.centerX, y: zoom.centerY }, scale);
});
zoomRemove.addEventListener("click", () => {
  const zoom = zoomUnderPlayhead();
  if (zoom) void submitZoomRemove(zoom);
});
canvas.parentElement!.addEventListener("click", (event) => {
  const picking = zoomPicking,
    project = activeProject;
  if (!picking || !project) return;
  if (picking.head !== currentHeadKey(project)) {
    setZoomPicking(undefined);
    renderEditTools();
    return;
  }
  const point = framePoint(event);
  if (!point) return;
  setZoomPicking(undefined);
  void submitZoom(picking.zoom, picking, point, picking.zoom?.scale ?? 2);
});
undoEdit.addEventListener("click", () => void submitManualUndo());
redoEdit.addEventListener("click", () => void submitManualRedo());
window.desktop.onProjectDraftChanged(applyProjectDraft);
// The assistant moved the app to another step (the same as the step bar).
window.desktop.onProjectStageChanged((reply) => {
  if (
    !reply.ok ||
    !activeProject ||
    activeProject.id !== reply.value.id ||
    activeProject.stage === reply.value.stage
  )
    return;
  playback.stop();
  transcriptCutIssue = null;
  transcriptCutMessage = null;
  activeProject = reply.value;
  renderStage();
  if (activeProject.stage === "auto_edit" || activeProject.stage === "edit")
    void loadTranscription();
});
void loadLibrary().catch(() =>
  showError(
    "The library could not be opened. Restart the application to retry.",
  ),
);

const inspector = element("inspector");
const detailsButton = element<HTMLButtonElement>("source-details");
const codexDrawer = element("codex-drawer");
const codexDrawerButton = element<HTMLButtonElement>("codex-drawer-button");
const settingsButton = element<HTMLButtonElement>("settings");
const settingsDialog = element<HTMLDialogElement>("settings-dialog");
const scaleSelect = element<HTMLSelectElement>("interface-scale");
const assetPolicySelect = element<HTMLSelectElement>("asset-policy");
const speechWordsInput = element<HTMLTextAreaElement>("speech-words");
const themeSettings = setupThemeSettings();
// The words for the transcript sit in Magic Edit's Transcript card; they
// load once and are saved when the field is left.
void window.desktop.getPreferences().then((reply) => {
  if (reply.ok) speechWordsInput.value = reply.value.speechWords ?? "";
});
// The words for the transcript are saved when the field is left.
speechWordsInput.addEventListener("change", async () => {
  try {
    const current = await window.desktop.getPreferences();
    if (!current.ok) throw new Error("load");
    const value = {
      ...current.value,
      speechWords: speechWordsInput.value.slice(0, 400),
    };
    assertPreferences(value);
    const reply = await window.desktop.setPreferences(value);
    if (!reply.ok) throw new Error("save");
    showToast("Saved. The next transcript uses these words.");
  } catch {
    showToast("The words could not be saved. Try again.");
  }
});
// The material Claude may use is saved as soon as it changes.
assetPolicySelect.addEventListener("change", async () => {
  assetPolicySelect.disabled = true;
  try {
    const current = await window.desktop.getPreferences();
    if (!current.ok) throw new Error("load");
    const value = {
      ...current.value,
      assetPolicy: assetPolicySelect.value,
    };
    assertPreferences(value);
    const reply = await window.desktop.setPreferences(value);
    if (!reply.ok) throw new Error("save");
    showToast(
      value.assetPolicy === "copyright_free"
        ? "Claude will use copyright-free material only"
        : "Claude may use any material",
    );
  } catch {
    showToast("The material setting could not be saved. Try again.");
  } finally {
    assetPolicySelect.disabled = false;
  }
});
const shortcutsSettings = setupShortcutsSettings(settingsDialog);
const resetSettingsSection = setupCodexSettings(
  settingsDialog,
  shortcutsSettings,
);
let savingPreferences = false;
let settingsLoad = 0;
let restoreInspector = false;
let dialogOrigin: HTMLElement | undefined;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
function setInspector(open: boolean): void {
  if (open) setCodexDrawer(false);
  inspector.hidden = !open;
  detailsButton.setAttribute("aria-expanded", String(open));
  if (open && selected) {
    const list = element("source-properties");
    list.replaceChildren();
    const details = activeProject?.sources
      ? activeProject.sources.flatMap((source, index) => [
          [`Part ${index + 1}`, source.name],
          [`Duration ${index + 1}`, time(source.durationUs)],
        ])
      : [
          ["File", selected.name],
          ["Dimensions", `${selected.width} × ${selected.height}`],
          ["Duration", time(selected.durationUs)],
          ["Frame rate", `${Number(selected.frameRate.toFixed(3))} fps`],
        ];
    for (const [label, value] of details) {
      const term = document.createElement("dt"),
        definition = document.createElement("dd");
      term.textContent = label!;
      definition.textContent = value!;
      list.append(term, definition);
    }
  }
  renderStagePanels();
  renderTranscriptEditor();
}

let codexThreadView: CodexThreadView | undefined;
let apiThreadView: ApiThreadView | undefined;
let claudeThreadView: ClaudeThreadView | undefined;
let codexThreadIssue: string | null = null;
let codexPollGeneration = 0;
const assistantProvider = element<HTMLSelectElement>("assistant-provider");
function selectedApiProvider(): ApiProviderId | null {
  return assistantProvider.value === "deepseek" ||
    assistantProvider.value === "openai" ||
    assistantProvider.value === "gemini" ||
    assistantProvider.value === "anthropic"
    ? assistantProvider.value
    : null;
}
function claudeSelected(): boolean {
  return assistantProvider.value === "claude";
}
/** Identifies the drawer route so stale replies are discarded after a switch. */
function assistantRoute(): string {
  return assistantProvider.value;
}
function assistantName(): string {
  if (claudeSelected()) return "Claude";
  return assistantProvider.value === "deepseek"
    ? "DeepSeek"
    : assistantProvider.value === "openai"
      ? "OpenAI API"
      : assistantProvider.value === "gemini"
        ? "Gemini API"
        : assistantProvider.value === "anthropic"
          ? "Claude API"
          : "Codex";
}
const threadStatus: Record<CodexThreadView["status"], string> = {
  closed: "",
  opening: "Opening conversation…",
  ready: "",
  starting: "Sending…",
  running: "Codex is working…",
  interrupting: "Stopping…",
  uncertain: "",
  failed: "",
};
function renderCodexThread(view: CodexThreadView): void {
  codexThreadView = view;
  const status = element("codex-thread-status");
  status.textContent = threadStatus[view.status];
  status.hidden = !status.textContent;
  const messages = element("codex-thread-messages");
  messages.replaceChildren();
  for (const item of view.messages) {
    const message = document.createElement("p");
    message.className = `codex-message ${item.role}`;
    message.setAttribute("aria-label", item.role === "user" ? "You" : "Codex");
    const text = document.createElement("span");
    text.textContent = item.text;
    message.append(text);
    messages.append(message);
  }
  const activity = element("codex-thread-activity");
  activity.replaceChildren();
  for (const item of view.activities.filter((entry) => !entry.complete)) {
    const row = document.createElement("li");
    row.textContent = item.label;
    activity.append(row);
  }
  activity.hidden = activity.childElementCount === 0;
  const open = element<HTMLButtonElement>("open-codex-thread");
  open.hidden = view.status !== "closed";
  const form = element<HTMLFormElement>("codex-thread-form");
  form.hidden = !["ready", "starting", "running", "interrupting"].includes(
    view.status,
  );
  const input = element<HTMLTextAreaElement>("codex-thread-input");
  const send = element<HTMLButtonElement>("send-codex-thread");
  input.disabled = view.status !== "ready";
  send.disabled = view.status !== "ready" || !input.value.trim();
  const stop = element<HTMLButtonElement>("interrupt-codex-thread");
  stop.hidden = !["running", "interrupting"].includes(view.status);
  stop.disabled = view.status !== "running";
  const retry = element<HTMLButtonElement>("retry-codex-thread");
  retry.hidden = !view.retryable || view.status !== "ready";
  retry.disabled = retry.hidden;
  const issue = element("codex-thread-error");
  const nextIssue = view.message ?? codexThreadIssue ?? "";
  const revealIssue = issue.hidden || issue.textContent !== nextIssue;
  issue.textContent = nextIssue;
  issue.hidden = !issue.textContent;
  if (nextIssue && revealIssue) issue.scrollIntoView({ block: "nearest" });
  messages.scrollTop = messages.scrollHeight;
}
function renderApiThread(view: ApiThreadView): void {
  apiThreadView = view;
  const status = element("codex-thread-status");
  status.textContent = {
    closed: "",
    ready: "",
    running: `${assistantName()} is working…`,
    interrupting: "Stopping…",
    failed: "",
  }[view.status];
  status.hidden = !status.textContent;
  const messages = element("codex-thread-messages");
  messages.replaceChildren();
  for (const item of view.messages) {
    const message = document.createElement("p");
    message.className = `codex-message ${item.role}`;
    message.setAttribute(
      "aria-label",
      item.role === "user" ? "You" : assistantName(),
    );
    const text = document.createElement("span");
    text.textContent = item.text;
    message.append(text);
    messages.append(message);
  }
  element("codex-thread-activity").replaceChildren();
  element("codex-thread-activity").hidden = true;
  element<HTMLButtonElement>("open-codex-thread").hidden =
    view.status !== "closed";
  element<HTMLFormElement>("codex-thread-form").hidden =
    view.status === "closed";
  const input = element<HTMLTextAreaElement>("codex-thread-input");
  input.disabled = view.status !== "ready" && view.status !== "failed";
  element<HTMLButtonElement>("send-codex-thread").disabled =
    input.disabled || !input.value.trim();
  const stop = element<HTMLButtonElement>("interrupt-codex-thread");
  stop.hidden = view.status !== "running" && view.status !== "interrupting";
  stop.disabled = view.status !== "running";
  const retry = element<HTMLButtonElement>("retry-codex-thread");
  retry.hidden = true;
  retry.disabled = true;
  const issue = element("codex-thread-error");
  const nextIssue = view.message ?? codexThreadIssue ?? "";
  const revealIssue = issue.hidden || issue.textContent !== nextIssue;
  issue.textContent = nextIssue;
  issue.hidden = !issue.textContent;
  if (nextIssue && revealIssue) issue.scrollIntoView({ block: "nearest" });
  messages.scrollTop = messages.scrollHeight;
}
function renderClaudeThread(view: ClaudeThreadView): void {
  claudeThreadView = view;
  const status = element("codex-thread-status");
  status.textContent = {
    closed: "",
    ready: "",
    running: "Claude is working…",
    interrupting: "Stopping…",
    failed: "",
  }[view.status];
  status.hidden = !status.textContent;
  const messages = element("codex-thread-messages");
  messages.replaceChildren();
  const entries = [...view.messages];
  if (view.streaming)
    entries.push({ id: "streaming", role: "assistant", text: view.streaming });
  for (const item of entries) {
    const message = document.createElement("p");
    message.className = `codex-message ${item.role}`;
    message.setAttribute("aria-label", item.role === "user" ? "You" : "Claude");
    const text = document.createElement("span");
    text.textContent = item.text;
    message.append(text);
    messages.append(message);
  }
  const activity = element("codex-thread-activity");
  activity.replaceChildren();
  for (const item of view.activities.filter((entry) => !entry.complete)) {
    const row = document.createElement("li");
    row.textContent = item.label;
    activity.append(row);
  }
  activity.hidden = activity.childElementCount === 0;
  element("claude-api-notice").hidden = view.billing !== "api";
  renderFullEdit(view);
  element<HTMLButtonElement>("open-codex-thread").hidden =
    view.status !== "closed";
  element<HTMLFormElement>("codex-thread-form").hidden =
    view.status === "closed";
  const input = element<HTMLTextAreaElement>("codex-thread-input");
  input.disabled = view.status !== "ready" && view.status !== "failed";
  element<HTMLButtonElement>("send-codex-thread").disabled =
    input.disabled || !input.value.trim();
  const stop = element<HTMLButtonElement>("interrupt-codex-thread");
  stop.hidden = view.status !== "running" && view.status !== "interrupting";
  stop.disabled = view.status !== "running";
  const retry = element<HTMLButtonElement>("retry-codex-thread");
  retry.hidden = true;
  retry.disabled = true;
  const issue = element("codex-thread-error");
  const nextIssue = view.message ?? codexThreadIssue ?? "";
  const revealIssue = issue.hidden || issue.textContent !== nextIssue;
  issue.textContent = nextIssue;
  issue.hidden = !issue.textContent;
  if (nextIssue && revealIssue) issue.scrollIntoView({ block: "nearest" });
  messages.scrollTop = messages.scrollHeight;
}
/** The whole-video edit controls under the Claude conversation. */
function renderFullEdit(view: ClaudeThreadView): void {
  const idle = view.status === "ready" || view.status === "failed";
  const section = element<HTMLDetailsElement>("claude-full-edit");
  section.hidden = !claudeSelected() || !idle;
  element("start-full-edit").textContent =
    view.fullEdit?.status === "finished"
      ? "Polish with Claude"
      : "Edit with Claude";
  const run = view.fullEdit;
  const result = element("full-edit-result");
  result.hidden = !claudeSelected() || !idle || !run || run.changes === 0;
  element("full-edit-changes").textContent = run
    ? `Full edit: ${run.changes} ${run.changes === 1 ? "change" : "changes"}`
    : "";
  const undo = element<HTMLButtonElement>("undo-full-edit");
  undo.hidden = !run?.undoable;
  undo.disabled = !run?.undoable;
  if (view.status === "running" && run?.status === "running")
    element("codex-thread-status").textContent = "Claude is editing the video…";
}
function renderAssistantReply(
  route: string,
  value: CodexThreadView | ApiThreadView | ClaudeThreadView,
): void {
  if (route === "claude") renderClaudeThread(value as ClaudeThreadView);
  else if (route === "codex") renderCodexThread(value as CodexThreadView);
  else renderApiThread(value as ApiThreadView);
}
function clearAssistantDisplay(): void {
  element("codex-thread-status").hidden = true;
  element("codex-thread-messages").replaceChildren();
  element("codex-thread-activity").replaceChildren();
  element("codex-thread-activity").hidden = true;
  element<HTMLFormElement>("codex-thread-form").hidden = true;
  element<HTMLButtonElement>("open-codex-thread").hidden = true;
  element<HTMLButtonElement>("retry-codex-thread").hidden = true;
  element("codex-thread-error").hidden = true;
}
assistantProvider.addEventListener("change", () => {
  codexThreadIssue = null;
  element<HTMLTextAreaElement>("codex-thread-input").value = "";
  const name = assistantName();
  codexDrawerButton.textContent = name;
  codexDrawer.setAttribute("aria-label", `${name} conversation`);
  element("close-codex").setAttribute("aria-label", `Close ${name}`);
  syncAssistantNotices();
  clearAssistantDisplay();
  if (!codexDrawer.hidden) void pollCodex(++codexPollGeneration);
});
element<HTMLFormElement>("claude-full-edit-form").addEventListener(
  "submit",
  async (event) => {
    event.preventDefault();
    const project = activeProject;
    if (
      !project ||
      !claudeSelected() ||
      (claudeThreadView?.status !== "ready" &&
        claudeThreadView?.status !== "failed")
    )
      return;
    const value = (id: string) => element<HTMLInputElement>(id).value.trim();
    const reply = await window.desktop.startClaudeFullEdit({
      schema_version: "1.0",
      project_id: project.id,
      brief: {
        goal: value("full-edit-goal"),
        audience: value("full-edit-audience"),
        style: value("full-edit-style"),
        level: element<HTMLSelectElement>("full-edit-level").value as
          "tidy" | "polished" | "bold",
      },
    });
    if (activeProject?.id !== project.id || !claudeSelected()) return;
    if (reply.ok) {
      element<HTMLDetailsElement>("claude-full-edit").open = false;
      renderClaudeThread(reply.value);
    } else {
      const issue = element("codex-thread-error");
      issue.textContent = reply.message;
      issue.hidden = false;
    }
  },
);
element<HTMLButtonElement>("undo-full-edit").addEventListener(
  "click",
  async () => {
    const project = activeProject;
    if (!project || !claudeSelected() || !claudeThreadView?.fullEdit?.undoable)
      return;
    const button = element<HTMLButtonElement>("undo-full-edit");
    button.disabled = true;
    const reply = await window.desktop.undoClaudeFullEdit({
      schema_version: "1.0",
      project_id: project.id,
    });
    if (activeProject?.id !== project.id || !claudeSelected()) return;
    if (reply.ok) renderClaudeThread(reply.value);
    else {
      button.disabled = false;
      const issue = element("codex-thread-error");
      issue.textContent = reply.message;
      issue.hidden = false;
    }
  },
);
function syncAssistantNotices(): void {
  element("api-turn-notice").hidden = selectedApiProvider() === null;
  element("codex-context-notice").hidden = assistantRoute() !== "codex";
  element("claude-context-notice").hidden = !claudeSelected();
  element("claude-api-notice").hidden = true;
  element("claude-full-edit").hidden = true;
  element("full-edit-result").hidden = true;
}
function setCodexDrawer(open: boolean): void {
  codexDrawer.hidden = !open;
  codexDrawerButton.setAttribute("aria-expanded", String(open));
  if (open) {
    inspector.hidden = true;
    detailsButton.setAttribute("aria-expanded", "false");
    const generation = ++codexPollGeneration;
    void pollCodex(generation);
  } else {
    codexPollGeneration++;
  }
  renderStagePanels();
  renderTranscriptEditor();
}
async function pollCodex(generation: number): Promise<void> {
  while (
    generation === codexPollGeneration &&
    !codexDrawer.hidden &&
    activeProject
  ) {
    const project = activeProject;
    const provider = selectedApiProvider();
    const route = assistantRoute();
    try {
      const reply =
        route === "claude"
          ? await window.desktop.getClaudeThread({
              schema_version: "1.0",
              project_id: project.id,
            })
          : provider
            ? await window.desktop.getApiThread({
                schema_version: "1.0",
                project_id: project.id,
                provider,
              })
            : await window.desktop.getCodexThread({
                schema_version: "1.0",
                project_id: project.id,
              });
      if (
        generation !== codexPollGeneration ||
        codexDrawer.hidden ||
        activeProject?.id !== project.id ||
        assistantRoute() !== route
      )
        return;
      if (reply.ok) {
        renderAssistantReply(route, reply.value);
      } else {
        codexThreadIssue = reply.message;
        const issue = element("codex-thread-error");
        issue.textContent = reply.message;
        issue.hidden = false;
      }
    } catch {
      if (generation === codexPollGeneration) {
        codexThreadIssue = "The conversation could not be refreshed.";
        const issue = element("codex-thread-error");
        issue.textContent = codexThreadIssue;
        issue.hidden = false;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
}
codexDrawerButton.addEventListener("click", () => {
  setCodexDrawer(Boolean(codexDrawer.hidden));
});
element("close-codex").addEventListener("click", () => setCodexDrawer(false));
element("open-codex-thread").addEventListener("click", async () => {
  if (!activeProject || codexThreadView?.status === "opening") return;
  const project = activeProject;
  const provider = selectedApiProvider();
  const route = assistantRoute();
  codexThreadIssue = null;
  element<HTMLButtonElement>("open-codex-thread").disabled = true;
  const reply =
    route === "claude"
      ? await window.desktop.openClaudeThread({
          schema_version: "1.0",
          project_id: project.id,
        })
      : provider
        ? await window.desktop.openApiThread({
            schema_version: "1.0",
            project_id: project.id,
            provider,
          })
        : await window.desktop.openCodexThread({
            schema_version: "1.0",
            project_id: project.id,
          });
  element<HTMLButtonElement>("open-codex-thread").disabled = false;
  if (activeProject?.id !== project.id || assistantRoute() !== route) return;
  if (reply.ok) {
    renderAssistantReply(route, reply.value);
  } else {
    codexThreadIssue = reply.message;
    if (route === "claude")
      renderClaudeThread({
        status: "closed",
        projectId: null,
        messages: [],
        activities: [],
        streaming: null,
        billing: null,
        message: null,
        fullEdit: null,
      });
    else if (provider)
      renderApiThread({
        status: "closed",
        projectId: null,
        provider: null,
        messages: [],
        message: null,
      });
    else
      renderCodexThread({
        status: "closed",
        projectId: null,
        messages: [],
        activities: [],
        message: null,
        retryable: false,
      });
  }
});
element<HTMLTextAreaElement>("codex-thread-input").addEventListener(
  "input",
  () => {
    if (claudeSelected()) {
      if (claudeThreadView) renderClaudeThread(claudeThreadView);
    } else if (selectedApiProvider()) {
      if (apiThreadView) renderApiThread(apiThreadView);
    } else if (codexThreadView) renderCodexThread(codexThreadView);
  },
);
element<HTMLFormElement>("codex-thread-form").addEventListener(
  "submit",
  async (event) => {
    event.preventDefault();
    if (!activeProject) return;
    const provider = selectedApiProvider();
    const route = assistantRoute();
    if (
      route === "claude"
        ? claudeThreadView?.status !== "ready" &&
          claudeThreadView?.status !== "failed"
        : provider
          ? apiThreadView?.status !== "ready" &&
            apiThreadView?.status !== "failed"
          : codexThreadView?.status !== "ready"
    )
      return;
    const input = element<HTMLTextAreaElement>("codex-thread-input");
    const text = input.value.trim();
    if (!text) return;
    const project = activeProject;
    input.value = "";
    const reply =
      route === "claude"
        ? await window.desktop.sendClaudeThread({
            schema_version: "1.0",
            project_id: project.id,
            text,
          })
        : provider
          ? await window.desktop.sendApiThread({
              schema_version: "1.0",
              project_id: project.id,
              provider,
              text,
            })
          : await window.desktop.sendCodexThread({
              schema_version: "1.0",
              project_id: project.id,
              text,
            });
    if (
      activeProject?.id === project.id &&
      assistantRoute() === route &&
      reply.ok
    ) {
      renderAssistantReply(route, reply.value);
    } else if (!reply.ok) {
      const issue = element("codex-thread-error");
      issue.textContent = reply.message;
      issue.hidden = false;
    }
  },
);
element<HTMLButtonElement>("retry-codex-thread").addEventListener(
  "click",
  async () => {
    const project = activeProject;
    const view = codexThreadView;
    if (
      !project ||
      assistantRoute() !== "codex" ||
      view?.projectId !== project.id ||
      view.status !== "ready" ||
      !view.retryable
    )
      return;
    const text = [...view.messages]
      .reverse()
      .find((item) => item.role === "user")?.text;
    if (!text?.trim()) return;
    const button = element<HTMLButtonElement>("retry-codex-thread");
    button.disabled = true;
    try {
      const reply = await window.desktop.sendCodexThread({
        schema_version: "1.0",
        project_id: project.id,
        text,
      });
      if (activeProject?.id !== project.id || assistantRoute() !== "codex")
        return;
      if (reply.ok) renderCodexThread(reply.value);
      else {
        codexThreadIssue = reply.message;
        const issue = element("codex-thread-error");
        issue.textContent = reply.message;
        issue.hidden = false;
        void pollCodex(++codexPollGeneration);
      }
    } catch {
      codexThreadIssue =
        "The request could not be retried. Check the conversation and try again.";
      const issue = element("codex-thread-error");
      issue.textContent = codexThreadIssue;
      issue.hidden = false;
      void pollCodex(++codexPollGeneration);
    }
  },
);
element("interrupt-codex-thread").addEventListener("click", async () => {
  if (!activeProject) return;
  const project = activeProject;
  const provider = selectedApiProvider();
  const route = assistantRoute();
  if (
    route === "claude"
      ? claudeThreadView?.status !== "running"
      : provider
        ? apiThreadView?.status !== "running"
        : codexThreadView?.status !== "running"
  )
    return;
  const reply =
    route === "claude"
      ? await window.desktop.interruptClaudeThread({
          schema_version: "1.0",
          project_id: project.id,
        })
      : provider
        ? await window.desktop.interruptApiThread({
            schema_version: "1.0",
            project_id: project.id,
            provider,
          })
        : await window.desktop.interruptCodexThread({
            schema_version: "1.0",
            project_id: project.id,
          });
  if (
    activeProject?.id === project.id &&
    assistantRoute() === route &&
    reply.ok
  ) {
    renderAssistantReply(route, reply.value);
  }
});
detailsButton.addEventListener("click", () => {
  setInspector(inspector.hidden === true);
  if (!inspector.hidden) element("close-inspector").focus();
});
element("close-inspector").addEventListener("click", () => {
  setInspector(false);
  detailsButton.focus();
});
function showToast(message: string): void {
  const toast = element("toast");
  if (toastTimer) clearTimeout(toastTimer);
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 3500);
}
async function openSettings(): Promise<void> {
  if (settingsDialog.open || settingsButton.disabled) return;
  const load = ++settingsLoad;
  dialogOrigin =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : undefined;
  settingsButton.disabled = true;
  restoreInspector = !inspector.hidden;
  setInspector(false);
  const message = element("settings-error");
  message.hidden = true;
  element<HTMLButtonElement>("save-settings").disabled = true;
  resetSettingsSection();
  settingsDialog.showModal();
  scaleSelect.disabled = true;
  themeSettings.enable(false);
  element("close-settings").focus();
  try {
    const reply = await window.desktop.getPreferences();
    if (!settingsDialog.open || load !== settingsLoad) return;
    if (!reply.ok) throw new Error("load");
    scaleSelect.value = String(reply.value.interfaceScale);
    assetPolicySelect.value = reply.value.assetPolicy ?? "any";
    themeSettings.load(reply.value.theme);
    themeSettings.enable(true);
    scaleSelect.disabled = false;
    element<HTMLButtonElement>("save-settings").disabled = false;
    if (!element("appearance-settings").hidden) scaleSelect.focus();
  } catch {
    if (settingsDialog.open && load === settingsLoad) {
      message.textContent =
        "Settings could not be loaded. Close and retry; your saved settings are kept.";
      message.hidden = false;
    }
  } finally {
    if (load === settingsLoad) settingsButton.disabled = false;
  }
}
settingsButton.addEventListener("click", () => {
  void openSettings();
});
function closeSettings(): void {
  if (!savingPreferences) settingsDialog.close();
}
element("close-settings").addEventListener("click", closeSettings);
element("cancel-settings").addEventListener("click", closeSettings);
settingsDialog.addEventListener("cancel", (event) => {
  if (savingPreferences) event.preventDefault();
});
settingsDialog.addEventListener("close", () => {
  themeSettings.revert();
  settingsLoad++;
  settingsButton.disabled = false;
  if (restoreInspector && selected) setInspector(true);
  if (dialogOrigin?.isConnected && !dialogOrigin.closest("[hidden]"))
    dialogOrigin.focus();
  else settingsButton.focus();
});
element("settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (
    savingPreferences ||
    scaleSelect.disabled ||
    !element("codex-settings").hidden ||
    !element("api-provider-settings").hidden
  )
    return;
  void savePreferences();
});
async function savePreferences(): Promise<void> {
  savingPreferences = true;
  const message = element("settings-error");
  message.hidden = true;
  const controls = Array.from(
    settingsDialog.querySelectorAll<HTMLButtonElement | HTMLSelectElement>(
      "button, select",
    ),
  );
  controls.forEach((control) => {
    control.disabled = true;
  });
  try {
    // This form saves the interface size, the material choice and the theme.
    const theme = themeSettings.current();
    if (theme.problem) {
      message.textContent = theme.problem;
      message.hidden = false;
      return;
    }
    // The shortcuts are saved from their own section; keep them.
    const stored = await window.desktop.getPreferences();
    const value = {
      interfaceScale: Number(scaleSelect.value),
      assetPolicy: assetPolicySelect.value,
      theme: theme.choice,
      ...(stored.ok && stored.value.shortcuts
        ? { shortcuts: stored.value.shortcuts }
        : {}),
      // Kept, not reset, by saving the other settings.
      ...(stored.ok && stored.value.recordingFormat
        ? { recordingFormat: stored.value.recordingFormat }
        : {}),
      ...(stored.ok && stored.value.speechWords !== undefined
        ? { speechWords: stored.value.speechWords }
        : {}),
    };
    assertPreferences(value);
    const reply = await window.desktop.setPreferences(value);
    if (!reply.ok) throw new Error("save");
    themeSettings.saved(theme.choice);
    savingPreferences = false;
    settingsDialog.close();
    showToast("Settings saved");
  } catch {
    message.textContent =
      "Settings could not be saved. Nothing changed. Try again.";
    message.hidden = false;
  } finally {
    savingPreferences = false;
    controls.forEach((control) => {
      control.disabled = false;
    });
  }
}
/** Edit-step shortcuts act through their buttons, so the same guards apply. */
function editShortcut(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null;
  if (
    activeProject?.stage !== "edit" ||
    settingsDialog.open ||
    (target &&
      (target.isContentEditable ||
        ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) &&
      target !== seek)
  )
    return false;
  const accelerator = acceleratorFromEvent(event);
  if (!accelerator) return false;
  const map = shortcutsSettings.map();
  const actions = [
    "edit.undo",
    "edit.redo",
    "edit.split",
    "edit.markIn",
    "edit.markOut",
    "edit.zoom",
  ] as const;
  // Ctrl+Y has always redone as well as the chosen Redo shortcut.
  const id =
    actions.find((candidate) => map[candidate] === accelerator) ??
    (accelerator === "CommandOrControl+Y" && map["edit.redo"] !== null
      ? "edit.redo"
      : undefined);
  if (!id) return false;
  // Outside the complete editor only Split, Undo and Redo act.
  if (
    !fullEditor &&
    id !== "edit.split" &&
    id !== "edit.undo" &&
    id !== "edit.redo"
  )
    return false;
  const button = {
    "edit.undo": undoEdit,
    "edit.redo": redoEdit,
    "edit.split": splitClip,
    "edit.markIn": markInButton,
    "edit.markOut": markOutButton,
    "edit.zoom": zoomAdd,
  }[id];
  event.preventDefault();
  if (!button.disabled && activeProject.clips) button.click();
  return true;
}
document.addEventListener("keydown", (event) => {
  const target = event.target as HTMLElement | null;
  if (
    acceleratorFromEvent(event) === shortcutsSettings.map()["play.toggle"] &&
    !playButton.hidden &&
    !settingsDialog.open &&
    (target === document.body || target === canvas || target === seek)
  ) {
    event.preventDefault();
    playback.toggle();
    return;
  }
  if (event.key === "Escape" && zoomPicking) {
    event.preventDefault();
    setZoomPicking(undefined);
    renderEditTools();
    zoomAdd.focus();
    return;
  }
  if (editShortcut(event)) return;
  const frameStep = (() => {
    const accelerator = acceleratorFromEvent(event);
    const map = shortcutsSettings.map();
    return accelerator === null
      ? undefined
      : accelerator === map["frame.previous"]
        ? previous
        : accelerator === map["frame.next"]
          ? next
          : undefined;
  })();
  if (
    frameStep &&
    !settingsDialog.open &&
    (target === document.body || target === canvas)
  ) {
    const button = frameStep;
    event.preventDefault();
    if (!button.disabled && !button.hidden) button.click();
    return;
  }
  if (
    acceleratorFromEvent(event) === shortcutsSettings.map()["settings.open"]
  ) {
    event.preventDefault();
    void openSettings();
  } else if (
    event.key === "Escape" &&
    !settingsDialog.open &&
    !inspector.hidden
  ) {
    event.preventDefault();
    setInspector(false);
    detailsButton.focus();
  }
});
void window.desktop
  .getPreferences()
  .then((reply) => {
    if (!reply.ok)
      showError(
        "Saved interface settings could not be loaded. Open Settings to retry.",
      );
    else {
      shortcutsSettings.load(reply.value.shortcuts);
      const theme = reply.value.theme ?? defaultThemeChoice;
      applyTheme(theme);
      rememberTheme(theme);
      themeSettings.saved(theme);
    }
  })
  .catch(() =>
    showError(
      "Saved interface settings could not be loaded. Open Settings to retry.",
    ),
  );
