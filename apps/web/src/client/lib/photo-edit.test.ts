import { describe, expect, it } from "vitest";
import {
  clampCrop,
  fitInside,
  fullCrop,
  outputMime,
  outputName,
  rectFromPoints,
} from "./photo-edit";

describe("rectFromPoints", () => {
  it("normalizes a rectangle that is dragged up and to the left", () => {
    expect(rectFromPoints({ x: 300, y: 200 }, { x: 100, y: 50 })).toEqual({
      x: 100,
      y: 50,
      width: 200,
      height: 150,
    });
  });
});

describe("clampCrop", () => {
  it("keeps a crop that fits", () => {
    expect(clampCrop({ x: 10, y: 20, width: 100, height: 80 }, 400, 300)).toEqual({
      x: 10,
      y: 20,
      width: 100,
      height: 80,
    });
  });

  it("cuts a crop that sticks out of the image", () => {
    expect(clampCrop({ x: 350, y: 250, width: 100, height: 100 }, 400, 300)).toEqual({
      x: 350,
      y: 250,
      width: 50,
      height: 50,
    });
  });

  it("rejects a crop below the minimum", () => {
    expect(clampCrop({ x: 0, y: 0, width: 2, height: 2 }, 400, 300)).toBeNull();
  });

  it("rounds to whole pixels", () => {
    expect(clampCrop({ x: 10.4, y: 20.6, width: 99.7, height: 80.2 }, 400, 300)).toEqual({
      x: 10,
      y: 21,
      width: 100,
      height: 80,
    });
  });

  it("never returns a negative width or height", () => {
    expect(clampCrop({ x: 500, y: 400, width: 100, height: 100 }, 400, 300)).toBeNull();
  });
});

describe("fullCrop", () => {
  it("covers the whole image", () => {
    expect(fullCrop(1920, 1080)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
  });
});

describe("fitInside", () => {
  it("fits a landscape photo into a portrait box", () => {
    expect(fitInside(1920, 1080, 360, 360)).toEqual({ width: 360, height: 202.5 });
  });

  it("does not enlarge a small image", () => {
    expect(fitInside(120, 80, 360, 360)).toEqual({ width: 120, height: 80 });
  });

  it("returns zero for an empty box", () => {
    expect(fitInside(1920, 1080, 0, 360)).toEqual({ width: 0, height: 0 });
  });
});

describe("outputMime", () => {
  it("keeps jpeg, png and webp", () => {
    expect(outputMime("image/jpeg")).toBe("image/jpeg");
    expect(outputMime("image/png")).toBe("image/png");
    expect(outputMime("image/webp")).toBe("image/webp");
  });

  it("turns every other type into jpeg", () => {
    expect(outputMime("image/heic")).toBe("image/jpeg");
    expect(outputMime("image/gif")).toBe("image/jpeg");
    expect(outputMime("")).toBe("image/jpeg");
  });
});

describe("outputName", () => {
  it("swaps the extension of an edited HEIC", () => {
    expect(outputName("Essen.HEIC", "image/jpeg")).toBe("Essen.jpg");
  });

  it("keeps the base name and picks the matching extension", () => {
    expect(outputName("scan.png", "image/png")).toBe("scan.png");
    expect(outputName("foto.webp", "image/webp")).toBe("foto.webp");
  });

  it("uses a fallback name when the file has none", () => {
    expect(outputName("", "image/jpeg")).toBe("foto.jpg");
  });
});
