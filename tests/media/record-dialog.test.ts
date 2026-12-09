import assert from "node:assert/strict";
import test from "node:test";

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
  per_hour_bytes: { lossless: 60, high_quality: 60 },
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
    plannedMinutes: 60,
    losslessOnly: false,
  });
  // No hardware encoder: only lossless is offered.
  assert.deepEqual(initialQuality({ ...preference, frameRate: 60 }, []), {
    quality: "lossless",
    codec: "h264",
    frameRate: 60,
    plannedMinutes: 60,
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
    "lossless",
  );
  // The planned length is remembered, one hour when never chosen.
  assert.equal(
    initialQuality({ ...preference, plannedMinutes: 180 }, ["h264"])
      .plannedMinutes,
    180,
  );
});

test("the size lines come from the check and are empty without one", () => {
  assert.deepEqual(sizeLines(null), { high_quality: "", lossless: "" });
  const view = (high: number | null) =>
    ({ per_hour_bytes: { lossless: 190e9, high_quality: high } }) as never;
  assert.deepEqual(sizeLines(view(18.2e9)), {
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
