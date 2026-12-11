import { readFile } from "node:fs/promises";

const CLIENT_ASSET = /\/assets\/[^/?#]+\.(?:js|css)$/;
const MODULE_SCRIPT = /<script[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/g;
const STYLESHEET = /<link[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g;

let cached: string[] | null = null;

/**
 * The client file names of the running build. Only the entry module and the
 * main stylesheet count; the vendor modulepreload links belong to the entry
 * and must not look like a second entry file.
 */
export async function buildAssets(): Promise<string[]> {
  if (cached) return cached;
  const html = await readFile(new URL("../../dist/index.html", import.meta.url), "utf8").catch(() => "");
  const found = new Set<string>();
  const add = (value: string | undefined) => {
    if (!value) return;
    const path = value.split(/[?#]/, 1)[0] ?? value;
    if (CLIENT_ASSET.test(path)) found.add(path);
  };
  for (const match of html.matchAll(MODULE_SCRIPT)) add(match[1]);
  for (const match of html.matchAll(STYLESHEET)) add(match[1]);
  cached = [...found].sort();
  return cached;
}
