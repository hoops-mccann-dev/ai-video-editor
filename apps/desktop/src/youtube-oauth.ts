/**
 * Google sign-in for the YouTube upload (docs/59, docs/guide/youtube-upload.md):
 * the installed-app flow with the person's own OAuth client, a loopback
 * redirect on 127.0.0.1 and PKCE. The browser is the system browser; the
 * password never reaches the app. The refresh token is kept only through
 * Electron safeStorage (or in memory when the system offers no secure store).
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { SafeStorageAdapter } from "./provider-keys.ts";
import type {
  YoutubePrivacy,
  YoutubeUploadOptions,
} from "../../../packages/domain/src/youtube-upload.ts";

export const youtubeScope = "https://www.googleapis.com/auth/youtube.upload";

export interface YoutubeEndpoints {
  auth: string;
  token: string;
  revoke: string;
  upload: string;
  thumbnail: string;
}

export const googleEndpoints: Readonly<YoutubeEndpoints> = Object.freeze({
  auth: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  upload: "https://www.googleapis.com/upload/youtube/v3/videos",
  thumbnail: "https://www.googleapis.com/upload/youtube/v3/thumbnails/set",
});

export interface YoutubeClientConfig {
  clientId: string;
  /** Google issues one to desktop clients; it is not confidential for them. */
  clientSecret: string | null;
  defaults: Partial<YoutubeUploadOptions>;
  endpoints: YoutubeEndpoints;
  /** Smaller steps, for tests that talk to a local stand-in server. */
  chunkBytes: number;
  retryDelayMs: number;
  /** True only when every endpoint is on this computer (tests). */
  local: boolean;
}

export class YoutubeError extends Error {
  /** A sentence that may be shown to the person as it is. */
  constructor(message: string) {
    super(message);
    this.name = "YoutubeError";
  }
}

const clientIdShape = /^[0-9A-Za-z._-]{6,120}\.apps\.googleusercontent\.com$/u;
const localClientIdShape = /^[0-9A-Za-z._-]{3,120}$/u;

function loopbackUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 300) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
      url.username === "" &&
      url.password === ""
    );
  } catch {
    return false;
  }
}

/**
 * Reads userData/youtube/youtube.json, the file where the person puts their
 * own Google client. Absent or unreadable means "not set up". Other
 * endpoints are accepted only when all of them are on this computer.
 */
