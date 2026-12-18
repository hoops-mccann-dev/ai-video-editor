import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  assertRecordingTestView,
  describeRecordingTest,
  recordingTestMessages,
  recordingTestSeconds,
  type RecordingTestFacts,
} from "../../packages/domain/src/recording-test.ts";

import {
  durationWords,
  folderPlace,
  initialQuality,
  meterFallDbPerSecond,
  meterFloorDb,
  meterFraction,
  meterLevel,
  meterReadout,
  roomLine,
  sizeLines,
  worstProblem,
} from "../../apps/desktop/renderer/record-format.ts";
import type { RecordingCheckView } from "../../packages/domain/src/recording-check.ts";

const check = (
  minutes: number | null,
  path = "C:\\Users\\someone\\AppData\\Roaming\\Urushi\\recordings",
  isDefault = true,
): RecordingCheckView => ({
  status: "ok",
  free_bytes: minutes === null ? null : 100 * 1024 ** 3,
  format: { quality: "high_quality", codec: "h264" },
  folder: { path, is_default: isDefault },
  bytes_per_minute: 1,
  per_hour_bytes: { lossless: 60, high_quality: 60, lean: 60, waiting: 60 },
  minutes,
  problems: [],
});

test("the room line says how long a take can be and on which drive", () => {
  assert.equal(roomLine(check(110)), "Room for about 1 h 50 min on C:");
  assert.equal(roomLine(check(45)), "Room for about 45 min on C:");
  assert.equal(roomLine(check(120)), "Room for about 2 h on C:");
  assert.equal(roomLine(check(99_999)), "Room for more than 99 h on C:");
  assert.equal(roomLine(check(0)), "No room on C:");
  assert.equal(roomLine(check(null)), "Saved on C:");
  assert.equal(
    roomLine(check(300, "D:\\Videos\\", false)),
    "Room for about 5 h in Videos on D:",
  );
  assert.equal(
    roomLine(check(300, "/home/someone/.config/urushi/recordings")),
    "Room for about 5 h on this device",
  );
  assert.equal(
    roomLine(check(300, "/media/disk/Takes", false)),
    "Room for about 5 h in Takes",
  );
});

test("a folder reads by drive, or name and drive once chosen", () => {
  assert.equal(folderPlace("c:\\anything", true), "C:");
  assert.equal(folderPlace("E:\\", false), "E:");
  assert.equal(
    folderPlace("\\\\nas\\share\\Takes", false),
    "Takes on \\\\nas\\share",
  );
  assert.equal(durationWords(59.9), "59 min");
  assert.equal(durationWords(61), "1 h 1 min");
});

test("the notice names the first blocking problem, else the first warning", () => {
  assert.equal(worstProblem([]), null);
  const warn = {
    severity: "warn" as const,
    source: "disk" as const,
    message: "About 45 minutes of recording fit on this drive.",
  };
  const block = {
    severity: "block" as const,
    source: "folder" as const,
    message: "The recordings folder is not available.",
  };
  assert.equal(worstProblem([warn]), warn);
  assert.equal(worstProblem([warn, block]), block);
});

