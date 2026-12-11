import { PHOTO_MAX_INPUT_PIXELS } from "@rezeptor/contracts";
import { derivedKey, getObject, putObject } from "./media";

/** A list card is at most about 400 CSS pixels wide. 640 covers a 2x screen. */
const CARD_WIDTH = 640;
const CARD_HEIGHT = 480;
/** The detail hero. 1280 covers a phone and a laptop without a huge file. */
const DISPLAY_EDGE = 1280;

/**
 * Crop one photo to the card shape. The card is lossy WebP: a 1920 pixel
 * lossless photo is often several megabytes, while the card stays under 100 KB.
 */
export async function renderCardImage(bytes: Uint8Array): Promise<Uint8Array> {
  const { default: sharp } = await import("sharp");
  return sharp(bytes, { failOn: "none", limitInputPixels: PHOTO_MAX_INPUT_PIXELS })
    .rotate()
    .resize(CARD_WIDTH, CARD_HEIGHT, { fit: "cover", position: sharp.strategy.attention })
    .webp({ quality: 80, effort: 4 })
    .toBuffer();
}

/** A lossy screen copy for the detail hero. The lightbox keeps the full image. */
export async function renderDisplayImage(bytes: Uint8Array): Promise<Uint8Array> {
  const { default: sharp } = await import("sharp");
  return sharp(bytes, { failOn: "none", limitInputPixels: PHOTO_MAX_INPUT_PIXELS })
    .rotate()
    .resize({ width: DISPLAY_EDGE, height: DISPLAY_EDGE, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 82, effort: 4 })
    .toBuffer();
}

/**
 * Build the missing copies for one stored photo. The source object is read
 * once and never changed. The full image stays the source of truth.
 */
export async function ensureVariants(
  key: string,
  existing: { cardKey?: string | null; displayKey?: string | null },
): Promise<{ cardKey?: string; displayKey?: string }> {
  const result: { cardKey?: string; displayKey?: string } = {};
  if (existing.cardKey && existing.displayKey) return result;
  const bytes = await getObject(key);
  if (!existing.cardKey) {
    result.cardKey = derivedKey(key, "card", "webp");
    await putObject(result.cardKey, await renderCardImage(bytes), "image/webp");
  }
  if (!existing.displayKey) {
    result.displayKey = derivedKey(key, "display", "webp");
    await putObject(result.displayKey, await renderDisplayImage(bytes), "image/webp");
  }
  return result;
}
