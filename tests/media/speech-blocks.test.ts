import assert from "node:assert/strict";
import test from "node:test";

import {
  speechBlockSampleRate as rate,
  splitSpeechBlocks,
  timedBlockWords,
  wordsWithinSource,
} from "../../packages/media-engine/src/speech-blocks.ts";
import { buildLocalTranscript } from "../../packages/media-engine/src/transcription.ts";

/** Loud sound with a short quiet gap at each given second. */
function speech(seconds: number, gaps: readonly number[]): Float32Array {
  const audio = new Float32Array(Math.round(seconds * rate));
  for (let at = 0; at < audio.length; at++) {
    const time = at / rate;
    const quiet = gaps.some((gap) => time >= gap && time < gap + 0.4);
    audio[at] = quiet ? 0 : Math.sin(at / 5) * 0.3;
  }
  return audio;
}

test("long speech is cut in quiet moments into blocks under the model's window", () => {
  const audio = speech(95, [5, 24, 47, 60, 71]);
  const blocks = splitSpeechBlocks(audio);
  assert.equal(blocks[0]!.start, 0);
  assert.equal(blocks.at(-1)!.end, audio.length);
  for (const [index, block] of blocks.entries()) {
    assert.ok(block.end - block.start <= 28 * rate);
    if (index) assert.equal(block.start, blocks[index - 1]!.end);
    assert.equal(block.silent, false);
  }
  const cuts = blocks.slice(1).map((block) => block.start / rate);
  assert.equal(cuts.length, 3);
  for (const [index, gap] of [24, 47, 71].entries())
    assert.ok(
      cuts[index]! > gap && cuts[index]! < gap + 0.4,
      `cut ${cuts[index]} in the gap at ${gap}`,
    );
});

test("speech without a pause still splits; silence is marked and short audio stays whole", () => {
  const steady = splitSpeechBlocks(speech(70, []));
  assert.ok(steady.length >= 3);
  assert.ok(steady.every((block) => block.end - block.start <= 28 * rate));
  assert.deepEqual(splitSpeechBlocks(new Float32Array(3 * rate)), [
    { start: 0, end: 3 * rate, silent: true },
  ]);
  assert.deepEqual(splitSpeechBlocks(new Float32Array(0)), []);
});

const times = (words: ReturnType<typeof timedBlockWords>) =>
  words.map((word) => word.timestamp.map((time) => Math.round(time * 100)));

test("one word with an impossible time never loses the others", () => {
  // The shapes the model returned for a clear public reading and talk.
  const words = timedBlockWords(
    [
      { text: " tastes", timestamp: [4.2, 4.82] },
      { text: "—,", timestamp: [4.82, 4.76] },
      { text: " sour,", timestamp: [4.92, 5.24] },
      { text: " ghost", timestamp: [69.98, 69.98] },
      { text: " and", timestamp: [5.5, 5.8] },
      { text: " salt", timestamp: null },
      { text: "", timestamp: null },
    ],
    100,
    20,
  );
  assert.deepEqual(
    words.map((word) => word.text.trim()),
    ["tastes", "—,", "sour,", "ghost", "and", "salt"],
  );
  assert.deepEqual(
    words.map((word) => word.flags?.length ?? 0),
    [0, 1, 0, 1, 0, 1],
  );
  assert.deepEqual(times(words)[2], [10492, 10524]);
  assert.deepEqual(times(words)[3], [10524, 10550]);
  assert.deepEqual(times(words)[5], [10580, 10620]);
  const transcript = buildLocalTranscript(
    {
      projectId: "project-0001",
      sourceId: "source-0001",
      durationUs: 120_000_000,
      sourceStartUs: 0,
    },
    words,
  );
  assert.equal(
    transcript.segments.flatMap((segment) => segment.words).length,
    6,
  );
});

test("a jump ahead costs only the word that jumped, and times never run backwards", () => {
  const chunks = Array.from({ length: 40 }, (_, index) => ({
    text: ` word${index}`,
    timestamp: index === 5 ? [25, 25.1] : [index * 0.5, index * 0.5 + 0.9],
  }));
  const words = timedBlockWords(chunks, 0, 28);
  assert.equal(words.length, 40);
  assert.equal(words.filter((word) => word.flags).length, 1);
  assert.ok(
    words.every(
      (word, index) =>
        word.timestamp[1] >= word.timestamp[0] &&
        (index === 0 || word.timestamp[0] >= words[index - 1]!.timestamp[0]),
    ),
  );
  assert.deepEqual(timedBlockWords(null, 0, 28), []);
  // Nothing timed at all: the words still land inside the block, in order.
  const untimed = timedBlockWords(
    [{ text: "a" }, { text: "b" }, { text: "c" }],
    10,
    1,
  );
  assert.equal(untimed.length, 3);
  assert.ok(untimed.every((w) => w.timestamp[0] >= 10 && w.timestamp[1] <= 11));
});

test("sound that starts before the picture or outlasts it keeps its words", () => {
  const words = wordsWithinSource(
    [
      { text: "gone", timestamp: [0, 0.01] },
      { text: "first", timestamp: [0.01, 0.4] },
      { text: "last", timestamp: [9.5, 10.4] },
      { text: "after", timestamp: [10.6, 11] },
    ],
    -23_000,
    10_000_000,
  );
  assert.deepEqual(
    words.map((word) => word.text),
    ["first", "last"],
  );
  assert.equal(words[0]!.timestamp[0], 0.023);
  const transcript = buildLocalTranscript(
    {
      projectId: "project-0001",
      sourceId: "source-0001",
      durationUs: 10_000_000,
      sourceStartUs: -23_000,
    },
    words,
  );
  assert.equal(transcript.segments[0]!.words[0]!.start_us, 0);
});
