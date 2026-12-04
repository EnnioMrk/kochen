import { describe, expect, it } from "vitest";
import { codeMessage, requestFor, type AccessRequest } from "./platform";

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

describe("codeMessage", () => {
  it("names the confirmation step for a request from an unconfirmed address", () => {
    expect(codeMessage("email_unverified")).toBe("Bestätige zuerst deine E-Mail-Adresse.");
  });

  it("keeps the number of tries from the platform message", () => {
    expect(codeMessage("code_wrong", "That code is not right. 4 tries left.")).toBe(
      "Der Code stimmt nicht. Noch 4 Versuche.",
    );
    expect(codeMessage("code_wrong", "That code is not right. 1 try left.")).toBe(
      "Der Code stimmt nicht. Noch 1 Versuch.",
    );
  });

  it("reads the mail cooldown and spent codes", () => {
    expect(codeMessage("cooldown")).toBe("Warte eine Minute, bevor du eine neue E-Mail anforderst.");
    expect(codeMessage("code_spent")).toBe("Der Code ist verbraucht. Fordere eine neue E-Mail an.");
    expect(codeMessage("no_code")).toBe("Es liegt kein Code vor. Fordere eine neue E-Mail an.");
  });

  it("leaves other codes to the status text", () => {
    expect(codeMessage("something_else", "Hm.")).toBeNull();
  });
});
