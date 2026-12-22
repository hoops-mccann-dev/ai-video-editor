import { createHash } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import type { CaptionWord } from "../../../packages/domain/src/captions.ts";
import {
  type ChapterMarker,
  applyWrittenText,
  assertPublishKit,
  chapterLines,
  draftKit,
  formatTimestamp,
  parseWrittenText,
  publishLimits,
  redditCommunityPosts,
  publishTones,
  thumbnailLimits,
  transcriptSections,
  youtubeDescription,
  type PublishKit,
  type PublishRequest,
  type PublishTone,
  type PublishView,
  type RedditCommunityProfile,
  type TranscriptSection,
} from "../../../packages/domain/src/publish.ts";
import { untouchedProposalFields } from "../../../packages/domain/src/finish-view.ts";
import {
  applyProposalFields,
  assertPublishProposal,
  proposalProblems,
  type PublishProposal,
  type PublishProposalAcceptRequest,
  type PublishProposalView,
  type PublishThumbnailRenderRequest,
} from "../../../packages/domain/src/publish-proposal.ts";

/** A name that is safe as a folder or file name on Windows, macOS and Linux. */
export function safeFolderName(name: string): string {
  const cleaned = name
    .replaceAll(/[<>:"/\\|?*\u0000-\u001f]/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim()
    .replaceAll(/[. ]+$/gu, "")
    .slice(0, 80)
    .trim();
  if (!cleaned || /^(con|prn|aux|nul|com\d|lpt\d)$/iu.test(cleaned))
    return "Untitled";
  return cleaned;
}

export type ProjectFolder = "Video" | "Shorts" | "Publish" | "Thumbnails";

/** A name for people: "Trailer.mp4" reads "Trailer". */
export function withoutVideoExtension(name: string): string {
  return name.replace(/\.(mp4|mkv|mov|webm|avi|m4v)$/iu, "") || name;
}

/**
 * Everything made for a project lives together: Videos\Urushi\<project>\
 * with Video, Shorts, Publish and Thumbnails inside.
 */
export function organizedFolder(
  videos: string,
  project: string,
  kind: ProjectFolder,
): string {
  // A project named after its file ("Trailer.mp4") gets the folder "Trailer".
  return path.join(
    videos,
    "Urushi",
    safeFolderName(withoutVideoExtension(project)),
    kind,
  );
}

export interface PublishContext {
  /** The project's name (the folder name). */
  projectName: string;
  /** What the text is about: the project's name, or the clip's title. */
  name: string;
  durationUs: number;
  /** Spoken words timed from 0 at the start of the video or clip. */
  words: CaptionWord[];
  /**
   * Markers dropped while recording, at their time in the video; they pull
   * the nearest sentence start in as a chapter start. Videos only.
   */
  markers?: ChapterMarker[];
}

export interface PublisherOptions {
  /** Where drafts are kept between sessions (inside the app's data). */
  root: string;
  /** The user's Videos folder. */
  videos(): string;
  context(request: PublishRequest): Promise<PublishContext>;
  /** The communities the person posts in (their own file), for per-community packages. */
  communities?(): Promise<RedditCommunityProfile[]>;
  /** Words the text with a connected model; null when none is available. */
  write?(prompt: string): Promise<string | null>;
  now(): string;
  /** Puts text on the clipboard. */
  copy(text: string): void;
  /** Opens a web page in the user's browser. */
  openPage(url: string): Promise<void>;
  /** Shows a file or folder in the system file manager. */
  reveal(path: string): void;
  /**
   * Renders a thumbnail concept: the edit's frame at an output time with the
   * overlay words, as a 1280x720 JPEG (apps/desktop/src/thumbnail-render.ts).
   */
  renderThumbnail?(input: {
    projectId: string;
    timeUs: number;
    text: string;
  }): Promise<Uint8Array>;
}

const toneWords: Record<PublishTone, string> = {
  casual: "relaxed and friendly, first person, no hype",
  professional: "clear and professional, no slang, no exclamation marks",
  funny: "light and a little funny, never at the viewer's expense",
};

/** The prompt that asks a model to word the text; timestamps are given, never asked for. */
export function writerPrompt(
  kit: PublishKit,
  sections: readonly TranscriptSection[],
  transcript: string,
): string {
  const kind =
    kit.subject.kind === "video" ? "a YouTube video" : "a YouTube Short";
  const sectionLines = sections
    .map(
      (section, index) =>
        `${index + 1}. [${Math.floor(section.startUs / 1_000_000)}s]${section.note ? ` (the creator marked this moment: "${section.note}"; keep that wording)` : ""} ${section.text.slice(0, 260)}`,
    )
    .join("\n");
  return [
    `You write the publishing text for ${kind}. Tone: ${toneWords[kit.tone]}.`,
    `Video name: ${kit.subject.name}`,
    `Length: ${Math.round(kit.subject.durationUs / 1_000_000)} seconds`,
    "Transcript (start):",
    transcript.slice(0, 2400),
    sections.length > 0
      ? `Sections of the talk, in order (one chapter title each):\n${sectionLines}`
      : "There are no sections.",
    "",
    "Reply with ONLY one JSON object with these keys:",
    `"titles": 4 title ideas, best first, each at most ${publishLimits.title} characters, no clickbait lies;`,
    `"intro": the description above any chapters: 2 to 4 sentences, plain text, no hashtags;`,
    `"chapterTitles": exactly ${sections.length} short titles (at most 6 words) in section order${sections.length === 0 ? " (an empty list)" : ""};`,
    `"tags": up to 12 YouTube tags, each at most ${publishLimits.tag} characters;`,
    `"x": an X post of at most ${publishLimits.x} characters;`,
    `"redditTitle": a Reddit post title; "redditBody": a Reddit post body of a few short paragraphs;`,
    `"linkedin": a LinkedIn post; "discord": a Discord announcement.`,
    "Only use facts that are in the transcript. Do not invent timestamps.",
  ].join("\n");
}

function markdown(kit: PublishKit): string {
  const lines = [
    `# ${kit.youtube.title}`,
    "",
    "## Title ideas",
    ...(kit.youtube.titleIdeas.length > 0
      ? kit.youtube.titleIdeas.map((title) => `- ${title}`)
      : ["- (none)"]),
    "",
    "## Description",
    "",
    youtubeDescription(kit),
    "",
    "## Tags",
    "",
    kit.youtube.tags.join(", ") || "(none)",
    "",
    "## Posts",
    "",
    "### X",
    "",
    kit.posts.x,
    "",
    "### Reddit",
    "",
    `**${kit.posts.redditTitle}**`,
    "",
    kit.posts.redditBody,
    "",
    ...(kit.posts.redditCommunities ?? []).flatMap((community) => [
      `#### ${community.name}`,
      "",
      `Title: **${community.title}**`,
      "",
      `Flair: ${community.flair || "(none set)"}`,
      "",
      community.note
        ? `Rules note: ${community.note}`
        : "Rules note: (none set)",
      "",
      "Before posting: read the community's rules and its self-promotion limit, post it yourself from your own account, and answer comments in your own words.",
      "",
      community.body,
      "",
    ]),
    "### LinkedIn",
    "",
    kit.posts.linkedin,
    "",
    "### Discord",
    "",
    kit.posts.discord,
    "",
  ];
  if (kit.youtube.chapters.length > 0)
    lines.push("## Chapters", "", ...chapterLines(kit.youtube.chapters), "");
  return lines.join("\n");
}

export class Publisher {
  private readonly options: PublisherOptions;

  constructor(options: PublisherOptions) {
    this.options = options;
  }

  private file(request: PublishRequest): string {
    const key =
      request.kind === "video"
        ? "video"
        : `short-${createHash("sha256").update(request.subject_id).digest("hex").slice(0, 16)}`;
    return path.join(this.options.root, request.project_id, `${key}.json`);
  }

  private async read(request: PublishRequest): Promise<PublishKit | null> {
    try {
      const value: unknown = JSON.parse(
        await readFile(this.file(request), "utf8"),
      );
      assertPublishKit(value);
      return value;
    } catch {
      return null;
    }
  }

  private async store(request: PublishRequest, kit: PublishKit): Promise<void> {
    const target = this.file(request);
    await mkdir(path.dirname(target), { recursive: true });
    const staged = `${target}.tmp`;
    await writeFile(staged, `${JSON.stringify(kit)}\n`, "utf8");
    await rename(staged, target);
  }

  /** The folder and files for the kit; written whenever the text changes. */
  private async saveFiles(
    request: PublishRequest,
    kit: PublishKit,
    projectName: string,
  ): Promise<string> {
    const folder = path.join(
      organizedFolder(this.options.videos(), projectName, "Publish"),
      ...(request.kind === "short" ? ["Shorts"] : []),
    );
    await mkdir(folder, { recursive: true });
    const stem =
      request.kind === "video" ? "youtube" : safeFolderName(kit.subject.name);
    await writeFile(path.join(folder, `${stem}.md`), markdown(kit), "utf8");
    await writeFile(
      path.join(folder, `${stem}.json`),
      `${JSON.stringify(kit, null, 2)}\n`,
      "utf8",
    );
    return folder;
  }

  async view(request: PublishRequest): Promise<PublishView> {
    const kit = await this.read(request);
    if (!kit) return { kit: null, folder: null, message: null };
    const context = await this.options.context(request);
    return {
      kit,
      folder: path.join(
        organizedFolder(this.options.videos(), context.projectName, "Publish"),
        ...(request.kind === "short" ? ["Shorts"] : []),
      ),
      message: null,
    };
  }

  /**
   * The plain text written from the transcript, not saved: what an untouched
   * kit looks like. The finish pipeline compares it with the saved text to
   * tell which fields the person has changed.
   */
  async baselineKit(request: PublishRequest): Promise<PublishKit> {
    const context = await this.options.context(request);
    const previous = await this.read(request);
    return draftKit({
      kind: request.kind,
      id: request.subject_id,
      name: context.name,
      durationUs: context.durationUs,
      tone: request.tone ?? previous?.tone ?? publishTones[0]!,
      words: context.words,
      now: previous?.updatedAt ?? this.options.now(),
      ...(request.kind === "video" && context.markers
        ? { markers: context.markers }
        : {}),
    });
  }

  /** Writes the text: with a connected model when there is one, plainly otherwise. */
  async draft(request: PublishRequest): Promise<PublishView> {
    const context = await this.options.context(request);
    const previous = await this.read(request);
    const tone: PublishTone =
      request.tone ?? previous?.tone ?? publishTones[0]!;
    const base = draftKit({
      kind: request.kind,
      id: request.subject_id,
      name: context.name,
      durationUs: context.durationUs,
      tone,
      words: context.words,
      now: this.options.now(),
      ...(request.kind === "video" && context.markers
        ? { markers: context.markers }
        : {}),
    });
    const sections =
      request.kind === "video"
        ? transcriptSections(context.words, context.durationUs, context.markers)
        : [];
    let kit = base;
    let message =
      "Written from your transcript. Connect Claude or an API provider in Settings for better wording.";
    if (this.options.write) {
      const reply = await this.options
        .write(
          writerPrompt(
            base,
            sections,
            context.words.map((word) => word.text).join(" "),
          ),
        )
        .catch(() => null);
      const written = reply ? parseWrittenText(reply) : null;
      if (written) {
        kit = applyWrittenText(base, written, sections);
        message = "Written for you. Check it, then copy or upload.";
      } else if (reply !== null) {
        message =
          "The model's answer could not be used, so this is the plain version.";
      }
    }
    const profiles = await this.options.communities?.().catch(() => []);
    if (profiles && profiles.length > 0)
      kit = {
        ...kit,
        posts: {
          ...kit.posts,
          redditCommunities: redditCommunityPosts(kit.posts, profiles),
        },
      };
    assertPublishKit(kit);
    await this.store(request, kit);
    const folder = await this.saveFiles(request, kit, context.projectName);
    return { kit, folder, message };
  }

  /** Keeps the person's edits and rewrites the saved files. */
  async save(request: PublishRequest, kit: PublishKit): Promise<PublishView> {
    assertPublishKit(kit);
    if (
      kit.subject.kind !== request.kind ||
      kit.subject.id !== request.subject_id
    )
      throw new Error("This text belongs to something else.");
    const context = await this.options.context(request);
    // The community packages follow the Reddit title and body as edited.
    const known = kit.posts.redditCommunities;
    const next: PublishKit = {
      ...kit,
      posts: known
        ? {
            ...kit.posts,
            redditCommunities: redditCommunityPosts(kit.posts, known),
          }
        : kit.posts,
      updatedAt: this.options.now(),
    };
    assertPublishKit(next);
    await this.store(request, next);
    const folder = await this.saveFiles(request, next, context.projectName);
    return { kit: next, folder, message: "Saved." };
  }

  /**
   * Saves a composed thumbnail (a JPEG, at most 2 MB) in the project's
   * Thumbnails folder; the person uploads it with the video.
   */
  async saveThumbnail(
    request: PublishRequest,
    jpeg: Uint8Array,
  ): Promise<PublishView> {
    const isJpeg =
      jpeg.length > 4 &&
      jpeg[0] === 0xff &&
      jpeg[1] === 0xd8 &&
      jpeg[2] === 0xff;
    if (!isJpeg || jpeg.length > thumbnailLimits.bytes)
      throw new Error("The thumbnail must be a JPEG under 2 MB.");
    if (request.kind !== "video")
      throw new Error("Only a video has a thumbnail.");
    const context = await this.options.context(request);
    const folder = organizedFolder(
      this.options.videos(),
      context.projectName,
      "Thumbnails",
    );
    await mkdir(folder, { recursive: true });
    const target = path.join(folder, "thumbnail.jpg");
    const staged = `${target}.tmp`;
    await writeFile(staged, jpeg);
    await rename(staged, target);
    const view = await this.view(request);
    return {
      ...view,
      folder,
      message: `Thumbnail saved: ${path.join(folder, "thumbnail.jpg")}`,
    };
  }

  /**
   * The request that starts the publishing run: the edit's length and the
   * chapter candidates (sentence starts and the person's markers, in edit
   * time) so the model's chapters begin where a thought does.
   */
  async runRequest(projectId: string): Promise<string> {
    const context = await this.options.context(this.videoRequest(projectId));
    if (context.words.length === 0)
      throw new Error("Transcribe the edit first; there are no words to read.");
    const sections = transcriptSections(
      context.words,
      context.durationUs,
      context.markers ?? [],
    );
    const lines = sections.map((section) => {
      const words = section.text.replaceAll(/\s+/gu, " ").trim().slice(0, 70);
      return `- ${formatTimestamp(section.startUs)} (start_us ${section.startUs}): ${
        section.note ? `marker "${section.note}" - ` : ""
      }${words}`;
    });
    const markers = (context.markers ?? []).map(
      (marker) =>
        `- ${formatTimestamp(marker.timeUs)} (${marker.timeUs}): ${marker.note ?? "marker without a note"}`,
    );
    return [
      `The edit is ${context.durationUs} microseconds long (${formatTimestamp(context.durationUs)}).`,
      "Chapter candidates (sentence starts, edit time):",
      ...(lines.length > 0
        ? lines
        : ["- none found; use sentence starts from edit.md"]),
      ...(markers.length > 0
        ? [
            "Markers the person dropped while recording (edit time):",
            ...markers,
          ]
        : []),
    ].join("\n");
  }

  private proposalFile(projectId: string): string {
    return path.join(this.options.root, projectId, "video-proposal.json");
  }

  private async readProposal(
    projectId: string,
  ): Promise<PublishProposal | null> {
    try {
      const value: unknown = JSON.parse(
        await readFile(this.proposalFile(projectId), "utf8"),
      );
      assertPublishProposal(value);
      return value;
    } catch {
      return null;
    }
  }

  private async storeProposal(proposal: PublishProposal, projectId: string) {
    const target = this.proposalFile(projectId);
    await mkdir(path.dirname(target), { recursive: true });
    const staged = `${target}.tmp`;
    await writeFile(staged, `${JSON.stringify(proposal)}\n`, "utf8");
    await rename(staged, target);
  }

  private videoRequest(projectId: string): PublishRequest {
    return {
      schema_version: "1.0",
      project_id: projectId,
      kind: "video",
      subject_id: projectId,
    };
  }

  /**
   * Keeps the publishing package Claude proposed for the finished video, once
   * it holds against the edit (chapter times, limits). It replaces an earlier
   * proposal, changes no publish text and publishes nothing: the answer lists
   * the problems when it is refused so the run can correct them.
   */
  async propose(
    projectId: string,
    raw: unknown,
  ): Promise<{ accepted: boolean; problems: string[] }> {
    const context = await this.options.context(this.videoRequest(projectId));
    const { problems, proposal } = proposalProblems(raw, context.durationUs);
    if (!proposal) return { accepted: false, problems };
    const now = this.options.now();
    const stored: PublishProposal = {
      schema_version: "1.0",
      id: createHash("sha256")
        .update(`${now}${JSON.stringify(proposal)}`)
        .digest("hex")
        .slice(0, 16),
      created_at: now,
      duration_us: context.durationUs,
      ...proposal,
      accepted: [],
    };
    await this.storeProposal(stored, projectId);
    return { accepted: true, problems: [] };
  }

  /** Where the rendered picture of a concept lives: the project's Thumbnails folder. */
  async conceptFile(
    request: PublishRequest,
    conceptIndex: number,
  ): Promise<string> {
    const context = await this.options.context(request);
    return path.join(
      organizedFolder(this.options.videos(), context.projectName, "Thumbnails"),
      `thumbnail-concept-${conceptIndex + 1}.jpg`,
    );
  }

  private conceptStamp(file: string): string {
    return `${file}.proposal`;
  }

  /**
   * The drawn picture of a concept of the stored proposal, or null when it
   * has not been drawn for that proposal (a picture of an earlier proposal
   * does not count).
   */
  async drawnConceptFile(
    request: PublishRequest,
    conceptIndex: number,
    proposalId?: string,
  ): Promise<string | null> {
    const proposal = await this.readProposal(request.project_id);
    if (!proposal || (proposalId !== undefined && proposal.id !== proposalId))
      return null;
    const file = await this.conceptFile(request, conceptIndex);
    try {
      const stamp = await readFile(this.conceptStamp(file), "utf8");
      if (stamp !== proposal.id) return null;
      await stat(file);
    } catch {
      return null;
    }
    return file;
  }

  /**
   * Renders one thumbnail concept of the stored proposal to a JPEG beside the
   * saved thumbnail (never over `thumbnail.jpg`, which the person chooses).
   * The frame time must lie inside the edit as it is now.
   */
  async renderThumbnail(
    request: PublishThumbnailRenderRequest,
  ): Promise<{ bytes: number; version: string }> {
    if (!this.options.renderThumbnail)
      throw new Error("Thumbnails cannot be rendered here.");
    const proposal = await this.readProposal(request.project_id);
    const concept = proposal?.thumbnails[request.concept_index];
    if (!proposal || proposal.id !== request.proposal_id)
      throw new Error("That proposal is no longer there. Ask Claude again.");
    if (!concept)
      throw new Error("There is no such thumbnail concept. Ask Claude again.");
    const context = await this.options.context(request);
    if (context.durationUs !== proposal.duration_us)
      throw new Error(
        "The edit changed since this proposal. Ask Claude again.",
      );
    if (
      !Number.isSafeInteger(concept.frame_time_us) ||
      concept.frame_time_us < 0 ||
      concept.frame_time_us >= context.durationUs
    )
      throw new Error("That frame is outside the edit.");
    const jpeg = await this.options.renderThumbnail({
      projectId: request.project_id,
      timeUs: concept.frame_time_us,
      text: concept.overlay_text,
    });
    const isJpeg =
      jpeg.length > 4 &&
      jpeg[0] === 0xff &&
      jpeg[1] === 0xd8 &&
      jpeg[2] === 0xff;
    if (!isJpeg || jpeg.length > thumbnailLimits.bytes)
      throw new Error("The thumbnail must be a JPEG under 2 MB.");
    const target = await this.conceptFile(request, request.concept_index);
    await mkdir(path.dirname(target), { recursive: true });
    // The picture is bound to its proposal by a sidecar written last; a
    // picture without a matching sidecar is never shown or used.
    await rm(this.conceptStamp(target), { force: true });
    const staged = `${target}.tmp`;
    await writeFile(staged, jpeg);
    await rename(staged, target);
    await writeFile(this.conceptStamp(target), proposal.id, "utf8");
    return {
      bytes: jpeg.length,
      version: createHash("sha256").update(jpeg).digest("hex").slice(0, 12),
    };
  }

  /**
   * Makes a rendered concept the video's upload thumbnail: its picture is
   * copied (through the same checks as any saved thumbnail) to
   * `thumbnail.jpg`. The concept must belong to the stored proposal and the
   * edit must still be the one it was made for.
   */
  async useConcept(
    request: PublishThumbnailRenderRequest,
  ): Promise<PublishView> {
    const { concept_index: index, proposal_id: id, ...base } = request;
    const proposal = await this.readProposal(base.project_id);
    if (!proposal || proposal.id !== id)
      throw new Error("That proposal is no longer there. Ask Claude again.");
    if (!proposal.thumbnails[index])
      throw new Error("There is no such thumbnail concept. Ask Claude again.");
    const context = await this.options.context(base);
    if (context.durationUs !== proposal.duration_us)
      throw new Error(
        "The edit changed since this proposal. Ask Claude again.",
      );
    const file = await this.drawnConceptFile(base, index, id);
    if (!file) throw new Error("That thumbnail has not been drawn yet.");
    const saved = await this.saveThumbnail(base, await readFile(file));
    // Nothing about where the file lives goes back to the window.
    return { kit: saved.kit, folder: null, message: "Thumbnail saved." };
  }

  /**
   * The thumbnails saved for the project's video, for the project overview:
   * names, sizes and times only, never the folder.
   */
  async thumbnailFiles(
    request: PublishRequest,
  ): Promise<{ name: string; size_bytes: number; at: string | null }[]> {
    const context = await this.options.context(request);
    const folder = organizedFolder(
      this.options.videos(),
      context.projectName,
      "Thumbnails",
    );
    let names: string[];
    try {
      names = await readdir(folder);
    } catch {
      return [];
    }
    const found: { name: string; size_bytes: number; at: string | null }[] = [];
    for (const name of names.filter((n) => /\.jpe?g$/iu.test(n)).sort()) {
      try {
        const info = await stat(path.join(folder, name));
        if (info.isFile())
          found.push({
            name,
            size_bytes: info.size,
            at: info.mtime.toISOString(),
          });
      } catch {
        continue;
      }
    }
    return found;
  }

  /** The proposal waiting for the person (or none) beside the saved text. */
  async proposalView(
    request: PublishRequest,
    running: boolean,
  ): Promise<PublishProposalView> {
    const view = await this.view(request);
    return {
      ...view,
      proposal: await this.readProposal(request.project_id),
      running,
    };
  }

  /**
   * Takes the chosen fields of the proposal into the publish text, the way
   * an edit by the person would be saved (same limits, same files). A
   * proposal for an edit that has since changed length is refused.
   */
  async acceptProposal(
    request: PublishProposalAcceptRequest,
    /**
     * The finish pipeline's accept: only fields still equal to the plain
     * draft are taken, judged against the text as saved at this moment, so
     * words the person typed while Claude worked are never replaced.
     */
    onlyUntouched = false,
  ): Promise<PublishProposalView> {
    const { proposal_id, fields, title_index, ...base } = request;
    const proposal = await this.readProposal(base.project_id);
    if (!proposal || proposal.id !== proposal_id)
      throw new Error("That proposal is no longer there. Ask Claude again.");
    const context = await this.options.context(base);
    if (context.durationUs !== proposal.duration_us)
      throw new Error(
        "The edit changed after this was proposed. Ask Claude again.",
      );
    const kit =
      (await this.read(base)) ??
      draftKit({
        kind: "video",
        id: base.subject_id,
        name: context.name,
        durationUs: context.durationUs,
        tone: base.tone ?? publishTones[0]!,
        words: context.words,
        now: this.options.now(),
        ...(context.markers ? { markers: context.markers } : {}),
      });
    let taken = fields;
    if (onlyUntouched) {
      const baseline = draftKit({
        kind: "video",
        id: base.subject_id,
        name: context.name,
        durationUs: context.durationUs,
        tone: base.tone ?? kit.tone,
        words: context.words,
        now: kit.updatedAt,
        ...(context.markers ? { markers: context.markers } : {}),
      });
      const open = untouchedProposalFields(kit, baseline, proposal);
      taken = fields.filter((field) => open.includes(field));
    }
    const next = applyProposalFields(kit, proposal, taken, title_index ?? 0);
    const saved = await this.save(base, next);
    const updated: PublishProposal = {
      ...proposal,
      accepted: [...new Set([...proposal.accepted, ...taken])],
    };
    await this.storeProposal(updated, base.project_id);
    return {
      ...saved,
      message: "Taken into your publish text. Check it, then copy or upload.",
      proposal: updated,
      running: false,
    };
  }

  /** Shows the folder the text and files are saved in. */
  async showFolder(request: PublishRequest): Promise<PublishView> {
    const view = await this.view(request);
    if (!view.kit || !view.folder)
      return { ...view, message: "Write the text first." };
    this.options.reveal(view.folder);
    return view;
  }

  /**
   * Quick upload without any account set-up: the title and description go on
   * the clipboard, YouTube's upload page opens, and the folder with the video
   * and thumbnail is shown.
   */
  async openStudio(request: PublishRequest): Promise<PublishView> {
    const view = await this.view(request);
    if (!view.kit || !view.folder)
      return { ...view, message: "Write the text first." };
    this.options.copy(
      `${view.kit.youtube.title}\n\n${youtubeDescription(view.kit)}`,
    );
    this.options.reveal(view.folder);
    await this.options.openPage("https://www.youtube.com/upload");
    return {
      ...view,
      message:
        "Title and description are copied. Choose your video on the YouTube page and paste them.",
    };
  }
}
