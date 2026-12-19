import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, unlink } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { assertPreferences } from "../../../packages/domain/src/preferences.ts";
import type { Preferences } from "../../../packages/domain/src/preferences.ts";

const pending = new Map<string, Promise<unknown>>();
/** Settings are small; this leaves room for a theme and every shortcut changed. */
const maxBytes = 8192;
const loadError =
  "Interface settings could not be loaded. Check local storage access and restart the application.";
const saveError =
  "Interface settings could not be saved. Check local storage access and try again.";
function missing(error: unknown): boolean {
  return (
    !!error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

/**
 * Main-owned userData directory only. The preferences the page reads and
 * writes never contain media or paths. The one path the file holds, the
 * recordings folder, is set only by main after a native folder dialog; the
 * page can neither read it back nor change it by writing preferences.
 */
export class PreferencesStore {
  private readonly root: string;
  constructor(root: string) {
    if (!isAbsolute(root))
      throw new Error("Settings storage must use an absolute directory.");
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
  private async current(): Promise<Preferences> {
    return (await this.currentFile()).preferences;
  }
  private async currentFile(): Promise<{
    preferences: Preferences;
    recordingsFolder: string | null;
  }> {
    await this.directory();
    const path = join(this.root, "preferences.json");
    try {
      const stat = await lstat(path);
      if (
        !stat.isFile() ||
        stat.isSymbolicLink() ||
        stat.size > maxBytes ||
        stat.nlink !== 1
      )
        throw new Error(loadError);
    } catch (error) {
      if (missing(error))
        return { preferences: { interfaceScale: 1 }, recordingsFolder: null };
      throw error;
    }
    const handle = await open(
      path,
      constants.O_RDONLY | (constants.O_NOFOLLOW || 0),
    );
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > maxBytes || stat.nlink !== 1)
        throw new Error(loadError);
      const value: unknown = JSON.parse(
        await handle.readFile({ encoding: "utf8" }),
      );
      const stored = value as Record<string, unknown>;
      const folder = stored?.recordingsFolder;
      if (
        folder !== undefined &&
        (typeof folder !== "string" ||
          !isAbsolute(folder) ||
          folder.length > 1024 ||
          /[\u0000-\u001f\u007f]/u.test(folder))
      )
        throw new Error(loadError);
      const rest = { ...stored };
      delete rest.recordingsFolder;
      assertPreferences(rest);
      return {
        preferences: snapshotOf(rest),
        recordingsFolder: typeof folder === "string" ? folder : null,
      };
    } finally {
      await handle.close();
    }
  }
  /** The recordings folder main chose, or null for the default one. */
  readRecordingsFolder(): Promise<string | null> {
    return this.serialize(async () => {
      try {
        return (await this.currentFile()).recordingsFolder;
      } catch {
        throw new Error(loadError);
      }
    });
  }
  /** Stores the recordings folder (main only); null restores the default. */
  writeRecordingsFolder(folder: string | null): Promise<void> {
    if (
      folder !== null &&
      (!isAbsolute(folder) ||
        folder.length > 1024 ||
        /[\u0000-\u001f\u007f]/u.test(folder))
    )
      return Promise.reject(new Error(saveError));
    return this.serialize(async () => {
      try {
        const current = await this.currentFile();
        await this.persist(current.preferences, folder);
      } catch {
        throw new Error(saveError);
      }
    });
  }
  read(): Promise<Preferences> {
    return this.serialize(async () => {
      try {
        return await this.current();
      } catch {
        throw new Error(loadError);
      }
    });
  }
  write(value: unknown): Promise<Preferences> {
    // Snapshot caller data before awaiting; renderer mutation cannot change a queued write.
    assertPreferences(value);
    const snapshot = snapshotOf(value);
    return this.serialize(async () => {
      try {
        // A damaged settings file must not be silently replaced; the folder
        // main chose is kept.
        const current = await this.currentFile();
        await this.persist(snapshot, current.recordingsFolder);
        return { ...snapshot };
      } catch {
        throw new Error(saveError);
      }
    });
  }
  private async persist(
    snapshot: Preferences,
    recordingsFolder: string | null,
  ): Promise<void> {
    let staged: string | undefined;
    try {
      staged = join(this.root, `.preferences-${randomUUID()}.tmp`);
      const handle = await open(staged, "wx", 0o600);
      try {
        await handle.writeFile(
          `${JSON.stringify({ ...snapshot, ...(recordingsFolder ? { recordingsFolder } : {}) })}\n`,
          "utf8",
        );
        await handle.sync();
      } finally {
        await handle.close();
      }
      await this.current();
      await rename(staged, join(this.root, "preferences.json"));
      staged = undefined;
    } finally {
      // Only our uncommitted random temporary settings file, never source media.
      if (staged) await unlink(staged).catch(() => undefined);
    }
  }
}

function snapshotOf(value: Preferences): Preferences {
  return {
    interfaceScale: value.interfaceScale,
    ...(value.assetPolicy ? { assetPolicy: value.assetPolicy } : {}),
    ...(value.theme ? { theme: structuredClone(value.theme) } : {}),
    ...(value.shortcuts ? { shortcuts: structuredClone(value.shortcuts) } : {}),
    ...(value.recordingFormat
      ? { recordingFormat: { ...value.recordingFormat } }
      : {}),
    ...(value.speechWords !== undefined
      ? { speechWords: value.speechWords }
      : {}),
  };
}
