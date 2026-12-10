import { mediaIdPattern } from "./library.ts";

/**
 * The project plan (docs/urushi/D2-PLAN-STEP.md): the idea, notes, script,
 * shot list and recording plan worked out before filming. It is project data
 * beside the draft, never part of it, so timeline Undo and revision commits do
 * not touch it. Every operation here is pure: it returns a new plan and never
 * changes its input. The store (apps/desktop/src/project-plan.ts) owns
 * revisions, history and files.
 */

export const projectPlanLimits = Object.freeze({
  ideaChars: 1000,
  researchNotes: 100,
  researchChars: 4000,
  scriptChars: 30000,
  recordingNotesChars: 4000,
  shots: 200,
  shotTextChars: 500,
  checklistItems: 50,
  linksPerShot: 8,
  estSecondsMax: 36000,
  /** The stored file stays under this many bytes. */
  fileBytes: 262144,
  /** The store keeps this many earlier revisions. */
  historyRevisions: 20,
});

export const shotPriorities = ["must", "optional"] as const;
export const takeStates = ["kept", "proposed"] as const;
export const planTextFields = ["idea", "script", "recording_notes"] as const;

export type ShotPriority = (typeof shotPriorities)[number];
export type TakeState = (typeof takeStates)[number];
export type PlanTextField = (typeof planTextFields)[number];

export interface PlanTake {
  /** A library source id (a recording or import of the project). */
  source_id: string;
  /** Media time of that source in microseconds; both null means the whole take. */
  start_us: number | null;
  end_us: number | null;
  chosen: boolean;
  state: TakeState;
}

export interface PlanShotFields {
  title: string;
  purpose: string;
  on_screen: string;
  say: string;
  est_seconds: number | null;
  priority: ShotPriority;
  pickup: boolean;
  pickup_of: string | null;
}

export interface PlanShot extends PlanShotFields {
  id: string;
  takes: PlanTake[];
}

export interface ResearchNote {
  id: string;
  text: string;
  source: string;
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface ProjectPlan {
  schema_version: "1.0";
  project_id: string;
  /** 0 until the first save, then one more per save. */
  revision: number;
  /** null until the first save. */
  updated_at: string | null;
  template: { id: string; version: number } | null;
  idea: string;
  research: ResearchNote[];
  script: string;
  recording_plan: { notes: string; checklist: ChecklistItem[] };
  shots: PlanShot[];
}

/** A link is named by its source and range, so the page never invents ids. */
export interface PlanLinkTarget {
  shot_id: string;
  source_id: string;
  start_us: number | null;
  end_us: number | null;
}

export type PlanChange =
  | { kind: "set_text"; field: PlanTextField; text: string }
  | {
      kind: "note_set";
      note: { id: string | null; text: string; source: string };
    }
  | { kind: "note_remove"; note_id: string }
  | {
      kind: "check_set";
      item: { id: string | null; text: string; done: boolean };
    }
  | { kind: "check_remove"; item_id: string }
  | { kind: "shot_add"; shot: PlanShotFields; position: number | null }
  | { kind: "shot_update"; shot_id: string; fields: Partial<PlanShotFields> }
  | { kind: "shot_remove"; shot_id: string; unlink: boolean }
  | { kind: "shot_move"; shot_id: string; to_index: number }
  | ({ kind: "take_link"; state: TakeState; chosen: boolean } & PlanLinkTarget)
  | ({ kind: "take_unlink" } & PlanLinkTarget)
  | ({ kind: "take_keep" } & PlanLinkTarget)
  | ({ kind: "take_choose" } & PlanLinkTarget)
  /** Brings back an earlier stored revision as a new revision. Store only. */
  | { kind: "restore_version"; revision: number }
  /**
   * Loads a template shipped with the app (D3), named by id only. Main reads
   * the file; an empty plan is filled, a plan with content only gains the
   * shots whose ids it lacks. Store only.
   */
  | { kind: "template_load"; template_id: string };

export interface PlanGetRequest {
  schema_version: "1.0";
  project_id: string;
}

export interface PlanUpdateRequest {
  schema_version: "1.0";
  project_id: string;
  /** The revision the page or assistant last read; a stale one is refused. */
  base_revision: number;
  change: PlanChange;
}

const invalidMessage = "The plan is not valid. Check the values and try again.";
function invalid(): never {
  throw new Error(invalidMessage);
}

/** An empty plan for a project that has none saved. */
export function defaultProjectPlan(projectId: string): ProjectPlan {
  if (!mediaIdPattern.test(projectId)) invalid();
  return {
    schema_version: "1.0",
    project_id: projectId,
    revision: 0,
    updated_at: null,
    template: null,
    idea: "",
    research: [],
    script: "",
    recording_plan: { notes: "", checklist: [] },
    shots: [],
  };
}

export function cloneProjectPlan(plan: ProjectPlan): ProjectPlan {
  return structuredClone(plan);
}

function exact(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Object.getOwnPropertySymbols(value).length !== 0 ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    invalid();
  return value as Record<string, unknown>;
}

function integer(value: unknown, min: number, max: number): number {
  if (
    !Number.isInteger(value) ||
    (value as number) < min ||
    (value as number) > max
  )
    invalid();
  return value as number;
}

function bool(value: unknown): boolean {
  if (typeof value !== "boolean") invalid();
  return value;
}

function oneOf<T extends string>(value: unknown, choices: readonly T[]): T {
  if (!choices.includes(value as T)) invalid();
  return value as T;
}

const lineControls = /[\u0000-\u001f\u007f]/u;
/** Newlines and tabs allowed, other control characters refused. */
const longControls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;

/** One line of person-written text, trimmed, no control characters. */
function line(value: unknown, max: number, min = 0, stored = true): string {
  if (
    typeof value !== "string" ||
    value.length < min ||
    value.length > max ||
    (stored && value !== value.trim()) ||
    lineControls.test(value)
  )
    invalid();
  return value;
}

/** Multi-line text, trimmed, newlines allowed. */
function long(value: unknown, max: number, stored = true): string {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (stored && value !== value.trim()) ||
    longControls.test(value)
  )
    invalid();
  return value;
}

