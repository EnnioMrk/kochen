import { describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { ApiError, errorResponse, invalid } from "./errors";

vi.mock("@rezeptor/db", () => ({ writeLog: async () => {} }));

function appWith(make: () => unknown) {
  const app = new Hono();
  app.get("/boom", (c) => errorResponse(make(), c));
  return app;
}

describe("errorResponse", () => {
  it("keeps the German text and the code of an ApiError", async () => {
    const response = await appWith(() => invalid("scheme_not_allowed")).request("/boom");
    const body = (await response.json()) as { error: string; code: string; detail?: unknown };
    expect(response.status).toBe(400);
    expect(body.code).toBe("validation_failed");
    expect(body.error).toContain("Eingabe");
    expect(body.detail).toBe("scheme_not_allowed");
  });

  it("hides the cause of an unexpected failure but names a reference", async () => {
    const response = await appWith(() => new Error("connect ECONNREFUSED 10.0.0.5:5432")).request(
      "/boom",
    );
    const body = (await response.json()) as { error: string; code: string; detail?: { ref?: string } };
    expect(response.status).toBe(500);
    expect(body.code).toBe("internal");
    expect(body.error).toContain("versuche es erneut");
    expect(body.error).not.toContain("ECONNREFUSED");
    expect(body.detail?.ref).toMatch(/^[A-Z0-9]{8}$/);
  });

  it("logs the reference with the raw cause", async () => {
    const lines: string[] = [];
    const original = console.error;
    console.error = (value: unknown) => {
      lines.push(String(value));
    };
    try {
      const response = await appWith(() => new Error("kaputt")).request("/boom");
      const body = (await response.json()) as { detail?: { ref?: string } };
      expect(lines.at(-1)).toContain("kaputt");
      expect(lines.at(-1)).toContain(body.detail?.ref ?? "missing");
    } finally {
      console.error = original;
    }
  });

  it("keeps a conflict message that the server wrote for the person", async () => {
    const response = await appWith(
      () => new ApiError("conflict", 409, "Ein privates Rezept lässt sich nicht teilen."),
    ).request("/boom");
    const body = (await response.json()) as { error: string };
    expect(response.status).toBe(409);
    expect(body.error).toBe("Ein privates Rezept lässt sich nicht teilen.");
  });
});
