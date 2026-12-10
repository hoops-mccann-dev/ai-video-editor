/**
 * A publishing package Claude proposes for a finished video (roadmap D4,
 * docs/59): title options, description, chapters, tags, posts and thumbnail
 * concepts. It is only a proposal: main checks it against the edit and the
 * existing publish limits, stores it beside the publish text, and the person
 * accepts it field by field. Nothing is published or uploaded by the run.
 */
import {
  chapterLines,
  cleanTags,
  publishLimits,
  type PublishKit,
  type PublishRequest,
  type PublishView,
  assertPublishRequest,
  assertPublishView,
} from "./publish.ts";

export const proposalLimits = Object.freeze({
  titles: 5,
  chapters: 40,
  chapterTitle: 80,
  thumbnails: 3,
  overlayText: 40,
  thumbnailIdea: 160,
  /** Two thumbnail frames must differ by at least this much. */
  thumbnailGapUs: 1_000_000,
});

export const publishProposalFields = [
  "title",
  "description",
  "chapters",
  "tags",
  "post_x",
  "post_reddit",
  "post_linkedin",
  "post_discord",
  "thumbnails",
] as const;
export type PublishProposalField = (typeof publishProposalFields)[number];

export interface ProposedChapter {
  start_us: number;
  title: string;
}

export interface ProposedThumbnail {
  /** A time in the finished edit (microseconds) whose frame is the picture. */
  frame_time_us: number;
  /** The words over the picture. */
  overlay_text: string;
  /** What the picture shows and why it draws a click. */
  idea: string;
}

export interface ProposedPosts {
  x?: string;
  reddit_title?: string;
  reddit_body?: string;
  linkedin?: string;
  discord?: string;
}

/** What Claude's `publish.propose` call carries (besides schema and project). */
export interface PublishProposalInput {
  /** Title options, the one Claude recommends first. */
  titles: string[];
  /** The text above the chapters. */
  description: string;
  chapters: ProposedChapter[];
  tags: string[];
  posts: ProposedPosts;
  thumbnails: ProposedThumbnail[];
}

export interface PublishProposal extends PublishProposalInput {
  schema_version: "1.0";
  id: string;
  created_at: string;
  /** The edit's length when it was checked; a changed edit makes it stale. */
  duration_us: number;
  /** The fields the person has taken into the publish text so far. */
  accepted: PublishProposalField[];
}

const proposalKeys = [
  "titles",
  "description",
  "chapters",
  "tags",
  "posts",
  "thumbnails",
];
const postKeys = ["x", "reddit_title", "reddit_body", "linkedin", "discord"];

function plain(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function text(value: unknown, limit: number): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= limit
  );
}

