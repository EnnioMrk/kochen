import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { createPortal, flushSync } from "react-dom";
import { ArrowUp, X } from "lucide-react";
import { cn } from "../lib/utils";

/**
 * Floating entry point for the Rezeptor AI agent.
 * The icon is a chef's toque with a solid sparkle in place of the upper-right
 * puff: cooking plus AI. A click opens the agent composer as a paper card that
 * unfolds from the button while the sparkle flies to the panel header.
 */
export function showsAgentButton(pathname: string): boolean {
  if (pathname === "/" || pathname === "/entdecken" || pathname === "/einkauf") return true;
  return /^\/rezept\/[^/]+\/?$/.test(pathname);
}

const SPARKLE_PATH =
  "M18.7 1.6C19.28 3.39 20.18 4.6 22.6 5.5C20.81 6.08 19.6 6.98 18.7 9.4C18.12 7.61 17.22 6.4 14.8 5.5C16.59 4.92 17.8 4.02 18.7 1.6Z";

export function AgentIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5.5 20.1V15.4C3.7 15.4 3 13.8 3 12 3 10.1 4.1 8.5 6 8 6.4 5.9 8 4.6 9.8 4.6c1.3 0 2.3.9 2.7 2.4.8 1.6 2.4 2.8 3.1 4.4.4 1 .2 2.4-.2 4V20.1a1.4 1.4 0 0 1-1.4 1.4H6.9a1.4 1.4 0 0 1-1.4-1.4Z" />
      <path d="M5.5 17.2h10" />
      <path d={SPARKLE_PATH} fill="currentColor" stroke="none" />
    </svg>
  );
}

type Message = { role: "agent" | "user"; text: string };

let blobFilterCount = 0;

/**
 * A single organic blob grows out of the exact button circle, fills the main
 * area, then dissolves to reveal the composer. The close runs the same shape
 * back into the button. No particles, only the blob and the panel swap.
 */
