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

/**
 * Organic blob polygons for revealing the sheet from the button. The start
 * shape is a wobbly potato around the button centre; the end shape is the
 * exact sheet rectangle. The mid shape twists slightly so the reveal reads
 * like a growing blob, not a plain circle.
 */
type Box = { left: number; top: number; width: number; height: number };

function blobPolygons(button: Box, panel: Box) {
  const count = 96;
  const startCx = button.left + button.width / 2 - panel.left;
  const startCy = button.top + button.height / 2 - panel.top;
  const startRadius = (button.width / 2) * 1.25;
  const endCx = panel.width / 2;
  const endCy = panel.height / 2;
  const endRadius = Math.hypot(panel.width, panel.height) * 0.95;
  const wobble = (angle: number, phase: number) =>
    1 + 0.09 * Math.sin(3 * angle + 0.6 + phase) + 0.05 * Math.cos(5 * angle + phase);

  const startPoints: [number, number][] = [];
  const endPoints: [number, number][] = [];

  for (let i = 0; i < count; i++) {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / count;
    const startW = wobble(angle, 0);
    startPoints.push([
      startCx + startRadius * startW * Math.cos(angle),
      startCy + startRadius * startW * Math.sin(angle),
    ]);
    const endW = wobble(angle, 0.9);
    endPoints.push([
      endCx + endRadius * endW * Math.cos(angle),
      endCy + endRadius * endW * Math.sin(angle),
    ]);
  }

  const format = (points: [number, number][]) =>
    `polygon(${points.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(", ")})`;

  const twist = (10 * Math.PI) / 180;
  const midCx = startCx + (endCx - startCx) * 0.55;
  const midCy = startCy + (endCy - startCy) * 0.55;
  const midPoints = startPoints.map(([sx, sy], index): [number, number] => {
    const [ex, ey] = endPoints[index]!;
    const x = sx + (ex - sx) * 0.55;
    const y = sy + (ey - sy) * 0.55;
    return [
      midCx + (x - midCx) * Math.cos(twist) - (y - midCy) * Math.sin(twist),
      midCy + (x - midCx) * Math.sin(twist) + (y - midCy) * Math.cos(twist),
    ];
  });

  return {
    start: format(startPoints),
    mid: format(midPoints),
    end: format(endPoints),
  };
}

