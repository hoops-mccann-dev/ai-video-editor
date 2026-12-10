import { randomUUID } from "node:crypto";
import {
  creatorProfileLimits,
  type CreatorProfile,
} from "../../../packages/domain/src/creator-profile.ts";
import type { DraftTransactionRecord } from "../../../packages/domain/src/draft-transaction.ts";
import {
  checkLessonText,
  lessonProposalLimit,
  proposeLessonFromUndone,
  type LessonProposal,
} from "../../../packages/domain/src/lesson-proposals.ts";

const unknownError =
  "That suggestion is no longer available. Nothing was changed.";
const fullError =
  "The profile already holds the most lessons it can. Remove one in the profile first.";
const textError = "The lesson must be one line of at most 300 characters.";

/** The part of the profile store the proposals need. */
export interface LessonProfileStore {
  read(): Promise<CreatorProfile>;
  save(value: unknown): Promise<CreatorProfile>;
}

export interface LessonProposalOptions {
  /** Called when a proposal appears; failures never reach the undo. */
  onProposal?: (proposal: LessonProposal) => void;
  now?: () => Date;
  newId?: () => string;
}

function localDate(date: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/**
 * Pending lesson proposals (D1): kept in memory only, at most ten, oldest
 * dropped first. A proposal becomes a stored lesson only when the person
 * keeps it; nothing is written by a proposal appearing.
 */
export class LessonProposals {
  private pending: LessonProposal[] = [];
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly store: LessonProfileStore;
  private readonly options: LessonProposalOptions;
  constructor(store: LessonProfileStore, options: LessonProposalOptions = {}) {
    this.store = store;
    this.options = options;
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? (() => `proposal-${randomUUID()}`);
  }

  /**
   * Called with the transaction an Undo just reversed. At most one proposal
   * per undo; none for a manual or Magic Edit transaction.
   */
  recordUndo(
    undone: Pick<DraftTransactionRecord, "origin" | "operations">,
  ): LessonProposal | null {
    const made = proposeLessonFromUndone(undone);
    if (!made) return null;
    const proposal: LessonProposal = { id: this.newId(), ...made };
    this.pending.push(proposal);
    if (this.pending.length > lessonProposalLimit)
      this.pending.splice(0, this.pending.length - lessonProposalLimit);
    try {
      this.options.onProposal?.({ ...proposal });
    } catch {
      // A listener problem never affects the Undo.
    }
    return { ...proposal };
  }

  list(): LessonProposal[] {
    return this.pending.map((item) => ({ ...item }));
  }

  dismiss(id: string): LessonProposal[] {
    const index = this.pending.findIndex((item) => item.id === id);
    if (index < 0) throw new Error(unknownError);
    this.pending.splice(index, 1);
    return this.list();
  }

  /**
   * Appends the lesson (edited text when given) with today's date and the
   * proposal's source, through the profile store. On any failure the
   * proposal stays pending.
   */
  async keep(id: string, edited?: string): Promise<CreatorProfile> {
    const proposal = this.pending.find((item) => item.id === id);
    if (!proposal) throw new Error(unknownError);
    let text: string;
    try {
      text = checkLessonText(edited ?? proposal.text);
    } catch {
      throw new Error(textError);
    }
    // One retry when a profile save from the page lands in between.
    for (let attempt = 0; ; attempt++) {
      const profile = await this.store.read();
      if (profile.lessons.length >= creatorProfileLimits.lessons)
        throw new Error(fullError);
      const next: CreatorProfile = {
        ...profile,
        lessons: [
          ...profile.lessons,
          {
            id: `lesson-${randomUUID()}`,
            text,
            date: localDate(this.now()),
            source: proposal.source,
          },
        ],
      };
      try {
        const saved = await this.store.save(next);
        this.pending = this.pending.filter((item) => item.id !== id);
        return saved;
      } catch (error) {
        const stale =
          error instanceof Error && error.message.includes("changed since");
        if (!stale || attempt >= 1) throw error;
      }
    }
  }
}
