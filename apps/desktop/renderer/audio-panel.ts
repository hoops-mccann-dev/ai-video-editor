import {
  computerSoundDbRange,
  defaultAudioSettings,
  type AudioSettings,
} from "../../../packages/domain/src/audio-settings.ts";

function element<T extends HTMLElement>(id: string): T {
  const value = document.getElementById(id);
  if (!value) throw new Error("Missing control");
  return value as T;
}

/**
 * Audio card (Magic Edit step): export cleanup choices. They are part of the draft,
 * so the card re-reads them whenever the draft head changes (Undo, Redo or
 * an assistant edit). A recording with separate microphone and computer sound
 * files adds one control: how loud the computer sound is against the voice.
 */
export function setupAudioPanel(): {
  render(
    projectId: string | undefined,
    draftSequence?: number,
    separateSounds?: boolean,
  ): void;
} {
  const normalize = element<HTMLInputElement>("audio-normalize");
  const denoise = element<HTMLInputElement>("audio-denoise");
  const computer = element<HTMLElement>("audio-computer");
  const computerLevel = element<HTMLInputElement>("audio-computer-level");
  const computerValue = element<HTMLElement>("audio-computer-value");
  computerLevel.min = String(computerSoundDbRange.min);
  computerLevel.max = String(computerSoundDbRange.max);
  let projectId: string | undefined;
  let settings: AudioSettings = { ...defaultAudioSettings };
  let attempt = 0;
  let sequence: number | undefined;

  function levelText(db: number): string {
    return db === 0 ? "As recorded" : `${db > 0 ? "+" : "−"}${Math.abs(db)} dB`;
  }

  function controls(): void {
    normalize.checked = settings.normalize;
    denoise.checked = settings.denoise;
    computerLevel.value = String(settings.computerSoundDb ?? 0);
    computerValue.textContent = levelText(settings.computerSoundDb ?? 0);
  }

  async function save(): Promise<void> {
    const id = projectId;
    if (!id) return;
    const previous = settings;
    const level = Number(computerLevel.value);
    settings = {
      normalize: normalize.checked,
      denoise: denoise.checked,
      // 0 is the default, kept as no choice at all.
      ...(level !== 0 ? { computerSoundDb: level } : {}),
    };
    const current = ++attempt;
    const reply = await window.desktop
      .setAudioSettings({ schema_version: "1.0", project_id: id, settings })
      .catch(() => null);
    if (current !== attempt || id !== projectId) return;
    if (!reply?.ok) {
      settings = previous;
      controls();
    }
  }
  normalize.addEventListener("change", () => void save());
  denoise.addEventListener("change", () => void save());
  computerLevel.addEventListener("input", () => {
    computerValue.textContent = levelText(Number(computerLevel.value));
  });
  computerLevel.addEventListener("change", () => void save());

  function load(id: string): void {
    const current = attempt;
    void window.desktop
      .getAudioSettings({ schema_version: "1.0", project_id: id })
      .then((reply) => {
        // A newer save owns the controls; its reply decides them.
        if (projectId !== id || current !== attempt || !reply.ok) return;
        settings = reply.value;
        controls();
      })
      .catch(() => undefined);
  }

  return {
    render(id, draftSequence, separateSounds = false) {
      computer.hidden = !separateSounds;
      if (id === projectId) {
        if (id && draftSequence !== sequence) {
          sequence = draftSequence;
          load(id);
        }
        return;
      }
      projectId = id;
      sequence = draftSequence;
      settings = { ...defaultAudioSettings };
      controls();
      if (id) load(id);
    },
  };
}
