/**
 * The optional OBS bridge (roadmap B6, decision U-003, docs/urushi/B6-OBS-BRIDGE.md):
 * what the page may ask main to do with a person's own OBS, and the one view
 * it gets back. The connection is obs-websocket v5 on this computer only; the
 * password is the person's OBS setting and never appears in a view.
 */

export const obsDefaultPort = 4455;

export type ObsState =
  /** Not connected (the default; the bridge is off until the person turns it on). */
  | "off"
  | "connecting"
  /** Connected, OBS is not recording. */
  | "ready"
  | "recording"
  | "paused"
  /** OBS is finishing the file, then it is imported. */
  | "saving";

/**
 * Whether a marker also became a chapter in OBS's own file. OBS 30.2 and
 * later do this for hybrid MP4 only; otherwise the marker stays in Urushi.
 */
export type ObsChapterMode = "unknown" | "embedded" | "urushi_only";

export interface ObsImported {
  media_id: string;
  name: string;
  duration_us: number;
  /** Markers made during the recording that now sit on its timeline. */
  markers: number;
}

export interface ObsView {
  state: ObsState;
  connected: boolean;
  port: number;
  /** A password is kept (safeStorage) or held for this session. */
  password_saved: boolean;
  obs_version: string | null;
  /** Markers made during the current recording. */
  markers: number;
  chapter_markers: ObsChapterMode;
  /** The last finished OBS recording brought into the library. */
  imported: ObsImported | null;
  message: string | null;
}

export interface ObsConnectRequest {
  schema_version: "1.0";
  /** Default 4455. The host is always 127.0.0.1 and cannot be chosen. */
  port?: number;
  /** The person's OBS WebSocket password; omitted to use the saved one. */
  password?: string | null;
  /** Keep a given password sealed by the system (when it can). */
  remember?: boolean;
}

const states: readonly string[] = [
  "off",
  "connecting",
  "ready",
  "recording",
  "paused",
  "saving",
];
const chapterModes: readonly string[] = ["unknown", "embedded", "urushi_only"];
const control = /[\u0000-\u001f\u007f]/u;
const mediaId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function invalid(): never {
  throw new Error("Invalid OBS request.");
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

export function assertObsPort(value: unknown): asserts value is number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1024 ||
    value > 65535
  )
    invalid();
}

export function assertObsConnectRequest(
  value: unknown,
): asserts value is ObsConnectRequest {
  const request = plain(value, [
    "schema_version",
    "port",
    "password",
    "remember",
  ]);
  if (request.schema_version !== "1.0") invalid();
  if (Object.hasOwn(request, "port")) assertObsPort(request.port);
  if (Object.hasOwn(request, "password") && request.password !== null) {
    const password = request.password;
    if (
      typeof password !== "string" ||
      password.length === 0 ||
      password.length > 256 ||
      control.test(password)
    )
      invalid();
  }
  if (
    Object.hasOwn(request, "remember") &&
    typeof request.remember !== "boolean"
  )
    invalid();
}

export function assertObsView(value: unknown): asserts value is ObsView {
  const view = plain(value, [
    "state",
    "connected",
    "port",
    "password_saved",
    "obs_version",
    "markers",
    "chapter_markers",
    "imported",
    "message",
  ]);
  if (
    Object.keys(view).length !== 9 ||
    typeof view.state !== "string" ||
    !states.includes(view.state) ||
    typeof view.connected !== "boolean" ||
    typeof view.password_saved !== "boolean" ||
    typeof view.chapter_markers !== "string" ||
    !chapterModes.includes(view.chapter_markers) ||
    !Number.isInteger(view.markers) ||
    (view.markers as number) < 0 ||
    (view.markers as number) > 200
  )
    invalid();
  assertObsPort(view.port);
  if (
    view.obs_version !== null &&
    (typeof view.obs_version !== "string" || view.obs_version.length > 40)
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
    const imported = plain(view.imported, [
      "media_id",
      "name",
      "duration_us",
      "markers",
    ]);
    if (
      Object.keys(imported).length !== 4 ||
      typeof imported.media_id !== "string" ||
      !mediaId.test(imported.media_id) ||
      typeof imported.name !== "string" ||
      imported.name.length === 0 ||
      imported.name.length > 260 ||
      !Number.isSafeInteger(imported.duration_us) ||
      (imported.duration_us as number) < 0 ||
      !Number.isInteger(imported.markers) ||
      (imported.markers as number) < 0 ||
      (imported.markers as number) > 200
    )
      invalid();
  }
}
