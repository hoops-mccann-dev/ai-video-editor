import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";

/**
 * A stand-in obs-websocket v5 server for tests: a minimal RFC 6455 server on
 * 127.0.0.1 (the repository has no `ws` dependency) that speaks Hello,
 * Identify (with the SHA-256 challenge), requests and RecordStateChanged
 * events the way OBS 30+ does. It never touches a real OBS.
 */

const guid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export interface MockObsOptions {
  /** Require this password (Hello carries a challenge); omit for none. */
  password?: string;
  /** CreateRecordChapter works (OBS 30.2+, hybrid MP4). */
  chapters?: boolean;
  /** Request types the server never answers. */
  silent?: string[];
  /** The path StopRecord and the STOPPED event report. */
  outputPath?: string;
  /** Leave the STOPPED event out of StopRecord (the reply path is the fallback). */
  noStoppedEvent?: boolean;
}

interface Client {
  socket: Duplex;
  identified: boolean;
}

function frame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length;
  const head =
    length < 126
      ? Buffer.from([0x80 | opcode, length])
      : Buffer.from([0x80 | opcode, 126, length >> 8, length & 255]);
  return Buffer.concat([head, payload]);
}

export class MockObs {
  readonly options: MockObsOptions;
  /** Every request type received, in order. */
  readonly requests: { type: string; id: string; data: unknown }[] = [];
  /** Every raw text frame received from the client. */
  readonly raw: string[] = [];
  /** Wrong-password attempts the server turned away. */
  rejected = 0;
  /** Recording state, as OBS holds it. */
  active = false;
  paused = false;
  durationMs = 0;
  private readonly server: Server;
  private readonly clients = new Set<Client>();
  private readonly challenge = "Zm9vYmFyY2hhbGxlbmdl";
  private readonly salt = "c2FsdHNhbHRzYWx0";
  port = 0;

