/**
 * A local stand-in for the Google endpoints the YouTube upload uses: the
 * OAuth page and token/revoke endpoints (PKCE checked), the resumable upload
 * (session, chunks, status query) and the thumbnail endpoint. Tests and the
 * native test talk to it over loopback; nothing here reaches Google.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

export interface MockUpload {
  id: string;
  videoId: string;
  resource: Record<string, unknown> | null;
  query: URLSearchParams;
  declaredLength: number;
  declaredType: string;
  received: Buffer[];
  receivedBytes: number;
  done: boolean;
  /** The sizes of the chunks the server accepted, in order. */
  chunkSizes: number[];
}

export interface MockFaults {
  /** Chunk requests (0-based, counted over all requests) answered 503 before storing. */
  fiveHundredOn?: Set<number>;
  /** Chunk requests whose bytes are stored but whose answer is lost. */
  dropAfterStoreOn?: Set<number>;
  /** Answer 503 to every chunk request until cleared. */
  alwaysFail?: boolean;
  /** The next status query says the session is gone. */
  expireOnNextQuery?: boolean;
  /** Hold chunk requests until released (to test cancel). */
  stallChunks?: boolean;
  /** Refresh requests fail with invalid_grant. */
  revoked?: boolean;
  /** The thumbnail endpoint answers 403. */
  thumbnailForbidden?: boolean;
  /** YouTube answers private whatever was asked (a project it has not approved). */
  keepPrivate?: boolean;
  /** The session start is refused with this error reason (403). */
  startRefusal?: string;
}

export interface MockGoogle {
  base: string;
  endpoints: {
    auth: string;
    token: string;
    revoke: string;
    upload: string;
    thumbnail: string;
  };
  faults: MockFaults;
  uploads: MockUpload[];
  thumbnails: Array<{ videoId: string; bytes: Buffer; authorization: string }>;
  tokenRequests: Array<Record<string, string>>;
  revokes: string[];
  authRequests: Array<Record<string, string>>;
  chunkRequests: number;
  releaseStalled(): void;
  close(): Promise<void>;
}

function form(body: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(body));
}

async function readAll(request: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return Buffer.concat(parts);
}

function json(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}

