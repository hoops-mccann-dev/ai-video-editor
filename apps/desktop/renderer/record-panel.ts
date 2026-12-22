import type { MediaSummary } from "../../../packages/domain/src/library.ts";
import type {
  RecordingDevices,
  RecordingView,
  RecordingRegion,
  RecordingStartRequest,
  InterruptedTake,
} from "../../../packages/domain/src/recording-view.ts";
import type {
  RecordingCheckView,
  RecordingLevel,
} from "../../../packages/domain/src/recording-check.ts";
import {
  isPlannedMinutes,
  recordingFrameRates,
} from "../../../packages/domain/src/recording-view.ts";
import { recordingTestSeconds } from "../../../packages/domain/src/recording-test.ts";
import {
  effectiveRecordingFormat,
  type RecordingFormatPreference,
} from "../../../packages/domain/src/preferences.ts";
import { iconElement } from "./icons.ts";
import { showAccelerator } from "./shortcuts-settings.ts";
import {
  initialQuality,
  meterFloorDb,
  meterFraction,
  meterLevel,
  meterPeakHoldMs,
  meterReadout,
  roomLine,
  sizeLines,
  worstProblem,
  type QualityChoice,
} from "./record-format.ts";

function element<T extends HTMLElement>(id: string): T {
  const value = document.getElementById(id);
  if (!value) throw new Error("Missing control");
  return value as T;
}

