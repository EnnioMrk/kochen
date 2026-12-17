import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "@rezeptor/contracts";
import { checkFiles, contentTypeFor } from "./upload";

const MB = 1024 * 1024;

describe("contentTypeFor", () => {
  it("drops codec parameters from a recorded audio file", () => {
    const file = new File([new Uint8Array([1, 2, 3])], "sprachnotiz.webm", {
      type: "audio/webm;codecs=opus",
    });
    expect(contentTypeFor(file)).toBe("audio/webm");
  });

  it("reads an audio extension when the browser sends no type", () => {
    const file = new File([new Uint8Array([1, 2, 3])], "sprachnotiz.m4a", { type: "" });
    expect(contentTypeFor(file)).toBe("audio/mp4");
  });
});

describe("checkFiles for audio", () => {
  it("accepts one recorded audio file", () => {
    const file = new File([new Uint8Array(16)], "sprachnotiz.webm", { type: "audio/webm" });
    expect(checkFiles([file], "audio", DEFAULT_LIMITS)).toBeNull();
  });

  it("rejects a file that is not audio", () => {
    const file = new File(["text"], "notiz.txt", { type: "text/plain" });
    expect(checkFiles([file], "audio", DEFAULT_LIMITS)).toBe("Die Datei ist keine Audiodatei.");
  });

  it("rejects an empty selection", () => {
    expect(checkFiles([], "audio", DEFAULT_LIMITS)).toBe("Bitte nimm eine Sprachnotiz auf.");
  });

  it("rejects audio above the total size", () => {
    const file = {
      name: "lang.webm",
      type: "audio/webm",
      size: (DEFAULT_LIMITS.maxTotalMb + 1) * MB,
    } as File;
    expect(checkFiles([file], "audio", DEFAULT_LIMITS)).toContain("Erlaubt sind");
  });
});