export async function readYoutubeConfig(
  directory: string,
): Promise<YoutubeClientConfig | null> {
  let value: Record<string, unknown>;
  try {
    const stat = await lstat(path.join(directory, "youtube.json"));
    if (!stat.isFile() || stat.size > 16 * 1024) return null;
    const parsed: unknown = JSON.parse(
      await readFile(path.join(directory, "youtube.json"), "utf8"),
    );
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return null;
    value = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const test = value.test as Record<string, unknown> | undefined;
  const endpoints = test?.endpoints as Record<string, unknown> | undefined;
  const local =
    !!endpoints &&
    (["auth", "token", "revoke", "upload", "thumbnail"] as const).every((key) =>
      loopbackUrl(endpoints[key]),
    );
  const clientId = value.client_id;
  if (
    typeof clientId !== "string" ||
    !(local ? localClientIdShape : clientIdShape).test(clientId)
  )
    return null;
  const secret = value.client_secret;
  if (
    secret !== undefined &&
    !(typeof secret === "string" && /^[\x21-\x7e]{8,200}$/u.test(secret))
  )
    return null;
  const defaults: Partial<YoutubeUploadOptions> = {};
  if (value.privacy === "private" || value.privacy === "unlisted")
    defaults.privacy = value.privacy as YoutubePrivacy;
  if (
    typeof value.category_id === "string" &&
    /^[0-9]{1,3}$/u.test(value.category_id)
  )
    defaults.categoryId = value.category_id;
  if (typeof value.made_for_kids === "boolean")
    defaults.madeForKids = value.made_for_kids;
  const chunk = test?.chunk_bytes;
  const delay = test?.retry_delay_ms;
  return {
    clientId,
    clientSecret: typeof secret === "string" ? secret : null,
    defaults,
    endpoints: local
      ? (endpoints as unknown as YoutubeEndpoints)
      : { ...googleEndpoints },
    chunkBytes:
      local &&
      typeof chunk === "number" &&
      Number.isInteger(chunk) &&
      chunk >= 262_144 &&
      chunk % 262_144 === 0
        ? chunk
        : 8 * 1024 * 1024,
    retryDelayMs:
      local && typeof delay === "number" && delay >= 0 && delay <= 5000
        ? delay
        : 2000,
    local,
  };
}

const maxSecretBytes = 8 * 1024;

/**
 * The refresh token, sealed with the system's secure store. Without one it
 * lives in memory only, so it is gone when the app closes.
 */
export class SecretVault {
  private readonly root: string;
  private readonly storage: SafeStorageAdapter;
  private readonly platform: NodeJS.Platform;
  private readonly session = new Map<string, string>();

  constructor(
    root: string,
    storage: SafeStorageAdapter,
    platform: NodeJS.Platform = process.platform,
  ) {
    this.root = root;
    this.storage = storage;
    this.platform = platform;
  }

  secure(): boolean {
    try {
      if (!this.storage.isEncryptionAvailable()) return false;
      if (this.platform !== "linux") return true;
      const backend = this.storage.getSelectedStorageBackend?.();
      return !!backend && backend !== "basic_text" && backend !== "unknown";
    } catch {
      return false;
    }
  }

  private file(name: string): string {
    if (!/^[a-z-]{1,40}$/u.test(name))
      throw new YoutubeError("Bad secret name.");
    return path.join(this.root, `${name}.enc`);
  }

  /** Where the value is: kept on disk, held for this session, or absent. */
  async where(name: string): Promise<"disk" | "session" | "none"> {
    if (this.session.has(name))
      return this.secure() && (await this.onDisk(name)) ? "disk" : "session";
    return this.secure() && (await this.onDisk(name)) ? "disk" : "none";
  }

  private async onDisk(name: string): Promise<boolean> {
    try {
      const stat = await lstat(this.file(name));
      return stat.isFile() && !stat.isSymbolicLink() && stat.size > 0;
    } catch {
      return false;
    }
  }

  async get(name: string): Promise<string | null> {
    const held = this.session.get(name);
    if (held) return held;
    if (!this.secure() || !(await this.onDisk(name))) return null;
    try {
      const bytes = await readFile(this.file(name));
      if (bytes.length > maxSecretBytes) return null;
      const text = this.storage.decryptString(bytes);
      this.session.set(name, text);
      return text;
    } catch {
      return null;
    }
  }

  /** Keeps the value on disk when the system can seal it; returns whether it did. */
  async set(name: string, value: string): Promise<boolean> {
    this.session.set(name, value);
    if (!this.secure()) return false;
    try {
      const sealed = this.storage.encryptString(value);
      if (
        !Buffer.isBuffer(sealed) ||
        sealed.length < 1 ||
        sealed.length > maxSecretBytes ||
        sealed.equals(Buffer.from(value, "utf8"))
      )
        return false;
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      const staged = path.join(this.root, `.secret-${randomUUID()}.tmp`);
      const handle = await open(
        staged,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
        0o600,
      );
      try {
        await handle.writeFile(sealed);
        await handle.sync();
      } finally {
        await handle.close();
      }
      try {
        await rename(staged, this.file(name));
      } catch (error) {
        await unlink(staged).catch(() => undefined);
        throw error;
      }
      return true;
    } catch {
      return false;
    }
  }

  async remove(name: string): Promise<void> {
    this.session.delete(name);
    await unlink(this.file(name)).catch(() => undefined);
  }
}

const base64url = (bytes: Buffer): string =>
  bytes.toString("base64url").replaceAll("=", "");

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = base64url(randomBytes(64));
  return {
    verifier,
    challenge: base64url(createHash("sha256").update(verifier).digest()),
  };
}

export interface ConnectDependencies {
  /** Opens the sign-in page in the person's own browser. */
  openPage(url: string): Promise<void>;
  signal: AbortSignal;
  /** How long to wait for the person to finish in the browser. */
  timeoutMs?: number;
}

interface TokenResponse {
  access_token?: unknown;
  expires_in?: unknown;
  refresh_token?: unknown;
  scope?: unknown;
  error?: unknown;
}

async function postForm(
  url: string,
  form: Record<string, string>,
  signal?: AbortSignal,
): Promise<{ status: number; body: TokenResponse }> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
    ...(signal ? { signal } : {}),
  });
  let body: TokenResponse = {};
  try {
    body = (await response.json()) as TokenResponse;
  } catch {
    body = {};
  }
  return { status: response.status, body };
}

const closePage =
  '<!doctype html><meta charset=utf-8><title>Urushi</title><body style="font:16px system-ui;margin:3em"><p>You are connected. You can close this tab and go back to Urushi.</p>';
const failPage =
  '<!doctype html><meta charset=utf-8><title>Urushi</title><body style="font:16px system-ui;margin:3em"><p>Google did not connect Urushi. Go back to Urushi and try again.</p>';

export interface AccessToken {
  token: string;
  expiresAt: number;
}

/**
 * Sign-in and token upkeep for one OAuth client. The refresh token goes
 * through the vault; the short-lived access token stays in memory.
 */
export class YoutubeAuth {
  private readonly vault: SecretVault;
  private access: AccessToken | null = null;
  private readonly now: () => number;

  constructor(vault: SecretVault, now: () => number = () => Date.now()) {
    this.vault = vault;
    this.now = now;
  }

  async connected(): Promise<{ connected: boolean; remembered: boolean }> {
    const where = await this.vault.where("refresh-token");
    return { connected: where !== "none", remembered: where === "disk" };
  }