  constructor(options: MockObsOptions = {}) {
    this.options = options;
    this.server = createServer((_request, response) => {
      response.statusCode = 426;
      response.end();
    });
    this.server.on("upgrade", (request, socket: Duplex) => {
      const key = request.headers["sec-websocket-key"];
      if (typeof key !== "string") {
        socket.destroy();
        return;
      }
      const accept = createHash("sha1")
        .update(key + guid)
        .digest("base64");
      const offered = String(request.headers["sec-websocket-protocol"] ?? "");
      socket.write(
        [
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${accept}`,
          ...(offered.includes("obswebsocket.json")
            ? ["Sec-WebSocket-Protocol: obswebsocket.json"]
            : []),
          "",
          "",
        ].join("\r\n"),
      );
      this.attach(socket);
    });
  }

  async listen(): Promise<number> {
    await new Promise<void>((resolve) =>
      this.server.listen(0, "127.0.0.1", resolve),
    );
    this.port = (this.server.address() as AddressInfo).port;
    return this.port;
  }

  async close(): Promise<void> {
    this.dropAll();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** Cuts every connection without a close frame (OBS crashed or quit). */
  dropAll(): void {
    for (const client of this.clients) client.socket.destroy();
    this.clients.clear();
  }

  private send(client: Client, message: unknown): void {
    client.socket.write(frame(1, Buffer.from(JSON.stringify(message))));
  }

  /** Pushes a RecordStateChanged event to every identified client. */
  event(outputState: string, outputPath: string | null = null): void {
    for (const client of this.clients)
      if (client.identified)
        this.send(client, {
          op: 5,
          d: {
            eventType: "RecordStateChanged",
            eventIntent: 64,
            eventData: {
              outputActive: outputState.endsWith("STARTED"),
              outputState,
              outputPath,
            },
          },
        });
  }

  private attach(socket: Duplex): void {
    const client: Client = { socket, identified: false };
    this.clients.add(client);
    let buffer = Buffer.alloc(0);
    socket.on("close", () => this.clients.delete(client));
    socket.on("error", () => undefined);
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (buffer.length < 2) return;
        const opcode = buffer[0]! & 15;
        let length = buffer[1]! & 127;
        let offset = 2;
        if (length === 126) {
          if (buffer.length < 4) return;
          length = buffer.readUInt16BE(2);
          offset = 4;
        }
        if (buffer.length < offset + 4 + length) return;
        const mask = buffer.subarray(offset, offset + 4);
        const payload = Buffer.from(
          buffer.subarray(offset + 4, offset + 4 + length),
        );
        for (let index = 0; index < payload.length; index += 1)
          payload[index] = payload[index]! ^ mask[index % 4]!;
        buffer = buffer.subarray(offset + 4 + length);
        if (opcode === 8) {
          socket.end(frame(8, payload.subarray(0, 2)));
          return;
        }
        if (opcode === 1) this.receive(client, payload.toString("utf8"));
      }
    });
    const hello: Record<string, unknown> = {
      obsStudioVersion: "32.2.1",
      obsWebSocketVersion: "5.5.6",
      rpcVersion: 1,
    };
    if (this.options.password !== undefined)
      hello.authentication = { challenge: this.challenge, salt: this.salt };
    this.send(client, { op: 0, d: hello });
  }

  private close4009(client: Client): void {
    const code = Buffer.alloc(2);
    code.writeUInt16BE(4009);
    client.socket.end(frame(8, code));
  }

  private receive(client: Client, text: string): void {
    this.raw.push(text);
    const message = JSON.parse(text) as {
      op: number;
      d: Record<string, unknown> & { authentication?: string };
    };
    if (message.op === 1) {
      if (this.options.password !== undefined) {
        const secret = createHash("sha256")
          .update(this.options.password + this.salt)
          .digest("base64");
        const expected = createHash("sha256")
          .update(secret + this.challenge)
          .digest("base64");
        if (message.d.authentication !== expected) {
          this.rejected += 1;
          this.close4009(client);
          return;
        }
      }
      client.identified = true;
      this.send(client, { op: 2, d: { negotiatedRpcVersion: 1 } });
      return;
    }
    if (message.op !== 6 || !client.identified) return;
    const {
      requestType: type,
      requestId: id,
      requestData: data,
    } = message.d as {
      requestType: string;
      requestId: string;
      requestData: unknown;
    };
    this.requests.push({ type, id, data });
    if (this.options.silent?.includes(type)) return;
    const answer = (
      result: boolean,
      code: number,
      responseData?: Record<string, unknown>,
    ) =>
      this.send(client, {
        op: 7,
        d: {
          requestType: type,
          requestId: id,
          requestStatus: { result, code },
          ...(responseData ? { responseData } : {}),
        },
      });
    const path = this.options.outputPath ?? null;
    switch (type) {
      case "GetRecordStatus":
        answer(true, 100, {
          outputActive: this.active,
          outputPaused: this.paused,
          outputDuration: this.durationMs,
          outputBytes: 0,
          outputTimecode: "00:00:00.000",
        });
        return;
      case "StartRecord":
        this.active = true;
        answer(true, 100);
        this.event("OBS_WEBSOCKET_OUTPUT_STARTING");
        this.event("OBS_WEBSOCKET_OUTPUT_STARTED");
        return;
      case "PauseRecord":
        this.paused = true;
        answer(true, 100);
        this.event("OBS_WEBSOCKET_OUTPUT_PAUSED");
        return;
      case "ResumeRecord":
        this.paused = false;
        answer(true, 100);
        this.event("OBS_WEBSOCKET_OUTPUT_RESUMED");
        return;
      case "StopRecord":
        this.active = false;
        this.paused = false;
        answer(true, 100, { outputPath: path });
        this.event("OBS_WEBSOCKET_OUTPUT_STOPPING");
        if (!this.options.noStoppedEvent)
          this.event("OBS_WEBSOCKET_OUTPUT_STOPPED", path);
        return;
      case "CreateRecordChapter":
        if (this.options.chapters) answer(true, 100);
        else answer(false, 702);
        return;
      default:
        answer(false, 204);
    }
  }
}