function playBlob(
  button: DOMRect,
  area: DOMRect,
  direction: "open" | "close",
  onCovered: () => void,
): () => void {
  const w = Math.max(1, area.width);
  const h = Math.max(1, area.height);
  const cx = button.left + button.width / 2 - area.left;
  const cy = button.top + button.height / 2 - area.top;
  if (!button.width || !area.width || !area.height) {
    onCovered();
    return () => {};
  }

  const NS = "http://www.w3.org/2000/svg";
  const wrapper = document.createElement("div");
  wrapper.setAttribute("aria-hidden", "true");
  wrapper.style.cssText = [
    "position:fixed",
    `left:${area.left}px`,
    `top:${area.top}px`,
    `width:${w}px`,
    `height:${h}px`,
    "z-index:65",
    "pointer-events:none",
    "overflow:hidden",
  ].join(";");

  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.style.display = "block";

  const filterId = `agent-blob-${++blobFilterCount}`;
  const defs = document.createElementNS(NS, "defs");
  defs.innerHTML = `
    <filter id="${filterId}" x="-25%" y="-25%" width="150%" height="150%" color-interpolation-filters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency="0.014 0.018" numOctaves="2" seed="7" result="noise" />
      <feDisplacementMap in="SourceGraphic" in2="noise" scale="30" xChannelSelector="R" yChannelSelector="G" result="warped" />
      <feGaussianBlur in="warped" stdDeviation="7" result="blur" />
      <feColorMatrix in="blur" mode="matrix"
        values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -11" />
    </filter>`;
  svg.appendChild(defs);

  const circle = document.createElementNS(NS, "circle");
  const r0 = Math.max(20, button.width / 2);
  circle.setAttribute("cx", String(cx));
  circle.setAttribute("cy", String(cy));
  circle.setAttribute("r", String(r0));
  circle.setAttribute("fill", "var(--color-brand)");
  circle.setAttribute("filter", `url(#${filterId})`);
  circle.style.transformBox = "fill-box";
  circle.style.transformOrigin = "center";
  svg.appendChild(circle);

  const coverTransform = `translate(${w / 2 - cx}px, ${h / 2 - cy}px) scale(${(Math.hypot(w, h) * 1.12) / r0})`;
  const startTransform = "translate(0px, 0px) scale(1)";
  const ease = "cubic-bezier(0.32, 0.72, 0, 1)";
  const animations: Animation[] = [];

  let coverAt: number;
  let total: number;

  if (direction === "open") {
    total = 560;
    coverAt = 290;
    animations.push(
      circle.animate(
        [
          { transform: startTransform, offset: 0 },
          { transform: coverTransform, offset: 1 },
        ],
        { duration: 480, easing: ease, fill: "both" },
      ),
      wrapper.animate(
        [
          { opacity: 1, offset: 0 },
          { opacity: 1, offset: coverAt / total },
          { opacity: 0, offset: 1 },
        ],
        { duration: total, fill: "both" },
      ),
    );
  } else {
    total = 460;
    coverAt = 170;
    animations.push(
      circle.animate(
        [
          { transform: coverTransform, offset: 0 },
          { transform: coverTransform, offset: 0.34 },
          { transform: startTransform, offset: 1 },
        ],
        { duration: total, easing: ease, fill: "both" },
      ),
      wrapper.animate(
        [
          { opacity: 0, offset: 0 },
          { opacity: 1, offset: 0.34 },
          { opacity: 1, offset: 0.9 },
          { opacity: 0, offset: 1 },
        ],
        { duration: total, fill: "both" },
      ),
    );
  }

  wrapper.appendChild(svg);
  document.body.appendChild(wrapper);

  const coverTimer = window.setTimeout(() => onCovered(), coverAt);
  const endTimer = window.setTimeout(() => {
    animations.forEach((animation) => animation.cancel());
    wrapper.remove();
  }, total + 40);

  return () => {
    window.clearTimeout(coverTimer);
    window.clearTimeout(endTimer);
    animations.forEach((animation) => animation.cancel());
    wrapper.remove();
  };
}

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function AgentComposer({
  open,
  onClose,
  panelRef,
  inputRef,
}: {
  open: boolean;
  onClose: () => void;
  panelRef: RefObject<HTMLDivElement | null>;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [viewport, setViewport] = useState(() => ({
    height: window.visualViewport?.height ?? window.innerHeight,
    offsetTop: window.visualViewport?.offsetTop ?? 0,
  }));

  useEffect(() => {
    const vv = window.visualViewport;
    const update = () =>
      setViewport({
        height: vv?.height ?? window.innerHeight,
        offsetTop: vv?.offsetTop ?? 0,
      });
    update();
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      vv?.removeEventListener("resize", update);
      vv?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  const keyboardOpen =
    viewport.height < document.documentElement.clientHeight - 120;
  const bottomInset = keyboardOpen ? "0px" : "var(--bottom-nav-height, 0px)";

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setMessages((list) => [...list, { role: "user", text }]);
    setDraft("");
  }

  return (
    <>
      <div
        data-open={open}
        className="agent-backdrop fixed inset-x-0 top-[var(--top-nav-height,3.5rem)] bottom-[var(--bottom-nav-height,0px)] z-[59] bg-ink/25"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Rezeptor Assistent"
        data-open={open}
        style={{
          top: `calc(var(--top-nav-height, 3.5rem) + ${viewport.offsetTop}px)`,
          height: `calc(${viewport.height}px - var(--top-nav-height, 3.5rem) - ${viewport.offsetTop}px - ${bottomInset})`,
        }}
        className="agent-sheet fixed inset-x-0 z-[60] flex flex-col overflow-hidden border-b border-line bg-paper shadow-xl"
      >
        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand text-on-brand">
            <AgentIcon className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base leading-tight">Rezeptor Assistent</h2>
            <p className="truncate text-xs text-ink-soft">Frag nach Rezepten, Einkauf oder Kochen.</p>
          </div>
          <button
            type="button"
            aria-label="Schließen"
            onClick={onClose}
            className="tap tap-target inline-flex size-9 items-center justify-center rounded-full text-ink-soft transition hover:bg-ink/5 hover:text-ink"
          >
            <X className="size-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3">
          <p className="max-w-[85%] rounded-2xl rounded-bl-md bg-surface px-3 py-2 text-sm text-ink">
            Hallo. Was soll ich für dich kochen oder planen?
          </p>
          {messages.map((message, index) => (
            <p
              key={index}
              className={cn(
                "ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-brand px-3 py-2 text-sm text-on-brand",
              )}
            >
              {message.text}
            </p>
          ))}
        </div>

        <form
          onSubmit={submit}
          className="shrink-0 border-t border-line p-3"
          style={{ paddingBottom: keyboardOpen ? undefined : "calc(0.75rem + var(--safe-bottom))" }}
        >
          <div className="flex items-end gap-2 rounded-2xl border border-line bg-surface px-3 py-2 focus-within:border-brand">
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder="Schreib dem Assistenten …"
              aria-label="Nachricht an den Rezeptor Assistenten"
              className="max-h-28 min-h-8 flex-1 resize-none bg-transparent py-1 text-sm text-ink outline-none placeholder:text-ink-soft"
            />
            <button
              type="submit"
              aria-label="Senden"
              disabled={!draft.trim()}
              className="tap-target inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand transition hover:bg-brand-dark disabled:opacity-40"
            >
              <ArrowUp className="size-4" />
            </button>
          </div>
        </form>
      </div>
    </>
  );
}

export function AgentButton({ pathname }: { pathname: string }) {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const closeTimer = useRef<number | null>(null);
  const focusTimer = useRef<number | null>(null);
  const blobRef = useRef<(() => void) | null>(null);

  const requestClose = useCallback(() => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    if (focusTimer.current) window.clearTimeout(focusTimer.current);
    blobRef.current?.();
    blobRef.current = null;

    const panel = panelRef.current;
    const button = buttonRef.current;
    if (panel && button && !prefersReducedMotion()) {
      blobRef.current = playBlob(
        button.getBoundingClientRect(),
        panel.getBoundingClientRect(),
        "close",
        () => {
          setOpen(false);
          setMounted(false);
        },
      );
      return;
    }

    setOpen(false);
    closeTimer.current = window.setTimeout(() => setMounted(false), 160);
  }, []);

  function openPanel() {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    if (focusTimer.current) {
      window.clearTimeout(focusTimer.current);
      focusTimer.current = null;
    }
    blobRef.current?.();
    blobRef.current = null;
    flushSync(() => setMounted(true));

    const panel = panelRef.current;
    const button = buttonRef.current;
    const reduced = prefersReducedMotion();

    /* Keep the field focused without a keyboard, then arm it just before the
       blob fades so the keypad rise finishes with the composer entrance. */
    const input = inputRef.current;
    if (input) {
      if (reduced) {
        input.focus({ preventScroll: true });
      } else {
        input.readOnly = true;
        input.focus({ preventScroll: true });
        focusTimer.current = window.setTimeout(() => {
          if (!inputRef.current) return;
          inputRef.current.readOnly = false;
          inputRef.current.focus({ preventScroll: true });
        }, 400);
      }
    }

    if (panel && button && !reduced) {
      blobRef.current = playBlob(
        button.getBoundingClientRect(),
        panel.getBoundingClientRect(),
        "open",
        () => setOpen(true),
      );
      return;
    }

    setOpen(true);
  }

  useEffect(() => {
    if (!mounted) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        requestClose();
      }
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [mounted, requestClose]);

  useEffect(
    () => () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
      if (focusTimer.current) window.clearTimeout(focusTimer.current);
      blobRef.current?.();
      blobRef.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!mounted) return;
    const button = buttonRef.current;
    return () => button?.focus({ preventScroll: true });
  }, [mounted]);

  if (!showsAgentButton(pathname)) return null;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label="Rezeptor Assistent"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Rezeptor Assistent"
        onClick={openPanel}
        className={cn(
          "fixed right-[calc(1rem+var(--safe-right))] bottom-[calc(var(--bottom-nav-height,3.875rem)+1rem)] z-50 flex size-12 items-center justify-center rounded-full bg-brand text-on-brand shadow-lg shadow-brand/25 transition duration-150 hover:bg-brand-dark active:scale-95 md:right-[calc(4.75rem+var(--safe-right))] md:bottom-[calc(1.25rem+var(--safe-bottom))]",
          open && "pointer-events-none opacity-0",
        )}
      >
        <AgentIcon className="size-6" />
      </button>
      {mounted
        ? createPortal(
            <AgentComposer
              open={open}
              onClose={requestClose}
              panelRef={panelRef}
              inputRef={inputRef}
            />,
            document.body,
          )
        : null}
    </>
  );
}
