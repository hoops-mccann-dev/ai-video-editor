/**
 * Waveform peaks of a recording's audio for a timeline lane. Main computes
 * and caches them; the renderer only receives this summary (no file path).
 * `peaks` is base64 of `count` pairs of signed bytes: the lowest and highest
 * sample of each 1/`peaks_per_second` second, as -128..127 of full scale.
 */
export const waveformLimits = Object.freeze({
  peaksPerSecond: 100,
  /** Four hours of peaks. */
  maxCount: 1_440_000,
});

export interface WaveformRequest {
  schema_version: "1.0";
  project_id: string;
  source_id: string;
}

export interface WaveformView {
  schema_version: "1.0";
  project_id: string;
  source_id: string;
  peaks_per_second: number;
  /** Number of min/max pairs; 0 for a recording without audio. */
  count: number;
  peaks: string;
}

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/u;
const base64Pattern =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;

function invalid(): never {
  throw new Error("Invalid waveform exchange.");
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

function head(request: Record<string, unknown>): void {
  if (
    request.schema_version !== "1.0" ||
    typeof request.project_id !== "string" ||
    !idPattern.test(request.project_id) ||
    typeof request.source_id !== "string" ||
    !idPattern.test(request.source_id)
  )
    invalid();
}

export function assertWaveformRequest(
  value: unknown,
): asserts value is WaveformRequest {
  head(exact(value, ["schema_version", "project_id", "source_id"]));
}

export function assertWaveformView(
  value: unknown,
): asserts value is WaveformView {
  const view = exact(value, [
    "schema_version",
    "project_id",
    "source_id",
    "peaks_per_second",
    "count",
    "peaks",
  ]);
  head(view);
  if (
    view.peaks_per_second !== waveformLimits.peaksPerSecond ||
    typeof view.count !== "number" ||
    !Number.isSafeInteger(view.count) ||
    view.count < 0 ||
    view.count > waveformLimits.maxCount ||
    typeof view.peaks !== "string" ||
    !base64Pattern.test(view.peaks) ||
    // Two bytes per peak, in unpadded-length base64.
    view.peaks.length !== Math.ceil((view.count * 2) / 3) * 4
  )
    invalid();
}