function clock(us: number): string {
  const total = Math.floor(us / 1_000_000);
  const hours = Math.floor(total / 3600),
    minutes = Math.floor((total % 3600) / 60),
    seconds = String(total % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

/**
 * New recording dialog: choose a screen and microphone, count down, then
 * record, pause and stop. Stopping hands the imported take to `finished`.
 */
/** Where the last chosen microphone's name is kept between runs. */
const microphoneKey = "urushi.record.microphone";

function rememberedMicrophone(): string | null {
  try {
    return localStorage.getItem(microphoneKey);
  } catch {
    return null;
  }
}

export function setupRecordPanel(options: {
  finished: (media: MediaSummary) => Promise<void>;
  /** The key bound to "Drop a marker while recording" (null when off). */
  markShortcut: () => string | null;
  /** The accelerator chosen for a shortcut id, or null when it has none. */
  shortcut: (id: string) => string | null;
}): void {
  const dialog = element<HTMLDialogElement>("record-dialog");
  const openButton = element<HTMLButtonElement>("record-new");
  const setup = element("record-setup");
  const live = element("record-live");
  const displays = element("record-displays");
  const microphone = element<HTMLSelectElement>("record-microphone");
  const desktopAudio = element<HTMLInputElement>("record-desktop-audio");
  const desktopAudioNote = element("record-desktop-audio-note");
  const camera = element<HTMLSelectElement>("record-camera");
  const cameraNote = element("record-camera-note");
  const cameraImage = element<HTMLCanvasElement>("record-camera-image");
  const cameraLive = element("record-camera-live");
  const cameraStatus = element("record-camera-status");
  /** The camera picture is asked for about 25 times a second while shown. */
  let previewTimer: number | undefined;
  let previewAsking = false;
  /** The picture is drawn, not linked: the page loads no images from data. */
  async function drawPicture(
    picture: string,
    target: HTMLCanvasElement = cameraImage,
  ): Promise<boolean> {
    try {
      const binary = atob(picture);
      const bytes = new Uint8Array(binary.length);
      for (let at = 0; at < binary.length; at++)
        bytes[at] = binary.charCodeAt(at);
      const bitmap = await createImageBitmap(
        new Blob([bytes], { type: "image/jpeg" }),
      );
      if (target.width !== bitmap.width) target.width = bitmap.width;
      if (target.height !== bitmap.height) target.height = bitmap.height;
      target.getContext("2d")?.drawImage(bitmap, 0, 0);
      bitmap.close();
      target.dataset.frames = String(Number(target.dataset.frames ?? 0) + 1);
      return true;
    } catch {
      return false;
    }
  }
  function showPreview(text: string | null, live: boolean): void {
    cameraImage.hidden = !live;
    cameraLive.hidden = !live;
    cameraStatus.hidden = !text;
    cameraStatus.textContent = text ?? "";
  }
  async function askPreview(): Promise<void> {
    // The test take uses the camera and fills its frame.
    if (previewAsking || testing || testShown) return;
    const wanted = dialog.open && !setup.hidden ? camera.value : "";
    if (!wanted) {
      stopPreview();
      return;
    }
    previewAsking = true;
    const reply = await window.desktop
      .getCameraPreview({ schema_version: "1.0", camera_id: wanted })
      .catch(() => null);
    previewAsking = false;
    if (camera.value !== wanted || !dialog.open || setup.hidden) return;
    if (!reply?.ok) {
      showPreview("The camera picture could not be shown.", false);
    } else if (reply.value.status === "failed") {
      showPreview(reply.value.message, false);
      window.clearInterval(previewTimer);
      previewTimer = undefined;
      return;
    } else if (
      reply.value.jpeg_base64 &&
      (await drawPicture(reply.value.jpeg_base64))
    ) {
      showPreview(null, true);
    } else {
      showPreview("Opening the camera…", false);
    }
    previewTimer ??= window.setInterval(() => void askPreview(), 40);
  }
  function stopPreview(): void {
    window.clearInterval(previewTimer);
    previewTimer = undefined;
    showPreview(
      camera.disabled
        ? "No camera found. Connect one to record yourself too."
        : "Choose a camera to see yourself here.",
      false,
    );
    delete cameraImage.dataset.frames;
    void window.desktop
      .getCameraPreview({ schema_version: "1.0", camera_id: null })
      .catch(() => null);
  }
  camera.addEventListener("change", () => {
    cameraNote.hidden = !camera.value || !testVideo.hidden;
    window.clearInterval(previewTimer);
    previewTimer = undefined;
    if (camera.value) void askPreview();
    else stopPreview();
  });
  const start = element<HTMLButtonElement>("record-start");
  const testButton = element<HTMLButtonElement>("record-test");
  const testVideo = element<HTMLVideoElement>("record-test-video");
  const testResult = element("record-test-result");
  const testText = element("record-test-text");
  const testHide = element<HTMLButtonElement>("record-test-hide");
  const form = dialog.querySelector<HTMLElement>(".record-form");
  if (!form) throw new Error("Missing control");
  const recordForm: HTMLElement = form;
  const cancel = element<HTMLButtonElement>("record-cancel");
  const close = element<HTMLButtonElement>("record-close");
  const countdown = element("record-countdown");
  const status = element("record-status");
  const elapsed = element("record-elapsed");
  const health = element("record-health");
  const pause = element<HTMLButtonElement>("record-pause");
  const stop = element<HTMLButtonElement>("record-stop");
  const mark = element<HTMLButtonElement>("record-mark");
  /** The person's own camera in the recording bar while a take runs. */
  const liveCamera = element<HTMLCanvasElement>("record-live-camera");
  let liveCameraTimer: number | undefined;
  let liveCameraAsking = false;
  function startLiveCamera(): void {
    const wanted = camera.value;
    if (!wanted || liveCameraTimer !== undefined) return;
    liveCameraTimer = window.setInterval(async () => {
      if (liveCameraAsking) return;
      liveCameraAsking = true;
      const reply = await window.desktop
        .getCameraPreview({ schema_version: "1.0", camera_id: wanted })
        .catch(() => null);
      liveCameraAsking = false;
      if (liveCameraTimer === undefined) return;
      if (reply?.ok && reply.value.jpeg_base64)
        liveCamera.hidden = !(await drawPicture(
          reply.value.jpeg_base64,
          liveCamera,
        ));
    }, 125);
  }
  function stopLiveCamera(): void {
    window.clearInterval(liveCameraTimer);
    liveCameraTimer = undefined;
    liveCamera.hidden = true;
    delete liveCamera.dataset.frames;
  }
  const markHint = element("record-mark-hint");
  let markedTimer: number | undefined;
  const error = element("record-error");
  const areaWhole = element<HTMLButtonElement>("record-area-whole");
  const areaPart = element<HTMLButtonElement>("record-area-part");
  const areaSize = element("record-area-size");
  const areaLabel = element("record-area-label");
  const areaChoice = element("record-area");
  const windowSelect = element<HTMLSelectElement>("record-window");
  const windowNote = element("record-window-note");
  const qualityLean = element<HTMLButtonElement>("record-quality-lean");
  const qualityWaiting = element<HTMLButtonElement>("record-quality-waiting");
  const qualityHigh = element<HTMLButtonElement>("record-quality-high");
  const qualityLossless = element<HTMLButtonElement>("record-quality-lossless");
  const qualityNote = element("record-quality-note");
  const sizeLean = element("record-size-lean");
  const sizeWaiting = element("record-size-waiting");
  const sizeHigh = element("record-size-high");
  const sizeLossless = element("record-size-lossless");
  const planned = element<HTMLSelectElement>("record-planned");
  const fpsRow = element("record-fps");
  const fpsButtons = recordingFrameRates.map((rate) => ({
    rate,
    button: element<HTMLButtonElement>(`record-fps-${rate}`),
  }));
  const levelNote = element("record-level-note");
  const notice = element("record-notice");
  const noticeText = element("record-notice-text");
  const room = element("record-room");
  const folderButton = element<HTMLButtonElement>("record-folder");
  const folderDefault = element<HTMLButtonElement>("record-folder-default");
  let selectedDisplay: string | null = null;
  /** Record the window chosen in `windowSelect` instead of a screen. */
  let useWindow = false;
  /** Part of the selected display to record; null records all of it. */
  let region: RecordingRegion | null = null;
  let picking = false;
  let poll: number | undefined;
  /** A take main finished and saved itself (a full drive), until opened. */
  let savedByMain: MediaSummary | null = null;
  let busy = false;
  let active = false;
  let counting = false;
  /** A test take is recording or being measured (the camera is in use). */
  let testing = false;
  /** The test take's player or result fills the camera's frame. */
  let testShown = false;
  /** A test that was closed over is ignored when its answer arrives. */
  let testToken = 0;
  /** The device list has arrived and the form can be checked. */
  let ready = false;
  /** Recording is impossible on this computer (the devices said so). */
  let unavailable = false;
  /** The last check said Record must not be offered. */
  let checkBlocked = false;
  let checkTimer: number | undefined;
  let checkSequence = 0;
  /** The quality and frame rate in the form. */
  let choice: QualityChoice | null = null;
  // The labelled synthetic capture of the native tests has no encoder and
  // records lossless test takes; a real computer never does.
  let syntheticLossless = false;
  /** The stored preference, so a choice the computer forces is not saved. */
  let stored: RecordingFormatPreference = effectiveRecordingFormat({
    interfaceScale: 1,
  });
  /** A choice that could not be saved; it is used until the app closes. */
  let sessionFormat: RecordingFormatPreference | null = null;

  openButton.hidden = false;

  function updateStart(): void {
    start.disabled =
      picking ||
      busy ||
      unavailable ||
      checkBlocked ||
      !selectedDisplay ||
      ((choice?.losslessOnly ?? false) && !syntheticLossless) ||
      (useWindow && !windowSelect.value);
    // A test is refused for the same reasons as a take.
    testButton.disabled = start.disabled;
  }

  /** What the form asks for; the same request is checked and started. */
  function startRequest(): RecordingStartRequest | null {
    if (!selectedDisplay || !choice) return null;
    return {
      schema_version: "1.0",
      display_id: selectedDisplay,
      microphone_id: microphone.value || null,
      ...(camera.value && choice.quality !== "waiting"
        ? { camera_id: camera.value }
        : {}),
      ...(desktopAudio.checked && !desktopAudio.disabled
        ? { desktop_audio: true }
        : {}),
      ...(useWindow
        ? { window_id: windowSelect.value }
        : region
          ? { region }
          : {}),
      quality: choice.quality,
      ...(choice.quality !== "lossless" ? { codec: choice.codec } : {}),
      frame_rate: choice.frameRate,
      planned_minutes: choice.plannedMinutes,
    };
  }

  // --- The check: room on the drive and the one problem worth naming. ------

  function renderCheck(view: RecordingCheckView | null, message?: string) {
    const problem = view
      ? worstProblem(view.problems)
      : message
        ? { severity: "warn" as const, message }
        : null;
    notice.hidden = !problem;
    notice.dataset.severity = problem?.severity ?? "";
    noticeText.textContent = problem?.message ?? "";
    if (problem) start.setAttribute("aria-describedby", "record-notice-text");
    else start.removeAttribute("aria-describedby");
    // A failed check keeps the sizes already shown.
    if (view) {
      const sizes = sizeLines(view);
      sizeLean.textContent = sizes.lean ? `Smaller files: ${sizes.lean}` : "";
      sizeWaiting.textContent = sizes.waiting
        ? `Screen only, 5 fps: ${sizes.waiting}`
        : "";
      sizeHigh.textContent = sizes.high_quality
        ? `High quality: ${sizes.high_quality}`
        : "";
      sizeLossless.textContent = sizes.lossless
        ? `Lossless: ${sizes.lossless}`
        : "";
    }
    room.textContent = view ? roomLine(view) : "";
    room.title = view?.folder.path ?? "";
    folderDefault.hidden = !view || view.folder.is_default;
    checkBlocked = view?.status === "block";
    updateStart();
  }

  async function runCheck(): Promise<void> {
    const request = startRequest();
    if (!request || !ready || !dialog.open || setup.hidden) return;
    const sequence = ++checkSequence;
    const reply = await window.desktop
      .checkRecording(request)
      .catch(() => null);
    // A newer choice was made, or the dialog moved on, while this one ran.
    if (sequence !== checkSequence || !dialog.open || setup.hidden) return;
    if (reply?.ok) renderCheck(reply.value);
    else
      renderCheck(
        null,
        reply && !reply.ok
          ? reply.message
          : "The recording could not be checked. You can still record.",
      );
  }

  /** Checks again shortly after the last change, not on every keystroke. */
  function scheduleCheck(): void {
    window.clearTimeout(checkTimer);
    checkTimer = window.setTimeout(() => void runCheck(), 200);
  }

  function cancelCheck(): void {
    window.clearTimeout(checkTimer);
    checkTimer = undefined;
    checkSequence++;
  }

  folderButton.addEventListener("click", async () => {
    if (busy) return;
    folderButton.disabled = true;
    folderDefault.disabled = true;
    const reply = await window.desktop
      .chooseRecordingsFolder()
      .catch(() => null);
    folderButton.disabled = false;
    folderDefault.disabled = false;
    if (!reply?.ok)
      showError(
        reply && !reply.ok ? reply.message : "The folder could not be changed.",
      );
    else if (reply.value.changed) {
      showError(null);
      void runCheck();
    }
  });
  folderDefault.addEventListener("click", async () => {
    if (busy) return;
    folderDefault.disabled = true;
    const reply = await window.desktop
      .resetRecordingsFolder()
      .catch(() => null);
    folderDefault.disabled = false;
    if (!reply?.ok)
      showError(
        reply && !reply.ok ? reply.message : "The folder could not be changed.",
      );
    else {
      showError(null);
      await runCheck();
      folderButton.focus();
    }
  });

  // --- Quality and frame rate. -----------------------------------------------

  function renderQuality(): void {
    if (!choice) return;
    updateStart();
    const lean = choice.quality === "lean";
    const waiting = choice.quality === "waiting";
    const high = choice.quality === "high_quality";
    const lossless = choice.quality === "lossless";
    qualityLean.hidden = choice.losslessOnly;
    qualityWaiting.hidden = choice.losslessOnly;
    qualityHigh.hidden = choice.losslessOnly;
    // Lossless is never offered on a real computer (owner, 18 Dec). With no
    // encoder at all the note says it cannot record and Start stays off;
    // only the labelled synthetic test capture records lossless.
    qualityLossless.hidden = !(choice.losslessOnly && syntheticLossless);
    sizeLossless.hidden = qualityLossless.hidden;
    qualityNote.hidden = !choice.losslessOnly || syntheticLossless;
    // One line: the size of the choice that is on.
    sizeLean.hidden = choice.losslessOnly || !lean;
    sizeWaiting.hidden = choice.losslessOnly || !waiting;
    sizeHigh.hidden = choice.losslessOnly || !high;
    planned.value = String(choice.plannedMinutes);
    qualityLean.setAttribute("aria-checked", String(lean));
    qualityWaiting.setAttribute("aria-checked", String(waiting));
    qualityHigh.setAttribute("aria-checked", String(high));
    qualityLossless.setAttribute("aria-checked", String(lossless));
    qualityLean.tabIndex = lean ? 0 : -1;
    qualityWaiting.tabIndex = waiting ? 0 : -1;
    qualityHigh.tabIndex = high ? 0 : -1;
    qualityLossless.tabIndex = lossless ? 0 : -1;
    // Waiting is always 5 fps and the screen only: no frame rate to choose.
    fpsRow.hidden = waiting;
    for (const { rate, button } of fpsButtons) {
      const on = choice.frameRate === rate;
      button.setAttribute("aria-checked", String(on));
      button.tabIndex = on ? 0 : -1;
    }
  }

  /**
   * A changed quality or frame rate becomes the preference for the next
   * recording. What the computer forced (lossless without an encoder, H.264
   * for a missing HEVC) is not written over what was stored.
   */
  async function rememberChoice(): Promise<void> {
    if (!choice) return;
    const format: RecordingFormatPreference = {
      quality: choice.losslessOnly ? stored.quality : choice.quality,
      codec: stored.codec,
      frameRate: choice.frameRate,
      plannedMinutes: choice.plannedMinutes,
    };
    try {
      const current = await window.desktop.getPreferences();
      if (!current.ok) throw new Error("load");
      const saved = await window.desktop.setPreferences({
        ...current.value,
        recordingFormat: format,
      });
      if (!saved.ok) throw new Error("save");
      stored = format;
      sessionFormat = null;
    } catch {
      sessionFormat = format;
      showError(
        "This choice could not be saved, so it is kept only until the app closes.",
      );
    }
  }

  function pickQuality(update: Partial<QualityChoice>): void {
    if (!choice || busy) return;
    const next = { ...choice, ...update };
    if (
      next.quality === choice.quality &&
      next.frameRate === choice.frameRate &&
      next.plannedMinutes === choice.plannedMinutes
    )
      return;
    choice = next;
    renderQuality();
    staleTest();
    scheduleCheck();
    void rememberChoice();
  }

  /** Arrow keys move and choose within a two-way choice, like radio buttons. */
  function segmented(
    buttons: HTMLButtonElement[],
    pick: (button: HTMLButtonElement) => void,
  ): void {
    for (const button of buttons) {
      button.addEventListener("click", () => pick(button));
      button.addEventListener("keydown", (event) => {
        const step =
          event.key === "ArrowRight" || event.key === "ArrowDown"
            ? 1
            : event.key === "ArrowLeft" || event.key === "ArrowUp"
              ? -1
              : 0;
        if (!step) return;
        event.preventDefault();
        const shown = buttons.filter((item) => !item.hidden && !item.disabled);
        const at = shown.indexOf(button);
        const next = shown[(at + step + shown.length) % shown.length];
        if (!next || next === button) return;
        pick(next);
        next.focus();
      });
    }
  }
  segmented(
    [qualityLean, qualityHigh, qualityWaiting, qualityLossless],
    (button) =>
      pickQuality({
        quality:
          button === qualityLean
            ? "lean"
            : button === qualityWaiting
              ? "waiting"
              : button === qualityHigh
                ? "high_quality"
                : "lossless",
      }),
  );
  segmented(
    fpsButtons.map((item) => item.button),
    (button) =>
      pickQuality({
        frameRate:
          fpsButtons.find((item) => item.button === button)?.rate ?? 30,
      }),
  );
  planned.addEventListener("change", () => {
    const minutes = Number(planned.value);
    if (isPlannedMinutes(minutes)) pickQuality({ plannedMinutes: minutes });
  });

  // --- Level meters. ---------------------------------------------------------

  interface Meter {
    root: HTMLElement;
    cover: HTMLElement;
    peak: HTMLElement;
    value: HTMLElement;
    /** The newest peak reading, dBFS; null when there is none. */
    reading: number | null;
    /** What the bar shows now, falling back smoothly. */
    shown: number;
    /** The peak mark, held for a moment and then falling. */
    held: number;
    heldAt: number;
    clipUntil: number;
  }
  function meter(id: string): Meter {
    const root = element(id);
    const part = (selector: string) => {
      const found = root.querySelector<HTMLElement>(selector);
      if (!found) throw new Error("Missing control");
      return found;
    };
    return {
      root,
      cover: part(".level-cover"),
      peak: part(".level-peak"),
      value: part(".level-value"),
      reading: null,
      shown: meterFloorDb,
      held: meterFloorDb,
      heldAt: 0,
      clipUntil: 0,
    };
  }
  const microphoneMeter = meter("record-microphone-meter");
  const desktopMeter = meter("record-desktop-audio-meter");
  const meters = [microphoneMeter, desktopMeter];
  let levelTimer: number | undefined;
  let levelFrame: number | undefined;
  let levelAsking = false;
  let levelsOn = false;
  let lastFrame = 0;

  /** Moves the bars; only transforms change, so nothing around them moves. */
  function drawMeter(item: Meter, now: number, elapsed: number): void {
    item.shown = meterLevel(item.shown, item.reading, elapsed);
    if (item.shown >= item.held) {
      item.held = item.shown;
      item.heldAt = now;
    } else if (now - item.heldAt > meterPeakHoldMs)
      item.held = meterLevel(item.held, item.shown, elapsed);
    const filled = meterFraction(item.shown) * 100;
    const peak = meterFraction(item.held) * 100;
    item.cover.style.transform = `translateX(${filled.toFixed(2)}%)`;
    item.peak.style.transform = `translateX(${(peak - 100).toFixed(2)}%)`;
  }
  function drawMeters(now: number): void {
    const elapsed = lastFrame ? Math.min(250, now - lastFrame) : 0;
    lastFrame = now;
    for (const item of meters) drawMeter(item, now, elapsed);
    levelFrame = levelsOn
      ? window.requestAnimationFrame(drawMeters)
      : undefined;
  }

  function setLevel(item: Meter, level: RecordingLevel | null, on: boolean) {
    item.root.dataset.state = on ? (level?.status ?? "starting") : "off";
    item.reading =
      on && level?.status === "live" && level.peak_db !== null
        ? level.peak_db
        : null;
    const now = performance.now();
    if (on && level?.clipping) item.clipUntil = now + 1500;
    item.root.dataset.clipping = String(on && now < item.clipUntil);
    const readout = meterReadout(item.reading);
    item.value.textContent = readout;
    item.root.setAttribute(
      "aria-valuenow",
      String(
        Math.round(
          Math.max(meterFloorDb, Math.min(0, item.reading ?? meterFloorDb)),
        ),
      ),
    );
    item.root.setAttribute(
      "aria-valuetext",
      !on
        ? "Off"
        : item.reading === null
          ? level?.status === "failed"
            ? "Not available"
            : "Silent"
          : `${readout}${item.root.dataset.clipping === "true" ? ", too loud" : ""}`,
    );
  }

  function levelsWanted(): boolean {
    return ready && !unavailable && dialog.open && !setup.hidden && !busy;
  }

  function levelRequest() {
    return {
      schema_version: "1.0" as const,
      microphone_id: microphone.value || null,
      desktop_audio: desktopAudio.checked && !desktopAudio.disabled,
    };
  }

  async function askLevels(): Promise<void> {
    if (levelAsking) return;
    const request = levelRequest();
    if (!levelsWanted() || (!request.microphone_id && !request.desktop_audio)) {
      stopLevels();
      return;
    }
    levelAsking = true;
    const reply = await window.desktop
      .getRecordingLevels(request)
      .catch(() => null);
    levelAsking = false;
    if (!levelsOn) return;
    const current = levelRequest();
    // The choice changed while asking: the next ask reads the new source.
    if (
      current.microphone_id !== request.microphone_id ||
      current.desktop_audio !== request.desktop_audio
    )
      return;
    if (!reply?.ok) {
      setLevel(microphoneMeter, null, false);
      setLevel(desktopMeter, null, false);
      levelNote.textContent = "The sound level could not be shown.";
      levelNote.hidden = false;
      return;
    }
    setLevel(microphoneMeter, reply.value.microphone, !!request.microphone_id);
    setLevel(desktopMeter, reply.value.desktop_audio, request.desktop_audio);
    levelNote.textContent = reply.value.message ?? "";
    levelNote.hidden = !reply.value.message;
  }

  /** Asks a few times a second while the setup is shown and not recording. */
  function startLevels(): void {
    if (!levelsWanted()) return;
    const request = levelRequest();
    setLevel(microphoneMeter, null, !!request.microphone_id);
    setLevel(desktopMeter, null, request.desktop_audio);
    if (!request.microphone_id && !request.desktop_audio) {
      stopLevels();
      return;
    }
    levelsOn = true;
    levelTimer ??= window.setInterval(() => void askLevels(), 200);
    if (levelFrame === undefined) {
      lastFrame = 0;
      levelFrame = window.requestAnimationFrame(drawMeters);
    }
    void askLevels();
  }

  /** Stops asking; main lets the meters go (it would after 4 s anyway). */
  function stopLevels(): void {
    const wasOn = levelsOn || levelTimer !== undefined;
    levelsOn = false;
    window.clearInterval(levelTimer);
    levelTimer = undefined;
    if (levelFrame !== undefined) window.cancelAnimationFrame(levelFrame);
    levelFrame = undefined;
    for (const item of meters) {
      setLevel(item, null, false);
      item.shown = item.held = meterFloorDb;
      drawMeter(item, 0, 0);
    }
    levelNote.hidden = true;
    if (wasOn)
      void window.desktop
        .getRecordingLevels({
          schema_version: "1.0",
          microphone_id: null,
          desktop_audio: false,
        })
        .catch(() => null);
  }

  /** Called whenever a choice in the form changes. */
  function formChanged(): void {
    staleTest();
    scheduleCheck();
  }
  microphone.addEventListener("change", () => {
    try {
      localStorage.setItem(
        microphoneKey,
        microphone.selectedOptions[0]?.textContent ?? "",
      );
    } catch {
      // Not remembered; the default is chosen next time.
    }
    formChanged();
    startLevels();
  });
  desktopAudio.addEventListener("change", () => {
    formChanged();
    startLevels();
  });
  camera.addEventListener("change", formChanged);
  windowSelect.addEventListener("change", () => {
    updateStart();
    formChanged();
  });

  // --- The test take: five seconds with the form's settings. ---------------

  /** What fills the camera's frame while a test runs or is shown. */
  function showTestFrame(text: string | null, video: boolean): void {
    cameraImage.hidden = true;
    cameraLive.hidden = true;
    testVideo.hidden = !video;
    cameraNote.hidden = !camera.value || video;
    cameraStatus.hidden = !text || video;
    cameraStatus.textContent = text ?? "";
  }

  /**
   * Back to the camera's own picture: the player and the result go away.
   * Main deletes the take's files (`clearRecordingTest`) when asked to.
   */
  function endTestUi(restoreCamera: boolean): void {
    testShown = false;
    testVideo.pause();
    testVideo.removeAttribute("src");
    testVideo.load();
    testVideo.hidden = true;
    cameraNote.hidden = !camera.value;
    testResult.hidden = true;
    testText.textContent = "";
    recordForm.inert = false;
    if (restoreCamera && dialog.open && !setup.hidden) {
      if (camera.value) void askPreview();
      else stopPreview();
    }
  }

  function clearTestFiles(): void {
    void window.desktop.clearRecordingTest().catch(() => null);
  }

  /** A changed setting makes the shown test out of date: it goes away. */
  function staleTest(): void {
    if (!testShown || testing) return;
    clearTestFiles();
    endTestUi(true);
  }

  /** The form's meters and check come back after a test. */
  function resumeSetup(): void {
    if (!dialog.open || setup.hidden) return;
    updateStart();
    scheduleCheck();
    startLevels();
  }

  async function runTest(): Promise<void> {
    const request = startRequest();
    if (!request || busy || testButton.disabled) return;
    const token = ++testToken;
    busy = true;
    testing = true;
    showError(null);
    // The test opens the microphone and camera itself.
    cancelCheck();
    stopLevels();
    stopPreview();
    testVideo.pause();
    testVideo.removeAttribute("src");
    testVideo.load();
    testResult.hidden = true;
    testShown = true;
    recordForm.inert = true;
    showTestFrame(
      `Recording a test for ${recordingTestSeconds} seconds…`,
      false,
    );
    updateStart();
    const reply = await window.desktop.testRecording(request).catch(() => null);
    // The dialog was closed over this test, which main already stopped.
    if (token !== testToken) return;
    busy = false;
    testing = false;
    recordForm.inert = false;
    if (!dialog.open) return;
    if (!reply?.ok || reply.value.status !== "finished") {
      endTestUi(true);
      if (!reply?.ok)
        showError(
          reply && !reply.ok
            ? reply.message
            : "The test could not be finished. Try again.",
        );
      resumeSetup();
      return;
    }
    testText.textContent = reply.value.message;
    testResult.hidden = false;
    if (reply.value.take_id) {
      testVideo.src = new URL(
        `recording-test/${reply.value.take_id}/preview`,
        location.href,
      ).href;
      showTestFrame(null, true);
      void testVideo.play().catch(() => undefined);
    } else showTestFrame("The test could not be played here.", false);
    resumeSetup();
    if (document.activeElement === document.body) testButton.focus();
  }

  /** Cancel while a test runs stops the test; the dialog stays open. */
  async function cancelTest(): Promise<void> {
    cancel.disabled = true;
    await window.desktop.clearRecordingTest().catch(() => null);
    cancel.disabled = false;
  }
  testButton.addEventListener("click", () => void runTest());
  testHide.addEventListener("click", () => {
    clearTestFiles();
    endTestUi(true);
    testButton.focus();
  });

  const recovery = element("recovery");
  const recoveryText = element("recovery-text");
  const recover = element<HTMLButtonElement>("recovery-recover");
  const discard = element<HTMLButtonElement>("recovery-discard");
  let interrupted: InterruptedTake | undefined;

  function renderRecovery(takes: InterruptedTake[], message?: string): void {
    interrupted = takes[0];
    recovery.hidden = !interrupted;
    recover.disabled = false;
    discard.disabled = false;
    recover.textContent = "Recover";
    if (!interrupted) return;
    const started = new Date(interrupted.createdAt).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    recoveryText.textContent =
      message ??
      `A recording from ${started} was interrupted. Recover what was captured?`;
  }

  async function refreshRecovery(): Promise<void> {
    const reply = await window.desktop
      .getInterruptedRecordings()
      .catch(() => null);
    if (reply?.ok) renderRecovery(reply.value.takes);
  }

  recover.addEventListener("click", async () => {
    const take = interrupted;
    if (!take || busy) return;
    recover.disabled = true;
    discard.disabled = true;
    recover.textContent = "Recovering…";
    const reply = await window.desktop
      .recoverRecording({ schema_version: "1.0", take_id: take.id })
      .catch(() => null);
    if (reply?.ok && reply.value.media) {
      await refreshRecovery();
      await options.finished(reply.value.media);
      return;
    }
    renderRecovery(
      [take],
      reply && !reply.ok
        ? reply.message
        : "This recording could not be recovered. You can try again or discard it.",
    );
  });
  discard.addEventListener("click", async () => {
    const take = interrupted;
    if (
      !take ||
      !window.confirm(
        "Discard the interrupted recording? It cannot be recovered afterwards.",
      )
    )
      return;
    recover.disabled = true;
    discard.disabled = true;
    const reply = await window.desktop
      .discardInterruptedRecording({ schema_version: "1.0", take_id: take.id })
      .catch(() => null);
    if (reply?.ok) renderRecovery(reply.value.takes);
    else renderRecovery([take], "The recording could not be discarded.");
  });
  void refreshRecovery();

  function showError(message: string | null): void {
    error.textContent = message ?? "";
    error.hidden = !message;
  }

  function renderArea(): void {
    areaWhole.setAttribute("aria-checked", String(region === null));
    areaPart.setAttribute("aria-checked", String(region !== null));
    areaWhole.tabIndex = region === null ? 0 : -1;
    areaPart.tabIndex = region === null ? -1 : 0;
    areaWhole.disabled = picking || !selectedDisplay;
    areaPart.disabled = picking || !selectedDisplay;
    // A window is recorded whole: there is no area to choose.
    areaLabel.hidden = useWindow;
    areaChoice.hidden = useWindow;
    areaSize.hidden = region === null || useWindow;
    areaSize.textContent = region
      ? `${region.width}×${region.height} area. Choose Part of the screen again to change it.`
      : "";
  }

  async function pickArea(): Promise<void> {
    if (!selectedDisplay || picking || busy) return;
    picking = true;
    updateStart();
    showError(null);
    renderArea();
    const display = selectedDisplay;
    const reply = await window.desktop
      .pickRecordingRegion({ schema_version: "1.0", display_id: display })
      .catch(() => null);
    picking = false;
    if (!reply?.ok)
      showError(
        reply && !reply.ok ? reply.message : "The area could not be chosen.",
      );
    else if (reply.value.region && selectedDisplay === display)
      region = reply.value.region;
    renderArea();
    updateStart();
    formChanged();
    (region ? areaPart : areaWhole).focus();
  }

  /** The Screen tiles: each display, then Window when there are windows. */
  function renderTargets(): void {
    for (const button of displays.querySelectorAll<HTMLButtonElement>(
      "[role=radio]",
    )) {
      const checked =
        button.dataset.window === "true"
          ? useWindow
          : !useWindow && button.dataset.displayId === selectedDisplay;
      button.setAttribute("aria-checked", String(checked));
      button.tabIndex = checked ? 0 : -1;
    }
    windowSelect.hidden = !useWindow;
    windowNote.hidden = !useWindow;
    renderArea();
    updateStart();
  }

  function selectDisplay(id: string): void {
    if (selectedDisplay !== id) region = null;
    selectedDisplay = id;
    useWindow = false;
    renderTargets();
  }

  function selectTarget(button: HTMLButtonElement): void {
    if (button.dataset.window === "true") {
      useWindow = true;
      renderTargets();
    } else selectDisplay(button.dataset.displayId!);
    formChanged();
  }

  function targetButton(
    icon: string,
    label: string,
    detail: string,
  ): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "radio");
    const name = document.createElement("span");
    name.textContent = label;
    const small = document.createElement("small");
    small.textContent = detail;
    button.append(iconElement(icon), name, small);
    button.addEventListener("click", () => selectTarget(button));
    button.addEventListener("keydown", (event) => {
      const buttons = [
        ...displays.querySelectorAll<HTMLButtonElement>("[role=radio]"),
      ];
      const index = buttons.indexOf(button);
      const step =
        event.key === "ArrowRight" || event.key === "ArrowDown"
          ? 1
          : event.key === "ArrowLeft" || event.key === "ArrowUp"
            ? -1
            : 0;
      if (!step) return;
      event.preventDefault();
      const next = buttons[(index + step + buttons.length) % buttons.length]!;
      selectTarget(next);
      next.focus();
    });
    return button;
  }

  function renderDevices(devices: RecordingDevices): void {
    displays.replaceChildren();
    useWindow = false;
    for (const display of devices.displays) {
      const button = targetButton(
        "monitor",
        display.label,
        `${display.width}×${display.height}`,
      );
      button.dataset.displayId = display.id;
      displays.append(button);
    }
    windowSelect.replaceChildren();
    for (const item of devices.windows) {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.label;
      option.title = `${item.label} (${item.width}×${item.height})`;
      windowSelect.append(option);
    }
    // A window is offered where windows can be listed (Windows); a screen id is still sent.
    if (devices.windows.length > 0 && devices.displays.length > 0) {
      const button = targetButton(
        "window",
        "Window",
        `${devices.windows.length} open`,
      );
      button.dataset.window = "true";
      displays.append(button);
    }
    microphone.replaceChildren();
    for (const item of devices.microphones) {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.label;
      microphone.append(option);
    }
    const none = document.createElement("option");
    none.value = "";
    none.textContent = "No microphone";
    microphone.append(none);
    // The microphone chosen last time, by its name, when it is still there;
    // otherwise the list's first entry, which is Windows' default device.
    const remembered = rememberedMicrophone();
    const again = [...microphone.options].find(
      (option) => remembered !== null && option.textContent === remembered,
    );
    if (again) microphone.value = again.value;
    // On by default; where the computer cannot record its own sound the
    // choice is off and says so.
    desktopAudio.disabled = !devices.desktop_audio;
    desktopAudio.checked = devices.desktop_audio;
    desktopAudioNote.hidden = devices.desktop_audio;
    desktopMeter.root.hidden = !devices.desktop_audio;
    syntheticLossless =
      devices.displays.length > 0 &&
      devices.displays.every((display) => display.id === "test-pattern");
    choice = initialQuality(sessionFormat ?? stored, devices.hardware_codecs);
    renderQuality();
    camera.replaceChildren();
    const noCamera = document.createElement("option");
    noCamera.value = "";
    noCamera.textContent = "No camera";
    camera.append(noCamera);
    for (const item of devices.cameras) {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.label;
      camera.append(option);
    }
    // Without a camera there is nothing to choose.
    camera.disabled = devices.cameras.length === 0;
    cameraNote.hidden = true;
    stopPreview();
    const first =
      devices.displays.find((display) => display.primary) ??
      devices.displays[0];
    unavailable = devices.message !== null;
    if (first) selectDisplay(first.id);
    else updateStart();
    if (devices.message) showError(devices.message);
    ready = true;
    scheduleCheck();
    startLevels();
  }

  function renderView(view: RecordingView): void {
    elapsed.textContent = clock(view.elapsedUs);
    live.dataset.state = view.status;
    const recording = view.status === "recording";
    const paused = view.status === "paused";
    pause.hidden = !(recording || paused);
    pause.disabled = busy;
    // A marker can be dropped while recording or paused.
    mark.hidden = !(recording || paused);
    mark.disabled = busy;
    if (recording || paused) startLiveCamera();
    else stopLiveCamera();
    const key = options.markShortcut();
    // Hovering a control names what it does and its shortcut.
    const withKey = (text: string, id: string) => {
      const accelerator = options.shortcut(id);
      return accelerator ? `${text} (${showAccelerator(accelerator)})` : text;
    };
    mark.title = withKey(
      "Mark this moment: the editor shows a pin here, to find a mistake or a highlight later",
      "record.mark",
    );
    pause.title = withKey(
      paused ? "Resume recording" : "Pause recording",
      "record.pause",
    );
    stop.title = withKey("Stop and save the recording", "record.stop");
    markHint.hidden = mark.hidden || key === null;
    markHint.textContent = key ? `${showAccelerator(key)} adds a marker` : "";
    pause.textContent = paused ? "Resume" : "Pause";
    pause.dataset.icon = paused ? "record" : "pause";
    stop.disabled = busy || !(recording || paused);
    stop.textContent = view.status === "finishing" ? "Saving…" : "Stop";
    health.textContent =
      view.status === "finishing"
        ? "Saving the recording…"
        : paused
          ? "Paused"
          : view.missedFrames > 0
            ? `${view.missedFrames} ${view.missedFrames === 1 ? "frame was" : "frames were"} missed; the take stays in sync.`
            : "Recording";
    showError(view.message);
  }

  function stopPolling(): void {
    if (poll !== undefined) window.clearInterval(poll);
    poll = undefined;
  }

  function startPolling(): void {
    stopPolling();
    poll = window.setInterval(async () => {
      const reply = await window.desktop.getRecording().catch(() => null);
      if (!reply?.ok || !active) return;
      // Main finished the take by itself (the drive ran full): say so and
      // let the person open it; the take is already saved and imported.
      if (reply.value.status === "finished" && reply.value.media) {
        stopPolling();
        savedByMain = reply.value.media;
        pause.hidden = true;
        mark.hidden = true;
        markHint.hidden = true;
        stop.disabled = false;
        stop.textContent = "Open recording";
        health.textContent = reply.value.message ?? "The recording is saved.";
        showError(null);
        return;
      }
      renderView(reply.value);
    }, 250);
  }

  function showSetup(): void {
    active = false;
    stopPolling();
    stopLiveCamera();
    setup.hidden = false;
    live.hidden = true;
    close.disabled = false;
    // Back to the form (a cancelled countdown, a failed start): measure and
    // check again.
    if (ready && dialog.open) {
      scheduleCheck();
      startLevels();
    }
  }

  async function openDialog(): Promise<void> {
    if (dialog.open) return;
    ready = false;
    showError(null);
    showSetup();
    renderCheck(null);
    start.disabled = true;
    testButton.disabled = true;
    displays.replaceChildren();
    dialog.showModal();
    const [reply, preferences] = await Promise.all([
      window.desktop.getRecordingDevices().catch(() => null),
      window.desktop.getPreferences().catch(() => null),
    ]);
    if (!dialog.open) return;
    if (preferences?.ok) stored = effectiveRecordingFormat(preferences.value);
    if (!reply?.ok) {
      showError(
        reply && !reply.ok
          ? reply.message
          : "Screens and microphones could not be listed. Try again.",
      );
      return;
    }
    renderDevices(reply.value);
    displays.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
  }

  let audio: AudioContext | null = null;
  /** A short tone for the countdown; silent if sound is unavailable. */
  function beep(frequency: number, seconds: number): void {
    try {
      audio ??= new AudioContext();
      void audio.resume();
      const tone = audio.createOscillator();
      const level = audio.createGain();
      tone.frequency.value = frequency;
      level.gain.setValueAtTime(0.0001, audio.currentTime);
      level.gain.exponentialRampToValueAtTime(0.25, audio.currentTime + 0.01);
      level.gain.exponentialRampToValueAtTime(
        0.0001,
        audio.currentTime + seconds,
      );
      tone.connect(level).connect(audio.destination);
      tone.start();
      tone.stop(audio.currentTime + seconds + 0.02);
    } catch {
      /* No sound device: the countdown stays visual. */
    }
  }

  async function begin(): Promise<void> {
    const request = startRequest();
    if (!request || busy || start.disabled) return;
    busy = true;
    active = true;
    savedByMain = null;
    showError(null);
    // A shown test take is deleted when a take starts.
    if (testShown) {
      endTestUi(false);
      clearTestFiles();
    }
    // The meters let go of the microphone and computer sound before the take
    // opens them; main stops them too, but the page stops asking first.
    cancelCheck();
    stopLevels();
    setup.hidden = true;
    // The camera is let go so the take can open it.
    stopPreview();
    live.hidden = false;
    close.disabled = true;
    status.hidden = true;
    pause.hidden = true;
    mark.hidden = true;
    markHint.hidden = true;
    // Stop cancels the countdown before anything is captured.
    counting = true;
    stop.disabled = false;
    stop.textContent = "Cancel";
    health.textContent = "";
    countdown.hidden = false;
    for (const value of [3, 2, 1]) {
      countdown.textContent = String(value);
      beep(660, 0.12);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (!active) {
        counting = false;
        busy = false;
        // Cancelled: the form is back, so its meters and check resume.
        if (dialog.open && !setup.hidden) {
          updateStart();
          startLevels();
        }
        return;
      }
    }
    counting = false;
    beep(990, 0.28);
    stop.disabled = true;
    stop.textContent = "Stop";
    countdown.hidden = true;
    status.hidden = false;
    elapsed.textContent = "0:00";
    health.textContent = "Starting…";
    const reply = await window.desktop
      .startRecording(request)
      .catch(() => null);
    busy = false;
    if (!reply?.ok) {
      showSetup();
      showError(
        reply && !reply.ok ? reply.message : "Recording could not start.",
      );
      return;
    }
    renderView(reply.value);
    startPolling();
    stop.focus();
  }

  async function finish(): Promise<void> {
    if (counting) {
      showSetup();
      start.focus();
      return;
    }
    if (busy) return;
    if (savedByMain) {
      const media = savedByMain;
      savedByMain = null;
      busy = true;
      await window.desktop.cancelRecording().catch(() => null);
      busy = false;
      active = false;
      dialog.close();
      await options.finished(media);
      return;
    }
    busy = true;
    stopPolling();
    stop.disabled = true;
    pause.disabled = true;
    stop.textContent = "Saving…";
    health.textContent = "Saving the recording…";
    const reply = await window.desktop.stopRecording().catch(() => null);
    busy = false;
    if (!reply?.ok || reply.value.status !== "finished" || !reply.value.media) {
      const message =
        reply?.ok && reply.value.message
          ? reply.value.message
          : reply && !reply.ok
            ? reply.message
            : "The recording could not be saved. Try recording again.";
      await window.desktop.cancelRecording().catch(() => null);
      showSetup();
      showError(message);
      return;
    }
    const media = reply.value.media;
    await window.desktop.cancelRecording().catch(() => null);
    active = false;
    dialog.close();
    await options.finished(media);
  }

  openButton.addEventListener("click", () => void openDialog());
  areaWhole.addEventListener("click", () => {
    if (region === null) return;
    region = null;
    renderArea();
    formChanged();
  });
  areaPart.addEventListener("click", () => void pickArea());
  for (const button of [areaWhole, areaPart])
    button.addEventListener("keydown", (event) => {
      if (
        !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
      )
        return;
      event.preventDefault();
      (button === areaWhole ? areaPart : areaWhole).focus();
    });
  start.addEventListener("click", () => void begin());
  stop.addEventListener("click", () => void finish());
  pause.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    pause.disabled = true;
    const paused = live.dataset.state === "paused";
    const reply = await (
      paused
        ? window.desktop.resumeRecording()
        : window.desktop.pauseRecording()
    ).catch(() => null);
    busy = false;
    if (reply?.ok) renderView(reply.value);
    else {
      pause.disabled = false;
      showError(
        reply && !reply.ok ? reply.message : "The recording did not respond.",
      );
    }
  });
  mark.addEventListener("click", async () => {
    if (busy) return;
    const reply = await window.desktop
      .markRecording({ schema_version: "1.0" })
      .catch(() => null);
    if (reply?.ok) {
      renderView(reply.value);
      // A brief confirmation; the button keeps its place.
      mark.textContent = "Marked";
      window.clearTimeout(markedTimer);
      markedTimer = window.setTimeout(() => {
        mark.textContent = "Mark";
      }, 1000);
    } else
      showError(
        reply && !reply.ok ? reply.message : "The recording did not respond.",
      );
  });
  const dismiss = () => {
    // Cancel while a test runs stops the test, not the dialog.
    if (testing) {
      void cancelTest();
      return;
    }
    if (!live.hidden && !close.disabled) return;
    if (live.hidden) dialog.close();
  };
  cancel.addEventListener("click", dismiss);
  // The X closes the dialog even while a test runs (the close stops it).
  close.addEventListener("click", () => (testing ? dialog.close() : dismiss()));
  dialog.addEventListener("cancel", (event) => {
    // A running take ends only through Stop, so nothing is lost by Escape.
    if (!live.hidden) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    // A test is stopped and its files deleted when the dialog closes.
    if (testing) {
      testToken++;
      testing = false;
      busy = false;
    }
    if (testShown) endTestUi(false);
    clearTestFiles();
    stopPolling();
    stopPreview();
    cancelCheck();
    stopLevels();
    ready = false;
    if (!active) openButton.focus();
  });

  // The recording shortcuts (Settings, Shortcuts) work from any program.
  async function startFromShortcut(): Promise<void> {
    // A take is already running (or finishing): nothing to start.
    if (busy || !live.hidden || openButton.hidden) return;
    if (!dialog.open) await openDialog();
    // Same as pressing Start with what the dialog chose; the countdown can be cancelled.
    if (dialog.open && live.hidden && !start.disabled) start.click();
  }
  window.desktop.onShortcut((id) => {
    if (id === "record.start") void startFromShortcut();
    else if (id === "record.pause" && !live.hidden && !pause.disabled)
      pause.click();
    else if (id === "record.stop" && !live.hidden && !stop.disabled)
      stop.click();
  });
}
