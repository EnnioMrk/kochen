import { describe, expect, it } from "vitest";
import { showsAgentButton } from "./AgentButton";

describe("showsAgentButton", () => {
  it("shows on the three homepages and one recipe page", () => {
    expect(showsAgentButton("/")).toBe(true);
    expect(showsAgentButton("/entdecken")).toBe(true);
    expect(showsAgentButton("/einkauf")).toBe(true);
    expect(showsAgentButton("/rezept/abc")).toBe(true);
    expect(showsAgentButton("/rezept/abc/")).toBe(true);
  });

  it("hides on other routes and recipe subpages", () => {
    expect(showsAgentButton("/freunde")).toBe(false);
    expect(showsAgentButton("/rezept/abc/bearbeiten")).toBe(false);
    expect(showsAgentButton("/einstellungen")).toBe(false);
    expect(showsAgentButton("/rezept")).toBe(false);
  });
});
