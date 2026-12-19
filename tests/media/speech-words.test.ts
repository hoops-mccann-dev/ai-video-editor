import assert from "node:assert/strict";
import test from "node:test";
import {
  applySpeechWords,
  speechPrompt,
  speechWordList,
} from "../../packages/media-engine/src/speech-words.ts";

test("the Settings text becomes a trimmed, unique list and a prompt", () => {
  assert.deepEqual(
    speechWordList(" Hearts of Iron,  HOI4\nagentic; hearts of iron ,, "),
    ["Hearts of Iron", "HOI4", "agentic"],
  );
  assert.deepEqual(speechWordList(undefined), []);
  assert.equal(
    speechPrompt(["Hearts of Iron", "HOI4"]),
    " Hearts of Iron, HOI4.",
  );
  assert.equal(speechPrompt([]), "");
});

test("words the model heard get the person's spelling, timings and punctuation kept", () => {
  const words = [
    { text: " for", start: 1 },
    { text: " agentic", start: 2 },
    { text: " hearts", start: 3 },
    { text: " of", start: 4 },
    { text: " iron,", start: 5 },
    { text: " hoi4.", start: 6 },
    { text: " iron", start: 7 },
  ];
  const fixed = applySpeechWords(words, ["Hearts of Iron", "HOI4"]);
  assert.deepEqual(
    fixed.map((word) => word.text),
    [" for", " agentic", " Hearts", " of", " Iron,", " HOI4.", " iron"],
  );
  assert.deepEqual(
    fixed.map((word) => word.start),
    [1, 2, 3, 4, 5, 6, 7],
  );
  // The input is not changed, and nothing changes without a list.
  assert.equal(words[2]!.text, " hearts");
  assert.equal(applySpeechWords(words, []), words);
});
