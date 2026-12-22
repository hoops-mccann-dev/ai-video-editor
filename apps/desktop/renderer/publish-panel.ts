import { fillPlatformLogos } from "./platform-logos.ts";
import { composeThumbnail, jpegBase64 } from "./thumbnail.ts";
import {
  cleanTags,
  formatTimestamp,
  publishLimits,
  youtubeDescription,
  type PublishKit,
  type PublishRequest,
  type PublishTone,
  type PublishView,
} from "../../../packages/domain/src/publish.ts";
import type {
  PublishProposal,
  PublishProposalField,
} from "../../../packages/domain/src/publish-proposal.ts";
import {
  firstSentence,
  isNewProposal,
  moreTitles,
  offersField,
  proposalStale,
} from "./publish-proposal-ui.ts";
import {
  youtubeBusy,
  type YoutubeUploadView,
} from "../../../packages/domain/src/youtube-upload.ts";

function element<T extends HTMLElement>(id: string): T {
  const value = document.getElementById(id);
  if (!value) throw new Error("Missing control");
  return value as T;
}

export interface PublishSubject {
  projectId: string;
  kind: "video" | "short";
  /** The project's id for a video, the clip's id for a short. */
  subjectId: string;
  /** What the text is about, shown under the title. */
  name: string;
  /** The control that opened the dialog, focused again when it closes. */
  opener?: HTMLElement | undefined;
  /** The time in the video whose picture is shown as the thumbnail. */
  pictureAtUs: number;
}

type Reply = { ok: true; value: PublishView } | { ok: false; message: string };

/**
 * The publishing text of a finished video or one short clip: YouTube title,
 * description with chapters, tags and posts for X, Reddit, LinkedIn and
 * Discord. Edits are saved as they are made; every button acts on the same
 * main-process publisher that writes the files into the project's Publish
 * folder.
 */
