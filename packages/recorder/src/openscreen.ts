import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import type {
  OpenscreenImported,
  OpenscreenSourcesView,
  OpenscreenStartRequest,
  OpenscreenView,
} from "../../domain/src/openscreen.ts";

/**
 * OpenScreen (MIT, github.com/getopenscreen/openscreen) as a recorder behind
 * Urushi's interface (ADR 0034). Its command line is a subcommand of the
 * installed executable and opens no window: `sources --json` lists what can be
 * recorded, `record ... --json` writes newline-delimited JSON events until it
 * is asked to stop by a line `stop` on its standard input (closing the input
 * does not stop it). The take stays where OpenScreen wrote it; Urushi imports
 * a copy and never modifies the original. Only events that are JSON objects
 * with an `event` field are read; other output lines are ignored.
 */

/** A sentence that may be shown to the person as it is. */
export class OpenscreenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OpenscreenError";
  }
}

export interface OpenscreenFinishedRecording {
  /** OpenScreen's finished screen recording (an MP4). */
  path: string;
  /** The pointer track next to it, when OpenScreen wrote one. */
  cursorPath: string | null;
  durationMs: number;
}

export interface OpenscreenOptions {
  /** Explicit executable; else the per-user install on Windows. */
  executable?: string;
  /** Arguments placed before the subcommand (a test runs `node fake.mjs`). */
  prefixArgs?: readonly string[];
  /** A folder Urushi owns; the project file of each take goes in it. */
  workRoot: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  importRecording(
    finished: OpenscreenFinishedRecording,
  ): Promise<OpenscreenImported>;
  sourcesTimeoutMs?: number;
  startTimeoutMs?: number;
  /** How long to trust `started` without the capture-live log line. */
  liveGraceMs?: number;
  /** Wait for a clean finish after `stop` before terminating the process. */
  stopWaitMs?: number;
}

type OpenscreenEvent = { event: string } & Record<string, unknown>;

/** The install location OpenScreen's per-user installer uses. */
export function defaultOpenscreenExecutable(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): string | null {
  if (platform !== "win32" || !env.LOCALAPPDATA) return null;
  return path.join(
    env.LOCALAPPDATA,
    "Programs",
    "Openscreen",
    "Openscreen.exe",
  );
}

/** Parses one output line; anything but a JSON object with `event` is null. */
export function parseOpenscreenLine(line: string): OpenscreenEvent | null {
  const text = line.trim();
  if (!text.startsWith("{")) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      typeof (value as { event?: unknown }).event === "string"
    )
      return value as OpenscreenEvent;
  } catch {
    // not JSON
  }
  return null;
}

const control = /[\u0000-\u001f\u007f]/gu;
function clean(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(control, " ").trim().slice(0, max);
  return text.length > 0 ? text : null;
}

/** A short message from OpenScreen that is safe to show. */
function reason(value: unknown): string {
  return clean(value, 200) ?? "no reason given";
}

export function parseOpenscreenSources(
  events: readonly OpenscreenEvent[],
): OpenscreenSourcesView {
  const done = [...events].reverse().find((item) => item.event === "done");
  if (!done || done.success !== true)
    throw new OpenscreenError(
      `OpenScreen could not list its sources: ${reason((events.findLast((e) => e.event === "error") ?? done)?.message)}`,
    );
  const sources = (done.sources ?? {}) as Record<string, unknown>;
  const list = (value: unknown): Record<string, unknown>[] =>
    Array.isArray(value)
      ? value.filter(
          (item): item is Record<string, unknown> =>
            item !== null && typeof item === "object",
        )
      : [];
  const displays: OpenscreenSourcesView["displays"] = [];
  for (const item of list(sources.displays).slice(0, 32)) {
    const id = clean(item.id, 100);
    const name = clean(item.name, 300);
    if (
      id &&
      name &&
      typeof item.index === "number" &&
      Number.isInteger(item.index) &&
      item.index >= 0 &&
      item.index <= 31
    )
      displays.push({ index: item.index, id, name });
  }
  const windows: OpenscreenSourcesView["windows"] = [];
  for (const item of list(sources.windows).slice(0, 200)) {
    const id = clean(item.id, 200);
    const name = clean(item.name, 300);
    if (id && name) windows.push({ id, name });
  }
  const microphones: OpenscreenSourcesView["microphones"] = [];
  for (const item of list(sources.microphones).slice(0, 64)) {
    const text = clean(item.label, 200);
    if (text) microphones.push({ label: text });
  }
  return { displays, windows, microphones };
}

