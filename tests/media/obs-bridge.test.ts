import assert from "node:assert/strict";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  assertObsConnectRequest,
  assertObsView,
  type ObsImported,
} from "../../packages/domain/src/obs-bridge.ts";
import {
  ObsBridge,
  ObsError,
  isLoopbackHost,
  obsAuthentication,
  type ObsFinishedRecording,
} from "../../packages/recorder/src/obs-bridge.ts";
import { obsRecordingImporter } from "../../apps/desktop/src/obs-import.ts";
import { RecordingExtras } from "../../apps/desktop/src/recording-extras.ts";
import { MockObs, type MockObsOptions } from "./obs-mock-server.ts";

const secret = "correct horse battery staple";
const mediaId = "3b241101-e2bb-4255-8caf-4136c566a962";

interface Rig {
  mock: MockObs;
  bridge: ObsBridge;
  finished: ObsFinishedRecording[];
  close(): Promise<void>;
}

async function rig(
  options: MockObsOptions = {},
  saved: string | null = null,
  extra: Partial<ConstructorParameters<typeof ObsBridge>[0]> = {},
): Promise<Rig> {
  const mock = new MockObs(options);
  await mock.listen();
  const finished: ObsFinishedRecording[] = [];
  const bridge = new ObsBridge({
    savedPassword: async () => saved,
    importRecording: async (recording) => {
      finished.push(recording);
      return {
        media_id: mediaId,
        name: "obs.mkv",
        duration_us: 5_000_000,
        markers: recording.markers.length,
      } satisfies ObsImported;
    },
    connectTimeoutMs: 2000,
    requestTimeoutMs: 2000,
    stopWaitMs: 500,
    reconnectDelaysMs: [20, 40],
    ...extra,
  });
  return {
    mock,
    bridge,
    finished,
    close: async () => {
      await bridge.disconnect();
      await mock.close();
    },
  };
}

