// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Stars } from "./ui";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  flushSync(() => root?.unmount());
  root = undefined as unknown as Root;
  container.remove();
});

function render(value: number | null, onChange?: (stars: number) => void) {
  flushSync(() => {
    root ??= createRoot(container);
    root.render(<Stars value={value} size={26} onChange={onChange} />);
  });
}

describe("Stars", () => {
  it("stays interactive without a stored rating so a blocked attempt can show feedback", () => {
    const onChange = vi.fn();
    render(null, onChange);
    const slider = container.querySelector<HTMLElement>('[role="slider"][aria-label="Bewertung"]');
    expect(slider).not.toBeNull();
    expect(slider?.getAttribute("aria-valuenow")).toBe("0.5");
    flushSync(() => {
      slider?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith(0.5);
  });
});
