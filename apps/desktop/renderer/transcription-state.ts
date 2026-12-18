import type { Reply } from "../src/bridge.ts";
import type {
  TranscriptionJobRequest,
  TranscriptionProjectView,
} from "../../../packages/domain/src/transcription.ts";

export type ReadTranscription = (
  request: TranscriptionJobRequest,
) => Promise<Reply<TranscriptionProjectView>>;

export interface TranscriptionPollResult {
  view: TranscriptionProjectView | undefined;
  issue: string | null;
}

/** Keep the active job handle when one status request times out or fails. */
export async function pollTranscriptionView(
  projectId: string,
  current: TranscriptionProjectView | undefined,
  read: ReadTranscription,
): Promise<TranscriptionPollResult> {
  const jobId = current?.project_id === projectId ? current.job.job_id : null;
  try {
    const reply = await read({
      schema_version: "1.0",
      project_id: projectId,
      job_id: jobId,
    });
    return reply.ok
      ? { view: reply.value, issue: null }
      : { view: current, issue: reply.message };
  } catch {
    return {
      view: current,
      issue: "Transcript status could not be loaded. Try again.",
    };
  }
}

/**
 * The first-time download note: shown only while the speech model is not on
 * this device and the transcript is not finished, with the real download size.
 */
export function transcriptionModelNote(
  view: TranscriptionProjectView | undefined,
): string | null {
  if (!view?.model || view.model.ready || view.job.status === "completed")
    return null;
  return `The first time, a speech model (about ${view.model.download_mb} MB) is downloaded. Your audio stays on this device.`;
}
