import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  unlink,
} from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import {
  applyPlanChange,
  assertPlanGetRequest,
  assertPlanUpdateRequest,
  assertProjectPlan,
  cloneProjectPlan,
  assertPlanTemplate,
  defaultProjectPlan,
  loadPlanTemplate,
  planTemplateLimits,
  type PlanTemplate,
  projectPlanLimits,
  type ProjectPlan,
} from "../../../packages/domain/src/project-plan.ts";
import { mediaIdPattern } from "../../../packages/domain/src/library.ts";
import {
  sameProjectStorePath,
  serializeProjectStore,
} from "../../../packages/project-store/src/serialize.ts";
import { atomicWrite } from "./creator-profile.ts";

const loadError =
  "The plan could not be loaded. Check local storage access and restart the application.";
const saveError =
  "The plan could not be saved. Check local storage access and try again.";
const staleError = "The plan changed. Reload it and try again.";
const missingVersionError = "That earlier version of the plan is not kept.";
const templateError = "That template is not available.";
const historyDirectory = "plan-history";
const planFile = "plan.json";
const historyName = /^(\d{9})\.json$/u;

function missing(error: unknown): boolean {
  return (
    !!error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

function historyFile(revision: number): string {
  return `${String(revision).padStart(9, "0")}.json`;
}

/**
 * The project plan (docs/urushi/D2-PLAN-STEP.md): `plan.json` in the
 * project's own folder (`<project-store>/<project id>/`), next to the draft
 * but never part of it, so timeline Undo and revision commits leave it alone.
 * Every save keeps the revision it replaces in `plan-history/` (the last 20),
 * so an earlier version can be restored. Written atomically; work shares the
 * project store's queue, so removing a project cannot race a save. The plan
 * file never contains a path, and the page never sends one.
 */
export class ProjectPlanStore {
  private readonly root: string;
  private readonly now: () => Date;
  private readonly templates: string | null;
  constructor(
    projectRoot: string,
    options: { now?: () => Date; templateDirectory?: string } = {},
  ) {
    if (!isAbsolute(projectRoot))
      throw new Error("Plan storage must use an absolute directory.");
    this.root = resolve(projectRoot);
    this.now = options.now ?? (() => new Date());
    if (
      options.templateDirectory !== undefined &&
      !isAbsolute(options.templateDirectory)
    )
      throw new Error("Plan templates must use an absolute directory.");
    this.templates = options.templateDirectory
      ? resolve(options.templateDirectory)
      : null;
  }
  private serialize<T>(work: () => Promise<T>): Promise<T> {
    return serializeProjectStore(this.root, work);
  }
  /** The project's folder; it must already exist (a plan never makes a project). */
  private async folder(projectId: string): Promise<string> {
    if (!mediaIdPattern.test(projectId)) throw new Error(loadError);
    const folder = join(this.root, projectId);
    const stat = await lstat(folder);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      !sameProjectStorePath(await realpath(folder), folder)
    )
      throw new Error(loadError);
    return folder;
  }
  private async readPlan(path: string): Promise<ProjectPlan | null> {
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
      if (
        !stat.isFile() ||
        stat.size > projectPlanLimits.fileBytes ||
        stat.nlink !== 1
      )
        throw new Error(loadError);
      const value = JSON.parse(
        await handle.readFile({ encoding: "utf8" }),
      ) as unknown;
      assertProjectPlan(value);
      return cloneProjectPlan(value);
    } finally {
      await handle.close();
    }
  }
  private async current(
    projectId: string,
  ): Promise<{ folder: string; plan: ProjectPlan }> {
    const folder = await this.folder(projectId);
    const stored = await this.readPlan(join(folder, planFile));
    if (stored && stored.project_id !== projectId) throw new Error(loadError);
    return { folder, plan: stored ?? defaultProjectPlan(projectId) };
  }
  /**
   * A template shipped with the app, by id. The file name comes from the id
   * (a fixed pattern) inside the app's own template directory; the page never
   * supplies a path.
   */
  private async readTemplate(id: string): Promise<PlanTemplate> {
    if (!this.templates) throw new Error(templateError);
    let handle;
    try {
      handle = await open(
        join(this.templates, `${id}.json`),
        constants.O_RDONLY | (constants.O_NOFOLLOW || 0),
      );
    } catch {
      throw new Error(templateError);
    }
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > planTemplateLimits.fileBytes)
        throw new Error(templateError);
      const value = JSON.parse(
        await handle.readFile({ encoding: "utf8" }),
      ) as unknown;
      assertPlanTemplate(value);
      if (value.template.id !== id) throw new Error(templateError);
      return value;
    } catch {
      throw new Error(templateError);
    } finally {
      await handle.close();
    }
  }
  private async keptRevisions(folder: string): Promise<number[]> {
    let names: string[];
    try {
      names = await readdir(join(folder, historyDirectory));
    } catch (error) {
      if (missing(error)) return [];
      throw error;
    }
    return names
      .map((name) => historyName.exec(name))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => Number(match[1]))
      .sort((a, b) => a - b);
  }
  /** Files the history directory in place, then drops the oldest beyond the limit. */
  private async keep(folder: string, plan: ProjectPlan): Promise<void> {
    const directory = join(folder, historyDirectory);
    await mkdir(directory, { recursive: true });
    const stat = await lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw new Error(saveError);
    await atomicWrite(
      join(directory, historyFile(plan.revision)),
      `${JSON.stringify(plan)}\n`,
    );
    const revisions = await this.keptRevisions(folder);
    const surplus = revisions.length - projectPlanLimits.historyRevisions;
    // Only this store's own numbered files are ever removed.
    for (const revision of revisions.slice(0, Math.max(0, surplus)))
      await unlink(join(directory, historyFile(revision))).catch(
        () => undefined,
      );
  }

  /** The stored plan, or an empty one (revision 0) when none was saved. */
  get(request: unknown): Promise<ProjectPlan> {
    try {
      assertPlanGetRequest(request);
    } catch (error) {
      return Promise.reject(error);
    }
    const projectId = request.project_id;
    return this.serialize(async () => {
      try {
        return (await this.current(projectId)).plan;
      } catch {
        throw new Error(loadError);
      }
    });
  }

  /** The revisions that can be restored, newest first. */
  history(request: unknown): Promise<number[]> {
    try {
      assertPlanGetRequest(request);
    } catch (error) {
      return Promise.reject(error);
    }
    const projectId = request.project_id;
    return this.serialize(async () => {
      try {
        const { folder } = await this.current(projectId);
        return (await this.keptRevisions(folder)).reverse();
      } catch {
        throw new Error(loadError);
      }
    });
  }

  /**
   * Applies one change. The request must name the revision it was made from;
   * a stale one is refused and nothing changes. The new plan is validated
   * whole before it is written. The replaced revision goes to the history.
   */
  update(request: unknown): Promise<ProjectPlan> {
    try {
      // Validated before awaiting: a later change by the caller cannot alter
      // a queued update.
      assertPlanUpdateRequest(request);
    } catch (error) {
      return Promise.reject(error);
    }
    const { project_id: projectId, base_revision: base } = request;
    const change = structuredClone(request.change);
    return this.serialize(async () => {
      let folder: string;
      let before: ProjectPlan;
      try {
        // A damaged file is not silently replaced.
        ({ folder, plan: before } = await this.current(projectId));
      } catch {
        throw new Error(saveError);
      }
      if (base !== before.revision) throw new Error(staleError);
      let next: ProjectPlan;
      if (change.kind === "restore_version") {
        let old: ProjectPlan | null;
        try {
          old = await this.readPlan(
            join(folder, historyDirectory, historyFile(change.revision)),
          );
        } catch {
          throw new Error(missingVersionError);
        }
        if (!old || old.project_id !== projectId)
          throw new Error(missingVersionError);
        next = old;
      } else if (change.kind === "template_load") {
        next = loadPlanTemplate(
          before,
          await this.readTemplate(change.template_id),
        );
        // Nothing to add (a second load): no new revision.
        if (JSON.stringify(next) === JSON.stringify(before))
          return cloneProjectPlan(before);
      } else {
        // A refused change throws its own plain sentence.
        next = applyPlanChange(before, change);
      }
      next = {
        ...next,
        revision: before.revision + 1,
        updated_at: this.now().toISOString(),
      };
      try {
        assertProjectPlan(next);
        if (before.revision > 0) await this.keep(folder, before);
        await atomicWrite(join(folder, planFile), `${JSON.stringify(next)}\n`);
      } catch {
        throw new Error(saveError);
      }
      return cloneProjectPlan(next);
    });
  }
}