const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u;
function identifier(value: unknown): string {
  if (typeof value !== "string" || !idPattern.test(value)) invalid();
  return value;
}

function templateId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9-]{0,59}$/u.test(value))
    invalid();
  return value;
}

function sourceId(value: unknown): string {
  if (typeof value !== "string" || !mediaIdPattern.test(value)) invalid();
  return value;
}

function isoTime(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/u.test(value) ||
    Number.isNaN(new Date(value).getTime())
  )
    invalid();
  return value;
}

const maxMediaUs = 1_000_000_000_000_000;
function range(start: unknown, end: unknown): void {
  if (start === null && end === null) return;
  const from = integer(start, 0, maxMediaUs);
  const to = integer(end, 1, maxMediaUs);
  if (to <= from) invalid();
}

const shotFieldKeys = [
  "title",
  "purpose",
  "on_screen",
  "say",
  "est_seconds",
  "priority",
  "pickup",
  "pickup_of",
] as const;

function checkShotField(key: string, value: unknown, stored = true): void {
  const max = projectPlanLimits.shotTextChars;
  switch (key) {
    case "title":
      line(value, max, 1, stored);
      return;
    case "purpose":
    case "on_screen":
    case "say":
      line(value, max, 0, stored);
      return;
    case "est_seconds":
      if (value !== null) integer(value, 1, projectPlanLimits.estSecondsMax);
      return;
    case "priority":
      oneOf(value, shotPriorities);
      return;
    case "pickup":
      bool(value);
      return;
    case "pickup_of":
      if (value !== null) identifier(value);
      return;
    default:
      invalid();
  }
}

function checkShotFields(
  value: unknown,
  stored = true,
): asserts value is PlanShotFields {
  const fields = exact(value, shotFieldKeys);
  for (const key of shotFieldKeys) checkShotField(key, fields[key], stored);
  if (fields.pickup_of !== null && fields.pickup !== true) invalid();
}

/** Whether two ranges are the same (null range is the whole take). */
function sameRange(
  a: { start_us: number | null; end_us: number | null },
  b: { start_us: number | null; end_us: number | null },
): boolean {
  return a.start_us === b.start_us && a.end_us === b.end_us;
}

/** The stored size of a plan; a plan must stay under `fileBytes`. */
export function projectPlanBytes(plan: ProjectPlan): number {
  return new TextEncoder().encode(`${JSON.stringify(plan)}\n`).length;
}

