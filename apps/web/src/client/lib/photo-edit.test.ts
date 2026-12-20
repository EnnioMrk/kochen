import { describe, expect, it } from "vitest";
import {
  clampCrop,
  cornerAt,
  CROP_HANDLE_HIT_SIZE,
  CROP_HANDLE_VISIBLE_SIZE,
  cropCorners,
  fitInside,
  fullCrop,
  oppositeCorner,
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

describe("crop corners", () => {
  const rect = { x: 10, y: 20, width: 100, height: 60 };

  it("lists corners clockwise from top-left", () => {
    expect(cropCorners(rect)).toEqual([
      { x: 10, y: 20 },
      { x: 110, y: 20 },
      { x: 10, y: 80 },
      { x: 110, y: 80 },
    ]);
  });

  it("uses the opposite corner as the resize anchor", () => {
    expect(oppositeCorner(rect, 0)).toEqual({ x: 110, y: 80 });
    expect(oppositeCorner(rect, 1)).toEqual({ x: 10, y: 80 });
    expect(oppositeCorner(rect, 2)).toEqual({ x: 110, y: 20 });
    expect(oppositeCorner(rect, 3)).toEqual({ x: 10, y: 20 });
  });

  it("finds a corner within reach and ignores points outside it", () => {
    expect(cornerAt({ x: 10, y: 20 }, rect, 24)).toBe(0);
    expect(cornerAt({ x: 33, y: 20 }, rect, 24)).toBe(0);
    expect(cornerAt({ x: 35, y: 20 }, rect, 24)).toBe(-1);
    expect(cornerAt({ x: 110, y: 80 }, rect, 24)).toBe(3);
  });

  it("keeps the invisible hit target larger than the visible dot", () => {
    expect(CROP_HANDLE_HIT_SIZE).toBeGreaterThan(CROP_HANDLE_VISIBLE_SIZE);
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