/** SVG mask with a transparent rounded-square hole for the capture button. */
function cutoutMask(
  width: number,
  height: number,
  holeTop: number,
  size: number,
  radius: number,
) {
  const x = width / 2 - size / 2;
  const r = radius;
  const hole =
    `M${x + r} ${holeTop}H${x + size - r}A${r} ${r} 0 0 1 ${x + size} ${holeTop + r}V${holeTop + size - r}A${r} ${r} 0 0 1 ${x + size - r} ${holeTop + size}H${x + r}A${r} ${r} 0 0 1 ${x} ${holeTop + size - r}V${holeTop + r}A${r} ${r} 0 0 1 ${x + r} ${holeTop}Z`;
  const outer = `M0 0H${width}V${height}H0Z`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}'><path fill='white' fill-rule='evenodd' d='${outer} ${hole}'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function AgentComposer({
  open,
  onClose,
  panelRef,
  borderRef,
  inputRef,
  topInset,
  bottomInset,
}: {
  open: boolean;
  onClose: () => void;
  panelRef: RefObject<HTMLDivElement | null>;
  borderRef: RefObject<HTMLDivElement | null>;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  topInset: number;
  bottomInset: number;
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
  const panelBottom = keyboardOpen ? 0 : bottomInset;
  const panelHeight = viewport.height - topInset - viewport.offsetTop - panelBottom;
  /* The capture button is a 44px rounded-2xl square that starts 9px above the
     nav bar. Cut its exact shape out of the sheet and the outline. */
  const panelWidth = document.documentElement.clientWidth;
  const notchMask =
    !keyboardOpen && bottomInset > 0
      ? cutoutMask(panelWidth, panelHeight, panelHeight - 9, 44, 16)
      : undefined;
  const borderNotchMask =
    bottomInset > 0
      ? cutoutMask(panelWidth + 4, panelHeight + 4, panelHeight - 7, 48, 18)
      : undefined;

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
        ref={borderRef}
        aria-hidden="true"
        className="pointer-events-none fixed"
        style={{
          zIndex: 59,
          opacity: 0,
          background: "var(--color-line)",
          maskImage: borderNotchMask,
          WebkitMaskImage: borderNotchMask,
        }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Rezeptor Assistent"
        data-open={open}
        style={{
          top: topInset + viewport.offsetTop,
          height: panelHeight,
          maskImage: notchMask,
          WebkitMaskImage: notchMask,
        }}
        className="agent-sheet fixed inset-x-0 z-[60] flex flex-col overflow-hidden border-b border-line bg-paper shadow-xl"
      >
        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base leading-tight">Rezeptor Assistent</h2>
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
            Hallo. Frag mich nach Rezepten, Kochschritten oder was auf die Einkaufsliste soll.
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
          <div className="flex items-center gap-2 rounded-2xl border border-line bg-surface px-3 py-2 focus-within:border-brand">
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
              className="max-h-28 min-h-8 flex-1 resize-none bg-transparent py-1.5 text-sm text-ink outline-none placeholder:text-ink-soft"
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

export function AgentButton({
  pathname,
  topInset,
  bottomInset,
}: {
  pathname: string;
  topInset: number;
  bottomInset: number;
}) {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [returning, setReturning] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const borderRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const closeTimer = useRef<number | null>(null);
  const focusTimer = useRef<number | null>(null);
  const animRef = useRef<Animation[]>([]);

  const clearAnim = (panel: HTMLDivElement | null, border: HTMLDivElement | null) => {
    animRef.current.forEach((animation) => animation.cancel());
    animRef.current = [];
    if (panel) panel.style.clipPath = "";
    if (border) {
      border.style.clipPath = "";
      border.style.opacity = "0";
    }
  };

  const borderRects = (button: DOMRect, panel: DOMRect) => {
    const inset = 2;
    const borderPanel = {
      left: panel.left - inset,
      top: panel.top - inset,
      width: panel.width + inset * 2,
      height: panel.height + inset * 2,
    };
    const borderButton = {
      left: button.left - inset,
      top: button.top - inset,
      width: button.width + inset * 2,
      height: button.height + inset * 2,
    };
    return { borderPanel, borderButton };
  };

  const finishClose = useCallback(() => {
    setOpen(false);
    setMounted(false);
    setReturning(true);
  }, []);

  const requestClose = useCallback(() => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    if (focusTimer.current) window.clearTimeout(focusTimer.current);

    const panel = panelRef.current;
    const border = borderRef.current;
    const button = buttonRef.current;
    if (panel && button && !prefersReducedMotion()) {
      const panelRect = panel.getBoundingClientRect();
      const buttonRect = button.getBoundingClientRect();
      const computed = window.getComputedStyle(panel).clipPath;
      animRef.current.forEach((animation) => animation.cancel());
      animRef.current = [];
      const { start, mid, end } = blobPolygons(buttonRect, panelRect);
      const from = computed.startsWith("polygon") ? computed : end;
      const { borderPanel, borderButton } = borderRects(buttonRect, panelRect);
      const outer = blobPolygons(borderButton, borderPanel);
      if (border) {
        border.style.left = `${borderPanel.left}px`;
        border.style.top = `${borderPanel.top}px`;
        border.style.width = `${borderPanel.width}px`;
        border.style.height = `${borderPanel.height}px`;
        border.style.opacity = "1";
      }
      panel.style.clipPath = from;
      const ease = "cubic-bezier(0.32, 0.72, 0, 1)";
      const panelAnimation = panel.animate(
        [
          { clipPath: from, opacity: 1, offset: 0 },
          { clipPath: mid, opacity: 1, offset: 0.55 },
          { clipPath: start, opacity: 0, offset: 1 },
        ],
        { duration: 460, easing: ease, fill: "both" },
      );
      const borderAnimation = border?.animate(
        [
          { clipPath: outer.end, opacity: 1, offset: 0 },
          { clipPath: outer.mid, opacity: 1, offset: 0.55 },
          { clipPath: outer.start, opacity: 1, offset: 0.88 },
          { clipPath: outer.start, opacity: 0, offset: 1 },
        ],
        { duration: 460, easing: ease, fill: "both" },
      );
      animRef.current = borderAnimation
        ? [panelAnimation, borderAnimation]
        : [panelAnimation];
      panelAnimation.onfinish = finishClose;
      closeTimer.current = window.setTimeout(finishClose, 500);
      return;
    }

    setOpen(false);
    closeTimer.current = window.setTimeout(() => {
      setMounted(false);
      setReturning(true);
    }, 160);
  }, [finishClose]);

  function openPanel() {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    if (focusTimer.current) {
      window.clearTimeout(focusTimer.current);
      focusTimer.current = null;
    }
    animRef.current.forEach((animation) => animation.cancel());
    animRef.current = [];
    const reduced = prefersReducedMotion();

    flushSync(() => {
      setReturning(false);
      setMounted(true);
      setOpen(true);
    });

    const panel = panelRef.current;
    const border = borderRef.current;
    const button = buttonRef.current;
    const input = inputRef.current;

    /* Keep the field focused without a keyboard, then arm it just before the
       blob finishes so the keypad rise finishes with the reveal. */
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
        }, 1400);
      }
    }

    if (panel && button && !reduced) {
      const panelRect = panel.getBoundingClientRect();
      const buttonRect = button.getBoundingClientRect();
      const { start, mid, end } = blobPolygons(buttonRect, panelRect);
      const { borderPanel, borderButton } = borderRects(buttonRect, panelRect);
      const outer = blobPolygons(borderButton, borderPanel);
      if (border) {
        border.style.left = `${borderPanel.left}px`;
        border.style.top = `${borderPanel.top}px`;
        border.style.width = `${borderPanel.width}px`;
        border.style.height = `${borderPanel.height}px`;
        border.style.opacity = "1";
      }
      panel.style.clipPath = start;
      const duration = 1400;
      const panelAnimation = panel.animate(
        [
          {
            clipPath: start,
            offset: 0,
            easing: "cubic-bezier(0.32, 0.72, 0, 1)",
          },
          {
            clipPath: mid,
            offset: 0.5,
            easing: "cubic-bezier(0.23, 1, 0.32, 1)",
          },
          { clipPath: end, offset: 1 },
        ],
        { duration, fill: "both" },
      );
      const borderAnimation = border?.animate(
        [
          {
            clipPath: outer.start,
            offset: 0,
            easing: "cubic-bezier(0.32, 0.72, 0, 1)",
          },
          {
            clipPath: outer.mid,
            offset: 0.5,
            easing: "cubic-bezier(0.23, 1, 0.32, 1)",
          },
          { clipPath: outer.end, offset: 1 },
        ],
        { duration, fill: "both" },
      );
      const borderFade = border?.animate(
        [
          { opacity: 1, offset: 0 },
          { opacity: 1, offset: 0.92 },
          { opacity: 0, offset: 1 },
        ],
        { duration, fill: "both" },
      );
      animRef.current = borderAnimation && borderFade
        ? [panelAnimation, borderAnimation, borderFade]
        : [panelAnimation];
      panelAnimation.onfinish = () => {
        clearAnim(panel, border);
      };
    }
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
      animRef.current.forEach((animation) => animation.cancel());
      animRef.current = [];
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
          "fixed right-[calc(1rem+var(--safe-right))] bottom-[calc(var(--bottom-nav-height,3.875rem)+1rem)] z-50 flex size-12 items-center justify-center rounded-full border border-line bg-surface text-ink-soft shadow-xl shadow-ink/15 md:right-[calc(4.75rem+var(--safe-right))] md:bottom-[calc(1.25rem+var(--safe-bottom))]",
          open && "pointer-events-none opacity-0",
          returning && !open && "agent-fab-in",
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
              borderRef={borderRef}
              inputRef={inputRef}
              topInset={topInset}
              bottomInset={bottomInset}
            />,
            document.body,
          )
        : null}
    </>
  );
}
