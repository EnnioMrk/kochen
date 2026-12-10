import { readFile } from "node:fs/promises";

const CLIENT_ASSET = /\/assets\/[^/?#]+\.(?:js|css)$/;

let cached: string[] | null = null;

/**
 * The client file names of the running build. A page compares them with the
 * names it loaded; a difference means a newer build is live.
 */
export async function buildAssets(): Promise<string[]> {
  if (cached) return cached;
  const html = await readFile(new URL("../../dist/index.html", import.meta.url), "utf8").catch(() => "");
  const found = new Set<string>();
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const value = match[1] ?? "";
    const path = value.split(/[?#]/, 1)[0] ?? value;
    if (CLIENT_ASSET.test(path)) found.add(path);
  }
  cached = [...found].sort();
  return cached;
}
