import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import {
  assertCreatorProfile,
  cloneCreatorProfile,
  defaultCreatorProfile,
  type CreatorProfile,
} from "../../../packages/domain/src/creator-profile.ts";

const pending = new Map<string, Promise<unknown>>();
/** The limits in the domain keep a valid profile well under this. */
const maxBytes = 65_536;
const loadError =
  "The creator profile could not be loaded. Check local storage access and restart the application.";
const saveError =
  "The creator profile could not be saved. Check local storage access and try again.";
const staleError =
  "The creator profile changed since this page loaded it. Reload it and try again.";
const exportError =
  "The creator profile could not be exported. Choose another place and try again.";
const importError =
  "That file is not a creator profile this app can read. Nothing was changed.";

function missing(error: unknown): boolean {
  return (
    !!error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

/**
 * The creator profile (docs/urushi/D1-CREATOR-PROFILE.md): one JSON file in a
 * main-owned directory under the app's user data, written atomically. It
 * never goes into a project folder, a log or Git. Export and import use a
 * file the person chose in a native dialog; the page never sends a path.
 */
export class CreatorProfileStore {
  private readonly root: string;
  constructor(root: string) {
    if (!isAbsolute(root))
      throw new Error(
        "Creator profile storage must use an absolute directory.",
      );
    this.root = resolve(root);
  }
  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const result = (pending.get(this.root) ?? Promise.resolve())
      .catch(() => undefined)
      .then(work);
    pending.set(this.root, result);
    void result
      .finally(() => {
        if (pending.get(this.root) === result) pending.delete(this.root);
      })
      .catch(() => undefined);
    return result;
  }
  private async directory(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    const stat = await lstat(this.root);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      resolve(await realpath(this.root)) !== this.root
    )
      throw new Error(loadError);
  }
  /** Reads and validates one regular file; null when it does not exist. */
  private async readJson(path: string): Promise<unknown | null> {
    let handle;
    try {
      handle = await open(
        path,
        constants.O_RDONLY | (constants.O_NOFOLLOW || 0),
      );
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > maxBytes || stat.nlink !== 1)
        throw new Error(loadError);
      return JSON.parse(await handle.readFile({ encoding: "utf8" })) as unknown;
    } finally {
      await handle.close();
    }
  }
  private async current(): Promise<CreatorProfile> {
    await this.directory();
    const value = await this.readJson(join(this.root, "creator-profile.json"));
    if (value === null) return defaultCreatorProfile();
    assertCreatorProfile(value);
    return cloneCreatorProfile(value);
  }
  private async persist(profile: CreatorProfile): Promise<void> {
    await this.directory();
    await atomicWrite(
      join(this.root, "creator-profile.json"),
      `${JSON.stringify(profile)}\n`,
    );
  }
  /** The stored profile, or the defaults when none was saved. */
  read(): Promise<CreatorProfile> {
    return this.serialize(async () => {
      try {
        return await this.current();
      } catch {
        throw new Error(loadError);
      }
    });
  }
  /**
   * For a model turn or Magic Edit: the stored profile, or null when there is
   * none or it cannot be read. A damaged file never stops an edit.
   */
  readIfAny(): Promise<CreatorProfile | null> {
    return this.read().then(
      (profile) => (profile.revision === 0 ? null : profile),
      () => null,
    );
  }
  /**
   * Saves a profile the page edited. It must name the revision it started
   * from; the stored revision then moves up by one.
   */
  save(value: unknown): Promise<CreatorProfile> {
    // Validated and copied before awaiting: a later change by the caller
    // cannot alter a queued save.
    try {
      assertCreatorProfile(value);
    } catch (error) {
      return Promise.reject(error);
    }
    const snapshot = cloneCreatorProfile(value);
    return this.serialize(async () => {
      let current: CreatorProfile;
      try {
        // A damaged file is not silently replaced.
        current = await this.current();
      } catch {
        throw new Error(saveError);
      }
      if (snapshot.revision !== current.revision) throw new Error(staleError);
      const next = { ...snapshot, revision: current.revision + 1 };
      try {
        await this.persist(next);
      } catch {
        throw new Error(saveError);
      }
      return cloneCreatorProfile(next);
    });
  }
  /** Writes the profile to a file the person chose. */
  exportTo(file: string): Promise<void> {
    if (!isAbsolute(file)) return Promise.reject(new Error(exportError));
    return this.serialize(async () => {
      try {
        const profile = await this.current();
        await atomicWrite(
          resolve(file),
          `${JSON.stringify(profile, null, 2)}\n`,
        );
      } catch {
        throw new Error(exportError);
      }
    });
  }
  /**
   * Replaces the profile with the one in a file the person chose. The file
   * must be a complete valid profile; anything else changes nothing.
   */
  importFrom(file: string): Promise<CreatorProfile> {
    if (!isAbsolute(file)) return Promise.reject(new Error(importError));
    return this.serialize(async () => {
      let incoming: CreatorProfile;
      try {
        const value = await this.readJson(resolve(file));
        assertCreatorProfile(value);
        incoming = cloneCreatorProfile(value);
      } catch {
        throw new Error(importError);
      }
      let current: CreatorProfile;
      try {
        current = await this.current();
      } catch {
        throw new Error(saveError);
      }
      const next = { ...incoming, revision: current.revision + 1 };
      try {
        await this.persist(next);
      } catch {
        throw new Error(saveError);
      }
      return cloneCreatorProfile(next);
    });
  }
}

/** Writes a temporary file beside the target, syncs it and renames it over. */
export async function atomicWrite(target: string, text: string): Promise<void> {
  let staged: string | undefined;
  try {
    staged = join(dirname(target), `.${basename(target)}-${randomUUID()}.tmp`);
    const handle = await open(staged, "wx", 0o600);
    try {
      await handle.writeFile(text, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(staged, target);
    staged = undefined;
  } finally {
    // Only our own uncommitted random temporary file.
    if (staged) await unlink(staged).catch(() => undefined);
  }
}
