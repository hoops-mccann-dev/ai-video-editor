import type { ProjectView } from "../../../packages/domain/src/project-view.ts";
import type { GraphicInterval } from "../../../packages/domain/src/graphics.ts";
import type { ZoomInterval } from "../../../packages/domain/src/zoom.ts";
import type { LayoutInterval } from "../../../packages/domain/src/layouts.ts";
import type { MediaFrame } from "../../../packages/domain/src/library.ts";
import {
  currentMarkerIndex,
  fitMarkerLabels,
  markerLabel,
} from "../../../packages/domain/src/marker-lane.ts";
import {
  markersOnTimeline,
  type TimelineMarker,
} from "../../../packages/domain/src/recording-markers.ts";
import {
  rulerTicks,
  stripCellTimes,
} from "../../../packages/domain/src/timeline-strip.ts";

/**
 * Proportional view of the draft timeline: one continuous bar coloured by
 * recording, with a hairline at each cut, the in/out marks and the playhead.
 * After an automatic edit there can be a hundred parts, so parts carry no
 * labels. It only reflects state; clicking seeks. The position slider
 * remains the keyboard-accessible control.
 */
export interface TimelineMarks {
  inUs?: number | undefined;
  outUs?: number | undefined;
}

export function setupTimelineStrip(options: {
  host: HTMLElement;
  seek: (us: number) => void;
  time: (us: number) => string;
  /** Called with the playhead position and the markers on the timeline. */
  moved?: (us: number, markers: readonly TimelineMarker[]) => void;
  /** Removes the cold open; its block in the strip offers it. */
  removeColdOpen?: () => void;
}): {
  render(
    project: ProjectView | undefined,
    marks: TimelineMarks,
    zooms?: readonly ZoomInterval[],
    graphics?: readonly GraphicInterval[],
    layouts?: readonly LayoutInterval[],
    /** Where the captions begin, when they are on. */
    captionStartUs?: number,
  ): void;
  playhead(us: number): void;
  /** Markers still in the edit, in time order. */
  markers(): readonly TimelineMarker[];
} {
  const { host } = options;
  const track = host.querySelector<HTMLElement>(".timeline-track")!;
  const clips = host.querySelector<HTMLElement>(".timeline-clips")!;
  const markLayer = host.querySelector<HTMLElement>(".timeline-marks")!;
  const zoomLayer = host.querySelector<HTMLElement>(".timeline-zooms")!;
  const thumbs = host.querySelector<HTMLElement>(".timeline-thumbs")!;
  const ruler = host.querySelector<HTMLElement>(".timeline-ruler")!;
  const lane = host.querySelector<HTMLElement>(".timeline-markers")!;
  const graphicLayer = host.querySelector<HTMLElement>(".timeline-graphics")!;
  const pinLayer = host.querySelector<HTMLElement>(".timeline-pins")!;
  const head = host.querySelector<HTMLElement>(".timeline-playhead")!;
  const summary = host.querySelector<HTMLElement>(".timeline-summary")!;
  let durationUs = 0;
  let key = "";
  let current: ProjectView | undefined;
  let placed: TimelineMarker[] = [];
  let headUs = 0;
  let shownIndex = -1;
  // The filmstrip of the current draft, and the cell count it was asked for.
  let thumbRun = 0;
  let thumbCells = 0;
  let thumbProject = "";
  let resizeTimer: number | undefined;

  const minutes = (us: number): string => {
    const seconds = Math.round(us / 1_000_000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  };
  const percent = (us: number): string =>
    `${durationUs > 0 ? Math.min(100, Math.max(0, (us / durationUs) * 100)) : 0}%`;

  track.addEventListener("click", (event) => {
    if (durationUs <= 0) return;
    const box = clips.getBoundingClientRect();
    const ratio = Math.min(
      1,
      Math.max(0, (event.clientX - box.left) / Math.max(1, box.width)),
    );
    options.seek(Math.round(ratio * durationUs));
  });

  /** Time labels along the strip, at a step that keeps them apart. */
  function drawRuler(): void {
    const width = clips.getBoundingClientRect().width;
    const share = (us: number) => us / Math.max(1, durationUs);
    const all = rulerTicks(durationUs, width);
    // The end label sits left of its tick, so the one before it needs room.
    const ticks = all.filter(
      (tick, index) =>
        index !== all.length - 2 ||
        index === 0 ||
        share(all[index + 1]!.us) <= 0.94 ||
        (share(all[index + 1]!.us) - share(tick.us)) * width >= 90,
    );
    ruler.replaceChildren(
      ...ticks.map((tick, index) => {
        const mark = document.createElement("span");
        mark.className = "timeline-tick";
        mark.style.left = `calc((100% - 0px) * ${tick.us / Math.max(1, durationUs)})`;
        // A label at the far end would run out of the strip.
        if (index > 0 && tick.us / Math.max(1, durationUs) > 0.94)
          mark.classList.add("last");
        mark.textContent = tick.label;
        return mark;
      }),
    );
  }

  /**
   * Review's small markers: where a zoom, a graphic or the captions begin,
   * labelled while there is room to read the label.
   */
  function drawPins(
    zooms: readonly ZoomInterval[],
    graphics: readonly GraphicInterval[],
    captionStartUs: number | undefined,
  ): void {
    const pins = [
      ...zooms.map((zoom) => ({
        us: zoom.startUs,
        kind: "zoom",
        label: "Zoom",
      })),
      ...graphics
        .filter((graphic) => !graphic.graphicId.startsWith("transition-"))
        .map((graphic) => ({
          us: graphic.startUs,
          kind: "graphic",
          label: "Graphic",
        })),
      ...(captionStartUs === undefined
        ? []
        : [{ us: captionStartUs, kind: "caption", label: "Captions" }]),
    ].sort((a, b) => a.us - b.us);
    const width = Math.max(1, pinLayer.getBoundingClientRect().width - 8);
    let lastLabelled = Number.NEGATIVE_INFINITY;
    let lastLabel: HTMLElement | undefined;
    let lastX = Number.NEGATIVE_INFINITY;
    pinLayer.replaceChildren(
      ...pins.map((pin) => {
        const x = (pin.us / Math.max(1, durationUs)) * width;
        const node = document.createElement("span");
        node.className = "timeline-pin";
        node.dataset.kind = pin.kind;
        node.style.left = `calc(4px + (100% - 8px) * ${pin.us / Math.max(1, durationUs)})`;
        const label = document.createElement("span");
        label.className = "timeline-pin-label";
        // A label shows only where it will not sit on the one before it.
        if (x - lastLabelled >= 76) {
          label.textContent = pin.label;
          lastLabelled = x;
          lastLabel = label;
          lastX = x;
        } else {
          node.classList.add("bare");
          // Pins at the same place share one label.
          if (x - lastX < 14 && !lastLabel!.textContent!.includes(pin.label)) {
            lastLabel!.textContent += `, ${pin.label}`;
            lastLabelled += 70;
          }
        }
        node.append(label);
        return node;
      }),
    );
  }

  const flagPath = "M6.5 20V4M6.5 5h11l-2.5 3.5 2.5 3.5h-11";
  /**
   * Markers dropped while recording, as flags above the ruler at the same
   * positions. The one at or before the playhead is filled. The lane takes
   * no room when no marker is in the edit.
   */
  function drawMarkers(): void {
    lane.hidden = placed.length === 0;
    if (placed.length === 0) {
      lane.replaceChildren();
      return;
    }
    const width = Math.max(1, lane.getBoundingClientRect().width);
    const labels = placed.map((marker, index) =>
      markerLabel(marker.note, index),
    );
    const fitted = fitMarkerLabels(
      placed.map((marker, index) => ({
        x: (marker.timelineUs / Math.max(1, durationUs)) * width,
        label: labels[index]!,
      })),
      width,
    );
    const currentIndex = currentMarkerIndex(placed, headUs);
    shownIndex = currentIndex;
    lane.replaceChildren(
      ...placed.map((marker, index) => {
        const flag = document.createElement("button");
        flag.type = "button";
        flag.className = "timeline-marker";
        flag.classList.toggle("current", index === currentIndex);
        flag.style.left = `${(marker.timelineUs / Math.max(1, durationUs)) * 100}%`;
        flag.setAttribute(
          "aria-label",
          `Go to ${labels[index]} at ${options.time(marker.timelineUs)}`,
        );
        flag.title = `${labels[index]} · ${options.time(marker.timelineUs)}`;
        const svg = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "svg",
        );
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("aria-hidden", "true");
        svg.classList.add("timeline-marker-flag");
        const path = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "path",
        );
        path.setAttribute("d", flagPath);
        svg.append(path);
        flag.append(svg);
        const text = fitted[index];
        if (text) {
          const label = document.createElement("span");
          label.className = "timeline-marker-label";
          label.setAttribute("aria-hidden", "true");
          label.textContent = text;
          flag.append(label);
        }
        flag.addEventListener("click", () => options.seek(marker.timelineUs));
        return flag;
      }),
    );
  }

  function pixels(frame: MediaFrame): ImageData {
    const binary = atob(frame.rgbaBase64);
    const bytes = new Uint8ClampedArray(binary.length);
    for (let index = 0; index < binary.length; index++)
      bytes[index] = binary.charCodeAt(index);
    return new ImageData(bytes, frame.width, frame.height);
  }

  function clearThumbs(): void {
    thumbs.classList.remove("filled", "loading");
    thumbs.replaceChildren();
  }

  /**
   * Small pictures of the edit under the parts, one per cell. They are
   * cosmetic and loaded after the strip is drawn; if they cannot be had
   * (or the draft changes meanwhile) the plain bar stays.
   */
  async function loadThumbs(project: ProjectView): Promise<void> {
    const run = ++thumbRun;
    const times = stripCellTimes(
      project.timeline.durationUs,
      clips.getBoundingClientRect().width,
    );
    thumbCells = times.length;
    if (times.length === 0 || !window.desktop?.readProjectStrip) return;
    // A calm bar while the first pictures are made; older ones stay in view.
    thumbs.classList.toggle("loading", !thumbs.classList.contains("filled"));
    let reply;
    try {
      reply = await window.desktop.readProjectStrip({
        projectId: project.id,
        draftId: project.draft.id,
        baseRevisionId: project.draft.baseRevisionId,
        expectedSequence: project.draft.sequence,
        expectedTimelineSha256: project.draft.timelineSha256,
        timesUs: times,
      });
    } catch {
      if (run === thumbRun) clearThumbs();
      return;
    }
    if (run !== thumbRun || current?.id !== project.id) return;
    // Old pictures would no longer match the edit.
    if (!reply.ok || reply.value.status !== "ready") return clearThumbs();
    const cells = reply.value.frames;
    const cellShare = 1 / cells.length;
    const nodes: HTMLCanvasElement[] = [];
    for (const [index, cell] of cells.entries()) {
      if (!cell.frame) continue;
      const canvas = document.createElement("canvas");
      canvas.width = cell.frame.width;
      canvas.height = cell.frame.height;
      canvas.getContext("2d")?.putImageData(pixels(cell.frame), 0, 0);
      canvas.style.left = `${index * cellShare * 100}%`;
      canvas.style.width = `${cellShare * 100 + 0.2}%`;
      nodes.push(canvas);
    }
    thumbs.replaceChildren(...nodes);
    thumbs.classList.toggle("filled", nodes.length > 0);
    thumbs.classList.remove("loading");
  }

  // A resized strip gets the cell count that fits it, once it settles.
  new ResizeObserver(() => {
    if (!current?.clips || durationUs <= 0) return;
    // A strip drawn while its step was hidden had no width for its labels.
    if (!ruler.childElementCount) drawRuler();
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      drawRuler();
      drawMarkers();
      const cells = stripCellTimes(
        durationUs,
        clips.getBoundingClientRect().width,
      ).length;
      if (current?.clips && cells !== thumbCells) void loadThumbs(current);
    }, 300);
  }).observe(clips);

  function playhead(us: number): void {
    head.style.left = `calc(4px + (100% - 8px) * ${durationUs > 0 ? Math.min(1, Math.max(0, us / durationUs)) : 0})`;
    headUs = us;
    // Only the filled flag changes as the playhead moves.
    const index = currentMarkerIndex(placed, us);
    if (index !== shownIndex) {
      shownIndex = index;
      for (const [at, flag] of [...lane.children].entries())
        flag.classList.toggle("current", at === index);
    }
    options.moved?.(us, placed);
    markCurrent(us);
  }

  /** The part under the playhead is the selected one. */
  function markCurrent(us: number): void {
    if (!current?.clips) return;
    for (const [index, clip] of current.clips.entries()) {
      const block = clips.children[index];
      block?.classList.toggle(
        "current",
        current.clips.length > 1 &&
          us >= clip.timelineStartUs &&
          us < clip.timelineEndUs,
      );
    }
  }

  function render(
    project: ProjectView | undefined,
    marks: TimelineMarks,
    zooms: readonly ZoomInterval[] = [],
    graphics: readonly GraphicInterval[] = [],
    layouts: readonly LayoutInterval[] = [],
    captionStartUs?: number,
  ): void {
    current = project;
    host.hidden = !project?.clips;
    if (!project?.clips) {
      placed = [];
      return;
    }
    durationUs = project.timeline.durationUs;
    placed = markersOnTimeline(project.clips, project.markers ?? []);
    const nextKey = `${project.id}:${project.draft.sequence}:${project.draft.timelineSha256}`;
    if (nextKey !== key) {
      key = nextKey;
      const sources = project.sources ?? [project.source];
      clips.replaceChildren(
        ...project.clips.map((clip, index) => {
          const block = document.createElement("div");
          const sourceIndex = sources.findIndex(
            (source) => source.id === clip.sourceId,
          );
          block.className =
            sourceIndex > 0 ? "timeline-clip second-source" : "timeline-clip";
          if (clip.speed) block.classList.add("sped");
          if (index > 0) block.classList.add("cut");
          // The repeated start (ADR 0033) is one block named Cold open.
          if (clip.coldOpen) {
            block.classList.add("cold-open");
            if (index === 0) {
              const label = document.createElement("span");
              label.className = "timeline-cold-label";
              label.textContent = "Cold open";
              const remove = document.createElement("button");
              remove.type = "button";
              remove.className = "timeline-cold-remove";
              remove.textContent = "×";
              remove.setAttribute("aria-label", "Remove cold open");
              remove.title = "Remove cold open";
              remove.addEventListener("click", (event) => {
                event.stopPropagation();
                options.removeColdOpen?.();
              });
              block.append(label, remove);
            }
          }
          const share =
            (clip.timelineEndUs - clip.timelineStartUs) /
            Math.max(1, durationUs);
          block.style.left = percent(clip.timelineStartUs);
          block.style.width = percent(
            clip.timelineEndUs - clip.timelineStartUs,
          );
          // A single clip is named after its recording; parts are not.
          if (project.clips!.length === 1)
            block.textContent = sources[0]?.name ?? "";
          // The speed shows where the part is wide enough to read it.
          if (clip.speed && share >= 0.04) {
            const badge = document.createElement("span");
            badge.className = "timeline-speed";
            badge.textContent = `${clip.speed}×`;
            block.append(badge);
          }
          return block;
        }),
      );
      const originalUs = sources.reduce(
        (sum, source) => sum + source.durationUs,
        0,
      );
      // Only the edited length against the recordings; the player shows the
      // exact time.
      summary.textContent =
        durationUs < originalUs
          ? `${minutes(durationUs)}, cut from ${minutes(originalUs)}`
          : "";
      summary.hidden = durationUs >= originalUs;
      // The parts were just rebuilt (after a split, for one): the part under
      // the playhead must be marked again, not only once the playhead moves.
      markCurrent(headUs);
      drawRuler();
      // The last pictures stay until the new ones are read, so an edit does
      // not flash a plain bar; another project starts empty.
      if (thumbProject !== project.id) clearThumbs();
      thumbProject = project.id;
      void loadThumbs(project);
    }
    const layers: HTMLElement[] = [];
    const { inUs, outUs } = marks;
    const box = (startUs: number, endUs: number, name: string) => {
      const layer = document.createElement("div");
      layer.className = name;
      layer.style.left = `calc(4px + (100% - 8px) * ${startUs / Math.max(1, durationUs)})`;
      if (endUs > startUs)
        layer.style.width = `calc((100% - 8px) * ${(endUs - startUs) / Math.max(1, durationUs)})`;
      return layer;
    };
    if (inUs !== undefined && outUs !== undefined && inUs < outUs)
      layers.push(box(inUs, outUs, "timeline-range"));
    else {
      if (inUs !== undefined) layers.push(box(inUs, inUs, "timeline-mark"));
      if (outUs !== undefined) layers.push(box(outUs, outUs, "timeline-mark"));
    }
    markLayer.replaceChildren(...layers);
    graphicLayer.replaceChildren(
      ...graphics.map((graphic) => {
        const bar = document.createElement("div");
        // A transition is a small marker over its cut, not a labelled bar.
        const transition = graphic.graphicId.startsWith("transition-");
        bar.className = transition
          ? "timeline-graphic timeline-transition"
          : "timeline-graphic";
        bar.style.left = `calc(4px + (100% - 8px) * ${graphic.startUs / Math.max(1, durationUs)})`;
        bar.style.width = `calc((100% - 8px) * ${(graphic.endUs - graphic.startUs) / Math.max(1, durationUs)})`;
        if (!transition) bar.textContent = graphic.name;
        bar.title = graphic.name;
        return bar;
      }),
    );
    graphicLayer.append(
      ...layouts.flatMap((layout, index) => {
        // A layout holds from its change until the next one; the screen
        // alone is not marked.
        if (layout.state.kind === "screen") return [];
        const endUs = layouts[index + 1]?.startUs ?? durationUs;
        const bar = document.createElement("div");
        bar.className = "timeline-graphic timeline-layout";
        bar.style.left = `calc(4px + (100% - 8px) * ${layout.startUs / Math.max(1, durationUs)})`;
        bar.style.width = `calc((100% - 8px) * ${(endUs - layout.startUs) / Math.max(1, durationUs)})`;
        bar.textContent =
          layout.state.kind === "camera" ? "Camera" : "Camera corner";
        bar.title = bar.textContent;
        return [bar];
      }),
    );
    drawPins(zooms, graphics, captionStartUs);
    drawMarkers();
    zoomLayer.replaceChildren(
      ...zooms.map((zoom) => {
        const bar = document.createElement("div");
        bar.className = "timeline-zoom";
        bar.style.left = `calc(4px + (100% - 8px) * ${zoom.startUs / Math.max(1, durationUs)})`;
        bar.style.width = `calc((100% - 8px) * ${(zoom.endUs - zoom.startUs) / Math.max(1, durationUs)})`;
        bar.textContent = `${Number(zoom.scale.toFixed(2))}×`;
        return bar;
      }),
    );
  }

  return { render, playhead, markers: () => placed };
}
