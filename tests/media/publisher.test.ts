import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import type { CaptionWord } from "../../packages/domain/src/captions.ts";
import {
  assertPublishView,
  parseCommunityProfiles,
  transcriptSections,
  type PublishRequest,
  type RedditCommunityProfile,
} from "../../packages/domain/src/publish.ts";
import {
  organizedFolder,
  Publisher,
  safeFolderName,
  writerPrompt,
  type PublishContext,
} from "../../apps/desktop/src/publish.ts";

const second = 1_000_000;

function talk(seconds: number): CaptionWord[] {
  const words: CaptionWord[] = [];
  const sentence = ["The", "focus", "tree", "needs", "balance."];
  for (let at = 0; at + 3 <= seconds; at += 3)
    sentence.forEach((text, index) =>
      words.push({
        text,
        startUs: at * second + index * 500_000,
        endUs: at * second + index * 500_000 + 400_000,
      }),
    );
  return words;
}

async function fixture(
  write?: (prompt: string) => Promise<string | null>,
  communities?: RedditCommunityProfile[],
): Promise<{
  publisher: Publisher;
  videos: string;
  copied: string[];
  pages: string[];
  shown: string[];
  prompts: string[];
}> {
  const base = resolve("test-results/publisher");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "fixture-"));
  const videos = join(root, "Videos");
  const copied: string[] = [];
  const pages: string[] = [];
  const shown: string[] = [];
  const prompts: string[] = [];
  const context = async (request: PublishRequest): Promise<PublishContext> =>
    request.kind === "video"
      ? {
          projectName: "Lantern Valley: trailer?",
          name: "Lantern Valley trailer",
          durationUs: 400 * second,
          words: talk(400),
        }
      : {
          projectName: "Lantern Valley: trailer?",
          name: "The focus tree that broke my mod",
          durationUs: 40 * second,
          words: talk(40),
        };
  const publisher = new Publisher({
    root: join(root, "app"),
    videos: () => videos,
    context,
    ...(communities ? { communities: async () => communities } : {}),
    ...(write
      ? {
          write: async (prompt: string) => {
            prompts.push(prompt);
            return write(prompt);
          },
        }
      : {}),
    now: () => "2026-11-06T10:00:00.000Z",
    copy: (text) => copied.push(text),
    openPage: async (url) => {
      pages.push(url);
    },
    reveal: (target) => shown.push(target),
  });
  return { publisher, videos, copied, pages, shown, prompts };
}

const video: PublishRequest = {
  schema_version: "1.0",
  project_id: "project-1",
  kind: "video",
  subject_id: "project-1",
};
const short: PublishRequest = {
  schema_version: "1.0",
  project_id: "project-1",
  kind: "short",
  subject_id: "clip-1",
  tone: "funny",
};

test("everything made for a project lives in one tidy folder", () => {
  assert.equal(
    safeFolderName('Lantern: Valley? <v2>/"x"'),
    "Lantern Valley v2 x",
  );
  assert.equal(safeFolderName("ends with dots..."), "ends with dots");
  assert.equal(safeFolderName("con"), "Untitled");
  assert.equal(safeFolderName("   "), "Untitled");
  assert.equal(
    organizedFolder("/v", "My project", "Shorts"),
    join("/v", "Urushi", "My project", "Shorts"),
  );
  // A project named after its file gets the folder without the extension.
  assert.equal(
    organizedFolder("/v", "Trailer.mp4", "Video"),
    join("/v", "Urushi", "Trailer", "Video"),
  );
  assert.equal(
    organizedFolder("/v", "My.mp4 notes", "Video"),
    join("/v", "Urushi", "My.mp4 notes", "Video"),
  );
});

