import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  FrameRenderError,
  renderDraftFrames,
} from "../../apps/desktop/src/frame-render.ts";
import { Publisher } from "../../apps/desktop/src/publish.ts";
import {
  defaultFontFiles,
  layoutOverlay,
  renderConcept,
  resolveFontFile,
  systemFontDirectories,
} from "../../apps/desktop/src/thumbnail-render.ts";
import {
  assertPublishThumbnailRenderRequest,
  assertPublishThumbnailRenderView,
} from "../../packages/domain/src/publish-proposal.ts";
import type { PublishRequest } from "../../packages/domain/src/publish.ts";
import { MediaLibrary } from "../../packages/media-engine/src/library.ts";
import { runProcess } from "../../packages/media-engine/src/process.ts";
import { ProjectStore } from "../../packages/project-store/src/store.ts";
import { DraftTransactionStore } from "../../packages/project-store/src/transactions.ts";

const second = 1_000_000;
const durationUs = 4 * second;

async function fixture() {
  const base = resolve("test-results/thumbnail-render");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "fixture-"));
  const source = join(root, "screen.mkv");
  await runProcess({
    executable: "ffmpeg",
    args: [
      "-v",
      "error",
      "-nostdin",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=30:duration=4",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=48000:cl=mono",
      "-t",
      "4",
      "-c:v",
      "ffv1",
      "-pix_fmt",
      "bgra",
      "-c:a",
      "pcm_s16le",
      source,
    ],
  });
  const sourceHash = createHash("sha256")
    .update(await readFile(source))
    .digest("hex");
  const library = new MediaLibrary(join(root, "library"));
  const media = await library.importFile(source);
  const projects = new ProjectStore(join(root, "projects"), library);
  const active = await projects.createFromMedia(media.id);
  const drafts = new DraftTransactionStore(join(root, "projects"), projects);
  const projectId = active.project.project_id;
  const videos = join(root, "Videos");
  const style = {
    current: null as {
      displayFont: string | null;
      accentColor: string | null;
    } | null,
  };
  const render = renderConcept({
    frame: async (timeUs) => {
      const [frame] = await renderDraftFrames({
        drafts,
        projectId,
        timesUs: [timeUs],
        maxWidth: 1280,
        captions: async () => null,
      });
      return frame!;
    },
    style: async () => style.current,
  });
  const duration = { value: durationUs };
  const publisher = new Publisher({
    root: join(root, "app"),
    videos: () => videos,
    context: async () => ({
      projectName: "Synthetic edit",
      name: "Synthetic edit",
      durationUs: duration.value,
      words: [],
    }),
    now: () => "2026-12-10T10:00:00.000Z",
    copy: () => undefined,
    openPage: async () => undefined,
    reveal: () => undefined,
    renderThumbnail: ({ timeUs, text }) => render({ timeUs, text }),
  });
  const request: PublishRequest = {
    schema_version: "1.0",
    project_id: projectId,
    kind: "video",
    subject_id: projectId,
  };
  const proposed = await publisher.propose(projectId, {
    titles: ["A title"],
    description: "About it.",
    chapters: [],
    tags: ["demo"],
    posts: {},
    thumbnails: [
      { frame_time_us: 500_000, overlay_text: "IT BROKE", idea: "The glitch" },
      {
        frame_time_us: 2_500_000,
        overlay_text: "Fixed in forty characters, really long",
        idea: "The result",
      },
    ],
  });
  assert.deepEqual(proposed, { accepted: true, problems: [] });
  const proposal = (await publisher.proposalView(request, false)).proposal!;
  return {
    root,
    source,
    sourceHash,
    videos,
    publisher,
    request: { ...request, proposal_id: proposal.id },
    render,
    style,
    duration,
  };
}

async function probe(file: string) {
  const out = await runProcess({
    executable: "ffprobe",
    args: [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=codec_name,width,height",
      "-of",
      "json",
      file,
    ],
  });
  return (
    JSON.parse(out.stdout.toString()) as {
      streams: { codec_name: string; width: number; height: number }[];
    }
  ).streams[0]!;
}

