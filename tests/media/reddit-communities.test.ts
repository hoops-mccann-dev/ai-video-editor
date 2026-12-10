import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import type { PublishKit } from "../../packages/domain/src/publish.ts";
import {
  assertRedditCommunityList,
  assertRedditCopyRequest,
  assertRedditOpenRequest,
  assertRedditPackagesView,
  buildRedditPackages,
  redditSubmitUrl,
  renderRedditTitle,
  type RedditCommunity,
  type RedditCommunityList,
} from "../../packages/domain/src/reddit-communities.ts";
import {
  RedditCommunityStore,
  RedditPackager,
} from "../../apps/desktop/src/reddit-communities.ts";

const community = (patch: Partial<RedditCommunity> = {}): RedditCommunity => ({
  name: "r/example",
  title_template: "[Video] {title}",
  flair: "Showcase",
  post_type: "video",
  max_title_length: 100,
  rules_note: "No self-promotion on weekdays. Use the flair.",
  ...patch,
});

async function folder(): Promise<string> {
  const base = resolve("test-results/reddit-communities");
  await mkdir(base, { recursive: true });
  return mkdtemp(join(base, "fixture-"));
}

const kit = {
  subject: { name: "Example Game" },
  posts: {
    redditTitle: "I rebuilt the whole focus tree in one evening",
    redditBody: "A short note about the video.",
  },
} as unknown as PublishKit;

const list = (communities: unknown[]) => ({
  schema_version: "1.0",
  communities,
});

test("the title template fills {title} and {game}", () => {
  assert.equal(
    renderRedditTitle(
      "[{game}] {title}",
      { title: "A  tour", game: "Example" },
      100,
    ),
    "[Example] A tour",
  );
});

test("a long title is shortened inside the limit and keeps the fixed words", () => {
  const title = renderRedditTitle(
    "[Video] {title}",
    { title: "word ".repeat(60).trim(), game: "" },
    50,
  );
  assert.ok(title.length <= 50);
  assert.ok(title.startsWith("[Video] word"));
  assert.ok(title.endsWith("…"));
  // Fixed words alone over the limit: the whole title is cut instead.
  const cut = renderRedditTitle(
    `${"x".repeat(40)} {title}`,
    { title: "Hi", game: "" },
    30,
  );
  assert.ok(cut.length <= 30);
});

test("invalid communities and lists are refused", () => {
  assertRedditCommunityList(list([community()]));
  for (const bad of [
    community({ name: "example" }),
    community({ name: "r/ab" }),
    community({ name: `r/${"a".repeat(22)}` }),
    community({ name: "r/bad-name" }),
    community({ name: "r/exa/mple" }),
    community({ title_template: "no title here" }),
    community({ title_template: "{title} {oops}" }),
    community({ title_template: "{title} {" }),
    community({ max_title_length: 5 }),
    community({ max_title_length: 301 }),
    community({ max_title_length: 100.5 }),
    community({ post_type: "text" as "video" }),
    community({ flair: "x".repeat(65) }),
    community({ rules_note: "x".repeat(501) }),
    { ...community(), extra: 1 },
  ])
    assert.throws(() => assertRedditCommunityList(list([bad])));
  assert.throws(() =>
    assertRedditCommunityList(
      list([community(), community({ name: "r/EXAMPLE" })]),
    ),
  );
  assert.throws(() =>
    assertRedditCommunityList(
      list(
        Array.from({ length: 13 }, (_, i) =>
          community({ name: `r/example${i}` }),
        ),
      ),
    ),
  );
  assert.throws(() => assertRedditCommunityList({ ...list([]), extra: 1 }));
});

test("the submit page is built only from a strictly valid name", () => {
  assert.equal(
    redditSubmitUrl("r/example"),
    "https://www.reddit.com/r/example/submit",
  );
  for (const bad of [
    "r/ab",
    "r/a b",
    "r/../x",
    "r/x?y=1",
    "r/ex@mple",
    "https://evil.example",
    7,
    null,
  ])
    assert.throws(() => redditSubmitUrl(bad));
  assert.throws(() => assertRedditOpenRequest({ name: "r/x/y" }));
  assert.throws(() => assertRedditOpenRequest({ name: "example", extra: 1 }));
  assert.throws(() =>
    assertRedditCopyRequest({
      project_id: "p",
      name: "r/example",
      part: "all",
    }),
  );
});

