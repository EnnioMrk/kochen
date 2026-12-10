import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { renderCardImage } from "./media-cards";

describe("card image", () => {
  it("crops a photo to 640 by 480 WebP", async () => {
    const source = await sharp({
      create: {
        width: 1920,
        height: 1440,
        channels: 3,
        background: { r: 180, g: 85, b: 45 },
      },
    })
      .jpeg({ quality: 90 })
      .toBuffer();

    const card = await renderCardImage(source);
    const meta = await sharp(card).metadata();
    expect(meta.width).toBe(640);
    expect(meta.height).toBe(480);
    expect(meta.format).toBe("webp");
    expect(card.byteLength).toBeLessThan(source.byteLength);
  });
});
