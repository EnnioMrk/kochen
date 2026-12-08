import { describe, expect, it } from "vitest";
import { importPlan, importSource, videoPlatformOf } from "./source";

describe("videoPlatformOf", () => {
  it("matches the three platforms with a login", () => {
    expect(videoPlatformOf("https://www.instagram.com/reel/abc/")).toBe("instagram");
    expect(videoPlatformOf("https://vm.tiktok.com/abc/")).toBe("tiktok");
    expect(videoPlatformOf("https://youtu.be/abc")).toBe("youtube");
    expect(videoPlatformOf("https://www.youtube-nocookie.com/embed/abc")).toBe("youtube");
  });

  it("returns null for other hosts and broken addresses", () => {
    expect(videoPlatformOf("https://www.chefkoch.de/rezept/1")).toBeNull();
    expect(videoPlatformOf("nope")).toBeNull();
  });
});

describe("importSource", () => {
  it("splits the platforms that need the video path", () => {
    expect(importSource("link", "https://www.instagram.com/p/abc/")).toBe("instagram");
    expect(importSource("link", "https://www.tiktok.com/@a/video/1")).toBe("tiktok");
    expect(importSource("video", "https://www.youtube.com/watch?v=abc")).toBe("youtube");
  });

  it("reads every other link as a website", () => {
    expect(importSource("link", "https://www.chefkoch.de/rezept/1")).toBe("website");
    // Facebook is a social network, but the worker reads a link as a page.
    expect(importSource("link", "https://www.facebook.com/reel/1")).toBe("website");
  });

  it("separates a direct video link from an uploaded file", () => {
    expect(importSource("video", "https://cdn.example.com/a.mp4")).toBe("video-url");
    expect(importSource("video", null)).toBe("video-file");
  });

  it("keeps the file kinds", () => {
    expect(importSource("photo", null)).toBe("photo");
    expect(importSource("pdf", null)).toBe("pdf");
    expect(importSource("audio", null)).toBe("audio");
    expect(importSource("text", null)).toBe("text");
  });
});

describe("importPlan", () => {
  it("gives Instagram its carousel step", () => {
    expect(importPlan("instagram")).toContain("slides");
    expect(importPlan("tiktok")).not.toContain("slides");
  });

  it("keeps a website short and a video long", () => {
    expect(importPlan("website")).toEqual(["fetch", "read", "translate", "extract", "save"]);
    expect(importPlan("instagram").length).toBeGreaterThan(importPlan("website").length);
  });

  it("never names a step twice", () => {
    for (const source of [
      "instagram",
      "tiktok",
      "youtube",
      "website",
      "video-url",
      "video-file",
      "photo",
      "pdf",
      "audio",
      "text",
    ] as const) {
      const plan = importPlan(source);
      expect(new Set(plan).size).toBe(plan.length);
    }
  });
});