interface Session {
  child: ChildProcessWithoutNullStreams;
  /** Settles when the process has exited; never rejects. */
  exited: Promise<{
    code: number | null;
    done: OpenscreenEvent | null;
    error: string | null;
  }>;
}

export class OpenscreenRecorder {
  readonly #options: OpenscreenOptions;
  #state: OpenscreenView["state"] = "ready";
  #session: Session | null = null;
  #imported: OpenscreenImported | null = null;
  #message: string | null = null;

  constructor(options: OpenscreenOptions) {
    this.#options = options;
  }

  #executable(): string | null {
    return (
      this.#options.executable ??
      defaultOpenscreenExecutable(
        this.#options.platform ?? process.platform,
        this.#options.env ?? process.env,
      )
    );
  }

  async #require(): Promise<string> {
    const executable = this.#executable();
    if (executable) {
      try {
        await access(executable);
        return executable;
      } catch {
        // fall through
      }
    }
    throw new OpenscreenError("OpenScreen is not installed");
  }

  async status(): Promise<OpenscreenView> {
    const installed = await this.#require().then(
      () => true,
      () => false,
    );
    return this.#view(installed);
  }

  #view(installed = true): OpenscreenView {
    return {
      state: installed ? this.#state : "missing",
      installed,
      imported: this.#imported,
      message: this.#message,
    };
  }

  #launch(args: readonly string[], executable: string): Session {
    const child = spawn(
      executable,
      [...(this.#options.prefixArgs ?? []), ...args],
      { shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
    );
    // A closed pipe after the process ended is not an error to surface.
    child.stdin.on("error", () => undefined);
    let done: OpenscreenEvent | null = null;
    let error: string | null = null;
    let buffer = "";
    const feed = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      if (buffer.length > 4 * 1024 * 1024) buffer = buffer.slice(-65_536);
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const parsed = parseOpenscreenLine(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
        if (!parsed) continue;
        if (parsed.event === "done") done = parsed;
        if (parsed.event === "error") error = reason(parsed.message);
        child.emit("openscreen-event", parsed);
      }
    };
    child.stdout.on("data", feed);
    child.stderr.on("data", () => undefined);
    const exited = new Promise<{
      code: number | null;
      done: OpenscreenEvent | null;
      error: string | null;
    }>((resolve) => {
      child.on("error", (spawnError) => {
        error = reason(spawnError.message);
        resolve({ code: null, done, error });
      });
      child.on("close", (code) => {
        const last = parseOpenscreenLine(buffer);
        if (last?.event === "done") done = last;
        resolve({ code, done, error });
      });
    });
    return { child, exited };
  }

  async sources(): Promise<OpenscreenSourcesView> {
    const executable = await this.#require();
    const session = this.#launch(["sources", "--json"], executable);
    session.child.stdin.end();
    const events: OpenscreenEvent[] = [];
    session.child.on("openscreen-event", (event: OpenscreenEvent) =>
      events.push(event),
    );
    const timer = setTimeout(
      () => session.child.kill("SIGKILL"),
      this.#options.sourcesTimeoutMs ?? 30_000,
    );
    const result = await session.exited;
    clearTimeout(timer);
    if (result.done) events.push(result.done);
    return parseOpenscreenSources(events);
  }

  async start(request: OpenscreenStartRequest): Promise<OpenscreenView> {
    if (this.#session || this.#state === "saving")
      throw new OpenscreenError("An OpenScreen recording is already running.");
    const executable = await this.#require();
    await mkdir(this.#options.workRoot, { recursive: true, mode: 0o700 });
    const project = path.join(
      this.#options.workRoot,
      `${randomUUID()}.openscreen`,
    );
    const args = ["record"];
    if (request.display !== undefined)
      args.push("--display", String(request.display));
    else if (request.window !== undefined)
      args.push("--window", request.window);
    if (request.mic_device !== undefined)
      args.push("--mic-device", request.mic_device);
    if (request.system_audio) args.push("--system-audio");
    args.push("--project", project, "--json");
    const session = this.#launch(args, executable);
    // Started when OpenScreen says so; an error or early exit is a failure.
    const startFailure = await new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => {
        session.child.kill("SIGKILL");
        resolve("it did not start in time");
      }, this.#options.startTimeoutMs ?? 30_000);
      const settle = (value: string | null) => {
        clearTimeout(timer);
        session.child.off("openscreen-event", onEvent);
        resolve(value);
      };
      const onEvent = (event: OpenscreenEvent) => {
        // `started` comes before the capture is live (about three seconds
        // earlier on one machine); its log line says when it truly is. A
        // version without that line is trusted after a short grace.
        if (event.event === "started")
          setTimeout(() => settle(null), this.#options.liveGraceMs ?? 15_000);
        else if (
          event.event === "log" &&
          /^recording started/iu.test(String(event.message ?? ""))
        )
          settle(null);
        else if (event.event === "error") settle(reason(event.message));
      };
      session.child.on("openscreen-event", onEvent);
      void session.exited.then((result) =>
        settle(result.error ?? "it stopped before recording began"),
      );
    });
    if (startFailure !== null) {
      session.child.kill("SIGKILL");
      this.#message = `OpenScreen could not start recording: ${startFailure}`;
      throw new OpenscreenError(this.#message);
    }
    this.#session = session;
    this.#state = "recording";
    this.#message = null;
    // A recording that ends by itself (a duration, a closed window) still
    // finishes through stop(), which collects its result.
    return this.#view();
  }

  async stop(): Promise<OpenscreenView> {
    const session = this.#session;
    if (!session || this.#state !== "recording") return this.#view();
    this.#session = null;
    this.#state = "saving";
    try {
      session.child.stdin.write("stop\n");
      const wait = this.#options.stopWaitMs ?? 60_000;
      let timer: NodeJS.Timeout | undefined;
      const result = await Promise.race([
        session.exited,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), wait);
        }),
      ]);
      clearTimeout(timer);
      let finished = result;
      if (!finished) {
        session.child.kill("SIGTERM");
        finished = await Promise.race([
          session.exited,
          new Promise<null>((resolve) =>
            setTimeout(() => resolve(null), 10_000),
          ),
        ]);
        if (!finished) {
          session.child.kill("SIGKILL");
          throw new OpenscreenError(
            "OpenScreen did not finish saving the recording.",
          );
        }
      }
      const done = finished.done;
      if (finished.code !== 0 || !done || done.success !== true)
        throw new OpenscreenError(
          `OpenScreen could not finish the recording: ${finished.error ?? reason((done as OpenscreenEvent | null)?.message)}`,
        );
      const video = done.screenVideoPath;
      if (typeof video !== "string" || !path.isAbsolute(video))
        throw new OpenscreenError(
          "OpenScreen did not report where it saved the recording.",
        );
      const info = await stat(video).catch(() => null);
      if (!info?.isFile() || info.size === 0)
        throw new OpenscreenError(
          "OpenScreen's recording file is missing or empty.",
        );
      const cursor =
        typeof done.cursorDataPath === "string" &&
        path.isAbsolute(done.cursorDataPath)
          ? done.cursorDataPath
          : null;
      this.#imported = await this.#options.importRecording({
        path: video,
        cursorPath: cursor,
        durationMs:
          typeof done.durationMs === "number" && done.durationMs >= 0
            ? done.durationMs
            : 0,
      });
      this.#message = null;
    } catch (error) {
      this.#message =
        error instanceof OpenscreenError
          ? error.message
          : "The OpenScreen recording could not be brought into the library.";
      this.#state = "ready";
      if (error instanceof OpenscreenError) throw error;
      throw new OpenscreenError(this.#message);
    }
    this.#state = "ready";
    return this.#view();
  }

  /** For app shutdown: ends a running recording without importing it. */
  async dispose(): Promise<void> {
    const session = this.#session;
    this.#session = null;
    if (!session) return;
    session.child.stdin.write("stop\n");
    await Promise.race([
      session.exited,
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
    session.child.kill("SIGTERM");
    this.#state = "ready";
  }
}
