import type {
  PlanAssistant,
  PlanAssistantTake,
} from "../../../packages/codex-tools/src/service.ts";
import type {
  PlanChange,
  ProjectPlan,
} from "../../../packages/domain/src/project-plan.ts";
import type { ProjectPlanStore } from "./project-plan.ts";

const seenFirst =
  "Read the plan with plan.get first, so you do not overwrite text you have not seen.";
const notAssistant = "That plan change is for the person to make.";

/**
 * What the assistant may do to the plan (docs/urushi/D2-PLAN-STEP.md, U-011):
 * write text, notes and shots, and propose links. It never keeps, chooses or
 * removes a link, restores a version or loads a template; those stay with the
 * person. Every change is one plan revision in the project's own plan store;
 * the draft and its Undo history are not involved.
 */
export class DesktopPlanAssistant implements PlanAssistant {
  /** The plan revision the assistant was last shown, per project, this turn. */
  private readonly seen = new Map<string, number>();

  private readonly store: Pick<ProjectPlanStore, "get" | "update">;
  private readonly takes: (projectId: string) => Promise<PlanAssistantTake[]>;

  constructor(
    store: Pick<ProjectPlanStore, "get" | "update">,
    takes: (projectId: string) => Promise<PlanAssistantTake[]>,
  ) {
    this.store = store;
    this.takes = takes;
  }

  /** A new turn starts: nothing has been read yet. */
  beginTurn(projectId: string): void {
    this.seen.delete(projectId);
  }

  async view(
    projectId: string,
  ): Promise<{ plan: ProjectPlan; takes: PlanAssistantTake[] }> {
    const plan = await this.store.get({
      schema_version: "1.0",
      project_id: projectId,
    });
    return { plan, takes: await this.takes(projectId) };
  }

  shown(projectId: string, revision: number): void {
    this.seen.set(projectId, revision);
  }

  async update(
    projectId: string,
    baseRevision: number,
    change: PlanChange,
  ): Promise<ProjectPlan> {
    const allowed =
      change.kind === "set_text" ||
      change.kind === "note_set" ||
      change.kind === "note_remove" ||
      change.kind === "shot_add" ||
      change.kind === "shot_update" ||
      change.kind === "shot_remove" ||
      change.kind === "shot_move" ||
      (change.kind === "take_link" &&
        change.state === "proposed" &&
        !change.chosen);
    if (!allowed) throw new Error(notAssistant);
    const wasSeen = this.seen.get(projectId) === baseRevision;
    if (change.kind === "set_text") {
      const { plan } = await this.view(projectId);
      const current =
        change.field === "idea"
          ? plan.idea
          : change.field === "script"
            ? plan.script
            : plan.recording_plan.notes;
      if (current !== "" && !wasSeen) throw new Error(seenFirst);
    }
    const next = await this.store.update({
      schema_version: "1.0",
      project_id: projectId,
      base_revision: baseRevision,
      change,
    });
    // The assistant knows what it just wrote, so its own edit keeps it current.
    if (wasSeen) this.seen.set(projectId, next.revision);
    return next;
  }
}
