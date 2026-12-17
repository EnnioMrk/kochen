import { describe, expect, it } from "vitest";
import { normalizeContentType } from "./imports";

describe("normalizeContentType", () => {
  it("drops codec parameters from a recording", () => {
    expect(normalizeContentType("audio/webm;codecs=opus", "sprachnotiz.webm")).toBe("audio/webm");
    expect(normalizeContentType("audio/ogg; codecs=opus", "sprachnotiz.ogg")).toBe("audio/ogg");
  });

  it("keeps the existing type repairs", () => {
    expect(normalizeContentType("image/jpg", "foto.jpg")).toBe("image/jpeg");
    expect(normalizeContentType("", "sprachnotiz.m4a")).toBe("audio/mp4");
    expect(normalizeContentType("application/octet-stream", "sprachnotiz.ogg")).toBe("audio/ogg");
  });
});
