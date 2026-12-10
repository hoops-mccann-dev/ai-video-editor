import type { ProjectPlanStore } from "./project-plan.ts";

const noShot = "That shot is not in the plan.";
const attempts = 3;

/**
 * "Recording for a shot" (docs/urushi/D2-PLAN-STEP.md, U-011): what the
 * recorder needs from the plan. `resolve` checks a shot against the active
 * project's plan when a take starts; `link` records the finished take as a
 * whole-take, kept link, which the person chose by choosing the shot. A shot
 * with no chosen take makes it the chosen one; a retake only adds a link and
 * leaves the chosen one alone (the domain's rule for `chosen: false`). The
 * plan is project data beside the draft, so nothing here touches the
 * timeline or its Undo history. A failed write throws; the recorder reports
 * it apart from the recording, which is never lost.
 */
export function planShotsFor(
  store: Pick<ProjectPlanStore, "get" | "update">,
  activeProjectId: () => string | null,
): {
  resolve(shotId: string): Promise<string>;
  link(projectId: string, shotId: string, mediaId: string): Promise<void>;
} {
  return {
    async resolve(shotId) {
      const projectId = activeProjectId();
      if (!projectId) throw new Error(noShot);
      const plan = await store.get({
        schema_version: "1.0",
        project_id: projectId,
      });
      if (!plan.shots.some((shot) => shot.id === shotId))
        throw new Error(noShot);
      return projectId;
    },
    async link(projectId, shotId, mediaId) {
      let failure: unknown = new Error(noShot);
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        try {
          const plan = await store.get({
            schema_version: "1.0",
            project_id: projectId,
          });
          const shot = plan.shots.find((item) => item.id === shotId);
          if (!shot) throw new Error(noShot);
          // Linked already (a second try after a write that did land).
          if (
            shot.takes.some(
              (take) =>
                take.source_id === mediaId &&
                take.start_us === null &&
                take.end_us === null,
            )
          )
            return;
          await store.update({
            schema_version: "1.0",
            project_id: projectId,
            base_revision: plan.revision,
            change: {
              kind: "take_link",
              shot_id: shotId,
              source_id: mediaId,
              start_us: null,
              end_us: null,
              state: "kept",
              chosen: false,
            },
          });
          return;
        } catch (error) {
          // A plan changed in between is read again; anything else repeats
          // at most `attempts` times, then is reported.
          failure = error;
        }
      }
      throw failure;
    },
  };
}
