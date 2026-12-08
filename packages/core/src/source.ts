import type { ImportSource } from "@rezeptor/contracts";

/** The three platforms the video pipeline knows how to sign in to. */
export type VideoPlatform = "youtube" | "instagram" | "tiktok";

const VIDEO_HOSTS: Array<[VideoPlatform, RegExp]> = [
  ["youtube", /(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)youtube-nocookie\.com$/],
  ["instagram", /(^|\.)instagram\.com$/],
  ["tiktok", /(^|\.)tiktok\.com$/],
];

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return null;
  }
}

/** The platform whose post the video pipeline reads, or null. */
export function videoPlatformOf(url: string): VideoPlatform | null {
  const host = hostOf(url);
  if (!host) return null;
  for (const [name, pattern] of VIDEO_HOSTS) {
    if (pattern.test(host)) return name;
  }
  return null;
}

/**
 * Where the import comes from, as the pipeline sees it.
 *
 * A link on Instagram, TikTok or YouTube goes through the video path. Every
 * other link is a website, even when it points at another social network: the
 * worker reads it as a page. An uploaded video has no platform.
 */
export function importSource(kind: string, url: string | null | undefined): ImportSource {
  if (kind === "photo" || kind === "pdf" || kind === "audio" || kind === "text") return kind;
  const platform = url ? videoPlatformOf(url) : null;
  if (platform) return platform;
  if (kind === "video") return url ? "video-url" : "video-file";
  return "website";
}

/**
 * The named steps of one import, in order. The plan is fixed per source, so
 * the bar has a stable total while the run adds its measured times.
 */
export function importPlan(source: ImportSource): string[] {
  switch (source) {
    case "instagram":
      return [
        "meta",
        "captions",
        "audio",
        "sound",
        "video",
        "frames",
        "slides",
        "cover",
        "speech",
        "extract",
        "save",
      ];
    case "tiktok":
    case "youtube":
    case "video-url":
      return ["meta", "captions", "audio", "sound", "video", "frames", "cover", "speech", "extract", "save"];
    case "video-file":
      return ["load", "sound", "frames", "cover", "speech", "extract", "save"];
    case "website":
      return ["fetch", "read", "translate", "extract", "save"];
    case "photo":
      return ["photos", "convert", "upload", "extract", "save"];
    case "pdf":
      return ["load", "pdf", "upload", "extract", "save"];
    case "audio":
      return ["load", "convert", "speech", "extract", "save"];
    case "text":
      return ["extract", "save"];
  }
}
