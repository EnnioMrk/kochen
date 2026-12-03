import { describe, expect, it } from "vitest";
import { requestFor, type AccessRequest } from "./platform";

function request(patch: Partial<AccessRequest> & { id: string }): AccessRequest {
  return {
    projectId: "project-kochen",
    projectSlug: "kochen",
    status: "pending",
    message: "",
    note: null,
    createdAt: "2026-01-01T10:00:00.000Z",
    decidedAt: null,
    ...patch,
  };
}

describe("requestFor", () => {
  it("keeps a pending request on the waiting screen, even above a newer answer", () => {
    const found = requestFor(
      [
        request({ id: "old", status: "pending", createdAt: "2026-01-01T10:00:00.000Z" }),
        request({ id: "new", status: "denied", createdAt: "2026-02-01T10:00:00.000Z" }),
      ],
      "kochen",
    );
    expect(found?.id).toBe("old");
  });

  it("ignores another project's request", () => {
    const found = requestFor(
      [request({ id: "other", projectSlug: "domain-finder" })],
      "kochen",
    );
    expect(found).toBeNull();
  });

  it("falls back to the latest answer so a denied person sees why", () => {
    const found = requestFor(
      [
        request({ id: "denied", status: "denied", createdAt: "2026-02-01T10:00:00.000Z" }),
        request({ id: "approved", status: "approved", createdAt: "2026-01-01T10:00:00.000Z" }),
      ],
      "kochen",
    );
    expect(found?.id).toBe("denied");
  });
});