  /** The full sign-in: opens the browser and waits for Google to come back. */
  async connect(
    config: YoutubeClientConfig,
    deps: ConnectDependencies,
  ): Promise<void> {
    const { verifier, challenge } = pkcePair();
    const state = base64url(randomBytes(32));
    const server = createServer();
    let finish: (value: { code: string } | { error: string }) => void = () =>
      undefined;
    const outcome = new Promise<{ code: string } | { error: string }>(
      (resolve) => {
        finish = resolve;
      },
    );
    server.on("request", (request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (request.method !== "GET" || url.pathname !== "/") {
        response.writeHead(404).end();
        return;
      }
      const code = url.searchParams.get("code");
      const error = url.searchParams.get("error");
      if (url.searchParams.get("state") !== state || (!code && !error)) {
        // Anything that is not Google's answer to this sign-in is ignored.
        response.writeHead(400, { "content-type": "text/plain" }).end("No.");
        return;
      }
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
      });
      response.end(code ? closePage : failPage);
      finish(code ? { code } : { error: error ?? "denied" });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const port = (server.address() as AddressInfo).port;
    const redirect = `http://127.0.0.1:${port}/`;
    const timer = setTimeout(
      () => finish({ error: "timeout" }),
      deps.timeoutMs ?? 5 * 60_000,
    );
    const abort = () => finish({ error: "cancelled" });
    deps.signal.addEventListener("abort", abort, { once: true });
    try {
      const url = new URL(config.endpoints.auth);
      url.search = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: redirect,
        response_type: "code",
        scope: youtubeScope,
        code_challenge: challenge,
        code_challenge_method: "S256",
        state,
        access_type: "offline",
      }).toString();
      await deps.openPage(url.toString());
      const result = await outcome;
      if ("error" in result) {
        if (result.error === "cancelled") throw new YoutubeError("Cancelled.");
        throw new YoutubeError(
          result.error === "timeout"
            ? "Google did not answer in time. Try again."
            : "Google did not give access. Try again and choose Allow.",
        );
      }
      const exchanged = await postForm(
        config.endpoints.token,
        {
          client_id: config.clientId,
          ...(config.clientSecret
            ? { client_secret: config.clientSecret }
            : {}),
          code: result.code,
          code_verifier: verifier,
          grant_type: "authorization_code",
          redirect_uri: redirect,
        },
        deps.signal,
      );
      const body = exchanged.body;
      if (
        exchanged.status !== 200 ||
        typeof body.access_token !== "string" ||
        typeof body.refresh_token !== "string"
      )
        throw new YoutubeError(
          "Google would not finish the sign-in. Check the client in the guide and try again.",
        );
      if (
        typeof body.scope !== "string" ||
        !body.scope.split(" ").includes(youtubeScope)
      )
        throw new YoutubeError(
          "Upload permission was not granted. Connect again and allow uploading videos.",
        );
      this.access = {
        token: body.access_token,
        expiresAt:
          this.now() +
          (typeof body.expires_in === "number" ? body.expires_in : 3000) * 1000,
      };
      await this.vault.set("refresh-token", body.refresh_token);
    } finally {
      clearTimeout(timer);
      deps.signal.removeEventListener("abort", abort);
      await closeServer(server);
    }
  }

  /** A usable access token, refreshed when it is about to expire. */
  async accessToken(
    config: YoutubeClientConfig,
    signal?: AbortSignal,
    forceRefresh = false,
  ): Promise<string> {
    if (
      !forceRefresh &&
      this.access &&
      this.access.expiresAt - 60_000 > this.now()
    )
      return this.access.token;
    const refresh = await this.vault.get("refresh-token");
    if (!refresh) throw new YoutubeError("Connect your Google account first.");
    const reply = await postForm(
      config.endpoints.token,
      {
        client_id: config.clientId,
        ...(config.clientSecret ? { client_secret: config.clientSecret } : {}),
        refresh_token: refresh,
        grant_type: "refresh_token",
      },
      signal,
    );
    if (reply.body.error === "invalid_grant") {
      await this.forget();
      throw new YoutubeError(
        "Google ended the connection (it does this after 7 days while the client is in testing). Connect again.",
      );
    }
    if (reply.status !== 200 || typeof reply.body.access_token !== "string")
      throw new YoutubeError(
        "Google would not refresh the connection. Try again in a moment.",
      );
    this.access = {
      token: reply.body.access_token,
      expiresAt:
        this.now() +
        (typeof reply.body.expires_in === "number"
          ? reply.body.expires_in
          : 3000) *
          1000,
    };
    return this.access.token;
  }

  /** Forgets the connection here without asking Google. */
  async forget(): Promise<void> {
    this.access = null;
    await this.vault.remove("refresh-token");
  }

  /** Tells Google to end the grant, then forgets it. */
  async disconnect(config: YoutubeClientConfig | null): Promise<void> {
    const refresh = await this.vault.get("refresh-token");
    await this.forget();
    if (!refresh || !config) return;
    await postForm(config.endpoints.revoke, { token: refresh }).catch(
      () => undefined,
    );
  }
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}
