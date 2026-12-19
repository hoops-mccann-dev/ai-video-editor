/**
 * Words the person tells Urushi to expect in their videos (Settings, "Words
 * in your videos"): names, game titles, jargon the speech model would
 * otherwise mishear. They are given to the model as its prompt (the text it
 * assumes came just before), and words the model did hear, in any case, get
 * the person's spelling. Nothing is guessed: only exact matches change.
 */

export const maxSpeechWordsText = 400;
const maxEntries = 40;
const maxEntryLength = 60;

/** The list from the Settings text: comma or line separated, trimmed, unique. */
export function speechWordList(text: string | undefined): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const list: string[] = [];
  for (const raw of text.split(/[,\n;]/u)) {
    const entry = raw.replace(/\s+/gu, " ").trim();
    if (!entry || entry.length > maxEntryLength) continue;
    const key = entry.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(entry);
    if (list.length === maxEntries) break;
  }
  return list;
}

/** The prompt text: a plain sentence of the words, as Whisper expects. */
export function speechPrompt(words: readonly string[]): string {
  return words.length ? ` ${words.join(", ")}.` : "";
}

interface TimedWord {
  text: string;
}

const bare = (text: string) =>
  text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/**
 * Gives words the model heard the person's spelling: a run of transcript
 * words that equals an entry, ignoring case and surrounding punctuation, is
 * rewritten word by word (same count, same timings, punctuation kept).
 */
export function applySpeechWords<T extends TimedWord>(
  words: T[],
  list: readonly string[],
): T[] {
  if (!list.length) return words;
  const entries = list
    .map((entry) => entry.split(" "))
    .sort((a, b) => b.length - a.length);
  const out = words.map((word) => ({ ...word }));
  for (let i = 0; i < out.length; i++) {
    for (const entry of entries) {
      if (i + entry.length > out.length) continue;
      const match = entry.every(
        (part, k) => bare(out[i + k]!.text) === bare(part),
      );
      if (!match) continue;
      entry.forEach((part, k) => {
        const word = out[i + k]!;
        const core = bare(word.text);
        const at = word.text.toLowerCase().indexOf(core);
        if (at < 0 || !core) return;
        word.text =
          word.text.slice(0, at) +
          part.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "") +
          word.text.slice(at + core.length);
      });
      i += entry.length - 1;
      break;
    }
  }
  return out;
}
