import { createHash, randomUUID } from "node:crypto";
import {
  cleanMarkerNote,
  markerLimits,
  type RecordingMarker,
} from "../../domain/src/recording-markers.ts";
import {
  assertObsPort,
  obsDefaultPort,
  type ObsChapterMode,
  type ObsImported,
  type ObsView,
} from "../../domain/src/obs-bridge.ts";

/**
 * The optional OBS bridge (roadmap B6, decision U-003): a small obs-websocket
 * v5 client for the OBS the person already runs on this computer. It starts,
 * pauses, resumes and stops OBS's recording, keeps Urushi's own markers (and
 * asks OBS for a chapter where it can), and hands the finished file to the
 * importer. Protocol: github.com/obsproject/obs-websocket docs/generated/protocol.md.
 *
 * Only 127.0.0.1 is ever contacted. The password is the person's OBS setting;
 * it is used for the SHA-256 challenge answer only, and no error, view or log
 * line made here contains it. The transport is Node's built-in WebSocket
 * client (no `ws` package is a dependency).
 */

const opHello = 0;
const opIdentify = 1;
const opIdentified = 2;
const opEvent = 5;
const opRequest = 6;
const opRequestResponse = 7;
/** Event subscription mask: Outputs (1 << 6) is all this client needs. */
const subscribeOutputs = 1 << 6;
const rpcVersion = 1;
const subprotocol = "obswebsocket.json";
/** obs-websocket's close code for a wrong password. */
const closeAuthenticationFailed = 4009;

/** A sentence that may be shown to the person as it is. */
export class ObsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ObsError";
  }
}

/** OBS answered a request with a failure status. */
class ObsRequestFailed extends Error {
  readonly code: number;
  constructor(type: string, code: number) {
    super(`OBS refused ${type} (code ${code}).`);
    this.name = "ObsRequestFailed";
    this.code = code;
  }
}

/** The only hosts the bridge will contact. */
export function isLoopbackHost(host: string): boolean {
  return host === "127.0.0.1" || host === "[::1]" || host === "::1";
}

/**
 * The answer to OBS's challenge: base64(sha256(base64(sha256(password +
 * salt)) + challenge)).
 */
export function obsAuthentication(
  password: string,
  salt: string,
  challenge: string,
): string {
  const secret = createHash("sha256")
    .update(password + salt)
    .digest("base64");
  return createHash("sha256")
    .update(secret + challenge)
    .digest("base64");
}

export interface ObsFinishedRecording {
  /** The file OBS wrote (read-only for Urushi; the importer copies it). */
  path: string;
  /** Markers made during the recording, in media time and in order. */
  markers: RecordingMarker[];
}

export interface ObsBridgeOptions {
  /** Defaults to 127.0.0.1; anything that is not this computer is refused. */
  host?: string;
  /** The saved OBS password, when the connect call gives none. */
  savedPassword?: () => Promise<string | null>;
  /** Brings a finished OBS file into the library with its markers. */
  importRecording: (finished: ObsFinishedRecording) => Promise<ObsImported>;
  /** Test seam: the WebSocket class. */
  webSocket?: typeof WebSocket;
  connectTimeoutMs?: number;
  requestTimeoutMs?: number;
  /** How long Stop waits for OBS to report the finished file. */
  stopWaitMs?: number;
  /** Waits before each reconnect try after a lost connection. */
  reconnectDelaysMs?: readonly number[];
  now?: () => number;
}

interface Session {
  markers: RecordingMarker[];
  startedAt: number;
  pausedAt: number | null;
  pausedTotalMs: number;
  chapters: ObsChapterMode;
}