export async function startMockGoogle(
  options: { requireSecret?: string; videoIdPrefix?: string } = {},
): Promise<MockGoogle> {
  const codes = new Map<
    string,
    { challenge: string; redirect: string; used: boolean }
  >();
  const sessions = new Map<string, MockUpload>();
  const refreshTokens = new Set<string>();
  const accessTokens = new Set<string>();
  const stalled: Array<() => void> = [];
  let base = "";

  const state: MockGoogle = {
    base: "",
    endpoints: {
      auth: "",
      token: "",
      revoke: "",
      upload: "",
      thumbnail: "",
    },
    faults: {},
    uploads: [],
    thumbnails: [],
    tokenRequests: [],
    revokes: [],
    authRequests: [],
    chunkRequests: 0,
    releaseStalled() {
      for (const release of stalled.splice(0)) release();
    },
    async close() {
      state.releaseStalled();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };

  const authorised = (request: IncomingMessage): boolean => {
    const header = request.headers.authorization ?? "";
    return header.startsWith("Bearer ") && accessTokens.has(header.slice(7));
  };

  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", base);
      if (request.method === "GET" && url.pathname === "/auth") {
        const query = Object.fromEntries(url.searchParams);
        state.authRequests.push(query);
        const redirect = query.redirect_uri ?? "";
        const code = randomBytes(12).toString("hex");
        codes.set(code, {
          challenge: query.code_challenge ?? "",
          redirect,
          used: false,
        });
        const back = new URL(redirect);
        back.searchParams.set("code", code);
        back.searchParams.set("state", query.state ?? "");
        response.writeHead(302, { location: back.toString() });
        response.end();
        return;
      }
      if (request.method === "POST" && url.pathname === "/token") {
        const body = form((await readAll(request)).toString("utf8"));
        state.tokenRequests.push(body);
        if (
          options.requireSecret !== undefined &&
          body.client_secret !== options.requireSecret
        )
          return json(response, 400, {
            error: "invalid_request",
            error_description: "client_secret is missing.",
          });
        if (body.grant_type === "authorization_code") {
          const entry = codes.get(body.code ?? "");
          const verifierHash = createHash("sha256")
            .update(body.code_verifier ?? "")
            .digest("base64url");
          if (
            !entry ||
            entry.used ||
            entry.redirect !== body.redirect_uri ||
            entry.challenge !== verifierHash
          )
            return json(response, 400, { error: "invalid_grant" });
          entry.used = true;
          const access = `access-${randomBytes(6).toString("hex")}`;
          const refresh = `refresh-${randomBytes(6).toString("hex")}`;
          accessTokens.add(access);
          refreshTokens.add(refresh);
          return json(response, 200, {
            access_token: access,
            expires_in: 3599,
            refresh_token: refresh,
            scope: "https://www.googleapis.com/auth/youtube.upload",
            token_type: "Bearer",
          });
        }
        if (body.grant_type === "refresh_token") {
          if (
            state.faults.revoked ||
            !refreshTokens.has(body.refresh_token ?? "")
          )
            return json(response, 400, { error: "invalid_grant" });
          const access = `access-${randomBytes(6).toString("hex")}`;
          accessTokens.add(access);
          return json(response, 200, {
            access_token: access,
            expires_in: 3599,
            token_type: "Bearer",
          });
        }
        return json(response, 400, { error: "unsupported_grant_type" });
      }
      if (request.method === "POST" && url.pathname === "/revoke") {
        const body = form((await readAll(request)).toString("utf8"));
        state.revokes.push(body.token ?? "");
        refreshTokens.delete(body.token ?? "");
        return json(response, 200, {});
      }
      if (
        request.method === "POST" &&
        url.pathname === "/upload/youtube/v3/videos"
      ) {
        if (!authorised(request)) return json(response, 401, { error: {} });
        const text = (await readAll(request)).toString("utf8");
        if (state.faults.startRefusal)
          return json(response, 403, {
            error: { errors: [{ reason: state.faults.startRefusal }] },
          });
        const id = randomBytes(6).toString("hex");
        const upload: MockUpload = {
          id,
          videoId: `${options.videoIdPrefix ?? "mock"}${id}`,
          resource: text ? (JSON.parse(text) as Record<string, unknown>) : null,
          query: url.searchParams,
          declaredLength: Number(request.headers["x-upload-content-length"]),
          declaredType: String(request.headers["x-upload-content-type"] ?? ""),
          received: [],
          receivedBytes: 0,
          done: false,
          chunkSizes: [],
        };
        sessions.set(id, upload);
        state.uploads.push(upload);
        response.writeHead(200, { location: `${base}/session/${id}` });
        response.end();
        return;
      }
      if (request.method === "PUT" && url.pathname.startsWith("/session/")) {
        if (!authorised(request)) return json(response, 401, { error: {} });
        const upload = sessions.get(url.pathname.slice("/session/".length));
        const range = String(request.headers["content-range"] ?? "");
        if (!upload) return json(response, 404, { error: {} });
        const query = /^bytes \*\/(\d+)$/u.exec(range);
        if (query) {
          await readAll(request);
          if (state.faults.expireOnNextQuery) {
            state.faults.expireOnNextQuery = false;
            sessions.delete(upload.id);
            return json(response, 404, { error: {} });
          }
          if (upload.done) return json(response, 200, { id: upload.videoId });
          const headers: Record<string, string> =
            upload.receivedBytes > 0
              ? { range: `bytes=0-${upload.receivedBytes - 1}` }
              : {};
          response.writeHead(308, headers);
          response.end();
          return;
        }
        const chunk = /^bytes (\d+)-(\d+)\/(\d+)$/u.exec(range);
        if (!chunk) return json(response, 400, { error: {} });
        const from = Number(chunk[1]);
        const to = Number(chunk[2]);
        const total = Number(chunk[3]);
        const index = state.chunkRequests++;
        const body = await readAll(request);
        if (state.faults.stallChunks)
          await new Promise<void>((resolve) => {
            stalled.push(resolve);
            request.on("close", () => resolve());
          });
        if (state.faults.alwaysFail || state.faults.fiveHundredOn?.has(index)) {
          response.writeHead(503, { "retry-after": "0" });
          response.end();
          return;
        }
        if (
          from !== upload.receivedBytes ||
          body.length !== to - from + 1 ||
          total !== upload.declaredLength ||
          (body.length % 262_144 !== 0 && to + 1 !== total)
        )
          return json(response, 400, { error: { message: "bad chunk" } });
        upload.received.push(body);
        upload.receivedBytes += body.length;
        upload.chunkSizes.push(body.length);
        if (state.faults.dropAfterStoreOn?.has(index)) {
          request.socket.destroy();
          return;
        }
        if (upload.receivedBytes === total) {
          upload.done = true;
          return json(response, 200, {
            kind: "youtube#video",
            id: upload.videoId,
            status: {
              privacyStatus: state.faults.keepPrivate
                ? "private"
                : (upload.resource?.status as { privacyStatus?: string })
                    ?.privacyStatus,
            },
          });
        }
        response.writeHead(308, {
          range: `bytes=0-${upload.receivedBytes - 1}`,
        });
        response.end();
        return;
      }
      if (
        request.method === "POST" &&
        url.pathname === "/upload/youtube/v3/thumbnails/set"
      ) {
        const bytes = await readAll(request);
        if (!authorised(request)) return json(response, 401, { error: {} });
        if (state.faults.thumbnailForbidden)
          return json(response, 403, {
            error: { errors: [{ reason: "forbidden" }] },
          });
        state.thumbnails.push({
          videoId: url.searchParams.get("videoId") ?? "",
          bytes,
          authorization: String(request.headers.authorization),
        });
        return json(response, 200, { items: [] });
      }
      response.writeHead(404).end();
    })().catch(() => {
      response.destroy();
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  state.base = base;
  state.endpoints = {
    auth: `${base}/auth`,
    token: `${base}/token`,
    revoke: `${base}/revoke`,
    upload: `${base}/upload/youtube/v3/videos`,
    thumbnail: `${base}/upload/youtube/v3/thumbnails/set`,
  };
  return state;
}

/** The video bytes the server holds for an upload. */
export function uploaded(upload: MockUpload): Buffer {
  return Buffer.concat(upload.received);
}
