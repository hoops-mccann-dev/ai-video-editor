import type { MediaSummary } from "../../../packages/domain/src/library.ts";
import type {
  RecordingDevices,
  RecordingView,
  RecordingRegion,
  InterruptedTake,
} from "../../../packages/domain/src/recording-view.ts";
import { iconElement } from "./icons.ts";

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
export function setupRecordPanel(options: {
  finished: (media: MediaSummary) => Promise<void>;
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
  /** The camera picture is asked for a few times a second while shown. */
  let previewTimer: number | undefined;
  let previewAsking = false;
  /** The picture is drawn, not linked: the page loads no images from data. */
  async function drawPicture(picture: string): Promise<boolean> {
    try {
      const binary = atob(picture);
      const bytes = new Uint8Array(binary.length);
      for (let at = 0; at < binary.length; at++)
        bytes[at] = binary.charCodeAt(at);
      const bitmap = await createImageBitmap(
        new Blob([bytes], { type: "image/jpeg" }),
      );
      if (cameraImage.width !== bitmap.width) cameraImage.width = bitmap.width;
      if (cameraImage.height !== bitmap.height)
        cameraImage.height = bitmap.height;
      cameraImage.getContext("2d")?.drawImage(bitmap, 0, 0);
      bitmap.close();
      cameraImage.dataset.frames = String(
        Number(cameraImage.dataset.frames ?? 0) + 1,
      );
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
    if (previewAsking) return;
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
    previewTimer ??= window.setInterval(() => void askPreview(), 250);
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
    cameraNote.hidden = !camera.value;
    window.clearInterval(previewTimer);
    previewTimer = undefined;
    if (camera.value) void askPreview();
    else stopPreview();
  });
  const start = element<HTMLButtonElement>("record-start");
  const cancel = element<HTMLButtonElement>("record-cancel");
  const close = element<HTMLButtonElement>("record-close");
  const countdown = element("record-countdown");
  const status = element("record-status");
  const elapsed = element("record-elapsed");
  const health = element("record-health");
  const pause = element<HTMLButtonElement>("record-pause");
  const stop = element<HTMLButtonElement>("record-stop");
  const error = element("record-error");
  const areaWhole = element<HTMLButtonElement>("record-area-whole");
  const areaPart = element<HTMLButtonElement>("record-area-part");
  const areaSize = element("record-area-size");
  let selectedDisplay: string | null = null;
  /** Part of the selected display to record; null records all of it. */
  let region: RecordingRegion | null = null;
  let picking = false;
  let poll: number | undefined;
  let busy = false;
  let active = false;
  let counting = false;

  openButton.hidden = false;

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
    areaSize.hidden = region === null;
    areaSize.textContent = region
      ? `${region.width}×${region.height} area. Choose Part of the screen again to change it.`
      : "";
  }

  async function pickArea(): Promise<void> {
    if (!selectedDisplay || picking || busy) return;
    picking = true;
    start.disabled = true;
    showError(null);
    renderArea();
    const display = selectedDisplay;
    const reply = await window.desktop
      .pickRecordingRegion({ schema_version: "1.0", display_id: display })
      .catch(() => null);
    picking = false;
    start.disabled = !selectedDisplay;
    if (!reply?.ok)
      showError(
        reply && !reply.ok ? reply.message : "The area could not be chosen.",
      );
    else if (reply.value.region && selectedDisplay === display)
      region = reply.value.region;
    renderArea();
    (region ? areaPart : areaWhole).focus();
  }

  function selectDisplay(id: string): void {
    if (selectedDisplay !== id) region = null;
    selectedDisplay = id;
    renderArea();
    for (const button of displays.querySelectorAll<HTMLButtonElement>(
      "[role=radio]",
    )) {
      const checked = button.dataset.displayId === id;
      button.setAttribute("aria-checked", String(checked));
      button.tabIndex = checked ? 0 : -1;
    }
    start.disabled = false;
  }

  function renderDevices(devices: RecordingDevices): void {
    displays.replaceChildren();
    for (const display of devices.displays) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "radio");
      button.dataset.displayId = display.id;
      const name = document.createElement("span");
      name.textContent = display.label;
      const size = document.createElement("small");
      size.textContent = `${display.width}×${display.height}`;
      button.append(iconElement("monitor"), name, size);
      button.addEventListener("click", () => selectDisplay(display.id));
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
        selectDisplay(next.dataset.displayId!);
        next.focus();
      });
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
    // On by default; where the computer cannot record its own sound the
    // choice is off and says so.
    desktopAudio.disabled = !devices.desktop_audio;
    desktopAudio.checked = devices.desktop_audio;
    desktopAudioNote.hidden = devices.desktop_audio;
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
    if (first) selectDisplay(first.id);
    else start.disabled = true;
    if (devices.message) {
      start.disabled = true;
      showError(devices.message);
    }
  }

  function renderView(view: RecordingView): void {
    elapsed.textContent = clock(view.elapsedUs);
    live.dataset.state = view.status;
    const recording = view.status === "recording";
    const paused = view.status === "paused";
    pause.hidden = !(recording || paused);
    pause.disabled = busy;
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
      renderView(reply.value);
    }, 250);
  }

  function showSetup(): void {
    active = false;
    stopPolling();
    setup.hidden = false;
    live.hidden = true;
    close.disabled = false;
  }

  async function openDialog(): Promise<void> {
    if (dialog.open) return;
    showError(null);
    showSetup();
    start.disabled = true;
    displays.replaceChildren();
    dialog.showModal();
    const reply = await window.desktop.getRecordingDevices().catch(() => null);
    if (!dialog.open) return;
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
    if (!selectedDisplay || busy) return;
    busy = true;
    active = true;
    showError(null);
    setup.hidden = true;
    // The camera is let go so the take can open it.
    stopPreview();
    live.hidden = false;
    close.disabled = true;
    status.hidden = true;
    pause.hidden = true;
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
      .startRecording({
        schema_version: "1.0",
        display_id: selectedDisplay,
        microphone_id: microphone.value || null,
        ...(camera.value ? { camera_id: camera.value } : {}),
        ...(desktopAudio.checked ? { desktop_audio: true } : {}),
        ...(region ? { region } : {}),
      })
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
    region = null;
    renderArea();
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
  const dismiss = () => {
    if (!live.hidden && !close.disabled) return;
    if (live.hidden) dialog.close();
  };
  cancel.addEventListener("click", dismiss);
  close.addEventListener("click", dismiss);
  dialog.addEventListener("cancel", (event) => {
    // A running take ends only through Stop, so nothing is lost by Escape.
    if (!live.hidden) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    stopPolling();
    stopPreview();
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