/** Packed RGB of a region of a JPEG. */
async function region(file: string, crop: string): Promise<Buffer> {
  return (
    await runProcess({
      executable: "ffmpeg",
      args: [
        "-v",
        "error",
        "-nostdin",
        "-i",
        file,
        "-vf",
        `crop=${crop}`,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
      ],
      maxOutputBytes: 16 * 1024 * 1024,
    })
  ).stdout;
}

function meanDifference(a: Buffer, b: Buffer): number {
  assert.equal(a.length, b.length);
  let total = 0;
  for (let index = 0; index < a.length; index++)
    total += Math.abs(a[index]! - b[index]!);
  return total / a.length;
}

test(
  "a thumbnail concept renders to a 1280x720 JPEG under 2 MB with the overlay drawn",
  { timeout: 300_000 },
  async () => {
    const { root, source, sourceHash, videos, publisher, request, render } =
      await fixture();
    try {
      const first = await publisher.renderThumbnail({
        ...request,
        concept_index: 0,
      });
      const second2 = await publisher.renderThumbnail({
        ...request,
        concept_index: 1,
      });
      const folder = join(videos, "Urushi", "Synthetic edit", "Thumbnails");
      const one = join(folder, "thumbnail-concept-1.jpg");
      const two = join(folder, "thumbnail-concept-2.jpg");
      for (const file of [one, two]) {
        const size = (await stat(file)).size;
        assert.ok(size > 1000 && size < 2 * 1024 * 1024, `${size} bytes`);
        const stream = await probe(file);
        assert.equal(stream.codec_name, "mjpeg");
        assert.equal(stream.width, 1280);
        assert.equal(stream.height, 720);
      }
      assert.equal((await stat(one)).size, first.bytes);
      assert.equal((await stat(two)).size, second2.bytes);
      assert.match(first.version, /^[0-9a-f]{12}$/u);
      // The person's chosen thumbnail is never touched.
      await assert.rejects(stat(join(folder, "thumbnail.jpg")));

      // Overlay: the text region differs from the same frame without text,
      // the rest of the picture does not.
      const bare = join(root, "bare.jpg");
      await writeFile(bare, await render({ timeUs: 500_000, text: "" }));
      const textRegion = "1100:300:80:380";
      const away = "1100:200:80:20";
      assert.ok(
        meanDifference(
          await region(one, textRegion),
          await region(bare, textRegion),
        ) > 8,
      );
      assert.ok(
        meanDifference(await region(one, away), await region(bare, away)) < 3,
      );

      // Source media is unchanged.
      assert.equal(
        createHash("sha256")
          .update(await readFile(source))
          .digest("hex"),
        sourceHash,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test(
  "the creator profile's accent colour changes the overlay and a missing font falls back",
  { timeout: 300_000 },
  async () => {
    const { root, render, style } = await fixture();
    try {
      style.current = null;
      const plain = join(root, "plain.jpg");
      await writeFile(plain, await render({ timeUs: 500_000, text: "HELLO" }));
      style.current = {
        displayFont: "no-such-font-installed",
        accentColor: "#ff0000",
      };
      const accented = join(root, "accent.jpg");
      await writeFile(
        accented,
        await render({ timeUs: 500_000, text: "HELLO" }),
      );
      const textRegion = "1100:300:80:380";
      const a = await region(plain, textRegion);
      const b = await region(accented, textRegion);
      assert.ok(meanDifference(a, b) > 5);
      // The accent box is red: its red channel dominates in the region.
      let red = 0;
      let blue = 0;
      for (let index = 0; index < b.length; index += 3) {
        red += b[index]!;
        blue += b[index + 2]!;
      }
      assert.ok(red > blue);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test("font resolution prefers the profile's bold font and falls back when it is missing", async () => {
  const found = await resolveFontFile(null);
  assert.equal(found.fromProfile, false);
  const directory = await mkdtemp(join(resolve("test-results"), "fonts-"));
  try {
    await copyFile(found.file, join(directory, "Brandface-Regular.ttf"));
    await copyFile(found.file, join(directory, "Brandface-Bold.ttf"));
    await copyFile(found.file, join(directory, "Brandface-Italic.ttf"));
    const profile = await resolveFontFile("brandface", {
      directories: [directory],
      fallbacks: [],
    });
    assert.equal(profile.fromProfile, true);
    assert.match(profile.file, /Brandface-Bold\.ttf$/u);
    // Missing profile font: the first default that exists.
    await copyFile(found.file, join(directory, defaultFontFiles[0]!));
    const fallback = await resolveFontFile("not-installed", {
      directories: [directory],
    });
    assert.equal(fallback.fromProfile, false);
    assert.match(fallback.file, new RegExp(defaultFontFiles[0]!, "iu"));
    // No font at all is a clear error, not a blank picture.
    await assert.rejects(
      resolveFontFile("x", { directories: [directory], fallbacks: [] }),
      /No font/u,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  assert.ok(systemFontDirectories().length > 0);
});

test("overlay text is wrapped inside the safe area at the largest fitting size", () => {
  const short = layoutOverlay("WOW");
  assert.equal(short.lines.length, 1);
  assert.equal(short.size, 150);
  const long = layoutOverlay("x".repeat(8) + " " + "y".repeat(31));
  assert.ok(long.lines.length >= 1 && long.lines.length <= 3);
  assert.ok(long.size >= 66);
  for (const line of long.lines)
    assert.ok(line.length * long.size * 0.62 <= 1280 - 2 * 100);
  // Control characters never reach the filter.
  assert.deepEqual(layoutOverlay("a\nb\u0000c").lines.join(" "), "a b c");
});

test(
  "frames outside the edit, stale edits and unknown concepts are refused",
  { timeout: 300_000 },
  async () => {
    const { root, publisher, request, render, duration } = await fixture();
    try {
      await assert.rejects(
        render({ timeUs: durationUs, text: "X" }),
        (error: unknown) => error instanceof FrameRenderError,
      );
      await assert.rejects(render({ timeUs: -1, text: "X" }), FrameRenderError);
      await assert.rejects(
        publisher.renderThumbnail({ ...request, concept_index: 2 }),
        /no such thumbnail concept/u,
      );
      duration.value = 3 * second;
      await assert.rejects(
        publisher.renderThumbnail({ ...request, concept_index: 0 }),
        /edit changed/u,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test("the render request and result are validated and carry no path", () => {
  const request = {
    schema_version: "1.0",
    project_id: "p-1",
    kind: "video",
    subject_id: "p-1",
    concept_index: 2,
    proposal_id: "abc123",
  };
  assertPublishThumbnailRenderRequest(request);
  for (const wrong of [
    { ...request, concept_index: 3 },
    { ...request, concept_index: 1.5 },
    { ...request, kind: "short" },
    { ...request, path: "C:/x.jpg" },
    { ...request, proposal_id: "../x" },
    { ...request, proposal_id: undefined },
  ])
    assert.throws(() => assertPublishThumbnailRenderRequest(wrong));
  const view = {
    concept_index: 0,
    width: 1280,
    height: 720,
    bytes: 1000,
    url: "urushi://app/thumbnails/p-1/0/abc123",
  };
  assertPublishThumbnailRenderView(view);
  for (const wrong of [
    { ...view, url: "C:/thumbs/1.jpg" },
    { ...view, url: "urushi://app/thumbnails/../x/0/abc" },
    { ...view, bytes: 3 * 1024 * 1024 },
    { ...view, width: 1920 },
    { ...view, path: "x" },
  ])
    assert.throws(() => assertPublishThumbnailRenderView(wrong));
});
