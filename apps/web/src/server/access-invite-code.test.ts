import { describe, expect, it } from "vitest";
import { INVITE_CODE_LENGTH, newInviteCode, normalizeInviteCode } from "./access-invite-code";

describe("access invite code", () => {
  it("makes a grouped code with no look-alike letters", () => {
    for (let index = 0; index < 50; index += 1) {
      const code = newInviteCode();
      expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      expect(code).not.toMatch(/[IO01]/);
    }
  });

  it("reads the same code from every common shape", () => {
    expect(normalizeInviteCode("ABCD-2345")).toBe("ABCD2345");
    expect(normalizeInviteCode("abcd 2345")).toBe("ABCD2345");
    expect(normalizeInviteCode("ABCD2345")).toBe("ABCD2345");
    expect(normalizeInviteCode("/e/ABCD-2345")).toBe("ABCD2345");
    expect(normalizeInviteCode("https://rezeptor.ennio.vip/e/ABCD-2345")).toBe("ABCD2345");
  });

  it("keeps the hash input at eight characters", () => {
    const code = newInviteCode();
    expect(normalizeInviteCode(code)).toHaveLength(INVITE_CODE_LENGTH);
  });
});