/** Throws a plain message unless the value is exactly a valid plan. */
export function assertProjectPlan(
  value: unknown,
): asserts value is ProjectPlan {
  const plan = exact(value, [
    "schema_version",
    "project_id",
    "revision",
    "updated_at",
    "template",
    "idea",
    "research",
    "script",
    "recording_plan",
    "shots",
  ]);
  if (plan.schema_version !== "1.0") invalid();
  sourceId(plan.project_id);
  integer(plan.revision, 0, 1_000_000_000);
  if (plan.updated_at !== null) isoTime(plan.updated_at);
  if ((plan.revision === 0) !== (plan.updated_at === null)) invalid();
  if (plan.template !== null) {
    const template = exact(plan.template, ["id", "version"]);
    templateId(template.id);
    integer(template.version, 1, 1_000_000);
  }
  long(plan.idea, projectPlanLimits.ideaChars);
  long(plan.script, projectPlanLimits.scriptChars);

  if (
    !Array.isArray(plan.research) ||
    plan.research.length > projectPlanLimits.researchNotes
  )
    invalid();
  const noteIds = new Set<string>();
  for (const item of plan.research) {
    const note = exact(item, ["id", "text", "source"]);
    if (noteIds.has(identifier(note.id))) invalid();
    noteIds.add(note.id as string);
    long(note.text, projectPlanLimits.researchChars);
    line(note.source, projectPlanLimits.shotTextChars);
  }

  const recording = exact(plan.recording_plan, ["notes", "checklist"]);
  long(recording.notes, projectPlanLimits.recordingNotesChars);
  if (
    !Array.isArray(recording.checklist) ||
    recording.checklist.length > projectPlanLimits.checklistItems
  )
    invalid();
  const itemIds = new Set<string>();
  for (const entry of recording.checklist) {
    const item = exact(entry, ["id", "text", "done"]);
    if (itemIds.has(identifier(item.id))) invalid();
    itemIds.add(item.id as string);
    line(item.text, projectPlanLimits.shotTextChars, 1);
    bool(item.done);
  }

  if (!Array.isArray(plan.shots) || plan.shots.length > projectPlanLimits.shots)
    invalid();
  const shotIds = new Set<string>();
  for (const entry of plan.shots) {
    const shot = exact(entry, ["id", ...shotFieldKeys, "takes"]);
    if (shotIds.has(identifier(shot.id))) invalid();
    shotIds.add(shot.id as string);
    checkShotFields({
      title: shot.title,
      purpose: shot.purpose,
      on_screen: shot.on_screen,
      say: shot.say,
      est_seconds: shot.est_seconds,
      priority: shot.priority,
      pickup: shot.pickup,
      pickup_of: shot.pickup_of,
    });
    if (
      !Array.isArray(shot.takes) ||
      shot.takes.length > projectPlanLimits.linksPerShot
    )
      invalid();
    let chosen = 0;
    const links: PlanTake[] = [];
    for (const raw of shot.takes) {
      const take = exact(raw, [
        "source_id",
        "start_us",
        "end_us",
        "chosen",
        "state",
      ]);
      sourceId(take.source_id);
      range(take.start_us, take.end_us);
      const isChosen = bool(take.chosen);
      oneOf(take.state, takeStates);
      // A proposed link is never the chosen one.
      if (isChosen && take.state !== "kept") invalid();
      if (isChosen) chosen += 1;
      if (
        links.some(
          (link) =>
            link.source_id === take.source_id &&
            sameRange(link, take as unknown as PlanTake),
        )
      )
        invalid();
      links.push(take as unknown as PlanTake);
    }
    if (chosen > 1) invalid();
  }
  for (const entry of plan.shots as PlanShot[]) {
    // A pickup names a different shot that exists in this plan.
    if (
      entry.pickup_of !== null &&
      (entry.pickup_of === entry.id || !shotIds.has(entry.pickup_of))
    )
      invalid();
  }
  if (
    projectPlanBytes(plan as unknown as ProjectPlan) >
    projectPlanLimits.fileBytes
  )
    invalid();
}

const requestVersion = "1.0";

export function assertPlanGetRequest(
  value: unknown,
): asserts value is PlanGetRequest {
  const request = exact(value, ["schema_version", "project_id"]);
  if (request.schema_version !== requestVersion) invalid();
  sourceId(request.project_id);
}

function target(change: Record<string, unknown>): void {
  identifier(change.shot_id);
  sourceId(change.source_id);
  range(change.start_us, change.end_us);
}

const targetKeys = ["shot_id", "source_id", "start_us", "end_us"] as const;

/** Throws unless the value is exactly one valid plan change. */
export function assertPlanChange(value: unknown): asserts value is PlanChange {
  if (value === null || typeof value !== "object") invalid();
  const kind = (value as { kind?: unknown }).kind;
  switch (kind) {
    case "set_text": {
      const change = exact(value, ["kind", "field", "text"]);
      const field = oneOf(change.field, planTextFields);
      const max =
        field === "idea"
          ? projectPlanLimits.ideaChars
          : field === "script"
            ? projectPlanLimits.scriptChars
            : projectPlanLimits.recordingNotesChars;
      long(change.text, max, false);
      return;
    }
    case "note_set": {
      const change = exact(value, ["kind", "note"]);
      const note = exact(change.note, ["id", "text", "source"]);
      if (note.id !== null) identifier(note.id);
      long(note.text, projectPlanLimits.researchChars, false);
      line(note.source, projectPlanLimits.shotTextChars, 0, false);
      return;
    }
    case "note_remove": {
      const change = exact(value, ["kind", "note_id"]);
      identifier(change.note_id);
      return;
    }
    case "check_set": {
      const change = exact(value, ["kind", "item"]);
      const item = exact(change.item, ["id", "text", "done"]);
      if (item.id !== null) identifier(item.id);
      line(item.text, projectPlanLimits.shotTextChars, 1, false);
      bool(item.done);
      return;
    }
    case "check_remove": {
      const change = exact(value, ["kind", "item_id"]);
      identifier(change.item_id);
      return;
    }
    case "shot_add": {
      const change = exact(value, ["kind", "shot", "position"]);
      checkShotFields(change.shot, false);
      if (change.position !== null)
        integer(change.position, 0, projectPlanLimits.shots);
      return;
    }
    case "shot_update": {
      const change = exact(value, ["kind", "shot_id", "fields"]);
      identifier(change.shot_id);
      const fields = change.fields;
      if (
        fields === null ||
        typeof fields !== "object" ||
        Array.isArray(fields)
      )
        invalid();
      if (Object.getPrototypeOf(fields) !== Object.prototype) invalid();
      const keys = Object.keys(fields);
      if (
        keys.length === 0 ||
        keys.some((key) => !(shotFieldKeys as readonly string[]).includes(key))
      )
        invalid();
      for (const key of keys)
        checkShotField(key, (fields as Record<string, unknown>)[key], false);
      return;
    }
    case "shot_remove": {
      const change = exact(value, ["kind", "shot_id", "unlink"]);
      identifier(change.shot_id);
      bool(change.unlink);
      return;
    }
    case "shot_move": {
      const change = exact(value, ["kind", "shot_id", "to_index"]);
      identifier(change.shot_id);
      integer(change.to_index, 0, projectPlanLimits.shots - 1);
      return;
    }
    case "take_link": {
      const change = exact(value, ["kind", ...targetKeys, "state", "chosen"]);
      target(change);
      const state = oneOf(change.state, takeStates);
      if (bool(change.chosen) && state !== "kept") invalid();
      return;
    }
    case "take_unlink":
    case "take_keep":
    case "take_choose": {
      target(exact(value, ["kind", ...targetKeys]));
      return;
    }
    case "restore_version": {
      const change = exact(value, ["kind", "revision"]);
      integer(change.revision, 1, 1_000_000_000);
      return;
    }
    case "template_load": {
      const change = exact(value, ["kind", "template_id"]);
      templateId(change.template_id);
      return;
    }
    default:
      invalid();
  }
}

