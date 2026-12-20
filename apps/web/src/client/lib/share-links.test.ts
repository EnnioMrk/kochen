import { describe, expect, it } from "vitest";
import { reusableShareLink } from "./share-links";

const base = {
  id: "11111111-1111-4111-8111-111111111111",
  createdAt: "2026-01-03T10:00:00.000Z",
  revokedAt: null,
};

describe("reusableShareLink", () => {
  it("returns an active link with a URL so reopening the dialog reuses it", () => {
    const url = "https://rezeptor.ennio.vip/r/abc?link=token";
    expect(reusableShareLink([{ ...base, url }])).toEqual({ ...base, url });
  });

  it("ignores a link without a URL", () => {
    expect(reusableShareLink([{ ...base, url: null }])).toBeNull();
  });

  it("ignores a revoked link even when a URL is present", () => {
    expect(
      reusableShareLink([
        { ...base, url: "https://rezeptor.ennio.vip/r/abc?link=token", revokedAt: "2026-01-04T10:00:00.000Z" },
      ]),
    ).toBeNull();
  });

  it("returns the newest usable link first", () => {
    const links = [
      { ...base, id: "new", url: null },
      { ...base, id: "usable", url: "https://rezeptor.ennio.vip/r/abc?link=newer" },
      { ...base, id: "older", url: "https://rezeptor.ennio.vip/r/abc?link=older" },
    ];
    expect(reusableShareLink(links)?.id).toBe("usable");
  });

  it("returns null when there are no links", () => {
    expect(reusableShareLink([])).toBeNull();
  });
});
