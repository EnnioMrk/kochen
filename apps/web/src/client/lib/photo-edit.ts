/**
 * Geometry and naming for the photo editor. The canvas work lives in
 * `components/capture/PhotoEditor.tsx`; these functions are pure so they can
 * be tested without a browser.
 */

export type PhotoPoint = { x: number; y: number };

export type CropRect = { x: number; y: number; width: number; height: number };

/** The smallest useful crop, in image pixels. */
export const MIN_CROP_PX = 16;

/** The browser never sends more pixels than this to the editor. */
export const MAX_EDIT_EDGE = 2560;

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** A normalized rectangle between two corner points. */
export function rectFromPoints(a: PhotoPoint, b: PhotoPoint): CropRect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

/** The whole image as a crop rectangle. */
export function fullCrop(width: number, height: number): CropRect {
  return { x: 0, y: 0, width: Math.max(0, width), height: Math.max(0, height) };
}

/**
 * Fit a rectangle into the box that is visible on screen. It keeps the aspect
 * ratio and never enlarges a small image.
 */
export function fitInside(
  width: number,
  height: number,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  if (width <= 0 || height <= 0 || maxWidth <= 0 || maxHeight <= 0) {
    return { width: 0, height: 0 };
  }
  const scale = Math.min(maxWidth / width, maxHeight / height, 1);
  return { width: width * scale, height: height * scale };
}

/**
 * Clamp a rectangle to the image. Rounds to whole pixels, so the canvas
 * receives clean values. Returns null when the result would be too small.
 */
export function clampCrop(
  rect: CropRect,
  width: number,
  height: number,
  min = MIN_CROP_PX,
): CropRect | null {
  if (width <= 0 || height <= 0) return null;
  const left = clamp(rect.x, 0, width);
  const top = clamp(rect.y, 0, height);
  const right = clamp(rect.x + rect.width, left, width);
  const bottom = clamp(rect.y + rect.height, top, height);
  const x = Math.round(left);
  const y = Math.round(top);
  const cropWidth = Math.min(width, Math.round(right)) - x;
  const cropHeight = Math.min(height, Math.round(bottom)) - y;
  if (cropWidth < min || cropHeight < min) return null;
  return { x, y, width: cropWidth, height: cropHeight };
}

/**
 * The type written for an edited photo. JPEG, PNG and WebP stay themselves;
 * every other input (HEIC, GIF, unknown) becomes JPEG.
 */
export function outputMime(sourceType: string): "image/jpeg" | "image/png" | "image/webp" {
  const type = sourceType.trim().toLowerCase();
  if (type === "image/png") return "image/png";
  if (type === "image/webp") return "image/webp";
  return "image/jpeg";
}

/** A file name that matches the written type. */
export function outputName(name: string, mime: string): string {
  const base = name.replace(/\.[^./\\]+$/, "").trim() || "foto";
  const extension = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
  return `${base}.${extension}`;
}