test("one package per community; the link appears only with a receipt", () => {
  const communities = [
    community(),
    community({
      name: "r/example_two",
      post_type: "link",
      flair: "",
      rules_note: "",
    }),
  ];
  const posts = kit.posts;
  const without = buildRedditPackages({
    communities,
    posts,
    game: "Example Game",
    videoUrl: null,
  });
  assert.equal(without.length, 2);
  assert.equal(
    without[0]?.title,
    "[Video] I rebuilt the whole focus tree in one evening",
  );
  assert.equal(without[0]?.link, null);
  assert.equal(without[0]?.body, "A short note about the video.");
  assert.equal(without[1]?.body, "");
  assert.ok(
    without[1]?.checklist.some((line) =>
      line.includes("Upload the video first"),
    ),
  );
  const url = "https://youtu.be/abcDEF123_-";
  const withLink = buildRedditPackages({
    communities,
    posts,
    game: "Example Game",
    videoUrl: url,
  });
  assert.equal(withLink[0]?.link, url);
  assert.ok(withLink[0]?.body.endsWith(url));
  assert.equal(withLink[1]?.link, url);
  assert.equal(withLink[1]?.body, "");
  assert.ok(
    withLink[1]?.checklist.every(
      (line) => !line.includes("Upload the video first"),
    ),
  );
  // The rules note becomes the person's checklist; the app never posts.
  assert.ok(withLink[0]?.checklist.includes("No self-promotion on weekdays."));
  assert.ok(withLink[0]?.checklist.includes('Choose the flair "Showcase".'));
  assert.ok(withLink[0]?.checklist.at(-1)?.includes("the app does not post"));
  assert.equal(
    withLink[0]?.submit_url,
    "https://www.reddit.com/r/example/submit",
  );
  assertRedditPackagesView({
    packages: withLink,
    has_link: true,
    message: null,
  });
});

test("storage round trip, atomic file, and the older flat file is read", async () => {
  const root = await folder();
  const file = join(root, "publish", "reddit-communities.json");
  const store = new RedditCommunityStore(file);
  assert.deepEqual(await store.read(), {
    schema_version: "1.0",
    communities: [],
  });
  const saved = await store.save(
    list([
      community({ name: " r/Example ", rules_note: "Line one.\r\nLine two." }),
    ]),
  );
  assert.equal(saved.communities[0]?.name, "r/Example");
  assert.equal(saved.communities[0]?.rules_note, "Line one.\nLine two.");
  assert.deepEqual(await store.read(), saved);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), saved);
  await assert.rejects(store.save(list([community({ name: "r/x" })])));
  assert.deepEqual(await store.read(), saved);
  const legacy = join(root, "legacy.json");
  await writeFile(
    legacy,
    JSON.stringify([
      {
        name: "r/example",
        flair: "F",
        title_prefix: "[Mod]",
        note: "Be kind.",
      },
      { name: "bad name" },
    ]),
  );
  const old = await new RedditCommunityStore(legacy).read();
  assert.equal(old.communities.length, 1);
  assert.equal(old.communities[0]?.title_template, "[Mod] {title}");
  assert.throws(() => new RedditCommunityStore("relative.json"));
});

test("copy and open use only the clipboard and the page opener; nothing is posted", async () => {
  const root = await folder();
  const store = new RedditCommunityStore(join(root, "c.json"));
  const copied: string[] = [];
  const opened: string[] = [];
  const packager = new RedditPackager({
    store,
    kit: async () => kit,
    videoUrl: async () => null,
    copy: (text) => copied.push(text),
    openPage: async (url) => {
      opened.push(url);
    },
  });
  assert.equal(
    (await packager.packages("p")).message,
    "List the communities you post in first.",
  );
  const stored: RedditCommunityList = {
    schema_version: "1.0",
    communities: [community()],
  };
  await store.save(stored);
  const view = await packager.packages("p");
  assert.equal(view.packages.length, 1);
  assert.equal(view.has_link, false);
  await packager.copy("p", "r/example", "title");
  assert.equal(copied[0], view.packages[0]?.title);
  await assert.rejects(packager.copy("p", "r/example", "link"));
  await assert.rejects(packager.copy("p", "r/other", "title"));
  await packager.openSubmit("r/example");
  assert.deepEqual(opened, ["https://www.reddit.com/r/example/submit"]);
  await assert.rejects(packager.openSubmit("r/other"));
  await assert.rejects(packager.openSubmit("r/../x"));
  assert.equal(opened.length, 1);
  const noKit = new RedditPackager({
    store,
    kit: async () => null,
    videoUrl: async () => null,
    copy: () => {},
    openPage: async () => {},
  });
  assert.equal((await noKit.packages("p")).packages.length, 0);
});

test("building packages makes no network request", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (() => {
    throw new Error("network used");
  }) as typeof fetch;
  try {
    const root = await folder();
    const store = new RedditCommunityStore(join(root, "c.json"));
    await store.save(list([community()]));
    const packager = new RedditPackager({
      store,
      kit: async () => kit,
      videoUrl: async () => "https://youtu.be/abcDEF123_-",
      copy: () => {},
      openPage: async () => {},
    });
    assert.equal((await packager.packages("p")).packages.length, 1);
  } finally {
    globalThis.fetch = original;
  }
});
