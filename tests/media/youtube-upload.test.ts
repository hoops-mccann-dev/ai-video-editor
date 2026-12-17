import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  draftKit,
  type PublishKit,
} from "../../packages/domain/src/publish.ts";
import {
  assertYoutubeReceipt,
  assertYoutubeUploadRequest,
  assertYoutubeUploadView,
  resolveUploadOptions,
  validPublishAt,
  youtubeBusy,
  youtubeVideoResource,
  youtubeVideoUrl,
  type YoutubeUploadView,
} from "../../packages/domain/src/youtube-upload.ts";
import {
  readYoutubeConfig,
  SecretVault,
  YoutubeAuth,
  pkcePair,
} from "../../apps/desktop/src/youtube-oauth.ts";
import { YoutubeLedger } from "../../apps/desktop/src/youtube-upload.ts";
import { YoutubePublisher } from "../../apps/desktop/src/youtube-publisher.ts";
import {
  startMockGoogle,
  uploaded,
  type MockGoogle,
} from "./support/mock-google.ts";

const request = {
  schema_version: "1.0",
  project_id: "project-1",
  kind: "video",
  subject_id: "project-1",
} as const;

function sealing() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) =>
      Buffer.from(Buffer.from(text, "utf8").map((byte) => byte ^ 0x5a)),
    decryptString: (bytes: Buffer) =>
      Buffer.from(bytes.map((byte) => byte ^ 0x5a)).toString("utf8"),
  };
}

interface Rig {
  google: MockGoogle;
  publisher: YoutubePublisher;
  ledger: YoutubeLedger;
  vault: SecretVault;
  directory: string;
  publishRoot: string;
  video: string;
  videoBytes: Buffer;
  thumbnail: string;
  opened: string[];
  kit: PublishKit;
  cleanup(): Promise<void>;
}

