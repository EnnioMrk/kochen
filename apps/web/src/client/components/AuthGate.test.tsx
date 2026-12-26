// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { redeem } = vi.hoisted(() => ({ redeem: vi.fn() }));

vi.mock("../lib/api", () => ({
  ApiError: class ApiError extends Error {
    constructor(
      readonly code: string,
      message: string,
      readonly status = 400,
      readonly detail?: unknown,
    ) {
      super(message);
    }
  },
  redeemAccessInvite: redeem,
  setDevToken: vi.fn(),
}));

vi.mock("../lib/platform", () => ({
  accessState: vi.fn(async () => ({ projects: [], requests: [] })),
  login: vi.fn(),
  logout: vi.fn(async () => undefined),
  PlatformError: class PlatformError extends Error {
    constructor(
      readonly status: number,
      message: string,
      readonly code?: string,
    ) {
      super(message);
    }
  },
  PROJECT: "kochen",
  requestAccess: vi.fn(),
  requestFor: () => null,
  resendVerification: vi.fn(),
  session: vi.fn(async () => ({ user: null })),
  signup: vi.fn(),
  verifyCode: vi.fn(),
  clearToken: vi.fn(),
  accessPushKey: vi.fn(async () => ({ enabled: false })),
  subscribeAccessPush: vi.fn(),
  unsubscribeAccessPush: vi.fn(),
}));

vi.mock("../lib/password", () => ({
  PASSWORD_MIN_SCORE: 2,
  estimatePassword: () => ({ score: null, label: "", tone: "muted", hint: null, strongEnough: false }),
  loadPasswordChecker: async () => null,
}));

import { AuthGate } from "./AuthGate";
import { ApiError } from "../lib/api";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  sessionStorage.clear();
  redeem.mockReset();
});

afterEach(() => {
  flushSync(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function settle() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  flushSync(() => undefined);
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  flushSync(() => undefined);
}

async function renderGate(code: string | undefined, path = "/e/ABCD-2345") {
  flushSync(() => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="*" element={<AuthGate code={code} onRetry={() => undefined} />} />
        </Routes>
      </MemoryRouter>,
    );
  });
  await settle();
}

function inviteField(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Einladungscode"]');
  expect(input).not.toBeNull();
  return input!;
}

describe("AuthGate invite link", () => {
  it("keeps the URL code and seeds the field when auto-redeem fails", async () => {
    redeem.mockRejectedValueOnce(new ApiError("not_found", "Dieser Einladungscode ist ungültig.", 404));

    await renderGate("not_member");

    expect(redeem).toHaveBeenCalledTimes(1);
    expect(redeem).toHaveBeenCalledWith("ABCD-2345");
    expect(document.body.textContent).toContain("Zugang anfragen");
    expect(inviteField().value).toBe("ABCD-2345");
    expect(inviteField().maxLength).toBe(80);
  });

  it("does not redeem before auth, then redeems and preserves the code after auth", async () => {
    redeem.mockRejectedValueOnce(new ApiError("not_found", "Dieser Einladungscode ist ungültig.", 404));

    await renderGate("unauthenticated");
    expect(redeem).not.toHaveBeenCalled();

    await renderGate("not_member");

    expect(redeem).toHaveBeenCalledTimes(1);
    expect(redeem).toHaveBeenCalledWith("ABCD-2345");
    expect(inviteField().value).toBe("ABCD-2345");
  });

  it("allows a full invite link in the field", async () => {
    redeem.mockRejectedValueOnce(new ApiError("not_found", "Dieser Einladungscode ist ungültig.", 404));

    await renderGate("not_member");

    const input = inviteField();
    expect(input.maxLength).toBeGreaterThanOrEqual("https://rezeptor.ennio.vip/e/WXYZ-6789".length);
  });
});