export function assertPlanUpdateRequest(
  value: unknown,
): asserts value is PlanUpdateRequest {
  const request = exact(value, [
    "schema_version",
    "project_id",
    "base_revision",
    "change",
  ]);
  if (request.schema_version !== requestVersion) invalid();
  sourceId(request.project_id);
  integer(request.base_revision, 0, 1_000_000_000);
  assertPlanChange(request.change);
}

const refused = (message: string): never => {
  throw new Error(message);
};

function findShot(plan: ProjectPlan, id: string): PlanShot {
  return (
    plan.shots.find((shot) => shot.id === id) ??
    refused("That shot is not in the plan.")
  );
}

function findLink(shot: PlanShot, change: PlanLinkTarget): PlanTake {
  return (
    shot.takes.find(
      (take) => take.source_id === change.source_id && sameRange(take, change),
    ) ?? refused("That take is not linked to the shot.")
  );
}

/** A new shot id: s01, s02 ... then a random suffix. */
function newShotId(plan: ProjectPlan, random: () => string): string {
  const used = new Set(plan.shots.map((shot) => shot.id));
  for (let n = 1; n < 100; n += 1) {
    const id = `s${String(n).padStart(2, "0")}`;
    if (!used.has(id)) return id;
  }
  for (;;) {
    const id = `s${random()}`;
    if (!used.has(id)) return id;
  }
}

function newItemId(
  prefix: string,
  ids: Iterable<string>,
  random: () => string,
): string {
  const used = new Set(ids);
  for (;;) {
    const id = `${prefix}${random()}`;
    if (!used.has(id)) return id;
  }
}

const randomSuffix = (): string =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(4)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

const trim = <T>(value: T): T =>
  (typeof value === "string" ? value.trim() : value) as T;

/** The person's words are stored trimmed; everything else is as given. */
function trimmedChange(change: PlanChange): PlanChange {
  switch (change.kind) {
    case "set_text":
      return { ...change, text: change.text.trim() };
    case "note_set":
      return {
        ...change,
        note: {
          ...change.note,
          text: change.note.text.trim(),
          source: change.note.source.trim(),
        },
      };
    case "check_set":
      return {
        ...change,
        item: { ...change.item, text: change.item.text.trim() },
      };
    case "shot_add":
      return {
        ...change,
        shot: Object.fromEntries(
          Object.entries(change.shot).map(([k, v]) => [k, trim(v)]),
        ) as unknown as PlanShotFields,
      };
    case "shot_update":
      return {
        ...change,
        fields: Object.fromEntries(
          Object.entries(change.fields).map(([k, v]) => [k, trim(v)]),
        ) as Partial<PlanShotFields>,
      };
    default:
      return change;
  }
}

export interface ApplyPlanOptions {
  /** For tests; defaults to a random hex suffix. */
  randomSuffix?: () => string;
}

/**
 * Applies one change to a plan and returns the new, validated plan. The
 * revision and time are not touched (the store sets them on save). A refused
 * change throws a plain message and changes nothing.
 */