export function setupPublishDialog(options: {
  /** A picture of the footage at this time, or null. */
  picture(timeUs: number): Promise<HTMLCanvasElement | null>;
}): { open(subject: PublishSubject): void } {
  const dialog = element<HTMLDialogElement>("publish-dialog");
  const heading = element("publish-title");
  const subjectText = element("publish-subject");
  const tabs = [...dialog.querySelectorAll<HTMLButtonElement>("[data-tab]")];
  const youtubePane = element("publish-youtube");
  const postsPane = element("publish-posts");
  const empty = element("publish-empty");
  const titleInput = element<HTMLInputElement>("publish-title-input");
  const ideas = element("publish-ideas");
  const intro = element<HTMLTextAreaElement>("publish-intro");
  const chaptersBox = element("publish-chapters-box");
  const chapters = element("publish-chapters");
  const titleCount = element("publish-title-count");
  const tagChips = element("publish-tag-chips");
  const tagInput = element<HTMLInputElement>("publish-tag-input");
  const tagEditor = element("publish-tag-editor");
  const thumb = element("publish-thumb");
  const thumbPicture = element("publish-thumb-picture");
  const thumbTitle = element("publish-thumb-title");
  const thumbTime = element("publish-thumb-time");
  const thumbSave = element<HTMLButtonElement>("publish-thumb-save");
  const xRing = element("publish-x-ring");
  const postX = element<HTMLTextAreaElement>("publish-x");
  const postXCount = element("publish-x-count");
  const redditTitle = element<HTMLInputElement>("publish-reddit-title");
  const redditBody = element<HTMLTextAreaElement>("publish-reddit-body");
  const linkedin = element<HTMLTextAreaElement>("publish-linkedin");
  const discord = element<HTMLTextAreaElement>("publish-discord");
  const message = element("publish-message");
  const folderText = element("publish-folder");
  const tone = element<HTMLSelectElement>("publish-tone");
  const again = element<HTMLButtonElement>("publish-again");
  const copyAll = element<HTMLButtonElement>("publish-copy");
  const openFolder = element<HTMLButtonElement>("publish-folder-open");
  const upload = element<HTMLButtonElement>("publish-upload");
  const errorText = element("publish-error");
  const thumbnailsTab = element<HTMLButtonElement>("publish-tab-thumbnails");
  const thumbnailsPane = element("publish-thumbnails");
  const claudeRow = element("publish-claude");
  const ask = element<HTMLButtonElement>("publish-ask");
  const askStop = element<HTMLButtonElement>("publish-ask-stop");
  const moreTitlesButton = element<HTMLButtonElement>("publish-more-titles");
  const claudeTitles = element("publish-claude-titles");
  const claudeNote = element("publish-claude-note");
  const conceptsStatus = element("publish-concepts-status");
  const conceptsStop = element<HTMLButtonElement>("publish-concepts-stop");
  const useDescription = element<HTMLButtonElement>("publish-use-description");
  const useChapters = element<HTMLButtonElement>("publish-use-chapters");
  const useTags = element<HTMLButtonElement>("publish-use-tags");
  const conceptList = element("publish-concepts");
  const conceptsNew = element<HTMLButtonElement>("publish-concepts-new");
  const conceptsNote = element("publish-concepts-note");
  const conceptBar = element("publish-concept-bar");
  const conceptChosen = element<HTMLImageElement>("publish-concept-chosen");
  const conceptUse = element<HTMLButtonElement>("publish-concept-use");

  fillPlatformLogos(dialog);
  let subject: PublishSubject | undefined;
  let kit: PublishKit | null = null;
  let busy = false;
  /** The tags as chips; the kit takes them when the text is read. */
  let tagList: string[] = [];
  /** The footage picture for the current subject, drawn once. */
  let picture: HTMLCanvasElement | null = null;
  let saveTimer: number | undefined;
  let generation = 0;
  /** The direct YouTube upload of this video or clip is running. */
  let uploading = false;
  let uploadPoll: number | undefined;
  /** Claude is connected (a signed-in account); only then are its actions shown. */
  let claudeReady = false;
  /** The package Claude proposed for this video, if any (docs/59). */
  let proposal: PublishProposal | null = null;
  let proposalRunning = false;
  let proposalPoll: number | undefined;
  let titlesOpen = false;
  /** The rendered pictures of the proposal's concepts (app:// addresses). */
  /** Drawing state of the concepts of one proposal, kept until another arrives. */
  let concepts: {
    id: string;
    urls: (string | null)[];
    failed: boolean[];
    error: string;
  } | null = null;
  let chosenConcept = 0;

  const request = (): PublishRequest => ({
    schema_version: "1.0",
    project_id: subject!.projectId,
    kind: subject!.kind,
    subject_id: subject!.subjectId,
  });

  function say(text: string | null): void {
    message.textContent = text ?? "";
    message.hidden = !text;
  }

  function fail(text: string | null): void {
    errorText.textContent = text ?? "";
    errorText.hidden = !text;
  }

  function showTab(name: string): void {
    for (const tab of tabs)
      tab.setAttribute("aria-pressed", String(tab.dataset.tab === name));
    youtubePane.hidden = name !== "youtube" || !kit;
    postsPane.hidden = name !== "posts" || !kit;
    thumbnailsPane.hidden = name !== "thumbnails" || !kit;
    // These two act on the YouTube text only.
    copyAll.hidden = upload.hidden = name !== "youtube";
    if (name === "thumbnails" && kit) void renderConcepts();
  }

  function currentTab(): string {
    return (
      tabs.find((tab) => tab.getAttribute("aria-pressed") === "true")?.dataset
        .tab ?? "youtube"
    );
  }

  function draw(): void {
    const has = kit !== null;
    empty.hidden = has;
    showTab(currentTab());
    for (const control of [copyAll, openFolder, upload, tone])
      control.disabled = busy || !has;
    again.disabled = busy;
    again.textContent = has ? "Write again" : "Write the text";
    if (!kit) return;
    tone.value = kit.tone;
    titleInput.value = kit.youtube.title;
    intro.value = kit.youtube.intro;
    tagList = [...kit.youtube.tags];
    drawTags();
    countTitle();
    drawThumb();
    drawClaude();
    postX.value = kit.posts.x;
    countX();
    redditTitle.value = kit.posts.redditTitle;
    redditBody.value = kit.posts.redditBody;
    linkedin.value = kit.posts.linkedin;
    discord.value = kit.posts.discord;
    ideas.replaceChildren(
      ...kit.youtube.titleIdeas
        .filter((idea) => idea !== kit!.youtube.title)
        .map((idea) => {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "chip";
          chip.textContent = idea;
          chip.setAttribute("aria-label", `Use the title: ${idea}`);
          chip.addEventListener("click", () => {
            const current = readFields();
            if (!current) return;
            kit = { ...current, youtube: { ...current.youtube, title: idea } };
            draw();
            queueSave();
          });
          return chip;
        }),
    );
    chaptersBox.hidden =
      kit.youtube.chapters.length === 0 &&
      !offersField(usableProposal(), kit, "chapters");
    chapters.replaceChildren(
      ...kit.youtube.chapters.map((chapter, index) => {
        const item = document.createElement("li");
        const time = document.createElement("span");
        time.className = "chapter-time";
        time.textContent = formatTimestamp(chapter.startUs);
        const name = document.createElement("input");
        name.type = "text";
        name.value = chapter.title;
        name.maxLength = 80;
        name.setAttribute("aria-label", `Chapter ${index + 1} title`);
        name.addEventListener("input", () => {
          if (!kit) return;
          const next = kit.youtube.chapters.map((entry, at) =>
            at === index ? { ...entry, title: name.value } : entry,
          );
          kit = { ...kit, youtube: { ...kit.youtube, chapters: next } };
          queueSave();
        });
        item.append(time, name);
        return item;
      }),
    );
  }

  /** The X counter fills a ring and turns to a warning near the limit. */
  function countX(): void {
    const used = postX.value.length;
    postXCount.textContent = `${used}/${publishLimits.x}`;
    const near = used >= publishLimits.x - 20;
    postXCount.classList.toggle("near-limit", near);
    xRing.classList.toggle("near-limit", near);
    xRing.style.setProperty(
      "--used",
      String(Math.min(100, Math.round((used / publishLimits.x) * 100))),
    );
  }

  function countTitle(): void {
    titleCount.textContent = `${titleInput.value.length} / ${publishLimits.title}`;
    thumbTitle.textContent = titleInput.value;
  }

  /** The tags as removable chips in front of the field that adds one. */
  function drawTags(): void {
    tagChips.replaceChildren(
      ...tagList.map((tag) => {
        const chip = document.createElement("span");
        chip.className = "tag-chip";
        const text = document.createElement("span");
        text.textContent = tag;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "tag-remove";
        remove.dataset.icon = "close";
        remove.setAttribute("aria-label", `Remove the tag ${tag}`);
        remove.addEventListener("click", () => {
          tagList = tagList.filter((entry) => entry !== tag);
          drawTags();
          queueSave();
        });
        chip.append(text, remove);
        return chip;
      }),
    );
  }

  /** Adds what is typed as tags (several at once with commas). */
  function addTags(text: string): void {
    const next = cleanTags([...tagList, ...text.split(",")]);
    if (next.length === tagList.length) {
      tagInput.value = "";
      return;
    }
    tagList = next;
    tagInput.value = "";
    drawTags();
    queueSave();
  }

  /** The footage picture with the title and length over it, as on YouTube. */
  function drawThumb(): void {
    const show = picture !== null && kit !== null;
    thumb.hidden = !show;
    thumbPicture.replaceChildren(...(picture ? [picture] : []));
    thumbTime.textContent = kit ? formatTimestamp(kit.subject.durationUs) : "";
    thumbTitle.textContent = titleInput.value;
    // Only a video has a thumbnail to upload; a short shows the picture only.
    thumbSave.hidden = kit?.subject.kind !== "video";
    thumbSave.disabled = busy;
  }

  function readFields(): PublishKit | null {
    if (!kit) return null;
    return {
      ...kit,
      youtube: {
        ...kit.youtube,
        title: titleInput.value.trim() || kit.youtube.title,
        intro: intro.value,
        tags: cleanTags([...tagList, ...tagInput.value.split(",")]),
      },
      posts: {
        ...kit.posts,
        x: postX.value,
        redditTitle: redditTitle.value,
        redditBody: redditBody.value,
        linkedin: linkedin.value,
        discord: discord.value,
      },
    };
  }

  function isVideo(): boolean {
    return subject?.kind === "video";
  }

  /** The proposal, unless the edit has changed since it was made. */
  function usableProposal(): PublishProposal | null {
    return proposal && kit && !proposalStale(proposal, kit.subject.durationUs)
      ? proposal
      : null;
  }

  function claudeMessage(text: string | null): void {
    for (const note of [claudeNote, conceptsStatus]) {
      note.textContent = text ?? "";
      note.hidden = !text;
    }
  }

  /** What Claude can offer here: the actions, the title ideas and the per-field links. */
  function drawClaude(): void {
    const usable = usableProposal();
    const show = isVideo() && claudeReady;
    claudeRow.hidden = !show && !usable;
    ask.hidden = !show;
    ask.disabled = busy || proposalRunning;
    askStop.hidden = !show || !proposalRunning;
    conceptsStop.hidden = !show || !proposalRunning;
    const titles = usable ? moreTitles(usable, titleInput.value) : [];
    moreTitlesButton.hidden = titles.length === 0;
    moreTitlesButton.textContent = `${titles.length} more title ${
      titles.length === 1 ? "idea" : "ideas"
    }`;
    moreTitlesButton.setAttribute("aria-expanded", String(titlesOpen));
    claudeTitles.hidden = titles.length === 0 || !titlesOpen;
    claudeTitles.replaceChildren(
      ...titles.map(({ index, title }) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chip";
        chip.textContent = title;
        chip.setAttribute("aria-label", `Use Claude's title: ${title}`);
        chip.disabled = busy || proposalRunning;
        chip.addEventListener("click", () => {
          titlesOpen = false;
          void accept(["title"], index);
        });
        return chip;
      }),
    );
    for (const [button, field] of [
      [useDescription, "description"],
      [useChapters, "chapters"],
      [useTags, "tags"],
    ] as const) {
      button.hidden = !offersField(usable, kit, field);
      button.disabled = busy || proposalRunning;
    }
    if (proposal && !usable && kit)
      claudeMessage("The edit changed since this proposal. Ask Claude again.");
    const wantsTab = isVideo() && (claudeReady || usable !== null);
    thumbnailsTab.hidden = !wantsTab;
    if (!wantsTab && currentTab() === "thumbnails") showTab("youtube");
    conceptsNew.disabled = busy || proposalRunning || !claudeReady;
    conceptsNew.hidden = !claudeReady;
  }

  /** Takes the named fields of Claude's proposal into the publish text, after saving what is typed. */
  async function accept(
    fields: PublishProposalField[],
    titleIndex?: number,
  ): Promise<void> {
    const current = usableProposal();
    if (!subject || !current || busy || proposalRunning) return;
    if (!(await save())) return;
    const attempt = generation;
    busy = true;
    fail(null);
    draw();
    const reply = await window.desktop
      .acceptPublishProposal({
        ...request(),
        proposal_id: current.id,
        fields,
        ...(titleIndex === undefined ? {} : { title_index: titleIndex }),
      })
      .catch(() => null);
    if (attempt !== generation) return;
    busy = false;
    if (reply?.ok) {
      kit = reply.value.kit ?? kit;
      proposal = reply.value.proposal;
      say(reply.value.message);
    } else fail(reply ? reply.message : "That could not be taken over.");
    draw();
  }

  /** Reads whether Claude is signed in and whether a proposal (or a run) is waiting. */
  async function loadClaude(attempt: number): Promise<void> {
    if (!subject || !isVideo()) return;
    const connection = await window.desktop.getClaude().catch(() => null);
    if (attempt !== generation) return;
    claudeReady =
      connection?.ok === true && connection.value.status === "signed_in";
    const reply = await window.desktop
      .getPublishProposal(request())
      .catch(() => null);
    if (attempt !== generation) return;
    if (reply?.ok) {
      proposal = reply.value.proposal;
      proposalRunning = reply.value.running;
    }
    drawClaude();
    if (proposalRunning) void watchProposal(attempt, proposal);
  }

  /** Follows the publishing run until it ends, then says what it left. */
  async function watchProposal(
    attempt: number,
    before: PublishProposal | null,
  ): Promise<void> {
    window.clearTimeout(proposalPoll);
    proposalPoll = undefined;
    if (!subject || attempt !== generation) return;
    claudeMessage("Claude is working on it.");
    const reply = await window.desktop
      .getPublishProposal(request())
      .catch(() => null);
    if (!subject || attempt !== generation) return;
    if (reply?.ok) {
      proposal = reply.value.proposal;
      proposalRunning = reply.value.running;
    }
    if (proposalRunning) {
      drawClaude();
      proposalPoll = window.setTimeout(
        () => void watchProposal(attempt, before),
        1500,
      );
      return;
    }
    if (isNewProposal(before, proposal)) claudeMessage(null);
    else {
      const thread = await window.desktop
        .getClaudeThread({
          schema_version: "1.0",
          project_id: subject.projectId,
        })
        .catch(() => null);
      if (!subject || attempt !== generation) return;
      const note = thread?.ok ? thread.value.message : null;
      claudeMessage(
        note
          ? firstSentence(note)
          : "Claude did not leave a proposal. Try again.",
      );
    }
    draw();
  }

  async function askClaude(): Promise<void> {
    if (!subject || busy || proposalRunning) return;
    const attempt = generation;
    const before = proposal;
    fail(null);
    claudeMessage(null);
    const reply = await window.desktop
      .startPublishProposal(request())
      .catch(() => null);
    if (attempt !== generation) return;
    if (!reply?.ok) {
      fail(reply ? reply.message : "Claude could not be asked.");
      return;
    }
    proposalRunning = reply.value.running;
    drawClaude();
    void watchProposal(attempt, before);
  }

  async function stopClaude(): Promise<void> {
    if (!subject) return;
    const reply = await window.desktop
      .interruptClaudeThread({
        schema_version: "1.0",
        project_id: subject.projectId,
      })
      .catch(() => null);
    if (reply && !reply.ok) fail(reply.message);
  }

  function drawConcepts(): void {
    const usable = usableProposal();
    const state = usable && concepts?.id === usable.id ? concepts : null;
    const hadFocus = conceptList.contains(document.activeElement);
    conceptList.replaceChildren(
      ...(state?.urls ?? []).map((url, index) => {
        const overlay = usable?.thumbnails[index]?.overlay_text ?? "";
        const button = document.createElement("button");
        button.type = "button";
        button.className = "publish-concept";
        button.setAttribute("role", "radio");
        button.setAttribute("aria-checked", String(index === chosenConcept));
        button.tabIndex = index === chosenConcept ? 0 : -1;
        button.setAttribute("aria-label", `Thumbnail ${index + 1}: ${overlay}`);
        if (url) {
          const picture = document.createElement("img");
          picture.src = url;
          picture.alt = "";
          button.append(picture);
        } else {
          const waiting = document.createElement("span");
          waiting.className = "concept-waiting";
          waiting.textContent = state?.failed[index]
            ? "Could not be drawn"
            : "Drawing…";
          button.append(waiting);
        }
        button.addEventListener("click", () => {
          chosenConcept = index;
          drawConcepts();
        });
        button.addEventListener("keydown", (event) => {
          const count = state?.urls.length ?? 0;
          const step =
            event.key === "ArrowRight" || event.key === "ArrowDown"
              ? 1
              : event.key === "ArrowLeft" || event.key === "ArrowUp"
                ? -1
                : 0;
          if (step === 0 && event.key !== "Home" && event.key !== "End") return;
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? count - 1
                : (index + step + count) % count;
          event.preventDefault();
          chosenConcept = next;
          drawConcepts();
          (conceptList.children[next] as HTMLElement | undefined)?.focus();
        });
        return button;
      }),
    );
    if (hadFocus && !conceptList.contains(document.activeElement))
      (conceptList.children[chosenConcept] as HTMLElement | undefined)?.focus();
    const chosen = state?.urls[chosenConcept] ?? null;
    conceptBar.hidden = !chosen;
    if (chosen) conceptChosen.src = chosen;
    conceptUse.disabled = busy || proposalRunning;
    const note =
      state?.error ||
      (!usable && claudeReady
        ? "No thumbnails yet. Make new ones to ask Claude."
        : "");
    conceptsNote.textContent = note;
    conceptsNote.hidden = !note;
  }

  /**
   * Draws the proposal's concepts one after another. It starts once per
   * proposal (a failure is not retried by a redraw, only by opening the tab
   * again) and never while a thumbnail is being saved.
   */
  async function renderConcepts(): Promise<void> {
    const usable = usableProposal();
    const attempt = generation;
    if (!subject || !usable || busy || concepts?.id === usable.id) {
      drawConcepts();
      return;
    }
    const state = {
      id: usable.id,
      urls: usable.thumbnails.map((): string | null => null),
      failed: usable.thumbnails.map(() => false),
      error: "",
    };
    concepts = state;
    chosenConcept = 0;
    drawConcepts();
    for (let index = 0; index < usable.thumbnails.length; index++) {
      const reply = await window.desktop
        .renderPublishThumbnail({
          ...request(),
          proposal_id: state.id,
          concept_index: index,
        })
        .catch(() => null);
      if (!subject || attempt !== generation || concepts !== state) return;
      if (reply?.ok) state.urls[index] = reply.value.url;
      else {
        state.failed[index] = true;
        if (!state.error)
          state.error = reply
            ? firstSentence(reply.message)
            : "A thumbnail could not be drawn.";
      }
      if (state.failed[chosenConcept] && state.urls[index])
        chosenConcept = index;
      drawConcepts();
    }
  }

  function apply(reply: Reply | null, fallback: string): boolean {
    if (!reply?.ok) {
      fail(reply && !reply.ok ? reply.message : fallback);
      return false;
    }
    kit = reply.value.kit;
    folderText.textContent = reply.value.folder ? "Saved with your video." : "";
    folderText.title = reply.value.folder ?? "";
    folderText.hidden = !reply.value.folder;
    say(reply.value.message);
    return true;
  }

  async function save(): Promise<boolean> {
    window.clearTimeout(saveTimer);
    saveTimer = undefined;
    const next = readFields();
    if (!subject || !next) return true;
    const attempt = generation;
    const reply = await window.desktop
      .savePublish({ ...request(), kit: next })
      .catch(() => null);
    if (attempt !== generation) return false;
    if (!reply?.ok) {
      fail(
        reply && !reply.ok
          ? reply.message
          : "The text could not be saved. Check the lengths and try again.",
      );
      return false;
    }
    kit = reply.value.kit;
    fail(null);
    return true;
  }

  function queueSave(): void {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void save(), 600);
  }

  async function run(
    work: () => Promise<Reply>,
    fallback: string,
  ): Promise<void> {
    if (!subject || busy) return;
    const attempt = generation;
    busy = true;
    fail(null);
    draw();
    const reply = await work().catch(() => null);
    if (attempt !== generation) return;
    busy = false;
    apply(reply, fallback);
    draw();
  }

  async function load(): Promise<void> {
    await run(
      () => window.desktop.getPublish(request()),
      "The text could not be loaded.",
    );
    // First time here: write it straight away so there is something to read.
    if (subject && !kit && !busy && !errorText.textContent) await write();
    // An upload started earlier for this subject keeps showing its progress.
    if (subject && kit) void watchUpload(generation);
    if (subject && kit) await loadClaude(generation);
    if (subject && kit) draw();
  }

  /** The upload button becomes the cancel button while an upload runs. */
  function drawUpload(view: YoutubeUploadView): void {
    const wasUploading = uploading;
    uploading = youtubeBusy(view.state);
    if (uploading !== wasUploading || uploading)
      upload.textContent = uploading ? "Cancel upload" : "Upload to YouTube";
    if (uploading) upload.disabled = false;
    const percent =
      view.progress && view.progress.total > 0
        ? ` ${Math.floor((view.progress.sent / view.progress.total) * 100)}%`
        : "";
    if (view.message && (uploading || view.state !== "ready" || view.receipt))
      say(`${view.message}${uploading ? percent : ""}`);
    if (view.state === "failed") fail(view.message);
  }

  /** Follows the upload's view until it finishes (or the dialog closes). */
  async function watchUpload(attempt: number): Promise<void> {
    window.clearTimeout(uploadPoll);
    uploadPoll = undefined;
    if (!subject || attempt !== generation) return;
    const reply = await window.desktop
      .getYoutubeUpload(request())
      .catch(() => null);
    if (!subject || attempt !== generation || !reply?.ok) return;
    drawUpload(reply.value);
    if (youtubeBusy(reply.value.state))
      uploadPoll = window.setTimeout(() => void watchUpload(attempt), 600);
  }

  /**
   * Upload to YouTube: straight from the app when the person has set up
   * their own Google client (docs/guide/youtube-upload.md), otherwise the
   * YouTube upload page opens with the text copied, as before.
   */
  async function uploadToYoutube(): Promise<void> {
    if (!subject) return;
    const attempt = generation;
    if (uploading) {
      await window.desktop.cancelYoutubeUpload(request());
      await watchUpload(attempt);
      return;
    }
    if (!(await save())) return;
    const status = await window.desktop
      .getYoutubeUpload(request())
      .catch(() => null);
    if (attempt !== generation) return;
    if (!status?.ok || status.value.state === "not_set_up") {
      await run(
        () => window.desktop.openYoutube(request()),
        "YouTube could not be opened.",
      );
      return;
    }
    fail(null);
    const started = await window.desktop
      .startYoutubeUpload(request())
      .catch(() => null);
    if (attempt !== generation) return;
    if (!started?.ok) {
      fail(started ? started.message : "The upload could not start.");
      return;
    }
    drawUpload(started.value);
    await watchUpload(attempt);
  }

  async function write(): Promise<void> {
    if (!subject) return;
    say("Writing the text…");
    await run(
      () =>
        window.desktop.draftPublish({
          ...request(),
          tone: tone.value as PublishTone,
        }),
      "The text could not be written.",
    );
  }

  /** Puts text on the clipboard; the page may not be allowed to. */
  async function copy(text: string, done: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      say(done);
      fail(null);
    } catch {
      fail("Copying is not available here. Select the text and copy it.");
    }
  }

  for (const tab of tabs)
    // Only the pane changes: redrawing would replace unsaved typing.
    tab.addEventListener("click", () => {
      // Opening the tab again tries the concepts that failed once more.
      if (tab.dataset.tab === "thumbnails" && concepts?.error) concepts = null;
      showTab(tab.dataset.tab ?? "youtube");
    });

  for (const field of [titleInput, intro, redditTitle, redditBody])
    field.addEventListener("input", queueSave);
  titleInput.addEventListener("input", countTitle);
  tagEditor.addEventListener("click", () => tagInput.focus());
  tagInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      addTags(tagInput.value);
    } else if (
      event.key === "Backspace" &&
      tagInput.value === "" &&
      tagList.length > 0
    ) {
      tagList = tagList.slice(0, -1);
      drawTags();
      queueSave();
    }
  });
  tagInput.addEventListener("blur", () => {
    if (tagInput.value.trim()) addTags(tagInput.value);
  });
  for (const field of [postX, linkedin, discord])
    field.addEventListener("input", () => {
      countX();
      queueSave();
    });

  for (const button of dialog.querySelectorAll<HTMLButtonElement>(
    "[data-copy]",
  ))
    button.addEventListener("click", () => {
      const which = button.dataset.copy;
      const text =
        which === "x"
          ? postX.value
          : which === "reddit"
            ? `${redditTitle.value}\n\n${redditBody.value}`
            : which === "linkedin"
              ? linkedin.value
              : discord.value;
      void copy(text, "Copied.");
    });

  thumbSave.addEventListener("click", () => {
    void (async () => {
      if (!picture || !(await save())) return;
      const title = titleInput.value.trim() || kit?.youtube.title || "";
      let data: string;
      try {
        data = await jpegBase64(composeThumbnail(picture, title));
      } catch {
        fail("The thumbnail could not be made. Try again.");
        return;
      }
      await run(
        () =>
          window.desktop.savePublishThumbnail({
            ...request(),
            jpeg_base64: data,
          }),
        "The thumbnail could not be saved.",
      );
    })();
  });
  ask.addEventListener("click", () => void askClaude());
  conceptsNew.addEventListener("click", () => void askClaude());
  askStop.addEventListener("click", () => void stopClaude());
  conceptsStop.addEventListener("click", () => void stopClaude());
  moreTitlesButton.addEventListener("click", () => {
    titlesOpen = !titlesOpen;
    drawClaude();
  });
  useDescription.addEventListener("click", () => void accept(["description"]));
  useChapters.addEventListener("click", () => void accept(["chapters"]));
  useTags.addEventListener("click", () => void accept(["tags"]));
  titleInput.addEventListener("input", drawClaude);
  conceptUse.addEventListener("click", () => {
    void (async () => {
      if (!subject || !(await save())) return;
      const index = chosenConcept;
      const drawn = concepts;
      if (!drawn) return;
      await run(
        () =>
          window.desktop.usePublishThumbnail({
            ...request(),
            proposal_id: drawn.id,
            concept_index: index,
          }),
        "The thumbnail could not be saved.",
      );
    })();
  });
  again.addEventListener("click", () => void write());
  copyAll.addEventListener("click", () => {
    void (async () => {
      if (!(await save()) || !kit) return;
      await copy(
        `${kit.youtube.title}\n\n${youtubeDescription(kit)}`,
        "Title and description copied.",
      );
    })();
  });
  openFolder.addEventListener("click", () => {
    void (async () => {
      if (!(await save())) return;
      await run(
        () => window.desktop.showPublishFolder(request()),
        "The folder could not be opened.",
      );
    })();
  });
  upload.addEventListener("click", () => void uploadToYoutube());

  function close(): void {
    dialog.close();
  }
  element("publish-close").addEventListener("click", close);
  dialog.addEventListener("close", () => {
    // Keep what was typed before the window goes away.
    if (saveTimer !== undefined) void save();
    generation++;
    busy = false;
    window.clearTimeout(uploadPoll);
    uploadPoll = undefined;
    window.clearTimeout(proposalPoll);
    proposalPoll = undefined;
    uploading = false;
    upload.textContent = "Upload to YouTube";
    const opener = subject?.opener;
    subject = undefined;
    if (opener?.isConnected) opener.focus();
  });

  return {
    open(next) {
      generation++;
      subject = next;
      kit = null;
      picture = null;
      tagList = [];
      tagInput.value = "";
      void options.picture(next.pictureAtUs).then((canvas) => {
        if (subject !== next) return;
        picture = canvas;
        drawThumb();
      });
      busy = false;
      uploading = false;
      window.clearTimeout(uploadPoll);
      window.clearTimeout(proposalPoll);
      proposalPoll = undefined;
      claudeReady = false;
      proposal = null;
      proposalRunning = false;
      titlesOpen = false;
      concepts = null;
      chosenConcept = 0;
      conceptsNote.textContent = "";
      claudeMessage(null);
      upload.textContent = "Upload to YouTube";
      heading.textContent =
        next.kind === "video" ? "Publish your video" : "Publish this short";
      subjectText.textContent = next.name;
      folderText.hidden = true;
      say(null);
      fail(null);
      showTab("youtube");
      draw();
      if (!dialog.open) dialog.showModal();
      void load();
    },
  };
}
