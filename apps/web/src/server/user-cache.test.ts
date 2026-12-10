import { afterEach, describe, expect, it, vi } from "vitest";
import type { LocalUser } from "./auth";
import { cachedUser, forgetUser, rememberUser } from "./user-cache";

const user = {
  id: "11111111-1111-4111-8111-111111111111",
  platformSub: "sub-1",
  email: "a@example.test",
  name: "Anna Beispiel",
  firstName: "Anna",
  lastName: "Beispiel",
  role: "member",
  avatarUrl: null,
  friendListVisible: true,
  cookingView: "steps",
  tutorialDone: false,
  theme: null,
  deletedAt: null,
} as LocalUser;

afterEach(() => {
  forgetUser("sub-1");
  vi.useRealTimers();
});

describe("user cache", () => {
  it("returns a remembered row", () => {
    rememberUser("sub-1", user);
    expect(cachedUser("sub-1")?.id).toBe(user.id);
  });

  it("drops a row after the ttl", () => {
    vi.useFakeTimers();
    rememberUser("sub-1", user);
    vi.advanceTimersByTime(30_001);
    expect(cachedUser("sub-1")).toBeNull();
  });

  it("forgets one row on a write", () => {
    rememberUser("sub-1", user);
    forgetUser("sub-1");
    expect(cachedUser("sub-1")).toBeNull();
  });
});
