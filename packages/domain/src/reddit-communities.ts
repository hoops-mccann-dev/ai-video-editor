/**
 * The communities the person posts in (E3, U-008, docs/59): a local list the
 * person writes, and a pure builder of one ready post package per community.
 * Nothing here posts: Reddit's API is not used, the person posts by hand.
 */

export const redditCommunityLimits = {
  communities: 12,
  template: 200,
  flair: 64,
  rulesNote: 500,
  minTitle: 20,
  maxTitle: 300,
  checklistItems: 8,
  checklistItem: 200,
} as const;

/** A community name without the "r/": 3 to 21 letters, digits and underscores. */
const bareName = /^[A-Za-z0-9_]{3,21}$/u;
const placeholders = ["title", "game"] as const;

export type RedditPostType = "video" | "link";

export interface RedditCommunity {
  /** "r/name" */
  name: string;
  /** Placeholders {title} (required) and {game}; for example "[Video] {title}". */
  title_template: string;
  flair: string;
  /** Video: the title and body with the link at its end. Link: the link alone. */
  post_type: RedditPostType;
  max_title_length: number;
  /** The person's own free-text note about the community's rules. */
  rules_note: string;
}

export interface RedditCommunityList {
  schema_version: "1.0";
  communities: RedditCommunity[];
}

export const defaultRedditCommunityList: RedditCommunityList = {
  schema_version: "1.0",
  communities: [],
};

/** "r/example" or "example" to the bare name, or null when it is not a valid name. */
export function bareCommunityName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const name = trimmed.startsWith("r/") ? trimmed.slice(2) : trimmed;
  return bareName.test(name) ? name : null;
}

/** The submit page for a community; refuses any name that is not strictly valid. */
export function redditSubmitUrl(name: unknown): string {
  const bare = bareCommunityName(name);
  if (bare === null) throw new Error("That community name is not valid.");
  return `https://www.reddit.com/r/${bare}/submit`;
}

function templateProblem(template: string): string | null {
  if (template.length === 0 || template.length > redditCommunityLimits.template)
    return "The title format must be 1 to 200 characters.";
  if (/[\u0000-\u001f\u007f]/u.test(template))
    return "The title format cannot hold control characters.";
  let seen = false;
  for (const match of template.matchAll(/\{([^{}]*)\}/gu)) {
    const key = match[1] ?? "";
    if (!(placeholders as readonly string[]).includes(key))
      return `The title format has an unknown placeholder {${key}}; use {title} or {game}.`;
    if (key === "title") seen = true;
  }
  const stripped = template.replaceAll(/\{(?:title|game)\}/gu, "");
  if (/[{}]/u.test(stripped)) return "The title format has an unmatched brace.";
  return seen ? null : "The title format needs {title}.";
}

/** The first problem with a community, or null. Does not change it. */
export function communityProblem(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return "A community must be an object.";
  const item = value as Record<string, unknown>;
  const keys = Object.keys(item).sort().join();
  if (
    keys !==
    [
      "flair",
      "max_title_length",
      "name",
      "post_type",
      "rules_note",
      "title_template",
    ]
      .sort()
      .join()
  )
    return "A community has unexpected or missing fields.";
  if (
    typeof item.name !== "string" ||
    !item.name.startsWith("r/") ||
    !bareName.test(item.name.slice(2))
  )
    return "A community name looks like r/example (3 to 21 letters, digits or underscores).";
  if (typeof item.title_template !== "string")
    return "The title format must be text.";
  const template = templateProblem(item.title_template);
  if (template) return template;
  if (
    typeof item.flair !== "string" ||
    item.flair.length > redditCommunityLimits.flair ||
    /[\u0000-\u001f\u007f]/u.test(item.flair)
  )
    return "The flair must be at most 64 characters on one line.";
  if (item.post_type !== "video" && item.post_type !== "link")
    return "The post type must be video or link.";
  if (
    !Number.isInteger(item.max_title_length) ||
    (item.max_title_length as number) < redditCommunityLimits.minTitle ||
    (item.max_title_length as number) > redditCommunityLimits.maxTitle
  )
    return "The title length limit must be a whole number from 20 to 300.";
  if (
    typeof item.rules_note !== "string" ||
    item.rules_note.length > redditCommunityLimits.rulesNote ||
    /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/u.test(item.rules_note)
  )
    return "The rules note must be at most 500 characters.";
  return null;
}

export function assertRedditCommunityList(
  value: unknown,
): asserts value is RedditCommunityList {
  const list = value as RedditCommunityList;
  if (
    !list ||
    typeof list !== "object" ||
    Object.keys(list).sort().join() !== "communities,schema_version" ||
    list.schema_version !== "1.0" ||
    !Array.isArray(list.communities)
  )
    throw new Error("The community list is not valid.");
  if (list.communities.length > redditCommunityLimits.communities)
    throw new Error("Keep at most 12 communities.");
  const seen = new Set<string>();
  for (const community of list.communities) {
    const problem = communityProblem(community);
    if (problem) throw new Error(problem);
    const key = community.name.toLowerCase();
    if (seen.has(key)) throw new Error(`${community.name} is listed twice.`);
    seen.add(key);
  }
}

