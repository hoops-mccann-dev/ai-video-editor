import assert from "node:assert/strict";
import test from "node:test";
import { setupTimelineStrip } from "../../apps/desktop/renderer/timeline-strip.ts";
import type { ProjectView } from "../../packages/domain/src/project-view.ts";

/** The smallest DOM the strip touches: enough to check which part is marked. */
class FakeElement {
  children: FakeElement[] = [];
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  className = "";
  hidden = false;
  textContent = "";
  readonly classes = new Set<string>();
  readonly classList = {
    add: (...names: string[]) =>
      names.forEach((name) => this.classes.add(name)),
    remove: (...names: string[]) =>
      names.forEach((name) => this.classes.delete(name)),
    toggle: (name: string, force?: boolean) => {
      const on = force ?? !this.classes.has(name);
      if (on) this.classes.add(name);
      else this.classes.delete(name);
      return on;
    },
    contains: (name: string) =>
      this.classes.has(name) || this.className.split(" ").includes(name),
  };
  querySelector(...selector: string[]): FakeElement {
    void selector;
    return new FakeElement();
  }
  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes: FakeElement[]): void {
    this.children = nodes;
  }
  addEventListener(): void {}
  setAttribute(): void {}
  getBoundingClientRect() {
    return { left: 0, width: 800, height: 40 };
  }
}

class FakeHost extends FakeElement {
  readonly parts = new Map<string, FakeElement>();
  override querySelector(selector: string): FakeElement {
    let part = this.parts.get(selector);
    if (!part) {
      part = new FakeElement();
      this.parts.set(selector, part);
    }
    return part;
  }
}

function project(splitAtUs: number | null): ProjectView {
  const duration = 10_000_000;
  const bounds =
    splitAtUs === null
      ? [[0, duration]]
      : [
          [0, splitAtUs],
          [splitAtUs, duration],
        ];
  return {
    id: "project-0001",
    revisionId: "revision-1",
    source: { id: "source-1", name: "take", durationUs: duration },
    timeline: { durationUs: duration },
    draft: {
      id: "draft-1",
      sequence: splitAtUs === null ? 0 : 1,
      timelineSha256: splitAtUs === null ? "a".repeat(64) : "b".repeat(64),
    },
    clips: bounds.map(([start, end], index) => ({
      id: `clip-${index}`,
      sourceId: "source-1",
      timelineStartUs: start,
      timelineEndUs: end,
    })),
    markers: [],
  } as unknown as ProjectView;
}

test("the part under the playhead is marked again as soon as a split rebuilds the parts", () => {
  const created: FakeElement[] = [];
  Object.assign(globalThis, {
    document: {
      createElement: () => {
        const node = new FakeElement();
        created.push(node);
        return node;
      },
      createElementNS: () => new FakeElement(),
    },
    window: { setTimeout, clearTimeout },
    ResizeObserver: class {
      observe(): void {}
    },
  });
  const host = new FakeHost();
  const strip = setupTimelineStrip({
    host: host as unknown as HTMLElement,
    seek: () => undefined,
    time: String,
  });
  const clips = host.querySelector(".timeline-clips");
  strip.render(project(null), {});
  strip.playhead(6_000_000);
  strip.render(project(4_000_000), {});
  // The playhead has not moved since the split, yet the second part is marked.
  const marked = clips.children.map((part) => part.classes.has("current"));
  assert.deepEqual(marked, [false, true]);
  strip.playhead(1_000_000);
  assert.deepEqual(
    clips.children.map((part) => part.classes.has("current")),
    [true, false],
  );
});