async function until(condition: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error("Timed out waiting.");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("the SHA-256 challenge answer matches the protocol document's recipe", () => {
  assert.equal(
    obsAuthentication(
      "supersecretpassword",
      "lM1GncleQOaCu9lT1yeUZhFYnqhsLLP1G5lAGo3ixaI=",
      "+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeYcTNS3PDaeY=",
    ),
    "1Ct943GAT+6YQUUX47Ia/ncufilbe6+oD6lY+5kaCu4=",
  );
});

test("connects without a password and reads the OBS version", async () => {
  const { mock, bridge, close } = await rig();
  try {
    assert.equal((await bridge.status()).state, "off");
    const view = await bridge.connect({ port: mock.port });
    assert.equal(view.state, "ready");
    assert.equal(view.connected, true);
    assert.equal(view.obs_version, "32.2.1");
    assert.equal(mock.requests[0]?.type, "GetRecordStatus");
    assertObsView(view);
  } finally {
    await close();
  }
});

test("a password is answered with the challenge and never sent itself", async () => {
  const { mock, bridge, close } = await rig({ password: secret });
  try {
    const view = await bridge.connect({ port: mock.port, password: secret });
    assert.equal(view.connected, true);
    assert.equal(view.password_saved, true);
    assert.ok(mock.raw.length > 0);
    assert.ok(mock.raw.every((line) => !line.includes(secret)));
    assert.match(mock.raw[0] ?? "", /"authentication":"[A-Za-z0-9+/]{43}="/u);
  } finally {
    await close();
  }
});

test("a saved password is used when the connect call gives none", async () => {
  const { mock, bridge, close } = await rig({ password: secret }, secret);
  try {
    assert.equal((await bridge.connect({ port: mock.port })).connected, true);
  } finally {
    await close();
  }
});

test("a wrong password and a missing password fail with plain sentences", async () => {
  const lines: string[] = [];
  const original = {
    log: console.log,
    error: console.error,
    warn: console.warn,
  };
  for (const name of ["log", "error", "warn"] as const)
    console[name] = (...args: unknown[]) =>
      lines.push(args.map(String).join(" "));
  const { mock, bridge, close } = await rig({ password: secret });
  try {
    await assert.rejects(
      bridge.connect({ port: mock.port, password: "not-the-" + secret }),
      (error: unknown) => {
        assert.ok(error instanceof ObsError);
        assert.match(error.message, /did not accept the password/u);
        assert.ok(!JSON.stringify(error).includes(secret));
        assert.ok(!String(error.stack).includes(secret));
        return true;
      },
    );
    assert.equal(mock.rejected, 1);
    assert.equal((await bridge.status()).state, "off");
    assert.match((await bridge.status()).message ?? "", /password/u);
    await assert.rejects(
      bridge.connect({ port: mock.port }),
      /asks for its WebSocket password/u,
    );
    assert.ok(!JSON.stringify(await bridge.status()).includes(secret));
  } finally {
    Object.assign(console, original);
    await close();
  }
  assert.ok(lines.every((line) => !line.includes(secret)));
});

test("a closed port is reported, not thrown raw", async () => {
  const mock = new MockObs();
  const port = await mock.listen();
  await mock.close();
  const bridge = new ObsBridge({
    importRecording: async () => assert.fail("no import"),
    connectTimeoutMs: 1000,
  });
  await assert.rejects(bridge.connect({ port }), /could not be reached/u);
  assert.equal((await bridge.status()).state, "off");
});

test("only this computer is ever contacted", async () => {
  let opened = 0;
  class Spy {
    constructor() {
      opened += 1;
    }
  }
  for (const host of [
    "192.168.1.5",
    "example.com",
    "0.0.0.0",
    "localhost.evil.test",
    "",
  ])
    assert.throws(
      () =>
        new ObsBridge({
          host,
          importRecording: async () => assert.fail("no import"),
          webSocket: Spy as unknown as typeof WebSocket,
        }),
      /only connects to this computer/u,
    );
  assert.equal(opened, 0);
  assert.equal(isLoopbackHost("127.0.0.1"), true);
  assert.equal(isLoopbackHost("::1"), true);
  assert.equal(isLoopbackHost("10.0.0.2"), false);
  // The page cannot name a host at all.
  assert.throws(() =>
    assertObsConnectRequest({ schema_version: "1.0", host: "10.0.0.2" }),
  );
  assert.throws(() =>
    assertObsConnectRequest({ schema_version: "1.0", port: 80 }),
  );
  assertObsConnectRequest({
    schema_version: "1.0",
    port: 4455,
    password: null,
    remember: true,
  });
});

test("every request carries its own id and is answered by it", async () => {
  const { mock, bridge, close } = await rig({ chapters: true });
  try {
    await bridge.connect({ port: mock.port });
    await bridge.start();
    await bridge.pause();
    await bridge.resume();
    const ids = mock.requests.map((request) => request.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(
      mock.requests.map((request) => request.type),
      ["GetRecordStatus", "StartRecord", "PauseRecord", "ResumeRecord"],
    );
  } finally {
    await close();
  }
});

test("start, pause, resume and stop follow OBS and import the file once", async () => {
  const { mock, bridge, finished, close } = await rig({
    outputPath: "C:/Videos/obs.mkv",
  });
  try {
    await bridge.connect({ port: mock.port });
    assert.equal((await bridge.start()).state, "recording");
    assert.equal(bridge.active(), true);
    assert.equal((await bridge.pause()).state, "paused");
    assert.equal((await bridge.resume()).state, "recording");
    const view = await bridge.stop();
    assert.equal(view.state, "ready");
    assert.equal(bridge.active(), false);
    assert.equal(finished.length, 1);
    assert.equal(finished[0]?.path, "C:/Videos/obs.mkv");
    assert.equal(view.imported?.media_id, mediaId);
    assertObsView(view);
    await assert.rejects(bridge.stop(), /not recording/u);
  } finally {
    await close();
  }
});

test("a recording stopped in OBS itself is imported too", async () => {
  const { mock, bridge, finished, close } = await rig({});
  try {
    await bridge.connect({ port: mock.port });
    mock.event("OBS_WEBSOCKET_OUTPUT_STARTED");
    await until(() => bridge.view().state === "recording");
    mock.event("OBS_WEBSOCKET_OUTPUT_STOPPED", "C:/Videos/by-hand.mkv");
    await until(() => finished.length === 1);
    await until(() => bridge.view().state === "ready");
    assert.equal(finished[0]?.path, "C:/Videos/by-hand.mkv");
  } finally {
    await close();
  }
});

test("when the stopped event is missing, the stop reply's path is used", async () => {
  const { mock, bridge, finished, close } = await rig({
    outputPath: "C:/Videos/reply.mkv",
    noStoppedEvent: true,
  });
  try {
    await bridge.connect({ port: mock.port });
    await bridge.start();
    await bridge.stop();
    assert.deepEqual(
      finished.map((item) => item.path),
      ["C:/Videos/reply.mkv"],
    );
  } finally {
    await close();
  }
});

test("a connection made mid-recording picks the recording up", async () => {
  const { mock, bridge, close } = await rig({});
  try {
    mock.active = true;
    mock.durationMs = 12_000;
    const view = await bridge.connect({ port: mock.port });
    assert.equal(view.state, "recording");
  } finally {
    await close();
  }
});

test("markers use OBS's recording time and stay in Urushi when chapters are unsupported", async () => {
  const { mock, bridge, finished, close } = await rig({
    chapters: false,
    outputPath: "C:/Videos/obs.mkv",
  });
  try {
    await bridge.connect({ port: mock.port });
    await bridge.start();
    mock.durationMs = 2500;
    let view = await bridge.mark("first");
    assert.equal(view.markers, 1);
    assert.equal(view.chapter_markers, "urushi_only");
    mock.durationMs = 4000;
    view = await bridge.mark(null);
    assert.equal(view.markers, 2);
    // OBS is asked for a chapter once; after it said no, it is not asked again.
    assert.equal(
      mock.requests.filter((request) => request.type === "CreateRecordChapter")
        .length,
      1,
    );
    await bridge.stop();
    assert.deepEqual(finished[0]?.markers, [
      { timeUs: 2_500_000, note: "first" },
      { timeUs: 4_000_000, note: null },
    ]);
  } finally {
    await close();
  }
});

test("a chapter OBS accepts is reported as embedded and carries the note", async () => {
  const { mock, bridge, close } = await rig({ chapters: true });
  try {
    await bridge.connect({ port: mock.port });
    await bridge.start();
    mock.durationMs = 1000;
    const view = await bridge.mark("Good bit");
    assert.equal(view.chapter_markers, "embedded");
    const chapter = mock.requests.find(
      (request) => request.type === "CreateRecordChapter",
    );
    assert.deepEqual(chapter?.data, { chapterName: "Good bit" });
  } finally {
    await close();
  }
});

test("marking does nothing outside a recording and rejects a bad note", async () => {
  const { mock, bridge, close } = await rig({});
  try {
    await bridge.connect({ port: mock.port });
    assert.equal((await bridge.mark("x")).markers, 0);
    await bridge.start();
    await assert.rejects(bridge.mark("bad\u0000note"));
    assert.equal(bridge.view().markers, 0);
  } finally {
    await close();
  }
});

test("a request OBS never answers times out", async () => {
  const { mock, bridge, close } = await rig({ silent: ["StartRecord"] }, null, {
    requestTimeoutMs: 100,
  });
  try {
    await bridge.connect({ port: mock.port });
    await assert.rejects(bridge.start(), /did not answer in time/u);
    assert.equal(bridge.view().state, "ready");
  } finally {
    await close();
  }
});

test("a dropped connection is retried and the recording carries on", async () => {
  const { mock, bridge, close } = await rig({});
  try {
    await bridge.connect({ port: mock.port });
    await bridge.start();
    mock.durationMs = 1000;
    await bridge.mark("kept");
    mock.dropAll();
    await until(() => !bridge.view().connected);
    assert.equal(bridge.view().state, "connecting");
    await until(() => bridge.view().connected);
    assert.equal(bridge.view().state, "recording");
    assert.equal(bridge.view().markers, 1);
  } finally {
    await close();
  }
});

test("when OBS does not come back, the bridge goes off with a message", async () => {
  const { mock, bridge, close } = await rig({});
  try {
    await bridge.connect({ port: mock.port });
    const port = mock.port;
    await mock.close();
    await until(() => bridge.view().state === "off", 3000);
    assert.equal(bridge.view().port, port);
    assert.match(bridge.view().message ?? "", /lost/u);
  } finally {
    await close().catch(() => undefined);
  }
});

test("disconnect closes the socket and stops retrying", async () => {
  const { mock, bridge, close } = await rig({});
  try {
    await bridge.connect({ port: mock.port });
    const view = await bridge.disconnect();
    assert.equal(view.state, "off");
    assert.equal(view.connected, false);
    await assert.rejects(bridge.start(), /Connect to OBS first/u);
  } finally {
    await close();
  }
});

test("the importer copies the OBS file, leaves it as it was and keeps the markers", async () => {
  const root = await mkdtemp(join(tmpdir(), "obs-import-"));
  try {
    const source = join(root, "obs-output.mkv");
    const bytes = Buffer.from("tiny synthetic recording");
    await writeFile(source, bytes);
    const library = join(root, "library");
    await mkdir(library);
    const extras = new RecordingExtras(join(root, "extras"));
    const calls: string[] = [];
    const importer = obsRecordingImporter({
      library: {
        importFile: async (file) => {
          calls.push(file);
          if (calls.length === 1) throw new Error("still being written");
          await copyFile(file, join(library, `${mediaId}.media`));
          return {
            id: mediaId,
            name: "obs-output.mkv",
            width: 1920,
            height: 1080,
            durationUs: 5_000_000,
            frameRate: 60,
            previewAvailable: true,
          };
        },
      },
      extras,
      retryDelaysMs: [1],
    });
    const imported = await importer({
      path: source,
      markers: [
        { timeUs: 1_000_000, note: "a" },
        { timeUs: 4_000_000, note: null },
        { timeUs: 9_000_000, note: "past the end" },
      ],
    });
    assert.equal(imported.media_id, mediaId);
    assert.equal(imported.markers, 2);
    assert.equal(calls.length, 2);
    assert.deepEqual(await readFile(source), bytes);
    assert.deepEqual(await readFile(join(library, `${mediaId}.media`)), bytes);
    assert.deepEqual(await extras.markers(mediaId), [
      { timeUs: 1_000_000, note: "a" },
      { timeUs: 4_000_000, note: null },
    ]);
    await assert.rejects(
      importer({ path: "relative.mkv", markers: [] }),
      /not a video/u,
    );
    await assert.rejects(
      importer({ path: join(root, "notes.txt"), markers: [] }),
      /not a video/u,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the whole path: OBS stops, the file is imported with its markers", async () => {
  const root = await mkdtemp(join(tmpdir(), "obs-flow-"));
  try {
    const source = join(root, "obs.mkv").replaceAll("\\", "/");
    await writeFile(source, "tiny synthetic recording");
    const extras = new RecordingExtras(join(root, "extras"));
    const importer = obsRecordingImporter({
      library: {
        importFile: async () => ({
          id: mediaId,
          name: "obs.mkv",
          width: 1280,
          height: 720,
          durationUs: 6_000_000,
          frameRate: 30,
          previewAvailable: true,
        }),
      },
      extras,
    });
    const { mock, bridge, close } = await rig({ outputPath: source }, null, {
      importRecording: importer,
    });
    try {
      await bridge.connect({ port: mock.port });
      await bridge.start();
      mock.durationMs = 2000;
      await bridge.mark("one");
      mock.durationMs = 3000;
      await bridge.mark("two");
      const view = await bridge.stop();
      assert.equal(view.imported?.markers, 2);
      assert.equal(view.state, "ready");
      assert.deepEqual(await extras.markers(mediaId), [
        { timeUs: 2_000_000, note: "one" },
        { timeUs: 3_000_000, note: "two" },
      ]);
    } finally {
      await close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an import that fails says so and leaves the file where OBS wrote it", async () => {
  const { mock, bridge, close } = await rig(
    { outputPath: "C:/Videos/obs.mkv" },
    null,
    {
      importRecording: async () => {
        throw new Error("C:/secret/path exploded");
      },
    },
  );
  try {
    await bridge.connect({ port: mock.port });
    await bridge.start();
    const view = await bridge.stop();
    assert.equal(view.imported, null);
    assert.match(view.message ?? "", /could not be imported/u);
    assert.ok(!(view.message ?? "").includes("secret"));
  } finally {
    await close();
  }
});
