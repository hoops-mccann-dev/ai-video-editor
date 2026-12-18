/**
 * OpenScreen as a recorder behind Urushi's own interface (ADR 0034): what the
 * page may ask main to do with the person's installed OpenScreen, and the
 * views it gets back. OpenScreen runs without a window through its command
 * line; no file path, command or executable ever comes from the page.
 * Cameras are not offered yet: OpenScreen keeps a camera take in a separate
 * file that Urushi does not import until that layout has been verified.
 */

export type OpenscreenState =
  /** OpenScreen is not installed here. */
  | "missing"
  | "ready"
  | "recording"
  /** OpenScreen is finishing the file, then it is imported. */
  | "saving";

export interface OpenscreenImported {
  media_id: string;
  name: string;
  duration_us: number;
}

export interface OpenscreenView {
  state: OpenscreenState;
  installed: boolean;
  /** The last finished OpenScreen take brought into the library. */
  imported: OpenscreenImported | null;
  message: string | null;
}

export interface OpenscreenSourcesView {
  displays: { index: number; id: string; name: string }[];
  windows: { id: string; name: string }[];
  microphones: { label: string }[];
}

/** Exactly one of `display` (its index) or `window` (its title). */
export interface OpenscreenStartRequest {
  schema_version: "1.0";
  display?: number;
  window?: string;
  /** Record the computer's sound. */
  system_audio?: boolean;
  /** Part of a microphone's label; omitted for no microphone. */
  mic_device?: string;
}

const states: readonly string[] = ["missing", "ready", "recording", "saving"];
const control = /[\u0000-\u001f\u007f]/u;
const mediaId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function invalid(): never {
  throw new Error("Invalid OpenScreen request.");
}

function plain(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    invalid();
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => !keys.includes(key))) invalid();
  return record;
}

function label(value: unknown, max: number): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > max ||
    control.test(value)
  )
    invalid();
}

export function assertOpenscreenStartRequest(
  value: unknown,
): asserts value is OpenscreenStartRequest {
  const request = plain(value, [
    "schema_version",
    "display",
    "window",
    "system_audio",
    "mic_device",
  ]);
  if (request.schema_version !== "1.0") invalid();
  const hasDisplay = Object.hasOwn(request, "display");
  const hasWindow = Object.hasOwn(request, "window");
  if (hasDisplay === hasWindow) invalid();
  if (
    hasDisplay &&
    (!Number.isInteger(request.display) ||
      (request.display as number) < 0 ||
      (request.display as number) > 31)
  )
    invalid();
  if (hasWindow) label(request.window, 300);
  if (
    Object.hasOwn(request, "system_audio") &&
    typeof request.system_audio !== "boolean"
  )
    invalid();
  if (Object.hasOwn(request, "mic_device")) label(request.mic_device, 200);
}

export function assertOpenscreenView(
  value: unknown,
): asserts value is OpenscreenView {
  const view = plain(value, ["state", "installed", "imported", "message"]);
  if (
    Object.keys(view).length !== 4 ||
    typeof view.state !== "string" ||
    !states.includes(view.state) ||
    typeof view.installed !== "boolean"
  )
    invalid();
  if (
    view.message !== null &&
    (typeof view.message !== "string" ||
      view.message.length > 300 ||
      control.test(view.message))
  )
    invalid();
  if (view.imported !== null) {
    const imported = plain(view.imported, ["media_id", "name", "duration_us"]);
    if (
      Object.keys(imported).length !== 3 ||
      typeof imported.media_id !== "string" ||
      !mediaId.test(imported.media_id) ||
      typeof imported.name !== "string" ||
      imported.name.length === 0 ||
      imported.name.length > 260 ||
      !Number.isSafeInteger(imported.duration_us) ||
      (imported.duration_us as number) < 0
    )
      invalid();
  }
}

export function assertOpenscreenSourcesView(
  value: unknown,
): asserts value is OpenscreenSourcesView {
  const view = plain(value, ["displays", "windows", "microphones"]);
  if (
    Object.keys(view).length !== 3 ||
    !Array.isArray(view.displays) ||
    !Array.isArray(view.windows) ||
    !Array.isArray(view.microphones) ||
    view.displays.length > 32 ||
    view.windows.length > 200 ||
    view.microphones.length > 64
  )
    invalid();
  for (const display of view.displays) {
    const item = plain(display, ["index", "id", "name"]);
    if (
      Object.keys(item).length !== 3 ||
      !Number.isInteger(item.index) ||
      (item.index as number) < 0 ||
      (item.index as number) > 31
    )
      invalid();
    label(item.id, 100);
    label(item.name, 300);
  }
  for (const window of view.windows) {
    const item = plain(window, ["id", "name"]);
    if (Object.keys(item).length !== 2) invalid();
    label(item.id, 200);
    label(item.name, 300);
  }
  for (const mic of view.microphones) {
    const item = plain(mic, ["label"]);
    if (Object.keys(item).length !== 1) invalid();
    label(item.label, 200);
  }
}
