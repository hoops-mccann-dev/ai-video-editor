import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PublishKit } from "../../../packages/domain/src/publish.ts";
import {
  assertRedditCommunityList,
  buildRedditPackages,
  communityListFromStored,
  defaultRedditCommunityList,
  redditSubmitUrl,
  tidyRedditCommunityList,
  type RedditCopyPart,
  type RedditCommunityList,
  type RedditPackage,
  type RedditPackagesView,
} from "../../../packages/domain/src/reddit-communities.ts";

/** A valid list is far smaller; anything bigger is not read. */
const maxBytes = 65_536;

/**
 * The communities the person keeps (E3, U-008): one JSON file in the app's
 * data, written atomically, never in a project folder or Git. The older flat
 * file with the same name is read and converted; it is rewritten in the new
 * form on the next save.
 */
export class RedditCommunityStore {
  private chain: Promise<unknown> = Promise.resolve();
  private readonly file: string;
  constructor(file: string) {
    this.file = file;
    if (!path.isAbsolute(file))
      throw new Error("Community storage must use an absolute path.");
  }

  async read(): Promise<RedditCommunityList> {
    try {
      const info = await stat(this.file);
      if (!info.isFile() || info.size > maxBytes)
        return defaultRedditCommunityList;
      return communityListFromStored(
        JSON.parse(await readFile(this.file, "utf8")),
      );
    } catch {
      return defaultRedditCommunityList;
    }
  }

  /** Validates, then replaces the file atomically. Throws with the first problem. */
  async save(value: unknown): Promise<RedditCommunityList> {
    const tidy = tidyRedditCommunityList(value);
    assertRedditCommunityList(tidy);
    const list: RedditCommunityList = tidy;
    const run = this.chain
      .catch(() => undefined)
      .then(async () => {
        await mkdir(path.dirname(this.file), { recursive: true });
        const staged = `${this.file}.tmp`;
        await writeFile(staged, `${JSON.stringify(list, null, 2)}\n`, "utf8");
        await rename(staged, this.file);
        return list;
      });
    this.chain = run;
    return run;
  }
}

export interface RedditPackagerOptions {
  store: Pick<RedditCommunityStore, "read">;
  /** The saved publish text for the project's finished video, or null. */
  kit(projectId: string): Promise<PublishKit | null>;
  /** The YouTube upload receipt's address for the project, or null. */
  videoUrl(projectId: string): Promise<string | null>;
  /** The existing clipboard path. */
  copy(text: string): void;
  /** The existing external-open guard (https only). */
  openPage(url: string): Promise<void>;
}

/**
 * Ready post packages, one per listed community. Nothing is posted: copy puts
 * text on the clipboard and open shows the community's submit page in the
 * person's own browser, where they post by hand.
 */
export class RedditPackager {
  private readonly options: RedditPackagerOptions;
  constructor(options: RedditPackagerOptions) {
    this.options = options;
  }

  async packages(projectId: string): Promise<RedditPackagesView> {
    const { communities } = await this.options.store.read();
    const kit = await this.options.kit(projectId);
    const link = await this.options.videoUrl(projectId);
    if (communities.length === 0)
      return {
        packages: [],
        has_link: link !== null,
        message: "List the communities you post in first.",
      };
    if (!kit)
      return {
        packages: [],
        has_link: link !== null,
        message: "Write the publish text first; the posts are made from it.",
      };
    return {
      packages: buildRedditPackages({
        communities,
        posts: kit.posts,
        game: kit.subject.name,
        videoUrl: link,
      }),
      has_link: link !== null,
      message: null,
    };
  }

  private textOf(item: RedditPackage, part: RedditCopyPart): string {
    switch (part) {
      case "title":
        return item.title;
      case "body":
        return item.body;
      case "link":
        if (item.link === null)
          throw new Error("This video has not been uploaded to YouTube yet.");
        return item.link;
      case "checklist":
        return item.checklist.map((line) => `- ${line}`).join("\n");
    }
  }

  /** Copies one part of a community's package; the text comes from main, never the page. */
  async copy(
    projectId: string,
    name: string,
    part: RedditCopyPart,
  ): Promise<{ copied: true }> {
    const view = await this.packages(projectId);
    const item = view.packages.find((entry) => entry.name === name);
    if (!item) throw new Error("That community is not in your list.");
    const text = this.textOf(item, part);
    if (text.length === 0) throw new Error("There is nothing to copy there.");
    this.options.copy(text);
    return { copied: true };
  }

  /** Opens the community's submit page in the browser; only listed communities. */
  async openSubmit(name: string): Promise<{ opened: true }> {
    const url = redditSubmitUrl(name);
    const { communities } = await this.options.store.read();
    if (!communities.some((entry) => entry.name === name))
      throw new Error("That community is not in your list.");
    await this.options.openPage(url);
    return { opened: true };
  }
}
