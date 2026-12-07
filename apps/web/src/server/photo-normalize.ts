import { PHOTO_DISPLAY_EDGE, PHOTO_MAX_INPUT_PIXELS } from "@rezeptor/contracts";
import { deleteObject, derivedKey, getObject, putObject } from "./media";

/** Extensions the photo inputs accept. Anything else is not a photo. */
const PHOTO_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "heic",
  "heif",
  "gif",
]);

export type NormalizedPhoto = {
  key: string;
  width: number | null;
  height: number | null;
};

function isPhotoKey(key: string): boolean {
  const extension = /\.([a-zA-Z0-9]{1,8})$/.exec(key.trim())?.[1]?.toLowerCase() ?? "";
  return PHOTO_EXTENSIONS.has(extension);
}

/**
 * Downscale an uploaded photo to 1080p and store it as lossless WebP. The raw
 * upload is removed once the derivative exists, so a 50 MB camera photo never
 * reaches the recipe page. A file sharp cannot read stays as uploaded; the
 * attach route then serves the original.
 */
export async function normalizeUploadedPhoto(key: string): Promise<NormalizedPhoto> {
  if (!isPhotoKey(key)) return { key, width: null, height: null };

  try {
    const bytes = await getObject(key);
    const { default: sharp } = await import("sharp");
    const { data, info } = await sharp(bytes, {
      failOn: "none",
      limitInputPixels: PHOTO_MAX_INPUT_PIXELS,
    })
      .rotate()
      .resize({
        width: PHOTO_DISPLAY_EDGE,
        height: PHOTO_DISPLAY_EDGE,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ lossless: true, effort: 4 })
      .toBuffer({ resolveWithObject: true });

    const displayKey = derivedKey(key, String(PHOTO_DISPLAY_EDGE), "webp");
    await putObject(displayKey, data, "image/webp");
    if (displayKey !== key) await deleteObject(key).catch(() => {});
    return { key: displayKey, width: info.width, height: info.height };
  } catch {
    return { key, width: null, height: null };
  }
}