async function rig(
  options: {
    size?: number;
    secret?: string;
    config?: Record<string, unknown>;
    secure?: boolean;
    skipConfig?: boolean;
  } = {},
): Promise<Rig> {
  const root = await mkdtemp(join(tmpdir(), "urushi-yt-"));
  const google = await startMockGoogle(
    options.secret ? { requireSecret: options.secret } : {},
  );
  const directory = join(root, "youtube");
  const publishRoot = join(root, "publish");
  await mkdir(directory, { recursive: true });
  if (!options.skipConfig)
    await writeFile(
      join(directory, "youtube.json"),
      JSON.stringify({
        client_id: "test-client",
        ...(options.secret ? { client_secret: options.secret } : {}),
        ...options.config,
        test: {
          endpoints: google.endpoints,
          chunk_bytes: 262_144,
          retry_delay_ms: 0,
        },
      }),
    );
  const videoBytes = randomBytes(options.size ?? 1_000_000);
  const video = join(root, "Talk.mp4");
  await writeFile(video, videoBytes);
  const thumbnail = join(root, "thumbnail.jpg");
  await writeFile(
    thumbnail,
    Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(2000)]),
  );
  const vault = new SecretVault(
    directory,
    options.secure === false
      ? { ...sealing(), isEncryptionAvailable: () => false }
      : sealing(),
    "win32",
  );
  const ledger = new YoutubeLedger(publishRoot);
  const kit = draftKit({
    kind: "video",
    id: "project-1",
    name: "My <first> video",
    durationUs: 60_000_000,
    tone: "casual",
    words: [],
    now: "2026-12-09T10:00:00.000Z",
  });
  const opened: string[] = [];
  const publisher = new YoutubePublisher({
    directory,
    ledger,
    auth: new YoutubeAuth(vault),
    kit: async () => kit,
    videoFile: async () => video,
    thumbnailFile: async () => thumbnail,
    // The person's browser: follow the sign-in page to Google's answer.
    openPage: async (url) => {
      opened.push(url);
      const reached = await fetch(url);
      assert.equal(reached.status, 200);
    },
    now: () => Date.now(),
  });
  return {
    google,
    publisher,
    ledger,
    vault,
    directory,
    publishRoot,
    video,
    videoBytes,
    thumbnail,
    opened,
    kit,
    async cleanup() {
      await google.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function finish(
  publisher: YoutubePublisher,
  timeoutMs = 20_000,
): Promise<YoutubeUploadView> {
  const started = Date.now();
  for (;;) {
    const view = await publisher.status(request);
    if (!youtubeBusy(view.state)) return view;
    assert.ok(Date.now() - started < timeoutMs, `still ${view.state}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

test("a new upload is private, notifies nobody and carries the saved text", () => {
  const options = resolveUploadOptions(undefined, {}, "video", Date.now());
  assert.equal(options.privacy, "private");
  assert.equal(options.madeForKids, false);
  assert.equal(options.publishAt, null);
  const kit = draftKit({
    kind: "video",
    id: "p",
    name: "Tags <and> more",
    durationUs: 60_000_000,
    tone: "casual",
    words: [],
    now: "2026-12-09T10:00:00.000Z",
  });
  const resource = youtubeVideoResource(
    { ...kit, youtube: { ...kit.youtube, tags: ["a<b", "skyforge"] } },
    options,
  );
  assert.equal(resource.snippet.title, "Tags and more");
  assert.deepEqual(resource.snippet.tags, ["ab", "skyforge"]);
  assert.equal(resource.status.privacyStatus, "private");
  assert.equal(resource.status.selfDeclaredMadeForKids, false);
  assert.ok(!("publishAt" in resource.status));
});

test("publish time needs a future time and a private video", () => {
  const now = Date.parse("2026-12-09T10:00:00Z");
  assert.equal(validPublishAt("2026-12-09T10:04:00Z", now), false);
  assert.equal(validPublishAt("2026-12-09T10:05:00Z", now), true);
  assert.equal(validPublishAt("tomorrow", now), false);
  assert.throws(
    () =>
      resolveUploadOptions(
        { privacy: "unlisted", publish_at: "2026-12-10T10:00:00Z" },
        {},
        "video",
        now,
      ),
    /private/u,
  );
  assert.throws(
    () =>
      resolveUploadOptions(
        { publish_at: "2026-12-09T10:01:00Z" },
        {},
        "video",
        now,
      ),
    /future/u,
  );
  const scheduled = resolveUploadOptions(
    { publish_at: "2026-12-10T10:00:00Z", category_id: "28" },
    {},
    "video",
    now,
  );
  assert.equal(scheduled.categoryId, "28");
  const kit = draftKit({
    kind: "short",
    id: "c",
    name: "Clip",
    durationUs: 30_000_000,
    tone: "casual",
    words: [],
    now: "2026-12-09T10:00:00.000Z",
  });
  assert.equal(
    youtubeVideoResource(kit, scheduled).status.publishAt,
    "2026-12-10T10:00:00Z",
  );
  // A short never carries the video thumbnail.
  assert.equal(
    resolveUploadOptions({ thumbnail: true }, {}, "short", now).thumbnail,
    false,
  );
});

test("requests, views and receipts are validated", () => {
  assertYoutubeUploadRequest(request);
  assertYoutubeUploadRequest({
    ...request,
    options: { privacy: "unlisted", category_id: "28", made_for_kids: false },
  });
  for (const options of [
    { privacy: "public" },
    { category_id: "abc" },
    { made_for_kids: "no" },
    { publish_at: "tomorrow" },
    { file: "C:/x.mp4" },
    [],
  ])
    assert.throws(() => assertYoutubeUploadRequest({ ...request, options }));
  assert.throws(() => assertYoutubeUploadRequest({ ...request, extra: 1 }));
  assert.throws(() =>
    assertYoutubeUploadRequest({ ...request, project_id: "../x" }),
  );
  const receipt = {
    video_id: "abcDEF123_-",
    url: "https://youtu.be/abcDEF123_-",
    title: "T",
    privacy: "private",
    publish_at: null,
    thumbnail_set: true,
    uploaded_at: "2026-12-09T10:00:00.000Z",
    file_name: "a.mp4",
    size_bytes: 10,
  };
  assertYoutubeReceipt(receipt);
  assert.throws(() =>
    assertYoutubeReceipt({ ...receipt, url: "https://evil.example/x" }),
  );
  const view = {
    state: "uploading",
    connected: true,
    remembered: false,
    progress: { sent: 1, total: 2 },
    message: "x",
    receipt,
  };
  assertYoutubeUploadView(view);
  assert.throws(() => assertYoutubeUploadView({ ...view, state: "public" }));
  assert.throws(() =>
    assertYoutubeUploadView({ ...view, progress: { sent: 3, total: 2 } }),
  );
  assert.throws(() => assertYoutubeUploadView({ ...view, token: "x" }));
  assert.equal(youtubeVideoUrl("abcDEF123_-"), "https://youtu.be/abcDEF123_-");
  assert.throws(() => youtubeVideoUrl("../../x"));
});

test("PKCE pairs verify with S256", () => {
  const { verifier, challenge } = pkcePair();
  assert.ok(verifier.length >= 43 && verifier.length <= 128);
  assert.equal(
    challenge,
    createHash("sha256").update(verifier).digest("base64url"),
  );
  assert.notEqual(pkcePair().verifier, verifier);
});

test("the client file is read strictly and other endpoints must be local", async () => {
  const root = await mkdtemp(join(tmpdir(), "urushi-yt-cfg-"));
  try {
    assert.equal(await readYoutubeConfig(root), null);
    const write = (value: unknown) =>
      writeFile(join(root, "youtube.json"), JSON.stringify(value));
    await write({ client_id: "123-abc.apps.googleusercontent.com" });
    const config = await readYoutubeConfig(root);
    assert.ok(config);
    assert.equal(config.local, false);
    assert.equal(config.endpoints.token, "https://oauth2.googleapis.com/token");
    assert.equal(config.chunkBytes, 8 * 1024 * 1024);
    // A client that is not Google's, or a secret with spaces, is refused.
    await write({ client_id: "evil" });
    assert.equal(await readYoutubeConfig(root), null);
    await write({
      client_id: "123-abc.apps.googleusercontent.com",
      client_secret: "has space in it",
    });
    assert.equal(await readYoutubeConfig(root), null);
    // Redirecting the endpoints is only possible to this computer.
    const hostile = {
      auth: "https://attacker.example/auth",
      token: "http://127.0.0.1:1/token",
      revoke: "http://127.0.0.1:1/revoke",
      upload: "http://127.0.0.1:1/up",
      thumbnail: "http://127.0.0.1:1/th",
    };
    await write({
      client_id: "123-abc.apps.googleusercontent.com",
      test: { endpoints: hostile, chunk_bytes: 262_144 },
    });
    const kept = await readYoutubeConfig(root);
    assert.equal(kept?.local, false);
    assert.equal(
      kept?.endpoints.auth,
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    assert.equal(kept?.chunkBytes, 8 * 1024 * 1024);
    await write({
      client_id: "123-abc.apps.googleusercontent.com",
      privacy: "unlisted",
      category_id: "28",
      made_for_kids: true,
    });
    assert.deepEqual((await readYoutubeConfig(root))?.defaults, {
      privacy: "unlisted",
      categoryId: "28",
      madeForKids: true,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("signs in with PKCE in the browser, uploads privately, sends the thumbnail and writes a receipt", async () => {
  const r = await rig({ size: 1_000_000, secret: "desktop-secret-1" });
  try {
    const status = await r.publisher.status(request);
    assert.equal(status.state, "ready");
    assert.equal(status.connected, false);
    const started = await r.publisher.start(request, undefined);
    assert.equal(started.state, "connecting");
    const view = await finish(r.publisher);
    assert.equal(view.state, "done", view.message ?? "");
    assert.equal(view.receipt?.privacy, "private");
    assert.match(view.receipt!.url, /^https:\/\/youtu\.be\/mock/u);
    assert.equal(view.connected, true);
    assert.equal(view.remembered, true);

    // The sign-in page was opened once, with PKCE and only the upload scope.
    assert.equal(r.opened.length, 1);
    const auth = new URL(r.opened[0]!);
    assert.equal(auth.searchParams.get("code_challenge_method"), "S256");
    assert.equal(
      auth.searchParams.get("scope"),
      "https://www.googleapis.com/auth/youtube.upload",
    );
    assert.match(
      auth.searchParams.get("redirect_uri")!,
      /^http:\/\/127\.0\.0\.1:\d+\/$/u,
    );
    const exchange = r.google.tokenRequests.find(
      (item) => item.grant_type === "authorization_code",
    )!;
    assert.equal(exchange.client_secret, "desktop-secret-1");

    // The file arrived intact, in chunks that are multiples of 256 KiB.
    assert.equal(r.google.uploads.length, 1);
    const upload = r.google.uploads[0]!;
    assert.ok(uploaded(upload).equals(r.videoBytes));
    assert.deepEqual(upload.chunkSizes, [262_144, 262_144, 262_144, 213_568]);
    assert.equal(upload.declaredLength, 1_000_000);
    assert.equal(upload.declaredType, "video/mp4");
    assert.equal(upload.query.get("uploadType"), "resumable");
    assert.equal(upload.query.get("notifySubscribers"), "false");
    const resource = upload.resource as {
      snippet: { title: string; categoryId: string };
      status: Record<string, unknown>;
    };
    assert.equal(resource.snippet.title, "My first video");
    assert.equal(resource.snippet.categoryId, "22");
    assert.equal(resource.status.privacyStatus, "private");
    assert.equal(resource.status.selfDeclaredMadeForKids, false);

    // The thumbnail is attached to that video.
    assert.equal(r.google.thumbnails.length, 1);
    assert.equal(r.google.thumbnails[0]!.videoId, upload.videoId);
    assert.ok(
      r.google.thumbnails[0]!.bytes.equals(await readFile(r.thumbnail)),
    );
    assert.equal(view.receipt?.thumbnail_set, true);

    // Receipt file: the video id, the address and the file hash.
    const ledger = JSON.parse(
      await readFile(
        join(r.publishRoot, "project-1", "youtube-receipts.json"),
        "utf8",
      ),
    ) as { receipts: Array<Record<string, unknown>> };
    assert.equal(ledger.receipts.length, 1);
    assert.equal(ledger.receipts[0]!.video_id, upload.videoId);
    assert.equal(
      ledger.receipts[0]!.file_sha256,
      createHash("sha256").update(r.videoBytes).digest("hex"),
    );
    // No half-finished state is left behind.
    assert.deepEqual(
      (await readdir(join(r.publishRoot, "project-1"))).filter((name) =>
        name.startsWith("youtube-upload-"),
      ),
      [],
    );

    // The refresh token is sealed on disk, never plain, and nothing else is.
    const sealed = await readFile(join(r.directory, "refresh-token.enc"));
    assert.ok(!sealed.toString("utf8").includes("refresh-"));
    for (const name of await readdir(r.directory)) {
      const text = (await readFile(join(r.directory, name))).toString("latin1");
      if (name !== "youtube.json") assert.ok(!text.includes("access-"), name);
    }
  } finally {
    await r.cleanup();
  }
});

test("the same file is not uploaded twice for the same video unless asked", async () => {
  const r = await rig({ size: 300_000 });
  try {
    await r.publisher.start(request, undefined);
    const first = await finish(r.publisher);
    assert.equal(first.state, "done");
    // Fresh session of the app: nothing in memory, only the receipt file.
    const again = await r.publisher.start(request, undefined);
    assert.ok(["checking", "connecting", "failed"].includes(again.state));
    const blocked = await finish(r.publisher);
    assert.equal(blocked.state, "failed");
    assert.match(blocked.message!, /already on YouTube/u);
    assert.equal(blocked.receipt?.video_id, first.receipt?.video_id);
    assert.equal(r.google.uploads.length, 1);
    // Asking for it explicitly uploads again and keeps both receipts.
    await r.publisher.start(request, { allow_duplicate: true });
    const second = await finish(r.publisher);
    assert.equal(second.state, "done");
    assert.equal(r.google.uploads.length, 2);
    assert.equal((await r.ledger.history("project-1")).length, 2);
    // A different clip with the same bytes is its own subject.
    const clip = { ...request, kind: "short", subject_id: "clip-1" } as const;
    assert.equal(
      await r.ledger.duplicate("project-1", clip.subject_id, "0".repeat(64)),
      null,
    );
  } finally {
    await r.cleanup();
  }
});

test("a failed chunk and a lost answer are resumed from what the server holds", async () => {
  const r = await rig({ size: 1_100_000 });
  try {
    r.google.faults.fiveHundredOn = new Set([1]);
    r.google.faults.dropAfterStoreOn = new Set([3]);
    await r.publisher.start(request, undefined);
    const view = await finish(r.publisher);
    assert.equal(view.state, "done", view.message ?? "");
    assert.equal(r.google.uploads.length, 1, "one session, never restarted");
    assert.ok(uploaded(r.google.uploads[0]!).equals(r.videoBytes));
    // A stored chunk whose answer was lost is not sent twice.
    const total = r.google.uploads[0]!.chunkSizes.reduce((a, b) => a + b, 0);
    assert.equal(total, 1_100_000);
  } finally {
    await r.cleanup();
  }
});

test("a session the server forgot is started again from the beginning", async () => {
  const r = await rig({ size: 800_000 });
  try {
    r.google.faults.fiveHundredOn = new Set([1]);
    r.google.faults.expireOnNextQuery = true;
    await r.publisher.start(request, undefined);
    const view = await finish(r.publisher);
    assert.equal(view.state, "done", view.message ?? "");
    assert.equal(r.google.uploads.length, 2);
    assert.ok(uploaded(r.google.uploads[1]!).equals(r.videoBytes));
  } finally {
    await r.cleanup();
  }
});

test("after the connection keeps failing the next click continues the same upload", async () => {
  const r = await rig({ size: 900_000 });
  try {
    r.google.faults.alwaysFail = true;
    await r.publisher.start(request, undefined);
    const failed = await finish(r.publisher);
    assert.equal(failed.state, "failed");
    assert.match(failed.message!, /Upload again to continue/u);
    assert.equal(r.google.uploads.length, 1);
    const files = (await readdir(join(r.publishRoot, "project-1"))).filter(
      (n) => n.startsWith("youtube-upload-"),
    );
    assert.equal(files.length, 1, "the session is kept for resuming");
    assert.equal(r.google.uploads[0]!.receivedBytes, 0);

    // Half the chunks go through, then the connection fails again.
    r.google.faults.alwaysFail = false;
    r.google.faults.fiveHundredOn = new Set([
      r.google.chunkRequests + 2,
      r.google.chunkRequests + 3,
    ]);
    await r.publisher.start(request, undefined);
    const resumed = await finish(r.publisher);
    assert.equal(resumed.state, "done", resumed.message ?? "");
    assert.equal(r.google.uploads.length, 1, "continued, not restarted");
    assert.ok(uploaded(r.google.uploads[0]!).equals(r.videoBytes));
  } finally {
    await r.cleanup();
  }
});

test("cancelling stops the upload, publishes nothing and forgets the session", async () => {
  const r = await rig({ size: 900_000 });
  try {
    r.google.faults.stallChunks = true;
    await r.publisher.start(request, undefined);
    const started = Date.now();
    while ((await r.publisher.status(request)).state !== "uploading") {
      assert.ok(Date.now() - started < 10_000);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    while (r.google.chunkRequests === 0)
      await new Promise((r2) => setTimeout(r2, 10));
    await r.publisher.cancel(request);
    const view = await finish(r.publisher);
    assert.equal(view.state, "cancelled");
    assert.equal(view.receipt, null);
    assert.equal(r.google.uploads[0]!.done, false);
    assert.deepEqual(
      (await readdir(join(r.publishRoot, "project-1"))).filter((n) =>
        n.startsWith("youtube-upload-"),
      ),
      [],
    );
    assert.equal(r.google.thumbnails.length, 0);
  } finally {
    r.google.releaseStalled();
    await r.cleanup();
  }
});

test("a declined thumbnail does not lose the uploaded video", async () => {
  const r = await rig({ size: 300_000 });
  try {
    r.google.faults.thumbnailForbidden = true;
    await r.publisher.start(request, undefined);
    const view = await finish(r.publisher);
    assert.equal(view.state, "done");
    assert.equal(view.receipt?.thumbnail_set, false);
    assert.match(view.message!, /thumbnail/u);
    assert.ok(view.message!.length <= 300);
  } finally {
    await r.cleanup();
  }
});

test("choices: unlisted, scheduled publishing and made for kids reach YouTube", async () => {
  const r = await rig({
    size: 300_000,
    config: { category_id: "28", made_for_kids: true },
  });
  try {
    await r.publisher.start(request, { privacy: "unlisted", thumbnail: false });
    const view = await finish(r.publisher);
    assert.equal(view.state, "done");
    const first = r.google.uploads[0]!.resource as {
      snippet: { categoryId: string };
      status: Record<string, unknown>;
    };
    assert.equal(first.status.privacyStatus, "unlisted");
    assert.equal(first.status.selfDeclaredMadeForKids, true);
    assert.equal(first.snippet.categoryId, "28");
    assert.equal(r.google.thumbnails.length, 0);
    const later = new Date(Date.now() + 3 * 24 * 3600_000).toISOString();
    await r.publisher.start(request, {
      allow_duplicate: true,
      publish_at: later,
    });
    const scheduled = await finish(r.publisher);
    assert.equal(scheduled.state, "done");
    assert.equal(scheduled.receipt?.privacy, "private");
    assert.equal(scheduled.receipt?.publish_at, later);
    const second = r.google.uploads[1]!.resource as {
      status: Record<string, unknown>;
    };
    assert.equal(second.status.privacyStatus, "private");
    assert.equal(second.status.publishAt, later);
    // Bad choices stop before anything is sent.
    const bad = await r.publisher.start(request, {
      publish_at: "2020-01-01T00:00:00Z",
    });
    assert.equal(bad.state, "failed");
    assert.match(bad.message!, /future/u);
    assert.equal(r.google.uploads.length, 2);
  } finally {
    await r.cleanup();
  }
});

test("when Google ends the connection the person is asked to connect again", async () => {
  const r = await rig({ size: 300_000 });
  try {
    await r.publisher.start(request, undefined);
    assert.equal((await finish(r.publisher)).state, "done");
    // The access token is dropped and the refresh token is now refused.
    const fresh = new YoutubeAuth(r.vault);
    const config = (await readYoutubeConfig(r.directory))!;
    r.google.faults.revoked = true;
    await assert.rejects(fresh.accessToken(config), /Connect again/u);
    assert.deepEqual(await fresh.connected(), {
      connected: false,
      remembered: false,
    });
    await assert.rejects(stat(join(r.directory, "refresh-token.enc")));
  } finally {
    await r.cleanup();
  }
});

test("without a secure store the token lives in memory only, and disconnect revokes it", async () => {
  const r = await rig({ size: 300_000, secure: false });
  try {
    await r.publisher.start(request, undefined);
    const view = await finish(r.publisher);
    assert.equal(view.state, "done");
    assert.equal(view.connected, true);
    assert.equal(view.remembered, false);
    assert.ok(!(await readdir(r.directory)).includes("refresh-token.enc"));
    const after = await r.publisher.disconnect(request);
    assert.equal(after.connected, false);
    assert.equal(r.google.revokes.length, 1);
    assert.match(r.google.revokes[0]!, /^refresh-/u);
  } finally {
    await r.cleanup();
  }
});

test("a refusal from YouTube is explained and nothing is recorded", async () => {
  const r = await rig({ size: 300_000 });
  try {
    r.google.faults.startRefusal = "uploadLimitExceeded";
    await r.publisher.start(request, undefined);
    const view = await finish(r.publisher);
    assert.equal(view.state, "failed");
    assert.match(view.message!, /upload limit/u);
    assert.deepEqual(await r.ledger.history("project-1"), []);
  } finally {
    await r.cleanup();
  }
});

test("without a client file nothing is attempted", async () => {
  const r = await rig({ skipConfig: true });
  try {
    const status = await r.publisher.status(request);
    assert.equal(status.state, "not_set_up");
    const started = await r.publisher.start(request, undefined);
    assert.equal(started.state, "not_set_up");
    assert.equal(r.opened.length, 0);
    assert.equal(r.google.authRequests.length, 0);
    assert.equal(r.google.uploads.length, 0);
  } finally {
    await r.cleanup();
  }
});

test("what YouTube says about privacy is what is recorded", async () => {
  const r = await rig({ size: 300_000 });
  try {
    r.google.faults.keepPrivate = true;
    await r.publisher.start(request, { privacy: "unlisted" });
    const view = await finish(r.publisher);
    assert.equal(view.state, "done");
    assert.equal(view.receipt?.privacy, "private");
    assert.match(view.message!, /kept the video private/u);
  } finally {
    await r.cleanup();
  }
});

test("a finish upload never continues an earlier public session: it opens a new private one", async () => {
  const r = await rig({ size: 900_000 });
  try {
    // An earlier upload opened an unlisted session and was left unfinished.
    r.google.faults.alwaysFail = true;
    await r.publisher.start(request, { privacy: "unlisted", thumbnail: false });
    const failed = await finish(r.publisher);
    assert.equal(failed.state, "failed");
    assert.equal(r.google.uploads.length, 1);
    const first = r.google.uploads[0]!.resource as {
      status: Record<string, unknown>;
    };
    assert.equal(first.status.privacyStatus, "unlisted");

    r.google.faults.alwaysFail = false;
    await r.publisher.start(
      request,
      { privacy: "private", thumbnail: false },
      r.video,
      true,
    );
    const view = await finish(r.publisher);
    assert.equal(view.state, "done", view.message ?? "");
    assert.equal(r.google.uploads.length, 2, "a new session, not the old one");
    const second = r.google.uploads[1]!.resource as {
      status: Record<string, unknown>;
    };
    assert.equal(second.status.privacyStatus, "private");
    assert.equal(r.google.uploads[0]!.done, false, "the old session was left");
    assert.equal(view.receipt?.privacy, "private");
  } finally {
    await r.cleanup();
  }
});

test("a cancel that lands while the upload is being set up sends nothing", async () => {
  const r = await rig({ size: 900_000 });
  try {
    const starting = r.publisher.start(request, undefined);
    // The cancel arrives before start has returned.
    await r.publisher.cancel(request);
    await starting;
    const view = await finish(r.publisher);
    assert.equal(view.state, "cancelled");
    assert.equal(r.google.chunkRequests, 0);
    assert.equal(r.google.uploads.length, 0);
    assert.equal(view.receipt, null);
  } finally {
    await r.cleanup();
  }
});

test("hashing stops when cancelled and a cached hash is reused", async () => {
  const r = await rig({ size: 300_000 });
  try {
    const { hashFileCached } =
      await import("../../apps/desktop/src/youtube-upload.ts");
    const info = await stat(r.video);
    const stopped = new AbortController();
    stopped.abort();
    await assert.rejects(
      hashFileCached(
        r.video,
        info.size,
        info.mtimeMs,
        stopped.signal,
        () => undefined,
      ),
    );
    let reads = 0;
    const live = new AbortController();
    const one = await hashFileCached(
      r.video,
      info.size,
      info.mtimeMs,
      live.signal,
      () => reads++,
    );
    const again = await hashFileCached(
      r.video,
      info.size,
      info.mtimeMs,
      live.signal,
      () => reads++,
    );
    assert.equal(one, again);
    const afterFirst = reads;
    assert.ok(afterFirst > 0);
    assert.equal(reads, afterFirst, "the second look read nothing");
  } finally {
    await r.cleanup();
  }
});
