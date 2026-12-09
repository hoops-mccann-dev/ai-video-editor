/**
 * YouTube delivery presets: 1080p, 1440p and 4K H.264 (High profile, 4:2:0,
 * BT.709) with AAC at 48 kHz, laid out to YouTube's published upload advice
 * (closed GOP of half the frame rate, two B-frames, +faststart, bitrates
 * for SDR uploads). They are explicit lossy share copies; the lossless
 * master stays the default and is never produced by these.
 *
 * The H.264 encoder itself comes from `delivery-encoder.ts`: libx264 where
 * the FFmpeg in use has it, OpenH264 on the LGPL Windows build. No GPL
 * component is added for these presets.
 */

export const youtubeProfiles = [
  "youtube_1080p",
  "youtube_1440p",
  "youtube_4k",
] as const;
export type YoutubeProfile = (typeof youtubeProfiles)[number];

export function isYoutubeProfile(value: unknown): value is YoutubeProfile {
  return youtubeProfiles.includes(value as YoutubeProfile);
}

/** Height of the delivered picture and YouTube's SDR bitrate at 30 fps. */
const presets: Record<YoutubeProfile, { height: number; mbps30: number }> = {
  youtube_1080p: { height: 1080, mbps30: 8 },
  youtube_1440p: { height: 1440, mbps30: 16 },
  youtube_4k: { height: 2160, mbps30: 40 },
};

/** YouTube's audio sample rate for uploads. */
export const youtubeAudioSampleRate = 48_000;

const maxWidth = 7680;

/**
 * The delivered frame size: the preset's height with the recording's own
 * aspect ratio kept (even numbers, as 4:2:0 needs). A smaller recording is
 * scaled up so YouTube serves its higher-quality encode of the size.
 */
export function youtubeFrameSize(
  profile: YoutubeProfile,
  source: { width: number; height: number },
): { width: number; height: number } {
  const height = presets[profile].height;
  const width = Math.round((source.width * height) / source.height / 2) * 2;
  return { width: Math.min(maxWidth, Math.max(2, width)), height };
}

function perSecond(frameRate: { numerator: number; denominator: number }) {
  return frameRate.numerator / frameRate.denominator;
}

/** YouTube's advised bitrate in bits per second (1.5 times it above 30 fps). */
export function youtubeRecommendedBitrate(
  profile: YoutubeProfile,
  frameRate: { numerator: number; denominator: number },
): number {
  const factor = perSecond(frameRate) > 30.5 ? 1.5 : 1;
  return Math.round(presets[profile].mbps30 * 1_000_000 * factor);
}

/** Closed GOP of half the frame rate, as YouTube advises. */
export function youtubeGop(frameRate: {
  numerator: number;
  denominator: number;
}): number {
  return Math.max(1, Math.round(perSecond(frameRate) / 2));
}

/** AAC bitrate: YouTube's advice of 384 kbit/s for stereo. */
export function youtubeAudioBitrate(channels: number): string {
  if (channels <= 1) return "128k";
  if (channels === 2) return "384k";
  return "512k";
}

/**
 * Video arguments of a YouTube preset for the chosen H.264 encoder.
 * libx264 targets constant quality with a bitrate ceiling twice YouTube's
 * advice; OpenH264 has no constant-quality mode and targets 1.5 times it.
 */
export function youtubeVideoArguments(
  encoder: "libx264" | "libopenh264",
  profile: YoutubeProfile,
  frameRate: { numerator: number; denominator: number },
): string[] {
  const recommended = youtubeRecommendedBitrate(profile, frameRate);
  const gop = String(youtubeGop(frameRate));
  if (encoder === "libx264")
    return [
      "-c:v",
      "libx264",
      "-preset",
      profile === "youtube_4k" ? "medium" : "slow",
      "-crf",
      "17",
      "-maxrate",
      String(recommended * 2),
      "-bufsize",
      String(recommended * 4),
      "-profile:v",
      "high",
      "-bf",
      "2",
      "-g",
      gop,
      "-flags",
      "+cgop",
    ];
  // OpenH264 has no B-frames; every GOP starts with an IDR frame, so it is
  // closed already.
  return [
    "-c:v",
    "libopenh264",
    "-rc_mode",
    "bitrate",
    "-b:v",
    String(Math.round(recommended * 1.5)),
    "-profile:v",
    "high",
    "-g",
    gop,
  ];
}
