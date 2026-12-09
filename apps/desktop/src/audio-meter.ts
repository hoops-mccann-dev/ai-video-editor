import { spawn, type ChildProcess } from "node:child_process";
import {
  LevelParser,
  LevelWindow,
  levelMeterArguments,
  type LevelReading,
} from "../../../packages/recorder/src/audio-level.ts";
import type { AudioInput } from "../../../packages/recorder/src/capture.ts";
import { startLoopbackHelper } from "../../../packages/recorder/src/loopback.ts";
import { killProcessTree } from "../../../packages/recorder/src/process-tree.ts";

export type MeterStatus = "starting" | "live" | "failed";

export interface AudioMeterOptions {
  ffmpeg: string;
  input: AudioInput;
  /** The computer-sound helper (Windows); needed for a `loopback` input. */
  loopback?: { executable: string; args: string[] };
  /** An FFmpeg filter applied before measuring; tests only (see audio-level). */
  prefilter?: string;
}

/**
 * Measures one audio input (a microphone or the computer's own sound) for the
 * recording dialog: one FFmpeg process that reads the device, prints the peak
 * and RMS of every 100 ms and records nothing. It runs until `stop()`;
 * whoever starts one must stop it (the recorder does so when the dialog
 * closes, a take starts and the app quits).
 */
export class AudioMeterSource {
  private readonly options: AudioMeterOptions;
  private readonly parser = new LevelParser();
  private readonly window = new LevelWindow();
  private child: ChildProcess | null = null;
  private helper: ChildProcess | null = null;
  private launching: Promise<void>;
  private stopped = false;
  private current: MeterStatus = "starting";

  constructor(options: AudioMeterOptions) {
    this.options = options;
    this.launching = this.launch();
  }

  get status(): MeterStatus {
    return this.current;
  }

  /** Whether the FFmpeg process (or the computer-sound helper) is still alive. */
  get running(): boolean {
    const alive = (child: ChildProcess | null) =>
      child !== null && child.exitCode === null && child.signalCode === null;
    return alive(this.child) || alive(this.helper);
  }

  /** The levels since the last call, or null when nothing new arrived. */
  take(): LevelReading | null {
    return this.window.take();
  }

  private async launch(): Promise<void> {
    let input = this.options.input;
    if (input.format === "loopback") {
      if (!this.options.loopback) {
        this.current = "failed";
        return;
      }
      try {
        const started = await startLoopbackHelper(this.options.loopback);
        this.helper = started.process;
        input = { ...input, device: String(started.port) };
      } catch {
        this.current = "failed";
        return;
      }
      if (this.stopped) {
        this.helper.kill();
        return;
      }
    }
    if (this.stopped) return;
    let args: string[];
    try {
      args = levelMeterArguments(input, {
        ...(this.options.prefilter
          ? { prefilter: this.options.prefilter }
          : {}),
      });
    } catch {
      this.current = "failed";
      this.helper?.kill();
      return;
    }
    const child = spawn(this.options.ffmpeg, args, {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
    this.child = child;
    // The levels arrive through FFmpeg's log, on stderr.
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      for (const sample of this.parser.push(chunk)) {
        this.window.add(sample);
        if (!this.stopped) this.current = "live";
      }
    });
    const ended = () => {
      if (!this.stopped) this.current = "failed";
      this.helper?.kill();
    };
    child.once("error", ended);
    child.once("exit", ended);
  }

  /** Ends the measurement and waits until the device is free again. */
  async stop(): Promise<void> {
    this.stopped = true;
    await this.launching;
    this.helper?.kill();
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>((resolve) => {
      const done = setTimeout(() => {
        killProcessTree(child);
        resolve();
      }, 2000);
      child.once("exit", () => {
        clearTimeout(done);
        resolve();
      });
      // A graceful end is not needed: nothing is written.
      child.kill();
    });
  }
}