interface Pending {
  resolve(value: Record<string, unknown>): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export class ObsBridge {
  private readonly options: ObsBridgeOptions;
  private readonly host: string;
  private readonly now: () => number;
  private readonly Socket: typeof WebSocket;
  private port = obsDefaultPort;
  private socket: WebSocket | null = null;
  private identified = false;
  private connecting: Promise<ObsView> | null = null;
  /** The person wants the bridge on; a lost connection is retried. */
  private wanted = false;
  private reconnecting = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private obsVersion: string | null = null;
  private hasPassword = false;
  private session: Session | null = null;
  private saving = false;
  private finishing: Promise<void> | null = null;
  private imported: ObsImported | null = null;
  private message: string | null = null;
  private readonly pending = new Map<string, Pending>();
  private readonly watchers = new Set<() => void>();

  constructor(options: ObsBridgeOptions) {
    this.options = options;
    this.host = options.host ?? "127.0.0.1";
    if (!isLoopbackHost(this.host))
      throw new ObsError("The OBS bridge only connects to this computer.");
    this.now = options.now ?? Date.now;
    this.Socket = options.webSocket ?? WebSocket;
  }

  /** True while an OBS recording is being kept (the mark hotkey goes to OBS). */
  active(): boolean {
    return this.identified && this.session !== null && !this.saving;
  }

  view(): ObsView {
    const state: ObsView["state"] = this.identified
      ? this.saving || this.finishing
        ? "saving"
        : this.session
          ? this.session.pausedAt !== null
            ? "paused"
            : "recording"
          : "ready"
      : this.connecting || this.reconnecting
        ? "connecting"
        : "off";
    return {
      state,
      connected: this.identified,
      port: this.port,
      password_saved: this.hasPassword,
      obs_version: this.obsVersion,
      markers: this.session?.markers.length ?? 0,
      chapter_markers: this.session?.chapters ?? "unknown",
      imported: this.imported,
      message: this.message,
    };
  }

  async status(): Promise<ObsView> {
    if (!this.identified) this.hasPassword = await this.saved();
    return this.view();
  }

  private async saved(): Promise<boolean> {
    try {
      return (await this.options.savedPassword?.()) != null;
    } catch {
      return false;
    }
  }

  /**
   * Connects and identifies. `password` is used for this attempt only; the
   * caller keeps it (or not). Without one, the saved password is tried when
   * OBS asks for it.
   */
  connect(
    request: { port?: number; password?: string | null } = {},
  ): Promise<ObsView> {
    if (this.identified) return Promise.resolve(this.view());
    if (this.connecting) return this.connecting;
    const port = request.port ?? this.port;
    assertObsPort(port);
    this.port = port;
    this.wanted = true;
    this.message = null;
    const attempt = this.open(request.password ?? null)
      .then(() => this.view())
      .catch((error: unknown) => {
        this.wanted = false;
        this.message = this.userMessage(error);
        throw error instanceof ObsError ? error : new ObsError(this.message);
      })
      .finally(() => {
        this.connecting = null;
      });
    this.connecting = attempt;
    return attempt;
  }

  private userMessage(error: unknown): string {
    return error instanceof ObsError
      ? error.message
      : "OBS could not be reached.";
  }

  private async open(given: string | null): Promise<void> {
    const socket = await this.dial();
    this.socket = socket;
    const hello = await new Promise<Record<string, unknown>>(
      (resolve, reject) => {
        const timer = setTimeout(
          () => reject(new ObsError("OBS did not answer.")),
          this.options.connectTimeoutMs ?? 5000,
        );
        const fail = () => {
          clearTimeout(timer);
          reject(new ObsError("OBS closed the connection."));
        };
        socket.addEventListener("close", fail, { once: true });
        socket.addEventListener("message", (event) => {
          const message = this.parse(event.data);
          if (message?.op !== opHello) return;
          clearTimeout(timer);
          socket.removeEventListener("close", fail);
          resolve(record(message.d) ?? {});
        });
      },
    ).catch((error: unknown) => {
      this.drop(socket);
      throw error;
    });
    const identify: Record<string, unknown> = {
      rpcVersion,
      eventSubscriptions: subscribeOutputs,
    };
    const authentication = record(hello.authentication);
    if (authentication) {
      const password = given ?? (await this.options.savedPassword?.()) ?? null;
      if (
        password === null ||
        typeof authentication.salt !== "string" ||
        typeof authentication.challenge !== "string"
      ) {
        this.drop(socket);
        throw new ObsError(
          "OBS asks for its WebSocket password. Enter it to connect.",
        );
      }
      identify.authentication = obsAuthentication(
        password,
        authentication.salt,
        authentication.challenge,
      );
      this.hasPassword = true;
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new ObsError("OBS did not answer.")),
        this.options.connectTimeoutMs ?? 5000,
      );
      socket.addEventListener(
        "close",
        (event) => {
          clearTimeout(timer);
          reject(
            new ObsError(
              event.code === closeAuthenticationFailed
                ? "OBS did not accept the password."
                : "OBS closed the connection.",
            ),
          );
        },
        { once: true },
      );
      socket.addEventListener("message", (event) => {
        const message = this.parse(event.data);
        if (message?.op !== opIdentified) return;
        clearTimeout(timer);
        resolve();
      });
      socket.send(JSON.stringify({ op: opIdentify, d: identify }));
    }).catch((error: unknown) => {
      this.drop(socket);
      throw error;
    });
    this.identified = true;
    const version = hello.obsStudioVersion;
    this.obsVersion =
      typeof version === "string" && version.length <= 40 ? version : null;
    socket.addEventListener("message", (event) => this.onMessage(event.data));
    socket.addEventListener("close", () => this.onClosed(socket), {
      once: true,
    });
    await this.sync().catch(() => undefined);
    this.changed();
  }

  private dial(): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      let socket: WebSocket;
      try {
        socket = new this.Socket(
          `ws://${this.host.includes(":") && !this.host.startsWith("[") ? `[${this.host}]` : this.host}:${this.port}`,
          subprotocol,
        );
      } catch {
        reject(new ObsError("OBS could not be reached."));
        return;
      }
      const timer = setTimeout(() => {
        this.drop(socket);
        reject(new ObsError("OBS did not answer. Is it running?"));
      }, this.options.connectTimeoutMs ?? 5000);
      socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve(socket);
        },
        { once: true },
      );
      socket.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(
            new ObsError(
              "OBS could not be reached. Is it running, with its WebSocket server on?",
            ),
          );
        },
        { once: true },
      );
    });
  }

  private drop(socket: WebSocket): void {
    if (this.socket === socket) this.socket = null;
    try {
      socket.close();
    } catch {
      // Already closed.
    }
  }

  private parse(data: unknown): { op: number; d?: unknown } | null {
    if (typeof data !== "string" || data.length > 1_000_000) return null;
    try {
      const value = record(JSON.parse(data));
      return value && typeof value.op === "number"
        ? { op: value.op, d: value.d }
        : null;
    } catch {
      return null;
    }
  }

  /** Asks OBS what it is doing now, so a connect mid-recording is right. */
  private async sync(): Promise<void> {
    const status = await this.request("GetRecordStatus");
    const active = status.outputActive === true;
    if (active && !this.session) {
      this.beginSession(
        typeof status.outputDuration === "number" ? status.outputDuration : 0,
      );
      if (status.outputPaused === true) this.session!.pausedAt = this.now();
    } else if (!active && this.session) {
      this.session = null;
      this.message =
        "OBS stopped recording while Urushi was not connected, so that recording was not imported.";
    }
  }

  private onClosed(socket: WebSocket): void {
    if (this.socket !== socket) return;
    this.socket = null;
    this.identified = false;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new ObsError("The connection to OBS was lost."));
      this.pending.delete(id);
    }
    if (!this.wanted) {
      this.changed();
      return;
    }
    this.message = "The connection to OBS was lost. Reconnecting.";
    void this.reconnect();
    this.changed();
  }

  private async reconnect(): Promise<void> {
    if (this.reconnecting) return;
    this.reconnecting = true;
    const delays = this.options.reconnectDelaysMs ?? [1000, 2000, 4000];
    try {
      for (const delay of delays) {
        await new Promise<void>((resolve) => {
          this.reconnectTimer = setTimeout(resolve, delay);
          this.reconnectTimer.unref?.();
        });
        this.reconnectTimer = null;
        if (!this.wanted) return;
        try {
          await this.open(null);
          this.message = null;
          if (!this.wanted) await this.disconnect();
          return;
        } catch {
          // Try again after the next wait.
        }
      }
      this.wanted = false;
      this.session = null;
      this.saving = false;
      this.message = "The connection to OBS was lost.";
    } finally {
      this.reconnecting = false;
      this.changed();
    }
  }

  /** Closes the connection. A recording running in OBS is left running. */
  async disconnect(): Promise<ObsView> {
    this.wanted = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const socket = this.socket;
    this.socket = null;
    this.identified = false;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new ObsError("The connection to OBS was closed."));
      this.pending.delete(id);
    }
    if (socket) {
      try {
        socket.close();
      } catch {
        // Already closed.
      }
    }
    // The markers of a recording OBS keeps running cannot be placed later.
    this.session = null;
    this.saving = false;
    this.message = null;
    this.changed();
    return this.view();
  }

  private request(
    type: string,
    data?: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const socket = this.socket;
    if (!socket || !this.identified)
      return Promise.reject(new ObsError("Connect to OBS first."));
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new ObsError("OBS did not answer in time."));
      }, this.options.requestTimeoutMs ?? 10_000);
      this.pending.set(id, { resolve, reject, timer });
      try {
        socket.send(
          JSON.stringify({
            op: opRequest,
            d: {
              requestType: type,
              requestId: id,
              ...(data ? { requestData: data } : {}),
            },
          }),
        );
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new ObsError("OBS could not be reached."));
      }
    });
  }

  private onMessage(data: unknown): void {
    const message = this.parse(data);
    if (!message) return;
    const body = record(message.d);
    if (!body) return;
    if (message.op === opRequestResponse) {
      const id = body.requestId;
      const pending = typeof id === "string" ? this.pending.get(id) : undefined;
      if (!pending || typeof id !== "string") return;
      this.pending.delete(id);
      clearTimeout(pending.timer);
      const status = record(body.requestStatus);
      if (status?.result === true)
        pending.resolve(record(body.responseData) ?? {});
      else
        pending.reject(
          new ObsRequestFailed(
            typeof body.requestType === "string"
              ? body.requestType.slice(0, 40)
              : "the request",
            typeof status?.code === "number" ? status.code : 0,
          ),
        );
      return;
    }
    if (message.op === opEvent && body.eventType === "RecordStateChanged") {
      const event = record(body.eventData);
      if (event) this.onRecordState(event);
    }
  }

  private beginSession(offsetMs = 0): void {
    this.session = {
      markers: [],
      startedAt: this.now() - Math.max(0, offsetMs),
      pausedAt: null,
      pausedTotalMs: 0,
      chapters: "unknown",
    };
    this.saving = false;
  }

  private onRecordState(event: Record<string, unknown>): void {
    switch (event.outputState) {
      case "OBS_WEBSOCKET_OUTPUT_STARTED":
        if (!this.session) this.beginSession();
        this.message = null;
        break;
      case "OBS_WEBSOCKET_OUTPUT_PAUSED":
        if (this.session && this.session.pausedAt === null)
          this.session.pausedAt = this.now();
        break;
      case "OBS_WEBSOCKET_OUTPUT_RESUMED":
        if (this.session?.pausedAt != null) {
          this.session.pausedTotalMs += this.now() - this.session.pausedAt;
          this.session.pausedAt = null;
        }
        break;
      case "OBS_WEBSOCKET_OUTPUT_STOPPING":
        if (this.session) this.saving = true;
        break;
      case "OBS_WEBSOCKET_OUTPUT_STOPPED":
        void this.finish(
          typeof event.outputPath === "string" ? event.outputPath : null,
        );
        break;
      default:
        return;
    }
    this.changed();
  }

  /** Ends the session and imports the file; once, whichever signal comes first. */
  private finish(path: string | null): Promise<void> {
    if (this.finishing) return this.finishing;
    const session = this.session;
    if (!session) return Promise.resolve();
    this.session = null;
    this.saving = false;
    const work = (async () => {
      if (!path) {
        this.message = "OBS did not report where it saved the recording.";
        return;
      }
      try {
        this.imported = await this.options.importRecording({
          path,
          markers: session.markers,
        });
        this.message = null;
      } catch (error) {
        this.message =
          error instanceof Error && error.name === "UserFacingError"
            ? error.message
            : "The OBS recording could not be imported. The file is still where OBS saved it.";
      }
    })().finally(() => {
      this.finishing = null;
      this.changed();
    });
    this.finishing = work;
    return work;
  }

  private changed(): void {
    for (const watcher of [...this.watchers]) watcher();
  }

  private async waitFor(
    condition: () => boolean,
    timeoutMs: number,
  ): Promise<boolean> {
    if (condition()) return true;
    return new Promise<boolean>((resolve) => {
      const done = (value: boolean) => {
        clearTimeout(timer);
        this.watchers.delete(check);
        resolve(value);
      };
      const check = () => {
        if (condition()) done(true);
      };
      const timer = setTimeout(() => done(false), timeoutMs);
      this.watchers.add(check);
    });
  }

  private async command(
    type: string,
    failed: string,
  ): Promise<Record<string, unknown>> {
    try {
      return await this.request(type);
    } catch (error) {
      if (error instanceof ObsRequestFailed) throw new ObsError(failed);
      throw error;
    }
  }

  async start(): Promise<ObsView> {
    if (this.finishing) throw new ObsError("OBS is still saving a recording.");
    await this.command("StartRecord", "OBS could not start recording.");
    if (!this.session) this.beginSession();
    this.message = null;
    this.changed();
    return this.view();
  }

  async pause(): Promise<ObsView> {
    if (!this.session) throw new ObsError("OBS is not recording.");
    await this.command("PauseRecord", "OBS could not pause the recording.");
    this.onRecordState({ outputState: "OBS_WEBSOCKET_OUTPUT_PAUSED" });
    return this.view();
  }

  async resume(): Promise<ObsView> {
    if (!this.session) throw new ObsError("OBS is not recording.");
    await this.command("ResumeRecord", "OBS could not resume the recording.");
    this.onRecordState({ outputState: "OBS_WEBSOCKET_OUTPUT_RESUMED" });
    return this.view();
  }

  /**
   * Stops OBS's recording and returns once the finished file is imported.
   * The file path comes from OBS's RecordStateChanged event; the StopRecord
   * reply's path is the fallback when the event does not arrive in time.
   */
  async stop(): Promise<ObsView> {
    if (!this.session && !this.finishing)
      throw new ObsError("OBS is not recording.");
    const reply = await this.command(
      "StopRecord",
      "OBS could not stop the recording.",
    );
    if (this.session) this.saving = true;
    this.changed();
    const seen = await this.waitFor(
      () => this.session === null,
      this.options.stopWaitMs ?? 15_000,
    );
    if (!seen && this.session)
      await this.finish(
        typeof reply.outputPath === "string" ? reply.outputPath : null,
      );
    await this.finishing;
    return this.view();
  }

  /**
   * Adds a marker at the recording's current time. Urushi always keeps its
   * own marker; OBS is also asked for a chapter (OBS 30.2 and later, hybrid
   * MP4 only), and when it cannot, the marker stays in Urushi alone.
   */
  async mark(note: string | null = null): Promise<ObsView> {
    const session = this.session;
    if (!session || !this.identified || this.saving) return this.view();
    const cleaned = cleanMarkerNote(note);
    if (session.markers.length >= markerLimits.perTake) return this.view();
    let timeUs: number;
    try {
      const status = await this.request("GetRecordStatus");
      if (typeof status.outputDuration !== "number")
        throw new ObsError("No duration.");
      timeUs = Math.round(status.outputDuration * 1000);
    } catch {
      const end = session.pausedAt ?? this.now();
      timeUs = Math.round(
        (end - session.startedAt - session.pausedTotalMs) * 1000,
      );
    }
    if (this.session !== session) return this.view();
    const last = session.markers.at(-1)?.timeUs ?? 0;
    session.markers.push({
      timeUs: Math.max(last, Math.max(0, timeUs)),
      note: cleaned,
    });
    if (session.chapters !== "urushi_only") {
      try {
        await this.request(
          "CreateRecordChapter",
          cleaned ? { chapterName: cleaned } : undefined,
        );
        session.chapters = "embedded";
      } catch (error) {
        if (error instanceof ObsRequestFailed) session.chapters = "urushi_only";
      }
    }
    this.changed();
    return this.view();
  }
}
