import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

/**
 * Builds the offline shell manifest for `apps/web/public/sw.js`.
 *
 * The client build writes hashed file names into `dist/`. A service worker
 * cannot know those names in advance, so this module reads the finished
 * `dist/`, lists every file the app needs to start, and writes the list and a
 * content hash into `dist/sw.js`.
 *
 * The hash names the shell cache. Two builds with the same files share a
 * cache; a changed file gets a new cache and the old one is dropped.
 */

/** Directories the app never needs offline. `og/` holds link preview cards. */
const SKIP_DIRS = new Set(["og"]);
/** The worker script cannot be part of its own precache. */
const SKIP_FILES = new Set(["sw.js"]);

/** The quoted marker in `public/sw.js` becomes the build hash. */
export const SW_VERSION_MARKER = '"__SW_BUILD__"';
/** The bare marker in `public/sw.js` becomes the file list. */
export const SW_PRECACHE_MARKER = "__SW_PRECACHE__";

export type ServiceWorkerBuild = {
  version: string;
  /** URL paths, always starting with `/`. */
  files: string[];
};

async function walk(dir: string, root: string, out: string[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    const rel = relative(root, full).split(sep).join("/");
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(rel.split("/")[0] ?? "")) continue;
      await walk(full, root, out);
    } else if (entry.isFile() && !SKIP_FILES.has(rel)) {
      out.push(rel);
    }
  }
}

/** Every file of a build that belongs in the offline shell, sorted. */
export async function listShellFiles(distDir: string): Promise<string[]> {
  const files: string[] = [];
  await walk(distDir, distDir, files);
  return files.sort().map((file) => `/${file}`);
}

/** One hash over the path and the bytes of every shell file. */
export async function shellVersion(distDir: string, files: string[]): Promise<string> {
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(`${file}\0`);
    hash.update(await readFile(join(distDir, file.replace(/^\//, ""))));
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 12);
}

function replaceOnce(source: string, marker: string, value: string): string {
  const first = source.indexOf(marker);
  if (first === -1) throw new Error(`service worker: marker ${marker} is missing`);
  if (source.indexOf(marker, first + marker.length) !== -1) {
    throw new Error(`service worker: marker ${marker} appears more than once`);
  }
  return source.slice(0, first) + value + source.slice(first + marker.length);
}

/** Fill the two markers of the worker source. A missing marker fails the build. */
export function fillWorkerTemplate(source: string, build: ServiceWorkerBuild): string {
  const withVersion = replaceOnce(source, SW_VERSION_MARKER, JSON.stringify(build.version));
  return replaceOnce(withVersion, SW_PRECACHE_MARKER, JSON.stringify(build.files));
}

/**
 * Read `dist/`, hash it, and write the finished worker to `dist/sw.js`.
 * Vite copied the template from `public/`; this replaces it.
 */
export async function buildServiceWorker(
  distDir: string,
  templateFile: string,
): Promise<ServiceWorkerBuild> {
  const files = await listShellFiles(distDir);
  const version = await shellVersion(distDir, files);
  const source = await readFile(templateFile, "utf8");
  await writeFile(join(distDir, "sw.js"), fillWorkerTemplate(source, { version, files }));
  return { version, files };
}