test("without a model the plain text is drafted and saved in the Publish folder", async () => {
  const { publisher, videos } = await fixture();
  assert.equal((await publisher.view(video)).kit, null);
  const view = await publisher.draft(video);
  assertPublishView(view);
  assert.equal(view.kit!.writtenBy, "draft");
  assert.match(view.message!, /Connect Claude or an API provider/u);
  const folder = join(videos, "Urushi", "Lantern Valley trailer", "Publish");
  assert.equal(view.folder, folder);
  assert.deepEqual((await readdir(folder)).sort(), [
    "youtube.json",
    "youtube.md",
  ]);
  const text = await readFile(join(folder, "youtube.md"), "utf8");
  assert.match(text, /## Description/u);
  assert.match(text, /\n0:00 /u);
  const stored = await publisher.view(video);
  assert.equal(stored.kit!.youtube.title, "Lantern Valley trailer");
});

test("a connected model words the text and cannot move a timestamp", async () => {
  const sectionsStarts = transcriptSections(talk(400), 400 * second).map(
    (section) => section.startUs,
  );
  const { publisher, prompts } = await fixture(async () =>
    JSON.stringify({
      titles: ["A better title", "Another idea"],
      intro: "What this trailer is.",
      chapterTitles: sectionsStarts.map((_, index) => `Part ${index + 1}`),
      tags: ["skyforge"],
      x: "Posted.",
      redditTitle: "Reddit",
      redditBody: "Body",
      linkedin: "LinkedIn",
      discord: "Discord",
    }),
  );
  const view = await publisher.draft({ ...video, tone: "professional" });
  assert.equal(view.kit!.writtenBy, "provider");
  assert.equal(view.kit!.tone, "professional");
  assert.equal(view.kit!.youtube.title, "A better title");
  assert.deepEqual(
    view.kit!.youtube.chapters.map((chapter) => chapter.startUs),
    sectionsStarts,
  );
  // The model is told the sections and not to invent timestamps.
  assert.match(prompts[0]!, /exactly \d+ short titles/u);
  assert.match(prompts[0]!, /Do not invent timestamps/u);
  assert.match(prompts[0]!, /professional/u);
});

test("an unusable model answer, or a model that is down, leaves the plain version", async () => {
  const junk = await fixture(async () => "sorry, I cannot do that");
  const first = await junk.publisher.draft(video);
  assert.equal(first.kit!.writtenBy, "draft");
  assert.match(first.message!, /could not be used/u);
  const down = await fixture(async () => {
    throw new Error("offline");
  });
  const second = await down.publisher.draft(video);
  assert.equal(second.kit!.writtenBy, "draft");
});

test("a short gets its own title, hashtags and file under Publish/Shorts", async () => {
  const { publisher, videos } = await fixture();
  const view = await publisher.draft(short);
  assert.equal(view.kit!.subject.kind, "short");
  assert.equal(view.kit!.tone, "funny");
  assert.deepEqual(view.kit!.youtube.chapters, []);
  const folder = join(
    videos,
    "Urushi",
    "Lantern Valley trailer",
    "Publish",
    "Shorts",
  );
  assert.equal(view.folder, folder);
  assert.deepEqual((await readdir(folder)).sort(), [
    "The focus tree that broke my mod.json",
    "The focus tree that broke my mod.md",
  ]);
});

test("edits are kept, checked and written back to the files", async () => {
  const { publisher, videos } = await fixture();
  const view = await publisher.draft(video);
  const edited = {
    ...view.kit!,
    youtube: { ...view.kit!.youtube, title: "My own title" },
  };
  const saved = await publisher.save(video, edited);
  assert.equal(saved.message, "Saved.");
  assert.equal(
    (await publisher.view(video)).kit!.youtube.title,
    "My own title",
  );
  const text = await readFile(
    join(videos, "Urushi", "Lantern Valley trailer", "Publish", "youtube.md"),
    "utf8",
  );
  assert.match(text, /^# My own title/u);
  await assert.rejects(
    publisher.save(video, {
      ...edited,
      youtube: { ...edited.youtube, title: "t".repeat(101) },
    }),
    /at most 100 characters/u,
  );
  await assert.rejects(
    publisher.save(short, edited),
    /belongs to something else/u,
  );
});

test("Open YouTube copies the text, opens the upload page and shows the folder", async () => {
  const { publisher, copied, pages, shown } = await fixture();
  const early = await publisher.openStudio(video);
  assert.equal(early.message, "Write the text first.");
  assert.deepEqual(pages, []);
  const view = await publisher.draft(video);
  const done = await publisher.openStudio(video);
  assert.match(done.message!, /copied/u);
  assert.deepEqual(pages, ["https://www.youtube.com/upload"]);
  assert.equal(shown.at(-1), view.folder);
  assert.ok(copied[0]!.startsWith("Lantern Valley trailer\n\n"));
  assert.match(copied[0]!, /\nChapters\n0:00 /u);
});

test("the writer prompt carries the sections and the tone", () => {
  const sections = transcriptSections(talk(400), 400 * second);
  const prompt = writerPrompt(
    {
      schema_version: "1.0",
      subject: { kind: "short", id: "c", name: "N", durationUs: 30 * second },
      tone: "funny",
      writtenBy: "draft",
      youtube: {
        title: "N",
        titleIdeas: [],
        intro: "",
        chapters: [],
        tags: [],
      },
      posts: {
        x: "",
        redditTitle: "",
        redditBody: "",
        linkedin: "",
        discord: "",
      },
      updatedAt: "x",
    },
    sections,
    "hello",
  );
  assert.match(prompt, /YouTube Short/u);
  assert.match(prompt, /funny/u);
  assert.match(
    prompt,
    new RegExp(`exactly ${sections.length} short titles`, "u"),
  );
});

test("an edited short keeps its title and tags and rewrites its file", async () => {
  const { publisher, videos } = await fixture();
  const view = await publisher.draft(short);
  const edited = {
    ...view.kit!,
    youtube: {
      ...view.kit!.youtube,
      title: "My own short title",
      tags: ["skyforge", "mod", "shorts"],
    },
  };
  const saved = await publisher.save(short, edited);
  assert.equal(saved.message, "Saved.");
  const text = await readFile(
    join(
      videos,
      "Urushi",
      "Lantern Valley trailer",
      "Publish",
      "Shorts",
      "The focus tree that broke my mod.md",
    ),
    "utf8",
  );
  assert.match(text, /^# My own short title/u);
  assert.match(text, /skyforge, mod, shorts/u);
});

test("a thumbnail is saved as a JPEG in the Thumbnails folder and nothing else is accepted", async () => {
  const { publisher, videos } = await fixture();
  const jpeg = new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 0xff, 0xd9,
  ]);
  const view = await publisher.saveThumbnail(video, jpeg);
  const folder = join(videos, "Urushi", "Lantern Valley trailer", "Thumbnails");
  assert.equal(view.folder, folder);
  assert.match(view.message!, /^Thumbnail saved: /u);
  assert.deepEqual(
    [...(await readFile(join(folder, "thumbnail.jpg")))],
    [...jpeg],
  );
  assert.deepEqual(await readdir(folder), ["thumbnail.jpg"]);
  await assert.rejects(
    publisher.saveThumbnail(video, new Uint8Array([1, 2, 3, 4, 5, 6])),
    /JPEG under 2 MB/u,
  );
  await assert.rejects(
    publisher.saveThumbnail(
      video,
      new Uint8Array(2 * 1024 * 1024 + 1).fill(0xff),
    ),
    /JPEG under 2 MB/u,
  );
  await assert.rejects(
    publisher.saveThumbnail(short, jpeg),
    /Only a video has a thumbnail/u,
  );
});

test("each community the person lists gets its own Reddit package, kept in step with edits", async () => {
  const profiles = parseCommunityProfiles([
    {
      name: "skyforge",
      flair: "Mod Showcase",
      title_prefix: "[Mod]",
      note: "Self-promotion only on Saturdays.",
    },
    { name: "r/skyforge", flair: "duplicate" },
    { name: "not a name!" },
    { name: "r/WorldConquest", note: "No video links in the title." },
    "garbage",
  ]);
  assert.deepEqual(
    profiles.map((profile) => profile.name),
    ["r/skyforge", "r/WorldConquest"],
  );
  const { publisher, videos } = await fixture(undefined, profiles);
  const view = await publisher.draft(video);
  assertPublishView(view);
  const posts = view.kit!.posts.redditCommunities!;
  assert.equal(posts.length, 2);
  assert.equal(posts[0]!.title, `[Mod] ${view.kit!.posts.redditTitle}`);
  assert.equal(posts[0]!.flair, "Mod Showcase");
  assert.equal(posts[1]!.title, view.kit!.posts.redditTitle);
  assert.equal(posts[0]!.body, view.kit!.posts.redditBody);
  const written = await readFile(
    join(videos, "Urushi", "Lantern Valley trailer", "Publish", "youtube.md"),
    "utf8",
  );
  assert.match(written, /#### r\/skyforge/u);
  assert.match(written, /Flair: Mod Showcase/u);
  assert.match(written, /Rules note: Self-promotion only on Saturdays\./u);
  assert.match(written, /post it yourself from your own account/u);

  // Editing the Reddit text updates every community's copy, not its notes.
  const edited = await publisher.save(video, {
    ...view.kit!,
    posts: {
      ...view.kit!.posts,
      redditTitle: "A new title",
      redditBody: "A new body.",
    },
  });
  const after = edited.kit!.posts.redditCommunities!;
  assert.equal(after[0]!.title, "[Mod] A new title");
  assert.equal(after[1]!.title, "A new title");
  assert.equal(after[1]!.body, "A new body.");
  assert.equal(after[0]!.note, "Self-promotion only on Saturdays.");

  // Nobody listed: the kit is exactly as before.
  const plain = await fixture();
  assert.equal(
    (await plain.publisher.draft(video)).kit!.posts.redditCommunities,
    undefined,
  );
});
