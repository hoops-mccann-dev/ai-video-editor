import { gainLimits } from "../../../packages/domain/src/gain.ts";
import type {
  ProjectDraftView,
  ProjectView,
} from "../../../packages/domain/src/project-view.ts";
import {
  formatDb,
  gainPart,
  gainRows,
  shortTime,
  type GainPart,
  type GainRow,
} from "../../../packages/domain/src/waveform-lane.ts";
import type { Reply } from "../src/bridge.ts";
import { iconElement } from "./icons.ts";

/**
 * The Full editor's Volume tool: make a part of the video louder or quieter.
 * The part is the marked range, else the change under the playhead, else two
 * seconds from the playhead (like the Zoom tool). Nothing is stored here
 * besides the slider: main anchors the change to source time and commits it
 * as one undoable edit, and the list is read from the draft itself.
 */
export interface GainPanelContext {
  /** Output position of the playhead. */
  position(): number;
  busy(): boolean;
  /** Runs one manual edit like the other Edit tools do. */
  run(
    work: (project: ProjectView) => Promise<Reply<ProjectDraftView>>,
    failure: string,
    seekUs: number,
  ): Promise<void>;
  /** Moves the player. */
  seek(us: number): void;
  /** Forgets the marked range once a change was made from it. */
  clearMarks(): void;
}

function element<T extends HTMLElement>(id: string): T {
  const value = document.getElementById(id);
  if (!value) throw new Error("Missing control");
  return value as T;
}