test("the quality choice follows the preference and what the computer can encode", () => {
  const preference = {
    quality: "high_quality" as const,
    codec: "h264" as const,
    frameRate: 30 as const,
  };
  assert.deepEqual(initialQuality(preference, ["h264", "hevc"]), {
    quality: "high_quality",
    codec: "h264",
    frameRate: 30,
    plannedMinutes: 0,
    losslessOnly: false,
  });
  // No hardware encoder: only lossless is offered.
  assert.deepEqual(initialQuality({ ...preference, frameRate: 60 }, []), {
    quality: "lossless",
    codec: "h264",
    frameRate: 60,
    plannedMinutes: 0,
    losslessOnly: true,
  });
  // HEVC stays when the preference asks and the computer has it…
  assert.equal(
    initialQuality({ ...preference, codec: "hevc" }, ["h264", "hevc"]).codec,
    "hevc",
  );
  // …and becomes H.264 where only H.264 can be encoded.
  assert.equal(
    initialQuality({ ...preference, codec: "hevc" }, ["h264"]).codec,
    "h264",
  );
  assert.equal(
    initialQuality({ ...preference, quality: "lossless" }, ["h264"]).quality,
    "lean",
  );
  // 24 and 25 fps are kept like 30 and 60.
  assert.equal(
    initialQuality({ ...preference, frameRate: 24 }, ["h264"]).frameRate,
    24,
  );
  // The old stored default of one hour opens on No limit.
  assert.equal(
    initialQuality({ ...preference, plannedMinutes: 60 }, ["h264"])
      .plannedMinutes,
    0,
  );
  // The planned length is remembered, no limit when never chosen.
  assert.equal(
    initialQuality({ ...preference, plannedMinutes: 180 }, ["h264"])
      .plannedMinutes,
    180,
  );
});

test("the size lines come from the check and are empty without one", () => {
  assert.deepEqual(sizeLines(null), {
    lean: "",
    waiting: "",
    high_quality: "",
    lossless: "",
  });
  const view = (high: number | null) =>
    ({
      per_hour_bytes: {
        lossless: 190e9,
        high_quality: high,
        lean: 9e9,
        waiting: 1.1e9,
      },
    }) as never;
  assert.deepEqual(sizeLines(view(18.2e9)), {
    lean: "about 9.0 GB per hour",
    waiting: "about 1.1 GB per hour",
    high_quality: "about 18 GB per hour",
    lossless: "about 190 GB per hour",
  });
  assert.equal(sizeLines(view(null)).high_quality, "");
});

test("meters map -60 to 0 dBFS, jump up and fall back smoothly", () => {
  assert.equal(meterFraction(null), 0);
  assert.equal(meterFraction(-120), 0);
  assert.equal(meterFraction(-30), 0.5);
  assert.equal(meterFraction(0), 1);
  assert.equal(meterFraction(6), 1);
  // A louder reading shows at once.
  assert.equal(meterLevel(-50, -18, 16), -18);
  // A quieter one falls at the set rate, never below it or the floor.
  assert.equal(meterLevel(-18, -40, 500), -18 - meterFallDbPerSecond / 2);
  assert.equal(meterLevel(-18, -20, 1000), -20);
  assert.equal(meterLevel(-58, null, 1000), meterFloorDb);
  assert.equal(meterReadout(null), "—");
  assert.equal(meterReadout(-120), "—");
  assert.equal(meterReadout(-18.06), "-18 dB");
  assert.equal(meterReadout(0.4), "0 dB");
});

// --- The test take (Test 5 seconds) ------------------------------------------

const facts = (
  change: Partial<RecordingTestFacts> = {},
): RecordingTestFacts => ({
  picture: true,
  microphone: { asked: true, peakDb: -9.2 },
  computerSound: { asked: true, peakDb: -18 },
  camera: { asked: false, recorded: false },
  ...change,
});

test("the test result is one plain line naming what was recorded and the microphone peak", () => {
  assert.equal(recordingTestSeconds, 5);
  assert.equal(
    describeRecordingTest(facts()),
    "Picture and both sounds recorded. Microphone peak -9 dB.",
  );
  // Only the microphone asked for.
  assert.equal(
    describeRecordingTest(facts({ computerSound: { asked: false } })),
    "Picture and microphone recorded. Microphone peak -9 dB.",
  );
  // Only the computer's sound: its own peak is named.
  assert.equal(
    describeRecordingTest(
      facts({
        microphone: { asked: false },
        computerSound: { asked: true, peakDb: -12.4 },
      }),
    ),
    "Picture and computer sound recorded. Computer sound peak -12 dB.",
  );
  // A camera is listed when it was recorded.
  assert.equal(
    describeRecordingTest(facts({ camera: { asked: true, recorded: true } })),
    "Picture, both sounds and camera recorded. Microphone peak -9 dB.",
  );
  // No sound asked for: the picture alone.
  assert.equal(
    describeRecordingTest(
      facts({ microphone: { asked: false }, computerSound: { asked: false } }),
    ),
    "Picture recorded.",
  );
});