/**
 * The list as the person typed it, tidied: names get "r/", one-line fields
 * are trimmed and the rules note keeps its line breaks. The result is still
 * checked by `assertRedditCommunityList`; this never invents a valid value.
 */
export function tidyRedditCommunityList(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const list = value as { communities?: unknown };
  if (!Array.isArray(list.communities)) return value;
  return {
    ...(value as object),
    communities: list.communities.map((entry) => {
      if (!entry || typeof entry !== "object") return entry;
      const item = { ...(entry as Record<string, unknown>) };
      if (typeof item.name === "string") {
        const bare = bareCommunityName(item.name);
        if (bare !== null) item.name = `r/${bare}`;
      }
      for (const key of ["title_template", "flair"])
        if (typeof item[key] === "string")
          item[key] = (item[key] as string).trim();
      if (typeof item.rules_note === "string")
        item.rules_note = item.rules_note.replaceAll("\r\n", "\n").trim();
      return item;
    }),
  };
}

/** Reads the older flat file (name, flair, title_prefix, note) as the new list. */
export function communityListFromStored(value: unknown): RedditCommunityList {
  if (Array.isArray(value)) {
    const communities: RedditCommunity[] = [];
    const seen = new Set<string>();
    for (const entry of value.slice(0, redditCommunityLimits.communities)) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      const bare = bareCommunityName(item.name);
      if (bare === null || seen.has(bare.toLowerCase())) continue;
      const line = (key: string, limit: number): string =>
        typeof item[key] === "string"
          ? (item[key] as string)
              .replaceAll(/\s+/gu, " ")
              .trim()
              .slice(0, limit)
          : "";
      const prefix = line("title_prefix", 40).replaceAll(/[{}]/gu, "");
      const candidate = {
        name: `r/${bare}`,
        title_template: prefix ? `${prefix} {title}` : "{title}",
        flair: line("flair", redditCommunityLimits.flair),
        post_type: "video",
        max_title_length: 300,
        rules_note: line("note", redditCommunityLimits.rulesNote),
      };
      if (communityProblem(candidate)) continue;
      seen.add(bare.toLowerCase());
      communities.push(candidate as RedditCommunity);
    }
    return { schema_version: "1.0", communities };
  }
  assertRedditCommunityList(value);
  return value;
}

function clipAtWord(text: string, limit: number): string {
  if (text.length <= limit) return text;
  if (limit <= 1) return text.slice(0, Math.max(0, limit));
  const head = text.slice(0, limit - 1);
  const space = head.lastIndexOf(" ");
  const cut = space >= limit * 0.5 ? head.slice(0, space) : head;
  return `${cut.trimEnd()}…`;
}

/**
 * The title for a community: the template with {title} and {game} filled in
 * and never longer than the limit. When it is too long only the video's own
 * title is shortened (at a word, with an ellipsis); the community's fixed
 * words stay. A template whose fixed words alone fill the limit is cut as a
 * whole.
 */
export function renderRedditTitle(
  template: string,
  values: { title: string; game: string },
  maxLength: number,
): string {
  const clean = (text: string) => text.replaceAll(/\s+/gu, " ").trim();
  const title = clean(values.title);
  const game = clean(values.game);
  const fill = (inner: string) =>
    clean(
      template
        .replaceAll("{title}", () => inner)
        .replaceAll("{game}", () => game),
    );
  const full = fill(title);
  if (full.length <= maxLength) return full;
  const room = maxLength - fill("").length;
  if (room >= 8) return fill(clipAtWord(title, room));
  return clipAtWord(full, maxLength);
}

export interface RedditPackage {
  name: string;
  post_type: RedditPostType;
  title: string;
  /** The post text (video posts); empty for a link post. */
  body: string;
  /** The uploaded video's link; null without a YouTube upload receipt. */
  link: string | null;
  flair: string;
  /** What the person checks before posting, from their own rules note. */
  checklist: string[];
  submit_url: string;
}

export interface RedditPackageInput {
  communities: readonly RedditCommunity[];
  posts: { redditTitle: string; redditBody: string };
  /** The project's name, for {game}. */
  game: string;
  /** The YouTube upload receipt's address, when the video was uploaded. */
  videoUrl: string | null;
}

function checklistOf(
  community: RedditCommunity,
  link: string | null,
): string[] {
  const items = [
    `Read the rules of ${community.name} before posting.`,
    "Check its limit on self-promotion.",
  ];
  const note = community.rules_note
    .split(/\n+|(?<=[.!?])\s+/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => line.slice(0, redditCommunityLimits.checklistItem))
    .slice(0, redditCommunityLimits.checklistItems);
  items.push(...note);
  if (community.flair) items.push(`Choose the flair "${community.flair}".`);
  if (community.post_type === "link" && link === null)
    items.push("Upload the video first: a link post needs its address.");
  items.push("Post it yourself; the app does not post for you.");
  return items;
}

