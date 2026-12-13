import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildServiceWorker,
  fillWorkerTemplate,
  listShellFiles,
  shellVersion,
  SW_PRECACHE_MARKER,
  SW_VERSION_MARKER,
} from "./sw-precache";

let dir = "";

const TEMPLATE = `const BUILD = ${SW_VERSION_MARKER};
const PRECACHE = ${SW_PRECACHE_MARKER};
`;

async function file(path: string, body: string): Promise<void> {
  const target = join(dir, path);
  await mkdir(join(target, ".."), { recursive: true });
  await writeFile(target, body);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "sw-precache-"));
  await file("index.html", "<html></html>");
  await file("assets/index-AAA.js", "console.log(1)");
  await file("fonts/inter.woff2", "font");
  await file("og/card.jpg", "card");
  await file("sw.js", TEMPLATE);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("listShellFiles", () => {
  it("lists the shell and skips preview cards and the worker itself", async () => {
    expect(await listShellFiles(dir)).toEqual([
      "/assets/index-AAA.js",
      "/fonts/inter.woff2",
      "/index.html",
    ]);
  });
});

describe("shellVersion", () => {
  it("is stable for the same bytes and changes with a file", async () => {
    const files = await listShellFiles(dir);
    const first = await shellVersion(dir, files);
    expect(await shellVersion(dir, files)).toBe(first);

    await file("assets/index-AAA.js", "console.log(2)");
    expect(await shellVersion(dir, files)).not.toBe(first);
  });
});

describe("fillWorkerTemplate", () => {
  it("writes the hash and the file list into the markers", () => {
    const out = fillWorkerTemplate(TEMPLATE, { version: "abc123abc123", files: ["/index.html"] });
    expect(out).toContain('const BUILD = "abc123abc123";');
    expect(out).toContain('const PRECACHE = ["/index.html"];');
    expect(out).not.toContain(SW_PRECACHE_MARKER);
  });

  it("fails the build when a marker is missing", () => {
    expect(() => fillWorkerTemplate("const x = 1;", { version: "v", files: [] })).toThrow();
  });

  it("fails the build when a marker appears twice", () => {
    const source = `const a = ${SW_PRECACHE_MARKER};\nconst b = ${SW_PRECACHE_MARKER};`;
    expect(() => fillWorkerTemplate(source, { version: "v", files: [] })).toThrow();
  });
});

describe("buildServiceWorker", () => {
  it("writes a finished worker into dist", async () => {
    const template = join(dir, "sw.js");
    const build = await buildServiceWorker(dir, template);
    const out = await readFile(join(dir, "sw.js"), "utf8");
    expect(out).toContain(JSON.stringify(build.version));
    expect(out).toContain(JSON.stringify(build.files));
    expect(build.files).toContain("/index.html");
  });
});