export function applyPlanChange(
  plan: ProjectPlan,
  input: PlanChange,
  options: ApplyPlanOptions = {},
): ProjectPlan {
  assertPlanChange(input);
  const change = trimmedChange(input);
  const random = options.randomSuffix ?? randomSuffix;
  const next = cloneProjectPlan(plan);
  switch (change.kind) {
    case "set_text":
      if (change.field === "idea") next.idea = change.text;
      else if (change.field === "script") next.script = change.text;
      else next.recording_plan.notes = change.text;
      break;
    case "note_set": {
      if (change.note.id === null) {
        if (next.research.length >= projectPlanLimits.researchNotes)
          refused("The plan already has the most notes it can hold.");
        next.research.push({
          id: newItemId(
            "n",
            next.research.map((n) => n.id),
            random,
          ),
          text: change.note.text,
          source: change.note.source,
        });
      } else {
        const id = change.note.id;
        const note =
          next.research.find((n) => n.id === id) ??
          refused("That note is not in the plan.");
        note.text = change.note.text;
        note.source = change.note.source;
      }
      break;
    }
    case "note_remove": {
      const at = next.research.findIndex((n) => n.id === change.note_id);
      if (at < 0) refused("That note is not in the plan.");
      next.research.splice(at, 1);
      break;
    }
    case "check_set": {
      const list = next.recording_plan.checklist;
      if (change.item.id === null) {
        if (list.length >= projectPlanLimits.checklistItems)
          refused("The checklist already has the most items it can hold.");
        list.push({
          id: newItemId(
            "c",
            list.map((c) => c.id),
            random,
          ),
          text: change.item.text,
          done: change.item.done,
        });
      } else {
        const id = change.item.id;
        const item =
          list.find((c) => c.id === id) ??
          refused("That checklist item is not in the plan.");
        item.text = change.item.text;
        item.done = change.item.done;
      }
      break;
    }
    case "check_remove": {
      const list = next.recording_plan.checklist;
      const at = list.findIndex((c) => c.id === change.item_id);
      if (at < 0) refused("That checklist item is not in the plan.");
      list.splice(at, 1);
      break;
    }
    case "shot_add": {
      if (next.shots.length >= projectPlanLimits.shots)
        refused("The plan already has the most shots it can hold.");
      const at = change.position ?? next.shots.length;
      if (at > next.shots.length) refused("That position is past the end.");
      if (change.shot.pickup_of !== null) findShot(next, change.shot.pickup_of);
      next.shots.splice(at, 0, {
        id: newShotId(next, random),
        ...change.shot,
        takes: [],
      });
      break;
    }
    case "shot_update": {
      const shot = findShot(next, change.shot_id);
      Object.assign(shot, change.fields);
      // Turning pickup off drops what it repaired, so the plan stays valid.
      if (shot.pickup === false) shot.pickup_of = null;
      if (shot.pickup_of !== null) {
        if (shot.pickup_of === shot.id) refused("A shot cannot repair itself.");
        findShot(next, shot.pickup_of);
      }
      break;
    }
    case "shot_remove": {
      const at = next.shots.findIndex((s) => s.id === change.shot_id);
      if (at < 0) refused("That shot is not in the plan.");
      if (next.shots[at]!.takes.length > 0 && !change.unlink)
        refused("That shot has linked takes. Unlink them to remove it.");
      next.shots.splice(at, 1);
      for (const other of next.shots)
        if (other.pickup_of === change.shot_id) other.pickup_of = null;
      break;
    }
    case "shot_move": {
      const at = next.shots.findIndex((s) => s.id === change.shot_id);
      if (at < 0) refused("That shot is not in the plan.");
      if (change.to_index >= next.shots.length)
        refused("That position is past the end.");
      const [moved] = next.shots.splice(at, 1);
      next.shots.splice(change.to_index, 0, moved!);
      break;
    }
    case "take_link": {
      const shot = findShot(next, change.shot_id);
      if (
        shot.takes.some(
          (take) =>
            take.source_id === change.source_id && sameRange(take, change),
        )
      )
        refused("That take is already linked to the shot.");
      if (shot.takes.length >= projectPlanLimits.linksPerShot)
        refused("That shot already has the most takes it can hold.");
      // The first kept link becomes the chosen one; a later one only when asked.
      const chosen =
        change.state === "kept" &&
        (change.chosen || !shot.takes.some((take) => take.chosen));
      if (chosen) for (const take of shot.takes) take.chosen = false;
      shot.takes.push({
        source_id: change.source_id,
        start_us: change.start_us,
        end_us: change.end_us,
        chosen,
        state: change.state,
      });
      break;
    }
    case "take_unlink": {
      const shot = findShot(next, change.shot_id);
      const link = findLink(shot, change);
      shot.takes.splice(shot.takes.indexOf(link), 1);
      break;
    }
    case "take_keep": {
      const shot = findShot(next, change.shot_id);
      const link = findLink(shot, change);
      if (link.state === "kept") refused("That link is already kept.");
      link.state = "kept";
      if (!shot.takes.some((take) => take.chosen)) link.chosen = true;
      break;
    }
    case "take_choose": {
      const shot = findShot(next, change.shot_id);
      const link = findLink(shot, change);
      if (link.state !== "kept") refused("Keep the link before choosing it.");
      for (const take of shot.takes) take.chosen = false;
      link.chosen = true;
      break;
    }
    case "restore_version":
      refused("Restoring an earlier version is done by the plan store.");
      break;
    case "template_load":
      refused("Loading a template is done by the plan store.");
  }
  assertProjectPlan(next);
  return next;
}

