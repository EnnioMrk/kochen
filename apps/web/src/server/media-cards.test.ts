import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { renderCardImage, renderDisplayImage } from "./media-cards";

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

  it("keeps the display copy inside 1280 pixels", async () => {
    const source = await sharp({
      create: {
        width: 1920,
        height: 1440,
        channels: 3,
        background: { r: 63, g: 93, b: 99 },
      },
    })
      .jpeg({ quality: 90 })
      .toBuffer();

    const display = await renderDisplayImage(source);
    const meta = await sharp(display).metadata();
    expect(meta.width).toBe(1280);
    expect(meta.height).toBe(960);
    expect(meta.format).toBe("webp");
  });
});
