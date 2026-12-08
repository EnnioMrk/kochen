import { describe, expect, it } from "vitest";
import { archiveSnapshotUrl, looksBlocked } from "../fetch-source";

/**
 * A blocked page can answer 200 with a challenge. The worker must not parse it
 * as a recipe, and must not treat a normal page as blocked just because its
 * text happens to contain a refusal sentence in a comment.
 */
describe("bot wall detection", () => {
  it("recognizes a Cloudflare challenge in English and German", () => {
    expect(looksBlocked("<html><head><title>Just a moment...</title></head></html>")).toBe(true);
    expect(looksBlocked("<html><head><title>Nur einen Moment…</title></head></html>")).toBe(true);
    expect(
      looksBlocked(
        '<html><head><title>Allrecipes</title><script>window._cf_chl_opt={cvId:"3"}</script></head></html>',
      ),
    ).toBe(true);
  });

  it("recognizes a PerimeterX refusal", () => {
    expect(
      looksBlocked(
        "<html><head><title>Access to this page has been denied.</title></head><body></body></html>",
      ),
    ).toBe(true);
  });

  it("does not flag a real recipe page", () => {
    const page = `<html><head><title>World's Best Lasagna</title>
<script type="application/ld+json">{"@type":"Recipe","name":"Lasagna"}</script></head>
<body><p>Access to this page has been denied in some countries, our support says.</p></body></html>`;
    expect(looksBlocked(page)).toBe(false);
  });
});

describe("archive snapshot url", () => {
  it("asks for the unmodified page, without the archive toolbar", () => {
    expect(
      archiveSnapshotUrl(
        "http://web.archive.org/web/20261124204026/https://www.allrecipes.com/recipe/23600/worlds-best-lasagna/",
      ),
    ).toBe(
      "https://web.archive.org/web/20261124204026id_/https://www.allrecipes.com/recipe/23600/worlds-best-lasagna/",
    );
  });

  it("replaces a modifier that is already present", () => {
    expect(
      archiveSnapshotUrl("https://web.archive.org/web/20250820233935js_/https://example.com/r"),
    ).toBe("https://web.archive.org/web/20250820233935id_/https://example.com/r");
  });

  it("rejects an address that is not a snapshot", () => {
    expect(archiveSnapshotUrl("https://example.com/web/20250820233935/https://example.com/r")).toBe(
      null,
    );
  });
});
