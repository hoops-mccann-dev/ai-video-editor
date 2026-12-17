import type { ProjectView } from "../../../packages/domain/src/project-view.ts";
import type { CameraView } from "../../../packages/domain/src/camera-view.ts";
import {
  cameraLayersAt,
  layoutIntervals,
  type LayoutInterval,
  type LayoutShape,
} from "../../../packages/domain/src/layouts.ts";
import {
  cameraAt,
  nextCameraAfter,
  type CameraOfSource,
} from "../../../packages/domain/src/camera-sources.ts";

/**
 * Shows the camera over the preview as the draft's layouts arrange it: a
 * corner camera in its shape, or the camera filling the picture, with the
 * same placement, gliding and dissolving as export (`cameraLayersAt`). The
 * camera plays from its own video, kept in step with the screen's position.
 * The elements ignore the pointer and sit under the graphics.
 */
export function setupCameraPreview(preview: HTMLElement): {
  render(
    project: ProjectView | undefined,
    positionUs: number,
    playing: boolean,
  ): void;
  setCamera(view: CameraView | null): void;
  /** The layout changes in effect, in output time. */
  intervals(): LayoutInterval[];
} {
  /**
   * A layer holds one video per recording's camera, all loaded in advance, so
   * a join between recordings only switches which one is shown and the next
   * camera is already at its place when the join arrives.
   */
  interface Layer {
    wrapper: HTMLDivElement;
    videos: Map<string, HTMLVideoElement>;
  }
  const make = (className: string): Layer => {
    const wrapper = document.createElement("div");
    wrapper.className = `camera-layer ${className}`;
    wrapper.hidden = true;
    wrapper.setAttribute("aria-hidden", "true");
    preview.append(wrapper);
    return { wrapper, videos: new Map() };
  };
  const pip = make("camera-pip");
  const full = make("camera-full");
  let cameras: CameraOfSource[] = [];
  let loaded = "";
  let key = "";
  let intervals: LayoutInterval[] = [];

  function videoOf(layer: Layer, sourceId: string): HTMLVideoElement {
    let video = layer.videos.get(sourceId);
    if (!video) {
      video = document.createElement("video");
      video.className = "camera-video";
      video.muted = true;
      video.playsInline = true;
      video.preload = "auto";
      video.disablePictureInPicture = true;
      video.controls = false;
      video.hidden = true;
      layer.wrapper.append(video);
      layer.videos.set(sourceId, video);
    }
    return video;
  }

  function mediaBox(): {
    left: number;
    top: number;
    width: number;
    height: number;
  } {
    const box = preview.getBoundingClientRect();
    const visible =
      preview.querySelector<HTMLVideoElement>(
        "video.preview-video:not([hidden])",
      ) ?? preview.querySelector<HTMLCanvasElement>("canvas");
    const width =
      visible instanceof HTMLVideoElement
        ? visible.videoWidth
        : (visible?.width ?? 0);
    const height =
      visible instanceof HTMLVideoElement
        ? visible.videoHeight
        : (visible?.height ?? 0);
    if (!width || !height)
      return { left: 0, top: 0, width: box.width, height: box.height };
    const scale = Math.min(box.width / width, box.height / height);
    return {
      left: (box.width - width * scale) / 2,
      top: (box.height - height * scale) / 2,
      width: width * scale,
      height: height * scale,
    };
  }

  function radius(shape: LayoutShape, width: number, height: number): string {
    if (shape === "circle") return "50%";
    if (shape === "rounded") return `${Math.min(width, height) * 0.12}px`;
    return "0";
  }

  /** Crops the camera picture around the focus point, like export. */
  function frame(
    video: HTMLVideoElement,
    width: number,
    height: number,
    zoom: number,
    focusX: number,
    focusY: number,
  ): void {
    if (zoom <= 1.0001) {
      video.style.transform = "";
      return;
    }
    const size = 1 / zoom;
    const x = Math.min(1 - size, Math.max(0, focusX - size / 2));
    const y = Math.min(1 - size, Math.max(0, focusY - size / 2));
    video.style.transformOrigin = "0 0";
    video.style.transform = `matrix(${zoom}, 0, 0, ${zoom}, ${-x * zoom * width}, ${-y * zoom * height})`;
  }

  /** Keeps a camera video at the position the screen has reached. */
  function follow(
    video: HTMLVideoElement,
    targetSeconds: number,
    speed: number,
    playing: boolean,
    visible: boolean,
  ): void {
    if (!visible) {
      if (!video.paused) video.pause();
      return;
    }
    const target = Math.max(0, targetSeconds);
    const drift = Math.abs(video.currentTime - target);
    if (video.playbackRate !== speed) video.playbackRate = speed;
    if (playing) {
      if (video.paused || drift > 0.3) video.currentTime = target;
      if (video.paused) void video.play().catch(() => undefined);
    } else {
      if (!video.paused) video.pause();
      if (drift > 0.02) video.currentTime = target;
    }
  }

  function render(
    project: ProjectView | undefined,
    us: number,
    playing: boolean,
  ): void {
    const nextKey = project
      ? `${project.id}:${project.draft.sequence}:${project.draft.timelineSha256}`
      : "";
    if (nextKey !== key) {
      key = nextKey;
      intervals =
        project?.clips && project.layouts?.length
          ? layoutIntervals(project.layouts, project.clips)
          : [];
    }
    // A hidden layer's video is hidden too, so nothing that looks for the
    // picture on screen ever takes the camera for it.
    const idle = (): void => {
      for (const layer of [pip, full]) {
        layer.wrapper.hidden = true;
        for (const video of layer.videos.values()) {
          follow(video, 0, 1, false, false);
          video.hidden = true;
        }
      }
    };
    const shown = !!project && cameras.length > 0 && intervals.length > 0;
    if (!shown || !project) {
      idle();
      return;
    }
    const loadKey = `${project.id}:${cameras.map((item) => `${item.sourceId}/${item.offsetUs}`).join(",")}`;
    if (loaded !== loadKey) {
      loaded = loadKey;
      for (const layer of [pip, full])
        for (const [id, video] of [...layer.videos])
          if (!cameras.some((item) => item.sourceId === id)) {
            video.remove();
            layer.videos.delete(id);
          }
      for (const item of cameras)
        for (const layer of [pip, full]) {
          const video = videoOf(layer, item.sourceId);
          const url = new URL(
            `media/${project.id}/${`camera-${item.sourceId}`.slice(0, 128)}`,
            location.href,
          ).href;
          if (video.src !== url) video.src = url;
        }
    }
    const current = cameraAt(project.clips ?? [], cameras, us);
    const box = mediaBox();
    // The stretch's recording has no camera: the screen shows alone.
    const layers = current
      ? cameraLayersAt(intervals, us, {
          canvasAspect: box.width / Math.max(1, box.height),
          cameraAspect:
            current.camera.width / Math.max(1, current.camera.height),
        })
      : null;
    // The camera of the next recording waits at its first moment.
    const next = playing
      ? nextCameraAfter(project.clips ?? [], cameras, us)
      : null;
    const target = current?.targetSeconds ?? 0;
    const speed = Math.min(16, Math.max(1, current?.speed ?? 1));
    const placed = layers?.pip ?? null;
    pip.wrapper.hidden = !placed;
    if (placed && layers) {
      const width = placed.width * box.width;
      const height = placed.height * box.height;
      Object.assign(pip.wrapper.style, {
        left: `${box.left + placed.x * box.width}px`,
        top: `${box.top + placed.y * box.height}px`,
        width: `${width}px`,
        height: `${height}px`,
        opacity: String(placed.opacity),
        borderRadius: radius(placed.shape, width, height),
      });
      frame(
        videoOf(pip, current!.camera.sourceId),
        width,
        height,
        placed.faceZoom,
        placed.focusX,
        placed.focusY,
      );
    }
    const fullShown = !!layers && layers.full > 0;
    full.wrapper.hidden = !fullShown;
    if (fullShown && layers) {
      Object.assign(full.wrapper.style, {
        left: `${box.left}px`,
        top: `${box.top}px`,
        width: `${box.width}px`,
        height: `${box.height}px`,
        opacity: String(layers.full),
        borderRadius: "0",
      });
      frame(
        videoOf(full, current!.camera.sourceId),
        box.width,
        box.height,
        layers.fullZoom,
        layers.fullFocusX,
        layers.fullFocusY,
      );
    }
    for (const [layer, visible] of [
      [pip, !!placed],
      [full, fullShown],
    ] as const)
      for (const [id, video] of layer.videos) {
        const active = visible && id === current?.camera.sourceId;
        video.hidden = !active;
        if (active) follow(video, target, speed, playing, true);
        else if (
          next &&
          id === next.camera.sourceId &&
          id !== current?.camera.sourceId
        ) {
          // Waiting for the join: paused at the camera's first moment.
          if (!video.paused) video.pause();
          if (Math.abs(video.currentTime - next.targetSeconds) > 0.05)
            video.currentTime = Math.max(0, next.targetSeconds);
        } else follow(video, 0, 1, false, false);
      }
  }

  return {
    render,
    setCamera: (view) => {
      cameras = (view?.cameras ?? []).map((item) => ({
        sourceId: item.source_id,
        offsetUs: item.offset_us,
        width: item.width,
        height: item.height,
      }));
      if (cameras.length === 0) loaded = "";
    },
    intervals: () => intervals,
  };
}
