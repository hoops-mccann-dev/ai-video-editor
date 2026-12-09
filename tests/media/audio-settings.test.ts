import assert from "node:assert/strict";
import test from "node:test";
import {
  assertAudioSettings,
  assertAudioSettingsUpdate,
  computerSoundDbRange,
  defaultAudioSettings,
} from "../../packages/domain/src/audio-settings.ts";

test("audio settings accept the two cleanup choices alone, as saved before", () => {
  assertAudioSettings(defaultAudioSettings);
  assertAudioSettings({ normalize: true, denoise: false });
  assert.throws(() => assertAudioSettings({ normalize: true }));
  assert.throws(() =>
    assertAudioSettings({ normalize: true, denoise: false, extra: 1 }),
  );
});

test("the computer sound level is a whole number of decibels within its range", () => {
  const base = { normalize: false, denoise: false };
  for (const db of [computerSoundDbRange.min, -12, 0, computerSoundDbRange.max])
    assertAudioSettings({ ...base, computerSoundDb: db });
  for (const bad of [
    computerSoundDbRange.min - 1,
    computerSoundDbRange.max + 1,
    1.5,
    Number.NaN,
    "0",
    null,
    undefined,
  ])
    assert.throws(() => assertAudioSettings({ ...base, computerSoundDb: bad }));
  assertAudioSettingsUpdate({
    schema_version: "1.0",
    project_id: "project-001",
    settings: { ...base, computerSoundDb: -6 },
  });
});