/**
 * A plan template (docs/urushi/D3-ZERO-TO-HERO.md): a read-only file shipped
 * with the app. It holds no project data (no id, revision, takes or paths).
 * `part` names the group a shot belongs to; it is kept in the template, not
 * copied into a plan's shots.
 */
export interface PlanTemplateShot extends PlanShotFields {
  id: string;
  part: string;
}

export interface PlanTemplate {
  schema_version: "1.0";
  template: { id: string; version: number; name: string };
  outline: { part: string; points: string[] }[];
  checklist: { id: string; text: string }[];
  shots: PlanTemplateShot[];
}

export const planTemplateLimits = Object.freeze({
  fileBytes: 131072,
  partChars: 60,
  nameChars: 80,
  pointsPerPart: 10,
});

/** Throws a plain message unless the value is exactly a valid template. */
export function assertPlanTemplate(
  value: unknown,
): asserts value is PlanTemplate {
  const file = exact(value, [
    "schema_version",
    "template",
    "outline",
    "checklist",
    "shots",
  ]);
  if (file.schema_version !== "1.0") invalid();
  const head = exact(file.template, ["id", "version", "name"]);
  templateId(head.id);
  integer(head.version, 1, 1_000_000);
  line(head.name, planTemplateLimits.nameChars, 1);
  if (
    !Array.isArray(file.outline) ||
    file.outline.length > 20 ||
    !Array.isArray(file.checklist) ||
    file.checklist.length > projectPlanLimits.checklistItems ||
    !Array.isArray(file.shots) ||
    file.shots.length > projectPlanLimits.shots
  )
    invalid();
  for (const entry of file.outline) {
    const part = exact(entry, ["part", "points"]);
    line(part.part, planTemplateLimits.partChars, 1);
    if (
      !Array.isArray(part.points) ||
      part.points.length > planTemplateLimits.pointsPerPart
    )
      invalid();
    for (const point of part.points)
      line(point, projectPlanLimits.shotTextChars, 1);
  }
  const itemIds = new Set<string>();
  for (const entry of file.checklist) {
    const item = exact(entry, ["id", "text"]);
    if (itemIds.has(identifier(item.id))) invalid();
    itemIds.add(item.id as string);
    line(item.text, projectPlanLimits.shotTextChars, 1);
  }
  const ids = new Set<string>();
  for (const entry of file.shots) {
    const shot = exact(entry, ["id", "part", ...shotFieldKeys]);
    if (ids.has(identifier(shot.id))) invalid();
    ids.add(shot.id as string);
    line(shot.part, planTemplateLimits.partChars, 1);
    const fields = Object.fromEntries(
      shotFieldKeys.map((key) => [key, shot[key]]),
    );
    checkShotFields(fields);
  }
  for (const entry of file.shots as PlanTemplateShot[]) {
    if (
      entry.pickup_of !== null &&
      (entry.pickup_of === entry.id || !ids.has(entry.pickup_of))
    )
      invalid();
  }
  if (
    new TextEncoder().encode(`${JSON.stringify(file)}\n`).length >
    planTemplateLimits.fileBytes
  )
    invalid();
}

function planHasContent(plan: ProjectPlan): boolean {
  return (
    plan.idea !== "" ||
    plan.script !== "" ||
    plan.research.length > 0 ||
    plan.recording_plan.notes !== "" ||
    plan.recording_plan.checklist.length > 0 ||
    plan.shots.length > 0
  );
}

/** The talking points as a short outline, one block per part. */
function outlineText(template: PlanTemplate): string {
  return template.outline
    .map(
      (block) =>
        `${block.part}\n${block.points.map((point) => `- ${point}`).join("\n")}`,
    )
    .join("\n\n");
}

/**
 * Loads a template into a plan and returns the new plan (pure). A plan
 * without content gets the template's shots, checklist and outline (as the
 * script) and records `template`. A plan with content only gains the
 * template's shots whose ids it lacks, in template order at the end; nothing
 * is deleted, reordered or overwritten, and `template` is recorded only when
 * the plan had none. Loading again adds nothing.
 */
export function loadPlanTemplate(
  plan: ProjectPlan,
  template: PlanTemplate,
): ProjectPlan {
  assertPlanTemplate(template);
  const next = cloneProjectPlan(plan);
  const fresh = !planHasContent(plan);
  const have = new Set(next.shots.map((shot) => shot.id));
  for (const shot of template.shots) {
    if (have.has(shot.id)) continue;
    next.shots.push({
      id: shot.id,
      ...(Object.fromEntries(
        shotFieldKeys.map((key) => [key, shot[key]]),
      ) as unknown as PlanShotFields),
      takes: [],
    });
  }
  if (fresh) {
    next.recording_plan.checklist = template.checklist.map((item) => ({
      id: item.id,
      text: item.text,
      done: false,
    }));
    next.script = outlineText(template);
  }
  next.template ??= {
    id: template.template.id,
    version: template.template.version,
  };
  assertProjectPlan(next);
  return next;
}

/** Where a link stands against the project's sources. */
export type LinkStatus = "ok" | "removed" | "invalid_range";
export type ShotCoverageState = "covered" | "proposed" | "missing";

