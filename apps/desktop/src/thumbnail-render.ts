import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { thumbnailLimits } from "../../../packages/domain/src/publish.ts";
import { runProcess } from "../../../packages/media-engine/src/process.ts";
import type { DraftFrame } from "./frame-render.ts";

/**
 * Thumbnail images from a proposal's concepts (roadmap D4, docs/59): the
 * real frame of the edit (rendered by the same compositor as
 * `media.get_frames`: zooms, graphics, camera layouts) scaled and cropped to
 * 1280x720, with the overlay text drawn by FFmpeg's drawtext in the safe
 * area. The picture is a delivery JPEG; it never feeds a master.
 */

export class ThumbnailRenderError extends Error {}

/** Distance from the picture's edges that text stays inside (YouTube crops and overlays the corners). */
const margin = 80;
const bottomMargin = 96;
const boxBorder = 20;
const textSizes = [150, 132, 116, 100, 88, 76, 66];
const maxLines = 3;
/** Average advance of a bold sans-serif capital-heavy line, in em; deliberately wide. */
const advance = 0.62;

/** Fonts that exist on common systems, bold first; the first one found is the default. */
export const defaultFontFiles: readonly string[] = [
  "segoeuib.ttf",
  "arialbd.ttf",
  "calibrib.ttf",
  "Inter-Bold.ttf",
  "DejaVuSans-Bold.ttf",
  "LiberationSans-Bold.ttf",
  "NotoSans-Bold.ttf",
  "Arial Bold.ttf",
  "Helvetica.ttc",
  "HelveticaNeue.ttc",
];

export function systemFontDirectories(): string[] {
  const windows = process.env["WINDIR"] ?? process.env["SystemRoot"];
  const home = process.env["HOME"] ?? process.env["USERPROFILE"];
  return [
    ...(windows ? [path.join(windows, "Fonts")] : []),
    ...(process.env["LOCALAPPDATA"]
      ? [
          path.join(
            process.env["LOCALAPPDATA"],
            "Microsoft",
            "Windows",
            "Fonts",
          ),
        ]
      : []),
    "/usr/share/fonts",
    "/usr/local/share/fonts",
    "/Library/Fonts",
    "/System/Library/Fonts",
    ...(home
      ? [
          path.join(home, ".local", "share", "fonts"),
          path.join(home, "Library", "Fonts"),
        ]
      : []),
  ];
}

async function fontFiles(
  directory: string,
  depth = 3,
): Promise<{ file: string; name: string }[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(
    () => [],
  );
  const found: { file: string; name: string }[] = [];
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (depth > 0) found.push(...(await fontFiles(full, depth - 1)));
    } else if (/\.(ttf|otf|ttc)$/iu.test(entry.name))
      found.push({ file: full, name: entry.name });
  }
  return found;
}

const squash = (value: string) =>
  value.toLowerCase().replaceAll(/[^a-z0-9]/gu, "");

export interface ResolvedFont {
  file: string;
  /** True when the creator profile's display font was found. */
  fromProfile: boolean;
}

/**
 * Finds the font file for a creator profile font name (a Fontsource package
 * name such as "inter" or "open-sans"): an installed file whose name begins
 * with it, bold preferred. When it is not installed (or none is set) the
 * first available default is used instead, so a missing font never stops a
 * thumbnail.
 */
export async function resolveFontFile(
  family: string | null,
  options: {
    directories?: readonly string[];
    fallbacks?: readonly string[];
  } = {},
): Promise<ResolvedFont> {
  const directories = options.directories ?? systemFontDirectories();
  const files = (
    await Promise.all(directories.map((directory) => fontFiles(directory)))
  ).flat();
  const wanted = family ? squash(family) : "";
  if (wanted) {
    const score = (name: string) => {
      const rest = squash(name.replace(/\.[^.]+$/u, "")).slice(wanted.length);
      if (/italic|oblique|light|thin|condensed/u.test(rest)) return 0;
      if (/black|heavy|extrabold/u.test(rest)) return 3;
      if (/bold|^bd$|^b$|semibold/u.test(rest)) return 4;
      return 1;
    };
    const matches = files
      .filter((item) => squash(item.name).startsWith(wanted))
      .map((item) => ({ item, points: score(item.name) }))
      .filter((match) => match.points > 0)
      .sort(
        (a, b) =>
          b.points - a.points || a.item.name.length - b.item.name.length,
      );
    if (matches[0]) return { file: matches[0].item.file, fromProfile: true };
  }
  for (const fallback of options.fallbacks ?? defaultFontFiles) {
    const found = files.find(
      (item) => item.name.toLowerCase() === fallback.toLowerCase(),
    );
    if (found) return { file: found.file, fromProfile: false };
  }
  throw new ThumbnailRenderError(
    "No font is installed for the thumbnail text.",
  );
}

/** Greedy word wrap with the estimated width of bold text at a size. */
function wrap(text: string, size: number, widthPx: number): string[] | null {
  const perLine = Math.floor(widthPx / (size * advance));
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/u).filter(Boolean)) {
    if (word.length > perLine) return null;
    const next = line ? `${line} ${word}` : word;
    if (next.length <= perLine) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length <= maxLines ? lines : null;
}

