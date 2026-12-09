/**
 * The test take of the New recording dialog: five seconds recorded with
 * exactly the dialog's settings, played back inside the dialog and measured,
 * then deleted. It is never imported into a project. Main records, measures
 * and words the result; the page only shows it and plays the copy main
 * serves, so no path or device name crosses.
 */

/** The quietest level reported (digital silence), dBFS. */
const floorDb = -120;

/** How long the test take records. */
export const recordingTestSeconds = 5;

/** A peak at or below this is taken for silence: nothing was heard. */
export const testSilentDb = -70;

/** A peak at or above this may have clipped (the dialog's meter uses it too). */
export const testClippingDb = -0.5;

/** What the test found for one sound source. */
export type TestSound =
  /** Not asked for in the dialog. */
  | { asked: false }
  /** Asked for; `peakDb` is the loudest sample, null when nothing was recorded. */
  | { asked: true; peakDb: number | null };

export interface RecordingTestFacts {
  /** The screen picture has frames. */
  picture: boolean;
  microphone: TestSound;
  computerSound: TestSound;
  /** The camera was chosen, and its recording exists. */
  camera: { asked: boolean; recorded: boolean };
}

export const recordingTestMessages = Object.freeze({
  failed: "The test could not be finished. Try again.",
  noPicture: "No picture was recorded.",
  microphoneSilent:
    "The microphone heard nothing. Check that it is the right one and not muted.",
  computerSilent: "No computer sound was playing. Play something to check it.",
  cameraMissing: "The camera was not recorded.",
  notPlayable: "The test could not be played here.",
} as const);

function heard(sound: TestSound): sound is { asked: true; peakDb: number } {
  return sound.asked && sound.peakDb !== null && sound.peakDb > testSilentDb;
}

function decibels(value: number): string {
  const rounded = Math.round(value);
  return `${rounded === 0 ? 0 : rounded} dB`;
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)!}`;
}

/**
 * One plain line for what the test take recorded: what worked, then what
 * was missing, then the microphone's peak (or the computer sound's when
 * there is no microphone).
 */
export function describeRecordingTest(facts: RecordingTestFacts): string {
  const microphone = heard(facts.microphone) ? facts.microphone : null;
  const computer = heard(facts.computerSound) ? facts.computerSound : null;
  const recorded: string[] = [];
  if (facts.picture) recorded.push("Picture");
  if (microphone && computer) recorded.push("both sounds");
  else if (microphone) recorded.push("microphone");
  else if (computer) recorded.push("computer sound");
  if (facts.camera.asked && facts.camera.recorded) recorded.push("camera");
  const sentences: string[] = [];
  if (recorded.length > 0) sentences.push(`${list(recorded)} recorded.`);
  if (!facts.picture) sentences.push(recordingTestMessages.noPicture);
  if (facts.microphone.asked && !microphone)
    sentences.push(recordingTestMessages.microphoneSilent);
  if (facts.computerSound.asked && !computer)
    sentences.push(recordingTestMessages.computerSilent);
  if (facts.camera.asked && !facts.camera.recorded)
    sentences.push(recordingTestMessages.cameraMissing);
  const peak = microphone ?? computer;
  if (peak) {
    const name = microphone ? "Microphone" : "Computer sound";
    sentences.push(
      peak.peakDb >= testClippingDb
        ? `${name} peak ${decibels(peak.peakDb)}, which may clip. Lower its level.`
        : `${name} peak ${decibels(peak.peakDb)}.`,
    );
  }
  return sentences.join(" ");
}

// --- exchange (preload and main) --------------------------------------------

export type RecordingTestStatus = "finished" | "cancelled";

/**
 * What a test take came to. `take_id` names the playback copy main serves
 * (finished with a copy only); `message` is the one line, empty for a
 * cancelled test.
 */
export interface RecordingTestView {
  status: RecordingTestStatus;
  take_id: string | null;
  message: string;
  /** Loudest sample of the microphone, dBFS; null when not heard or not asked. */
  microphone_peak_db: number | null;
  computer_sound_peak_db: number | null;
}

const takeIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function invalid(): never {
  throw new Error("Invalid recording test exchange.");
}

function peak(value: unknown): void {
  if (
    value !== null &&
    (typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < floorDb ||
      value > 60)
  )
    invalid();
}

export function assertRecordingTestView(
  value: unknown,
): asserts value is RecordingTestView {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    invalid();
  const keys = [
    "status",
    "take_id",
    "message",
    "microphone_peak_db",
    "computer_sound_peak_db",
  ];
  const view = value as Record<string, unknown>;
  if (
    Object.keys(view).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(view, key))
  )
    invalid();
  if (!["finished", "cancelled"].includes(view.status as string)) invalid();
  if (
    typeof view.message !== "string" ||
    view.message.length > 300 ||
    /[\u0000-\u001f\u007f]/u.test(view.message)
  )
    invalid();
  if (view.take_id !== null) {
    if (typeof view.take_id !== "string" || !takeIdPattern.test(view.take_id))
      invalid();
    if (view.status !== "finished") invalid();
  }
  if (view.status !== "cancelled" && view.message === "") invalid();
  peak(view.microphone_peak_db);
  peak(view.computer_sound_peak_db);
}
