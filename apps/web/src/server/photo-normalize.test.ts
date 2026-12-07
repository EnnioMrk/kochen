import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { normalizeUploadedPhoto } from "./photo-normalize";

let dir = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "rezeptor-photo-"));
  process.env.MEDIA_DIR = dir;
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("normalizeUploadedPhoto", () => {
  it("downscales a photo above the old 40 MP guard to 1080p WebP", async () => {
    const folder = "imports/u1/photo/2026-12-07";
    const key = `${folder}/camera.jpg`;
    await mkdir(join(dir, folder), { recursive: true });
    // 42 MP: above the old 40 MP sharp guard that failed the import.
    const source = await sharp({
      create: { width: 7000, height: 6000, channels: 3, background: { r: 30, g: 120, b: 200 } },
    })
      .jpeg({ quality: 92 })
      .toBuffer();
    await writeFile(join(dir, key), source);

    const result = await normalizeUploadedPhoto(key);

    expect(result.key.endsWith("-1920.webp")).toBe(true);
    expect(result.width).toBe(1920);
    expect(result.height).toBeLessThanOrEqual(1920);
    expect(await readdir(join(dir, folder))).toEqual(["camera-1920.webp"]);
    const meta = await sharp(join(dir, result.key)).metadata();
    expect(meta.format).toBe("webp");
  });

  it("leaves a non-photo key untouched", async () => {
    const result = await normalizeUploadedPhoto("imports/u1/pdf/2026-12-07/scan.pdf");
    expect(result).toEqual({ key: "imports/u1/pdf/2026-12-07/scan.pdf", width: null, height: null });
  });
});