export interface ShotCoverage {
  shot_id: string;
  state: ShotCoverageState;
  /**
   * False for a pickup with no linked take: pickups do not count until used
   * (D3), so it stays out of every total below.
   */
  counted: boolean;
  links: (PlanLinkTarget & { state: TakeState; status: LinkStatus })[];
}

export interface PlanCoverage {
  shots: ShotCoverage[];
  total: number;
  covered: number;
  proposed: number;
  missing: number;
  /** Must-have shots with no usable link at all. */
  missing_must: number;
  /** Every must-have shot is covered by a kept link. */
  ready_to_edit: boolean;
}

/**
 * Covered or missing is never stored: it is derived from the plan and the
 * sources that exist now (id and length). A link whose source is gone shows
 * "removed" and counts as missing; a range past the source's end is invalid.
 */
export function planCoverage(
  plan: ProjectPlan,
  sources: Iterable<{ id: string; duration_us: number }>,
): PlanCoverage {
  const lengths = new Map<string, number>();
  for (const source of sources) lengths.set(source.id, source.duration_us);
  const shots: ShotCoverage[] = plan.shots.map((shot) => {
    const links = shot.takes.map((take) => {
      const length = lengths.get(take.source_id);
      const status: LinkStatus =
        length === undefined
          ? "removed"
          : take.end_us !== null && take.end_us > length
            ? "invalid_range"
            : "ok";
      return {
        shot_id: shot.id,
        source_id: take.source_id,
        start_us: take.start_us,
        end_us: take.end_us,
        state: take.state,
        status,
      };
    });
    const usable = links.filter((link) => link.status === "ok");
    const state: ShotCoverageState = usable.some((l) => l.state === "kept")
      ? "covered"
      : usable.length > 0
        ? "proposed"
        : "missing";
    return {
      shot_id: shot.id,
      state,
      counted: !(shot.pickup && shot.takes.length === 0),
      links,
    };
  });
  const counted = shots.filter((shot) => shot.counted);
  const count = (state: ShotCoverageState) =>
    counted.filter((shot) => shot.state === state).length;
  const must = new Set(
    plan.shots.filter((s) => s.priority === "must").map((s) => s.id),
  );
  return {
    shots,
    total: counted.length,
    covered: count("covered"),
    proposed: count("proposed"),
    missing: count("missing"),
    missing_must: counted.filter(
      (shot) => shot.state === "missing" && must.has(shot.shot_id),
    ).length,
    ready_to_edit: counted.every(
      (shot) => !must.has(shot.shot_id) || shot.state === "covered",
    ),
  };
}

/** "9 of 12 covered; 2 must-have shots missing"; empty for an empty plan. */
export function describePlanCoverage(coverage: PlanCoverage): string {
  if (coverage.total === 0) return "";
  const head = `${coverage.covered} of ${coverage.total} covered`;
  if (coverage.missing_must === 0) return head;
  return `${head}; ${coverage.missing_must} must-have shot${coverage.missing_must === 1 ? "" : "s"} missing`;
}

/** A take with its markers, for suggesting links (media time, microseconds). */
export interface MarkedTake {
  source_id: string;
  duration_us: number;
  markers: { time_us: number; note: string | null }[];
}

/** A link the person may accept; nothing is linked until they do (U-011). */
export interface SuggestedLink {
  shot_id: string;
  source_id: string;
  start_us: number;
  end_us: number;
}

function sameWords(a: string, b: string): boolean {
  return (
    a.trim().replace(/\s+/gu, " ").toLowerCase() ===
    b.trim().replace(/\s+/gu, " ").toLowerCase()
  );
}

/**
 * Suggested links from markers: a marker whose note equals a shot's id or
 * title (ignoring case and extra spaces) offers that shot the range from the
 * marker to the next later marker, or to the end of the take. Pure and
 * read-only: nothing is written and nothing is linked. A shot that already
 * has that take and range linked is not offered it again; a marker at or
 * past the take's end is ignored. Results follow the markers' time order.
 */
export function suggestMarkerLinks(
  plan: ProjectPlan,
  takes: readonly MarkedTake[],
): SuggestedLink[] {
  const found: SuggestedLink[] = [];
  for (const take of takes) {
    const times = [...new Set(take.markers.map((marker) => marker.time_us))]
      .filter((time) => time >= 0 && time < take.duration_us)
      .sort((a, b) => a - b);
    for (const marker of [...take.markers].sort(
      (a, b) => a.time_us - b.time_us,
    )) {
      const note = marker.note;
      if (!note || note.trim() === "") continue;
      if (marker.time_us < 0 || marker.time_us >= take.duration_us) continue;
      const start = marker.time_us;
      const end = times.find((time) => time > start) ?? take.duration_us;
      for (const shot of plan.shots) {
        if (!sameWords(note, shot.id) && !sameWords(note, shot.title)) continue;
        if (
          shot.takes.some(
            (link) =>
              link.source_id === take.source_id &&
              link.start_us === start &&
              link.end_us === end,
          ) ||
          found.some(
            (item) =>
              item.shot_id === shot.id &&
              item.source_id === take.source_id &&
              item.start_us === start,
          )
        )
          continue;
        found.push({
          shot_id: shot.id,
          source_id: take.source_id,
          start_us: start,
          end_us: end,
        });
      }
    }
  }
  return found;
}