function stamp(us: number): string {
  const total = Math.floor(us / 1_000_000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * Checks a proposal against the edit and returns every problem in plain
 * sentences, so the model can fix them and call again. Empty means it holds.
 * Chapter times are never adjusted: a time that is wrong is refused.
 */
export function proposalProblems(
  raw: unknown,
  durationUs: number,
): { problems: string[]; proposal: PublishProposalInput | null } {
  const problems: string[] = [];
  if (!plain(raw))
    return { problems: ["The proposal is not an object."], proposal: null };
  for (const key of Object.keys(raw))
    if (!proposalKeys.includes(key)) problems.push(`Unknown field ${key}.`);
  for (const key of proposalKeys)
    if (!(key in raw)) problems.push(`Missing field ${key}.`);
  if (problems.length > 0) return { problems, proposal: null };

  // Titles.
  const titles = raw.titles;
  if (
    !Array.isArray(titles) ||
    titles.length < 1 ||
    titles.length > proposalLimits.titles
  )
    problems.push(`Give 1 to ${proposalLimits.titles} title options.`);
  else
    titles.forEach((title, index) => {
      if (!text(title, publishLimits.title))
        problems.push(
          `Title option ${index + 1} must be 1 to ${publishLimits.title} characters (YouTube's limit).`,
        );
    });

  // Description (the intro; chapters are added below it).
  const description = raw.description;
  if (!text(description, publishLimits.description))
    problems.push(
      `The description must be 1 to ${publishLimits.description} characters.`,
    );

  // Chapters: exact, never nudged.
  const chapters = raw.chapters;
  let chapterCount = 0;
  if (!Array.isArray(chapters) || chapters.length > proposalLimits.chapters)
    problems.push(
      `Chapters must be a list of at most ${proposalLimits.chapters}.`,
    );
  else if (chapters.length > 0) {
    chapterCount = chapters.length;
    let previous: number | null = null;
    chapters.forEach((chapter, index) => {
      const label = `Chapter ${index + 1}`;
      if (
        !plain(chapter) ||
        Object.keys(chapter).sort().join() !== "start_us,title" ||
        !Number.isSafeInteger(chapter.start_us) ||
        !text(chapter.title, proposalLimits.chapterTitle)
      ) {
        problems.push(
          `${label} needs an integer start_us and a title of 1 to ${proposalLimits.chapterTitle} characters.`,
        );
        previous = null;
        return;
      }
      const start = chapter.start_us as number;
      if (index === 0 && start !== 0)
        problems.push(
          "The first chapter must start at 0:00 (start_us 0); YouTube ignores the list otherwise.",
        );
      if (start < 0 || start >= durationUs)
        problems.push(
          `${label} starts at ${start} but the edit is ${durationUs} microseconds (${stamp(durationUs)}) long; chapter times must be inside it.`,
        );
      else if (previous !== null) {
        if (start <= previous)
          problems.push(`${label} must start after the one before it.`);
        else if (start - previous < publishLimits.chapterGapUs)
          problems.push(
            `${label} must start at least 10 seconds after the one before it (YouTube's rule).`,
          );
      }
      if (
        index > 0 &&
        start < durationUs &&
        durationUs - start < publishLimits.chapterGapUs
      )
        problems.push(
          `${label} must start at least 10 seconds before the end of the edit.`,
        );
      previous = start;
    });
    if (chapterCount < publishLimits.minimumChapters)
      problems.push(
        `Give at least ${publishLimits.minimumChapters} chapters or none (YouTube's rule).`,
      );
  }

  // Tags.
  const tags = raw.tags;
  if (
    !Array.isArray(tags) ||
    tags.some((tag) => typeof tag !== "string") ||
    tags.length > publishLimits.tags
  )
    problems.push(
      `Tags must be a list of at most ${publishLimits.tags} texts.`,
    );
  else {
    const cleaned = cleanTags(tags as string[]);
    if (
      cleaned.length !== tags.length ||
      cleaned.some((tag, index) => tag !== tags[index])
    )
      problems.push(
        `Tags must each be at most ${publishLimits.tag} characters, without commas or angle brackets, unique, and ${publishLimits.tagsTotal} characters in all.`,
      );
  }

  // Posts.
  const posts = raw.posts;
  if (!plain(posts) || Object.keys(posts).some((k) => !postKeys.includes(k)))
    problems.push(`Posts may hold only ${postKeys.join(", ")}.`);
  else {
    const check = (key: string, limit: number) => {
      const value = posts[key];
      if (value !== undefined && !text(value, limit))
        problems.push(`Post ${key} must be 1 to ${limit} characters.`);
    };
    check("x", publishLimits.x);
    check("reddit_title", publishLimits.redditTitle);
    check("reddit_body", publishLimits.redditBody);
    check("linkedin", publishLimits.post);
    check("discord", publishLimits.post);
    if (
      (posts.reddit_title === undefined) !==
      (posts.reddit_body === undefined)
    )
      problems.push("Give both reddit_title and reddit_body, or neither.");
  }

  // Thumbnail concepts: real frames of this edit.
  const thumbnails = raw.thumbnails;
  if (
    !Array.isArray(thumbnails) ||
    thumbnails.length < 2 ||
    thumbnails.length > proposalLimits.thumbnails
  )
    problems.push(`Give 2 or ${proposalLimits.thumbnails} thumbnail concepts.`);
  else {
    const seen: number[] = [];
    thumbnails.forEach((thumbnail, index) => {
      const label = `Thumbnail ${index + 1}`;
      if (
        !plain(thumbnail) ||
        Object.keys(thumbnail).sort().join() !==
          "frame_time_us,idea,overlay_text" ||
        !Number.isSafeInteger(thumbnail.frame_time_us) ||
        !text(thumbnail.overlay_text, proposalLimits.overlayText) ||
        !text(thumbnail.idea, proposalLimits.thumbnailIdea)
      ) {
        problems.push(
          `${label} needs an integer frame_time_us, overlay_text of 1 to ${proposalLimits.overlayText} characters and an idea of 1 to ${proposalLimits.thumbnailIdea}.`,
        );
        return;
      }
      const time = thumbnail.frame_time_us as number;
      if (time < 0 || time >= durationUs)
        problems.push(
          `${label} uses ${time}, which is outside the edit (0 to ${durationUs - 1}); pick a frame you have looked at.`,
        );
      else if (
        seen.some(
          (other) => Math.abs(other - time) < proposalLimits.thumbnailGapUs,
        )
      )
        problems.push(
          `${label} is within a second of another concept's frame.`,
        );
      seen.push(time);
    });
  }

  if (problems.length > 0) return { problems, proposal: null };

  // The description with its chapters must still fit YouTube's limit.
  const withChapters = (chapters as ProposedChapter[]).length
    ? `${description as string}\n\nChapters\n${chapterLines(
        (chapters as ProposedChapter[]).map((c) => ({
          startUs: c.start_us,
          title: c.title,
        })),
      ).join("\n")}`
    : (description as string);
  if (withChapters.length > publishLimits.description)
    return {
      problems: [
        `The description and its chapters together must be at most ${publishLimits.description} characters; shorten the description.`,
      ],
      proposal: null,
    };

  const cleanPosts: ProposedPosts = {};
  for (const key of postKeys) {
    const value = (posts as Record<string, unknown>)[key];
    if (typeof value === "string")
      (cleanPosts as Record<string, string>)[key] = value.trim();
  }
  return {
    problems: [],
    proposal: {
      titles: (titles as string[]).map((title) => title.trim()),
      description: (description as string).trim(),
      chapters: (chapters as ProposedChapter[]).map((c) => ({
        start_us: c.start_us,
        title: c.title.trim(),
      })),
      tags: tags as string[],
      posts: cleanPosts,
      thumbnails: (thumbnails as ProposedThumbnail[]).map((t) => ({
        frame_time_us: t.frame_time_us,
        overlay_text: t.overlay_text.trim(),
        idea: t.idea.trim(),
      })),
    },
  };
}

/**
 * Takes the chosen fields of a proposal into the publish text. Pure: the
 * caller stores the result. A field the proposal does not carry (for example
 * a post it left out) is refused rather than blanked.
 */
export function applyProposalFields(
  kit: PublishKit,
  proposal: PublishProposal,
  fields: readonly PublishProposalField[],
  titleIndex: number,
): PublishKit {
  let youtube = kit.youtube;
  let posts = kit.posts;
  for (const field of fields) {
    switch (field) {
      case "title": {
        const chosen = proposal.titles[titleIndex];
        if (chosen === undefined) throw new Error("Choose one of the titles.");
        youtube = {
          ...youtube,
          title: chosen,
          titleIdeas: proposal.titles.filter(
            (_, index) => index !== titleIndex,
          ),
        };
        break;
      }
      case "description":
        youtube = { ...youtube, intro: proposal.description };
        break;
      case "chapters":
        if (proposal.chapters.length === 0)
          throw new Error("This proposal has no chapters.");
        youtube = {
          ...youtube,
          chapters: proposal.chapters.map((c) => ({
            startUs: c.start_us,
            title: c.title,
          })),
        };
        break;
      case "tags":
        youtube = { ...youtube, tags: [...proposal.tags] };
        break;
      case "post_x":
        if (proposal.posts.x === undefined)
          throw new Error("This proposal has no X post.");
        posts = { ...posts, x: proposal.posts.x };
        break;
      case "post_reddit":
        if (
          proposal.posts.reddit_title === undefined ||
          proposal.posts.reddit_body === undefined
        )
          throw new Error("This proposal has no Reddit post.");
        posts = {
          ...posts,
          redditTitle: proposal.posts.reddit_title,
          redditBody: proposal.posts.reddit_body,
        };
        break;
      case "post_linkedin":
        if (proposal.posts.linkedin === undefined)
          throw new Error("This proposal has no LinkedIn post.");
        posts = { ...posts, linkedin: proposal.posts.linkedin };
        break;
      case "post_discord":
        if (proposal.posts.discord === undefined)
          throw new Error("This proposal has no Discord post.");
        posts = { ...posts, discord: proposal.posts.discord };
        break;
      case "thumbnails":
        // Concepts only describe a frame and its words; the image itself is
        // made in the thumbnail card (pending), so nothing changes in the kit.
        break;
    }
  }
  // The concepts alone change no text, so they do not claim a model's wording.
  const wording = fields.some((field) => field !== "thumbnails");
  return {
    ...kit,
    ...(wording ? { writtenBy: "provider" as const } : {}),
    youtube,
    posts,
  };
}

export interface PublishProposalAcceptRequest extends PublishRequest {
  proposal_id: string;
  fields: PublishProposalField[];
  /** Which title option becomes the title (0 when absent). */
  title_index?: number;
}

/** The proposal (or none) with the publish text it would go into. */
export interface PublishProposalView extends PublishView {
  proposal: PublishProposal | null;
  /** True while the Claude run that writes it is still going. */
  running: boolean;
}

const proposalId = /^[A-Za-z0-9_-]{1,64}$/u;

export function assertPublishProposalAcceptRequest(
  value: unknown,
): asserts value is PublishProposalAcceptRequest {
  const fail = (): never => {
    throw new Error("Proposal request could not be read.");
  };
  if (!plain(value)) return fail();
  const { proposal_id: id, fields, title_index: index, ...request } = value;
  assertPublishRequest(request);
  if (
    request.kind !== "video" ||
    request.subject_id !== request.project_id ||
    typeof id !== "string" ||
    !proposalId.test(id) ||
    !Array.isArray(fields) ||
    fields.length < 1 ||
    fields.length > publishProposalFields.length ||
    new Set(fields).size !== fields.length ||
    fields.some((field) => !publishProposalFields.includes(field as never)) ||
    (index !== undefined &&
      (!Number.isSafeInteger(index) ||
        (index as number) < 0 ||
        (index as number) >= proposalLimits.titles))
  )
    fail();
}

/** Starting the run and reading the proposal take a plain video request. */
export function assertPublishProposalRequest(
  value: unknown,
): asserts value is PublishRequest {
  assertPublishRequest(value);
  if (value.kind !== "video" || value.subject_id !== value.project_id)
    throw new Error("Only a finished video gets a proposed package.");
}

export function assertPublishProposal(
  value: unknown,
): asserts value is PublishProposal {
  const fail = (): never => {
    throw new Error("The proposal could not be read.");
  };
  if (!plain(value)) return fail();
  const { schema_version, id, created_at, duration_us, accepted, ...body } =
    value;
  if (
    schema_version !== "1.0" ||
    typeof id !== "string" ||
    !proposalId.test(id) ||
    typeof created_at !== "string" ||
    !Number.isSafeInteger(duration_us) ||
    (duration_us as number) < 1 ||
    !Array.isArray(accepted) ||
    accepted.some((field) => !publishProposalFields.includes(field as never))
  )
    fail();
  if (proposalProblems(body, duration_us as number).problems.length > 0) fail();
}

export function assertPublishProposalView(
  value: unknown,
): asserts value is PublishProposalView {
  if (!plain(value) || typeof value.running !== "boolean")
    throw new Error("The proposal view could not be read.");
  const view = { ...value };
  delete view.running;
  delete view.proposal;
  assertPublishView(view);
  if (value.proposal !== null) assertPublishProposal(value.proposal);
}

/** Renders one thumbnail concept of the stored proposal (0-based index) to a 1280x720 JPEG. */
export interface PublishThumbnailRenderRequest extends PublishRequest {
  concept_index: number;
  /** The proposal the concept belongs to; a picture of another proposal is refused. */
  proposal_id: string;
}

/** The rendered concept: the picture is served by main under `url`; no file path leaves main. */
export interface PublishThumbnailRenderView {
  concept_index: number;
  width: 1280;
  height: 720;
  bytes: number;
  url: string;
}

export function assertPublishThumbnailRenderRequest(
  value: unknown,
): asserts value is PublishThumbnailRenderRequest {
  if (!plain(value)) throw new Error("Thumbnail render request invalid.");
  const { concept_index: index, proposal_id: id, ...request } = value;
  assertPublishProposalRequest(request);
  if (
    typeof id !== "string" ||
    !proposalId.test(id) ||
    !Number.isSafeInteger(index) ||
    (index as number) < 0 ||
    (index as number) >= proposalLimits.thumbnails
  )
    throw new Error("Thumbnail render request invalid.");
}

export const thumbnailUrlPattern =
  /^[a-z][a-z0-9-]*:\/\/app\/thumbnails\/[A-Za-z0-9_-]{1,80}\/[0-2]\/[a-z0-9]{1,16}$/u;

export function assertPublishThumbnailRenderView(
  value: unknown,
): asserts value is PublishThumbnailRenderView {
  if (
    !plain(value) ||
    Object.keys(value).sort().join() !==
      "bytes,concept_index,height,url,width" ||
    !Number.isSafeInteger(value.concept_index) ||
    (value.concept_index as number) < 0 ||
    (value.concept_index as number) >= proposalLimits.thumbnails ||
    value.width !== 1280 ||
    value.height !== 720 ||
    !Number.isSafeInteger(value.bytes) ||
    (value.bytes as number) < 1 ||
    (value.bytes as number) > 2 * 1024 * 1024 ||
    typeof value.url !== "string" ||
    !thumbnailUrlPattern.test(value.url)
  )
    throw new Error("Thumbnail render result invalid.");
}