/** The largest size at which the text fits in the safe area. */
export function layoutOverlay(text: string): { size: number; lines: string[] } {
  const clean = text.replaceAll(/[\u0000-\u001f\u007f]+/gu, " ").trim();
  const widthPx = thumbnailLimits.width - 2 * (margin + boxBorder);
  for (const size of textSizes) {
    const lines = wrap(clean, size, widthPx);
    if (lines) return { size, lines };
  }
  // Very long unbroken words: the smallest size, cut into lines.
  const size = textSizes[textSizes.length - 1]!;
  const perLine = Math.floor(widthPx / (size * advance));
  return {
    size,
    lines: (clean.match(new RegExp(`.{1,${perLine}}`, "gu")) ?? []).slice(
      0,
      maxLines,
    ),
  };
}

const hex = /^#[0-9a-fA-F]{6}$/u;

function readable(accent: string): "black" | "white" {
  const [r, g, b] = [1, 3, 5].map((at) =>
    parseInt(accent.slice(at, at + 2), 16),
  );
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 150 ? "black" : "white";
}

/** A value inside a filter option: single quotes, with the Windows drive colon escaped. */
function filterPath(file: string): string {
  return `'${file.replaceAll("\\", "/").replaceAll(":", "\\:").replaceAll("'", "")}'`;
}

export interface ComposeThumbnailOptions {
  /** The rendered frame of the edit, a JPEG. */
  frame: Buffer;
  /** Overlay words; empty draws no overlay. */
  text: string;
  /** #rrggbb from the creator profile, or null for the app default. */
  accent: string | null;
  fontFile: string;
  ffmpeg?: string;
  signal?: AbortSignal;
}

/** Crops the frame to 16:9, scales to 1280x720 and draws the overlay: a JPEG under 2 MB. */
export async function composeThumbnail(
  options: ComposeThumbnailOptions,
): Promise<Buffer> {
  const ffmpeg = options.ffmpeg ?? "ffmpeg";
  const { width, height } = thumbnailLimits;
  const scratch = await mkdtemp(path.join(tmpdir(), "ai-video-editor-thumb-"));
  try {
    const input = path.join(scratch, "frame.jpg");
    await writeFile(input, options.frame);
    const filters = [
      `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos`,
      `crop=${width}:${height}`,
    ];
    const { size, lines } = layoutOverlay(options.text);
    if (lines.length > 0) {
      const textFile = path.join(scratch, "overlay.txt");
      await writeFile(textFile, lines.join("\n"), "utf8");
      const accent =
        options.accent && hex.test(options.accent) ? options.accent : null;
      const style = accent
        ? `fontcolor=${readable(accent)}:box=1:boxcolor=0x${accent.slice(1)}@0.96:boxborderw=${boxBorder}`
        : `fontcolor=white:borderw=${Math.round(size / 14)}:bordercolor=black:shadowcolor=black@0.6:shadowx=4:shadowy=4`;
      filters.push(
        `drawtext=fontfile=${filterPath(options.fontFile)}:textfile=${filterPath(textFile)}:expansion=none:fontsize=${size}:line_spacing=${Math.round(size / 8)}:${style}:x=${margin + boxBorder}:y=h-text_h-${bottomMargin}`,
      );
    }
    filters.push("format=yuvj420p");
    for (const quality of [2, 4, 8, 14]) {
      const output = path.join(scratch, `thumbnail-${quality}.jpg`);
      await runProcess({
        executable: ffmpeg,
        args: [
          "-hide_banner",
          "-loglevel",
          "error",
          "-nostdin",
          "-i",
          input,
          "-frames:v",
          "1",
          "-vf",
          filters.join(","),
          "-q:v",
          String(quality),
          "-y",
          output,
        ],
        timeoutMs: 60_000,
        ...(options.signal ? { signal: options.signal } : {}),
      });
      const jpeg = await readFile(output);
      if (jpeg.length <= thumbnailLimits.bytes) return jpeg;
    }
    throw new ThumbnailRenderError("The thumbnail is larger than 2 MB.");
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => undefined);
  }
}

export interface RenderConceptOptions {
  /** The edit's frame at an output time (the compositor behind media.get_frames). */
  frame(timeUs: number): Promise<DraftFrame>;
  /** The creator profile's display font and accent colour (or none). */
  style(): Promise<{
    displayFont: string | null;
    accentColor: string | null;
  } | null>;
  fonts?: { directories?: readonly string[]; fallbacks?: readonly string[] };
  ffmpeg?: string;
  signal?: AbortSignal;
}

/** Renders one concept: the frame, then the overlay in the profile's font and colour. */
export function renderConcept(
  options: RenderConceptOptions,
): (input: { timeUs: number; text: string }) => Promise<Buffer> {
  return async ({ timeUs, text }) => {
    const style = await options.style().catch(() => null);
    const font = await resolveFontFile(
      style?.displayFont ?? null,
      options.fonts,
    );
    const frame = await options.frame(timeUs);
    return composeThumbnail({
      frame: Buffer.from(frame.dataBase64, "base64"),
      text,
      accent: style?.accentColor ?? null,
      fontFile: font.file,
      ...(options.ffmpeg ? { ffmpeg: options.ffmpeg } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  };
}