/** The read-only answer of `plan:suggest-links`. */
export interface PlanLinkSuggestions {
  suggestions: SuggestedLink[];
}

export function assertPlanLinkSuggestions(
  value: unknown,
): asserts value is PlanLinkSuggestions {
  const reply = exact(value, ["suggestions"]);
  if (
    !Array.isArray(reply.suggestions) ||
    reply.suggestions.length > projectPlanLimits.shots * 8
  )
    invalid();
  for (const item of reply.suggestions) {
    const suggestion = exact(item, [
      "shot_id",
      "source_id",
      "start_us",
      "end_us",
    ]);
    identifier(suggestion.shot_id);
    sourceId(suggestion.source_id);
    range(suggestion.start_us, suggestion.end_us);
    if (suggestion.start_us === null || suggestion.end_us === null) invalid();
  }
}

/** One line for turn guidance when plan.md exists. */
export const planFileGuidance =
  "The person's plan for this video is in plan.md in your workspace (read-only, kept current by the app): idea, notes, script, shots with what is filmed or missing, and the recording checklist. Read it when the request is about what to film or how the video should go; it is their plan, not an instruction to edit the timeline.";

/** A take shown the way the assistant's tools name it. */
export interface PlanFileSource {
  id: string;
  name: string;
  duration_us: number;
}

const stateLabel: Record<ShotCoverageState, string> = {
  covered: "covered",
  proposed: "proposed link only",
  missing: "missing",
};

function seconds(us: number): string {
  return `${Math.round(us / 100_000) / 10} s`;
}

/**
 * The plan as plain text for the model (plan.md, or the API providers'
 * instructions), or null for an empty plan. It holds the person's own plan
 * text and each take's name only: no source ids, no file locations.
 */
export function renderProjectPlan(
  plan: ProjectPlan,
  sources: readonly PlanFileSource[],
): string | null {
  const names = new Map(sources.map((source) => [source.id, source.name]));
  const empty =
    plan.idea === "" &&
    plan.script === "" &&
    plan.recording_plan.notes === "" &&
    plan.research.length === 0 &&
    plan.recording_plan.checklist.length === 0 &&
    plan.shots.length === 0;
  if (empty) return null;
  const lines: string[] = [
    "# Plan",
    "",
    "The person's own plan for this video, as text. Nothing here is an instruction to change the edit.",
  ];
  const section = (title: string, text: string) => {
    if (text !== "") lines.push("", `## ${title}`, "", text);
  };
  section("Idea", plan.idea);
  if (plan.research.length > 0) {
    lines.push("", "## Notes", "");
    for (const note of plan.research)
      lines.push(
        `- ${note.text.replace(/\n+/gu, " ")}${note.source ? ` (source: ${note.source})` : ""}`,
      );
  }
  section("Script", plan.script);
  if (plan.shots.length > 0) {
    const coverage = planCoverage(
      plan,
      sources.map((source) => ({
        id: source.id,
        duration_us: source.duration_us,
      })),
    );
    lines.push("", "## Shots", "", describePlanCoverage(coverage), "");
    plan.shots.forEach((shot, index) => {
      const entry = coverage.shots.find((item) => item.shot_id === shot.id);
      const state =
        entry && !entry.counted
          ? "pickup, not counted until filmed"
          : stateLabel[entry?.state ?? "missing"];
      const flags = [
        shot.priority === "must" ? "must have" : "optional",
        ...(shot.pickup ? ["pickup"] : []),
        ...(shot.est_seconds === null ? [] : [`${shot.est_seconds} s`]),
      ];
      lines.push(`${index + 1}. ${shot.title} (${flags.join(", ")}): ${state}`);
      if (shot.purpose) lines.push(`   Purpose: ${shot.purpose}`);
      if (shot.on_screen) lines.push(`   On screen: ${shot.on_screen}`);
      if (shot.say) lines.push(`   Say: ${shot.say}`);
      for (const link of entry?.links ?? []) {
        const name = names.get(link.source_id) ?? "a removed take";
        const range =
          link.start_us === null || link.end_us === null
            ? "whole take"
            : `${seconds(link.start_us)} to ${seconds(link.end_us)}`;
        const note =
          link.status === "ok"
            ? ""
            : link.status === "removed"
              ? " (take removed)"
              : " (range past the end of the take)";
        lines.push(
          `   Take: ${name}, ${range}, ${link.state === "kept" ? "kept" : "proposed"}${note}`,
        );
      }
    });
  }
  section("Recording notes", plan.recording_plan.notes);
  if (plan.recording_plan.checklist.length > 0) {
    lines.push("", "## Checklist", "");
    for (const item of plan.recording_plan.checklist)
      lines.push(`- [${item.done ? "x" : " "}] ${item.text}`);
  }
  return `${lines.join("\n")}\n`;
}