export function setupGainPanel(context: GainPanelContext): {
  render(
    project: ProjectView | undefined,
    marks: { inUs?: number | undefined; outUs?: number | undefined },
  ): void;
} {
  const tool = element<HTMLButtonElement>("gain-tool");
  const card = element("gain-card");
  const partText = element("gain-part");
  const level = element<HTMLInputElement>("gain-level");
  const value = element<HTMLOutputElement>("gain-value");
  const setButton = element<HTMLButtonElement>("gain-set");
  const changes = element("gain-changes");
  const changesTitle = element("gain-changes-title");
  const list = element("gain-list");

  let open = false;
  let project: ProjectView | undefined;
  let marks: { inUs?: number | undefined; outUs?: number | undefined } = {};
  let part: GainPart | undefined;
  let rows: GainRow[] = [];
  /** The target the slider was last set for: a change id, or a new part. */
  let targetKey = "";
  let menuFor: string | undefined;
  let listKey = "";

  const levelDb = (): number => Number(level.value);

  function showLevel(): void {
    const text = Math.abs(levelDb()) < 1e-9 ? "0 dB" : formatDb(levelDb());
    value.textContent = text;
    level.setAttribute("aria-valuetext", text);
  }

  function renderState(): void {
    const busy = context.busy();
    setButton.disabled = busy || !part || levelDb() === 0;
    level.disabled = busy;
    partText.textContent = part
      ? `Part ${shortTime(part.startUs)} – ${shortTime(part.endUs)}`
      : "Mark a part, or move the playhead into the video.";
    setButton.title = part
      ? ""
      : "There is no part long enough to change the volume of";
  }

  function drawList(): void {
    const head = context.position();
    changes.hidden = rows.length === 0;
    changesTitle.textContent = `Volume changes (${rows.length})`;
    // Rebuilt only when what it shows changes, so an open menu stays open.
    const key = JSON.stringify([
      rows,
      menuFor,
      context.busy(),
      rows.map(
        (row) =>
          !!row.range && head >= row.range.startUs && head < row.range.endUs,
      ),
    ]);
    if (key === listKey) return;
    listKey = key;
    list.replaceChildren(
      ...rows.map((row) => {
        const item = document.createElement("li");
        item.className = "gain-row";
        const under =
          !!row.range && head >= row.range.startUs && head < row.range.endUs;
        item.classList.toggle("current", under);
        const main = document.createElement("button");
        main.type = "button";
        main.className = "gain-row-main";
        const db = document.createElement("span");
        db.className = "gain-row-db";
        db.textContent = row.label;
        const range = document.createElement("span");
        range.className = "gain-row-range";
        range.textContent = row.range
          ? `${shortTime(row.range.startUs)} – ${shortTime(row.range.endUs)}`
          : "Cut out of the edit";
        main.append(db, range);
        if (under) main.setAttribute("aria-current", "true");
        main.disabled = !row.range;
        if (row.range) {
          const start = row.range.startUs;
          main.setAttribute(
            "aria-label",
            `${row.label}, ${range.textContent}. Go to the start`,
          );
          main.addEventListener("click", () => context.seek(start));
        }
        const more = document.createElement("button");
        more.type = "button";
        more.className = "gain-row-more";
        more.setAttribute("aria-haspopup", "menu");
        more.setAttribute("aria-expanded", String(menuFor === row.gainId));
        more.setAttribute("aria-label", `Options for ${row.label}`);
        more.disabled = context.busy();
        more.append(iconElement("more-vertical"));
        more.addEventListener("click", (event) => {
          event.stopPropagation();
          menuFor = menuFor === row.gainId ? undefined : row.gainId;
          drawList();
          if (menuFor)
            list.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
        });
        item.append(main, more);
        if (menuFor === row.gainId) {
          const menu = document.createElement("div");
          menu.className = "gain-row-menu";
          menu.setAttribute("role", "menu");
          const remove = document.createElement("button");
          remove.type = "button";
          remove.setAttribute("role", "menuitem");
          remove.textContent = "Remove";
          remove.setAttribute("aria-label", `Remove ${row.label}`);
          remove.addEventListener("click", () => void removeChange(row));
          menu.append(remove);
          item.append(menu);
        }
        return item;
      }),
    );
  }

  function render(
    next: ProjectView | undefined,
    nextMarks: { inUs?: number | undefined; outUs?: number | undefined },
  ): void {
    project = next;
    marks = nextMarks;
    const visible = open && !!next?.clips;
    card.hidden = !visible;
    tool.setAttribute("aria-pressed", String(open));
    tool.disabled = !next?.clips;
    if (!next?.clips) {
      part = undefined;
      rows = [];
      return;
    }
    rows = gainRows(next.gains ?? [], next.clips);
    part = gainPart({
      marks,
      durationUs: next.timeline.durationUs,
      headUs: context.position(),
      rows,
    });
    // The slider follows the change under the playhead; a new part starts
    // at the level it had, or at 0 after leaving a change.
    const key = part?.gainId ?? "new";
    if (key !== targetKey) {
      const existing = rows.find((row) => row.gainId === part?.gainId);
      if (existing) level.value = String(existing.gainDb);
      else if (targetKey !== "") level.value = "0";
      targetKey = key;
    }
    if (menuFor && !rows.some((row) => row.gainId === menuFor))
      menuFor = undefined;
    if (!visible) return;
    showLevel();
    renderState();
    drawList();
  }

  async function removeChange(row: GainRow): Promise<void> {
    if (context.busy()) return;
    menuFor = undefined;
    await context.run(
      (current) =>
        window.desktop.removeManualGain({
          schema_version: "1.0",
          projectId: current.id,
          draftId: current.draft.id,
          baseRevisionId: current.draft.baseRevisionId,
          expectedSequence: current.draft.sequence,
          expectedTimelineSha256: current.draft.timelineSha256,
          gainId: row.gainId,
        }),
      "The volume change could not be removed. Try again.",
      context.position(),
    );
  }

  tool.addEventListener("click", () => {
    open = !open;
    if (project) render(project, marks);
    else card.hidden = !open;
    if (open) level.focus();
  });
  level.addEventListener("input", () => {
    showLevel();
    renderState();
  });
  setButton.addEventListener("click", () => {
    const wanted = part;
    const db = levelDb();
    if (!wanted || db === 0 || context.busy()) return;
    void context.run(
      async (current) => {
        const reply = await window.desktop.applyManualGain({
          schema_version: "1.0",
          projectId: current.id,
          draftId: current.draft.id,
          baseRevisionId: current.draft.baseRevisionId,
          expectedSequence: current.draft.sequence,
          expectedTimelineSha256: current.draft.timelineSha256,
          gainId: wanted.gainId,
          startUs: wanted.startUs,
          endUs: wanted.endUs,
          gainDb: Math.min(gainLimits.maxDb, Math.max(gainLimits.minDb, db)),
        });
        if (reply.ok && !wanted.gainId) context.clearMarks();
        return reply;
      },
      "The volume could not be changed. Try again.",
      wanted.startUs,
    );
  });
  // A menu closes on a click elsewhere or Esc, which returns to its button.
  document.addEventListener("click", (event) => {
    if (menuFor === undefined) return;
    if (
      event.target instanceof Element &&
      event.target.closest(".gain-row-menu, .gain-row-more")
    )
      return;
    menuFor = undefined;
    drawList();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || menuFor === undefined) return;
    const id = menuFor;
    menuFor = undefined;
    drawList();
    const at = rows.findIndex((row) => row.gainId === id);
    list.querySelectorAll<HTMLButtonElement>(".gain-row-more")[at]?.focus();
  });

  return { render };
}