test("the test result names what was missing", () => {
  // A muted microphone: digital silence, or no audio at all.
  for (const peakDb of [-120, -80, null])
    assert.equal(
      describeRecordingTest(facts({ microphone: { asked: true, peakDb } })),
      `Picture and computer sound recorded. ${recordingTestMessages.microphoneSilent} Computer sound peak -18 dB.`,
    );
  // Nothing playing on the computer.
  assert.equal(
    describeRecordingTest(
      facts({ computerSound: { asked: true, peakDb: -120 } }),
    ),
    `Picture and microphone recorded. ${recordingTestMessages.computerSilent} Microphone peak -9 dB.`,
  );
  // A camera that did not record, and a take without a picture.
  assert.equal(
    describeRecordingTest(
      facts({
        picture: false,
        camera: { asked: true, recorded: false },
        microphone: { asked: false },
        computerSound: { asked: false },
      }),
    ),
    `${recordingTestMessages.noPicture} ${recordingTestMessages.cameraMissing}`,
  );
  // A loud microphone says it may clip; a peak that rounds to zero reads "0 dB".
  assert.equal(
    describeRecordingTest(
      facts({
        microphone: { asked: true, peakDb: -0.2 },
        computerSound: { asked: false },
      }),
    ),
    "Picture and microphone recorded. Microphone peak 0 dB, which may clip. Lower its level.",
  );
  // The worst case still fits the exchange's 300 characters.
  assert.ok(
    describeRecordingTest(
      facts({
        picture: false,
        microphone: { asked: true, peakDb: null },
        computerSound: { asked: true, peakDb: null },
        camera: { asked: true, recorded: false },
      }),
    ).length <= 300,
  );
});

test("the test exchange is a line, peaks and an id, never a path", () => {
  const take = "3f6c8a52-9d1b-4c7e-8a40-5b2e1f0c9d37";
  const finished = {
    status: "finished",
    take_id: take,
    message: "Picture recorded.",
    microphone_peak_db: null,
    computer_sound_peak_db: -18,
  };
  assertRecordingTestView(finished);
  assertRecordingTestView({ ...finished, take_id: null });
  assertRecordingTestView({
    status: "cancelled",
    take_id: null,
    message: "",
    microphone_peak_db: null,
    computer_sound_peak_db: null,
  });
  for (const wrong of [
    { ...finished, take_id: "C:/Users/me/take.mkv" },
    { ...finished, take_id: "../take" },
    { ...finished, status: "failed" },
    { ...finished, status: "cancelled" },
    { ...finished, message: "" },
    { ...finished, message: "x".repeat(301) },
    { ...finished, message: "bad\u0000line" },
    { ...finished, microphone_peak_db: -121 },
    { ...finished, computer_sound_peak_db: "-18" },
    { ...finished, path: "/tmp/take.mkv" },
    { status: "finished", take_id: null, message: "x" },
  ])
    assert.throws(() => assertRecordingTestView(wrong));
});

test("the footer offers Cancel, Test 5 seconds and Start recording, in that order", async () => {
  const html = await readFile(
    new URL("../../apps/desktop/renderer/index.html", import.meta.url),
    "utf8",
  );
  const at = (id: string) => html.indexOf(`id="${id}"`);
  assert.ok(at("record-cancel") > 0);
  assert.ok(at("record-cancel") < at("record-test"));
  assert.ok(at("record-test") < at("record-start"));
  assert.match(html, /id="record-test"[^>]*>\s*Test 5 seconds\s*</u);
  // The take plays in the camera's frame, so the dialog keeps its size.
  const frame = html.slice(at("record-camera-frame"), at("record-camera-note"));
  assert.ok(frame.includes('id="record-test-video"'));
  assert.ok(frame.includes("controls"));
});
