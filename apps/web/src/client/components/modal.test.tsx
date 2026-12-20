// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Modal } from "./ui";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  // A Card uses backdrop-filter, which traps a fixed child in its own box.
  container.style.backdropFilter = "blur(8px)";
  Object.defineProperty(window, "scrollY", { configurable: true, value: 200 });
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
});

afterEach(() => {
  if (root) flushSync(() => root.unmount());
  root = undefined as unknown as Root;
  container.remove();
  document.body.removeAttribute("style");
  document.documentElement.removeAttribute("style");
  vi.restoreAllMocks();
});

function renderModal(open: boolean) {
  root ??= createRoot(container);
  flushSync(() => {
    root.render(
      <Modal open={open} onClose={() => undefined} title="Foto bearbeiten" fill>
        <p>Inhalt</p>
      </Modal>,
    );
  });
}

describe("Modal", () => {
  it("mounts on body so a filtered ancestor cannot trap the dialog", () => {
    renderModal(true);
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(container.contains(dialog)).toBe(false);
    expect(dialog?.parentElement?.parentElement).toBe(document.body);
    expect(document.body.style.position).toBe("fixed");
    expect(document.documentElement.style.overflow).toBe("hidden");
  });

  it("releases the page scroll on unmount", () => {
    renderModal(true);
    renderModal(false);
    expect(document.body.style.position).toBe("");
    expect(document.documentElement.style.overflow).toBe("");
    expect(window.scrollTo).toHaveBeenCalledWith(0, 200);
  });
});