/** One ready package per community. Pure: nothing is sent anywhere. */
export function buildRedditPackages(
  input: RedditPackageInput,
): RedditPackage[] {
  return input.communities.map((community) => {
    const link = input.videoUrl;
    const body =
      community.post_type === "link"
        ? ""
        : [input.posts.redditBody.trim(), link ?? ""]
            .filter((part) => part.length > 0)
            .join("\n\n");
    return {
      name: community.name,
      post_type: community.post_type,
      title: renderRedditTitle(
        community.title_template,
        { title: input.posts.redditTitle, game: input.game },
        community.max_title_length,
      ),
      body,
      link,
      flair: community.flair,
      checklist: checklistOf(community, link),
      submit_url: redditSubmitUrl(community.name),
    };
  });
}

export interface RedditPackagesView {
  packages: RedditPackage[];
  /** False when the project has no YouTube upload receipt (so no link). */
  has_link: boolean;
  /** Why there are no packages (no list, or no publish text yet); null otherwise. */
  message: string | null;
}

export type RedditCopyPart = "title" | "body" | "link" | "checklist";

export interface RedditPackageRequest {
  project_id: string;
}

export interface RedditCopyRequest {
  project_id: string;
  name: string;
  part: RedditCopyPart;
}

export interface RedditOpenRequest {
  name: string;
}

const idShape = /^[A-Za-z0-9_-]{1,80}$/u;

export function assertRedditPackageRequest(
  value: unknown,
): asserts value is RedditPackageRequest {
  const request = value as RedditPackageRequest;
  if (
    !request ||
    typeof request !== "object" ||
    Object.keys(request).join() !== "project_id" ||
    typeof request.project_id !== "string" ||
    !idShape.test(request.project_id)
  )
    throw new Error("Invalid Reddit package request");
}

export function assertRedditCopyRequest(
  value: unknown,
): asserts value is RedditCopyRequest {
  const request = value as RedditCopyRequest;
  if (
    !request ||
    typeof request !== "object" ||
    Object.keys(request).sort().join() !== "name,part,project_id" ||
    typeof request.project_id !== "string" ||
    !idShape.test(request.project_id) ||
    typeof request.name !== "string" ||
    !request.name.startsWith("r/") ||
    bareCommunityName(request.name) === null ||
    !["title", "body", "link", "checklist"].includes(request.part)
  )
    throw new Error("Invalid Reddit copy request");
}

export function assertRedditOpenRequest(
  value: unknown,
): asserts value is RedditOpenRequest {
  const request = value as RedditOpenRequest;
  if (
    !request ||
    typeof request !== "object" ||
    Object.keys(request).join() !== "name" ||
    typeof request.name !== "string" ||
    !request.name.startsWith("r/") ||
    bareCommunityName(request.name) === null
  )
    throw new Error("Invalid Reddit open request");
}

export function assertRedditPackagesView(
  value: unknown,
): asserts value is RedditPackagesView {
  const view = value as RedditPackagesView;
  if (
    !view ||
    typeof view !== "object" ||
    Object.keys(view).sort().join() !== "has_link,message,packages" ||
    typeof view.has_link !== "boolean" ||
    (view.message !== null &&
      (typeof view.message !== "string" || view.message.length > 300)) ||
    !Array.isArray(view.packages) ||
    view.packages.length > redditCommunityLimits.communities
  )
    throw new Error("Invalid Reddit packages view");
  for (const item of view.packages) {
    if (
      !item ||
      typeof item !== "object" ||
      Object.keys(item).sort().join() !==
        "body,checklist,flair,link,name,post_type,submit_url,title" ||
      bareCommunityName(item.name) === null ||
      !item.name.startsWith("r/") ||
      (item.post_type !== "video" && item.post_type !== "link") ||
      typeof item.title !== "string" ||
      item.title.length > redditCommunityLimits.maxTitle ||
      typeof item.body !== "string" ||
      item.body.length > 8100 ||
      (item.link !== null &&
        (typeof item.link !== "string" ||
          !/^https:\/\/youtu\.be\/[A-Za-z0-9_-]{11}$/u.test(item.link))) ||
      typeof item.flair !== "string" ||
      item.flair.length > redditCommunityLimits.flair ||
      !Array.isArray(item.checklist) ||
      item.checklist.length > redditCommunityLimits.checklistItems + 5 ||
      item.checklist.some(
        (line) =>
          typeof line !== "string" ||
          line.length > redditCommunityLimits.checklistItem + 60,
      ) ||
      item.submit_url !== redditSubmitUrl(item.name)
    )
      throw new Error("Invalid Reddit package");
  }
}
