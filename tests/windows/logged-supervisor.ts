/** The app's capture supervisor, with FFmpeg's own messages also kept in a file. */
import { appendFileSync } from "node:fs";

const write = process.stderr.write.bind(process.stderr) as (
  ...given: unknown[]
) => boolean;
process.stderr.write = ((...given: unknown[]) => {
  appendFileSync("windows-evidence/ffmpeg.log", given[0] as Buffer);
  return write(...given);
}) as typeof process.stderr.write;
await import("../../packages/recorder/src/capture-supervisor.ts");
