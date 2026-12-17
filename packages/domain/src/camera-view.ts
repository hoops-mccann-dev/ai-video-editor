/**
 * What the Camera tool shows and the requests it makes. The camera video is
 * chosen in a dialog owned by the main process; no file path crosses this
 * boundary.
 */

/** One recording's linked camera, for the preview's per-clip choice. */
export interface CameraSourceView {
  source_id: string;
  offset_us: number;
  width: number;
  height: number;
}

export interface CameraView {
  schema_version: "1.0";
  project_id: string;
  /** A camera recording is linked to this project's recording. */
  linked: boolean;
  /** The camera file's original name, when linked. */
  file_name: string | null;
  /** Camera time minus recording time at the same moment, in microseconds. */
  offset_us: number;
  /** The camera recording's picture size, when linked. */
  width: number | null;
  height: number | null;
  /**
   * The camera of every recording that has one (the first recording's is also
   * the fields above); a stretch of the timeline shows its own recording's.
   */
  cameras: CameraSourceView[];
}

export interface CameraRequest {
  schema_version: "1.0";
  project_id: string;
}

export interface CameraOffsetRequest extends CameraRequest {
  offset_us: number;
}

export const cameraOffsetRangeUs = 600_000_000;

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/u;

function invalid(): never {
  throw new Error("Invalid camera exchange.");
}

function exact(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    invalid();
  return value as Record<string, unknown>;
}

export function assertCameraRequest(
  value: unknown,
): asserts value is CameraRequest {
  const record = exact(value, ["schema_version", "project_id"]);
  if (record.schema_version !== "1.0") invalid();
  if (
    typeof record.project_id !== "string" ||
    !idPattern.test(record.project_id)
  )
    invalid();
}

export function assertCameraOffsetRequest(
  value: unknown,
): asserts value is CameraOffsetRequest {
  const record = exact(value, ["schema_version", "project_id", "offset_us"]);
  if (record.schema_version !== "1.0") invalid();
  if (
    typeof record.project_id !== "string" ||
    !idPattern.test(record.project_id)
  )
    invalid();
  if (
    !Number.isSafeInteger(record.offset_us) ||
    Math.abs(record.offset_us as number) > cameraOffsetRangeUs
  )
    invalid();
}

export function assertCameraView(value: unknown): asserts value is CameraView {
  const record = exact(value, [
    "schema_version",
    "project_id",
    "linked",
    "file_name",
    "offset_us",
    "width",
    "height",
    "cameras",
  ]);
  if (
    record.schema_version !== "1.0" ||
    typeof record.project_id !== "string" ||
    !idPattern.test(record.project_id) ||
    typeof record.linked !== "boolean" ||
    !Number.isSafeInteger(record.offset_us) ||
    Math.abs(record.offset_us as number) > cameraOffsetRangeUs ||
    !Array.isArray(record.cameras) ||
    record.cameras.length > 16
  )
    invalid();
  for (const item of record.cameras as unknown[]) {
    const camera = exact(item, ["source_id", "offset_us", "width", "height"]);
    if (
      typeof camera.source_id !== "string" ||
      !idPattern.test(camera.source_id) ||
      !Number.isSafeInteger(camera.offset_us) ||
      Math.abs(camera.offset_us as number) > cameraOffsetRangeUs ||
      !Number.isSafeInteger(camera.width) ||
      !Number.isSafeInteger(camera.height) ||
      (camera.width as number) < 1 ||
      (camera.height as number) < 1
    )
      invalid();
  }
  if (record.linked) {
    if (
      typeof record.file_name !== "string" ||
      record.file_name.length < 1 ||
      record.file_name.length > 255 ||
      /[\u0000-\u001f\u007f/\\]/u.test(record.file_name) ||
      !Number.isSafeInteger(record.width) ||
      !Number.isSafeInteger(record.height) ||
      (record.width as number) < 1 ||
      (record.height as number) < 1
    )
      invalid();
  } else if (
    record.file_name !== null ||
    record.width !== null ||
    record.height !== null ||
    record.offset_us !== 0
  )
    invalid();
}

export function idleCameraView(projectId: string): CameraView {
  return {
    schema_version: "1.0",
    project_id: projectId,
    linked: false,
    file_name: null,
    offset_us: 0,
    width: null,
    height: null,
    cameras: [],
  };
}

/**
 * What lining a camera file up with the recording found: from the two files'
 * sound, from their file times, or nothing (the offset is then left alone).
 */
export interface CameraAlignView {
  schema_version: "1.0";
  project_id: string;
  method: "audio" | "file_times" | "none";
  /** The offset now stored; unchanged when `method` is "none". */
  offset_us: number;
  /** 0..1 for "audio"; null otherwise. */
  confidence: number | null;
}

export function assertCameraAlignView(
  value: unknown,
): asserts value is CameraAlignView {
  const record = exact(value, [
    "schema_version",
    "project_id",
    "method",
    "offset_us",
    "confidence",
  ]);
  if (
    record.schema_version !== "1.0" ||
    typeof record.project_id !== "string" ||
    !idPattern.test(record.project_id) ||
    !["audio", "file_times", "none"].includes(record.method as string) ||
    !Number.isSafeInteger(record.offset_us) ||
    Math.abs(record.offset_us as number) > cameraOffsetRangeUs
  )
    invalid();
  if (record.method === "audio") {
    if (
      typeof record.confidence !== "number" ||
      !(record.confidence >= 0 && record.confidence <= 1)
    )
      invalid();
  } else if (record.confidence !== null) invalid();
}
