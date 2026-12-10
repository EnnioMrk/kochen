import { PHOTO_MAX_INPUT_PIXELS } from "@rezeptor/contracts";
import { derivedKey, getObject, putObject } from "./media";

/** A list card is at most about 400 CSS pixels wide. 640 covers a 2x screen. */
const CARD_WIDTH = 640;
const CARD_HEIGHT = 480;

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

/**
 * Build the card copy for one stored photo and return its key. The source
 * object is never changed or removed.
 */
export async function ensureCard(key: string): Promise<string> {
  const cardKey = derivedKey(key, "card", "webp");
  const bytes = await getObject(key);
  const card = await renderCardImage(bytes);
  await putObject(cardKey, card, "image/webp");
  return cardKey;
}
