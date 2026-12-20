import { afterEach, describe, expect, it, vi } from "vitest";
import { lockPageScroll } from "./scroll-lock";

function style(): Record<string, string> {
  return { overflow: "", position: "", top: "", left: "", right: "", width: "" };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("lockPageScroll", () => {
  it("keeps the scroll offset and releases every change", () => {
    const bodyStyle = style();
    const rootStyle = style();
    bodyStyle.overflow = "clip";
    bodyStyle.position = "static";
    const scrollTo = vi.fn();
    vi.stubGlobal("document", {
      body: { style: bodyStyle },
      documentElement: { style: rootStyle },
    });
    vi.stubGlobal("window", { scrollY: 240, scrollTo });

    const release = lockPageScroll();

    expect(bodyStyle).toMatchObject({
      overflow: "hidden",
      position: "fixed",
      top: "-240px",
      left: "0",
      right: "0",
      width: "100%",
    });
    expect(rootStyle.overflow).toBe("hidden");

    release();
    release();

    expect(bodyStyle.overflow).toBe("clip");
    expect(bodyStyle.position).toBe("static");
    expect(bodyStyle.top).toBe("");
    expect(bodyStyle.left).toBe("");
    expect(rootStyle.overflow).toBe("");
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith(0, 240);
  });

  it("does nothing without a document", () => {
    const release = lockPageScroll();
    expect(typeof release).toBe("function");
    expect(() => release()).not.toThrow();
  });
});
