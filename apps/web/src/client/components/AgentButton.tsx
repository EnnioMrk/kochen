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

/** Detach the icon's sparkle and fly it from the button to the panel header. */
function flySparkle(button: HTMLElement | null, target: HTMLElement | null) {
  if (!button || !target) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const from = button.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  if (!from.width || !to.width) return;

  const node = document.createElement("span");
  node.setAttribute("aria-hidden", "true");
  node.style.cssText = [
    "position:fixed",
    "z-index:70",
    "pointer-events:none",
    "color:var(--color-brand)",
    `left:${from.left + from.width / 2 - 11}px`,
    `top:${from.top + from.height / 2 - 11}px`,
    "width:22px",
    "height:22px",
  ].join(";");
  node.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="${SPARKLE_PATH}"/></svg>`;
  document.body.appendChild(node);

  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);
  const animation = node.animate(
    [
      { transform: "translate(0, 0) scale(1.15) rotate(0deg)", opacity: 1 },
      {
        transform: `translate(${dx * 0.62}px, ${dy * 0.36 - 20}px) scale(0.95) rotate(45deg)`,
        opacity: 1,
        offset: 0.55,
      },
      { transform: `translate(${dx}px, ${dy}px) scale(0.72) rotate(90deg)`, opacity: 0 },
    ],
    {
      duration: 320,
      delay: 0,
      easing: "cubic-bezier(0.23, 1, 0.32, 1)",
      fill: "both",
    },
  );
  animation.onfinish = () => node.remove();
  animation.oncancel = () => node.remove();
}

let gooFilterCount = 0;

/**
 * A gooey sauce splash blooms out of the exact button circle, swallows the
 * main area, and drains back into the button. While it hides the swap, the
 * panel appears or disappears behind the splash. Sparkles and steam ride the
 * splash like a dish landing on the pass.
 */
function playSplash(
  button: DOMRect,
  area: DOMRect,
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

  const filterId = `agent-goo-${++gooFilterCount}`;
  const defs = document.createElementNS(NS, "defs");
  defs.innerHTML = `
    <filter id="${filterId}" x="-30%" y="-30%" width="160%" height="160%" color-interpolation-filters="sRGB">
      <feGaussianBlur in="SourceGraphic" stdDeviation="16" result="blur" />
      <feColorMatrix in="blur" mode="matrix"
        values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 28 -13" result="goo" />
    </filter>`;
  svg.appendChild(defs);

  const animations: Animation[] = [];
  const duration = 640;
  const coverAt = 300;

  function circle(r: number): SVGCircleElement {
    const el = document.createElementNS(NS, "circle");
    el.setAttribute("cx", String(cx));
    el.setAttribute("cy", String(cy));
    el.setAttribute("r", String(r));
    el.style.transformBox = "fill-box";
    el.style.transformOrigin = "center";
    return el;
  }

  /* Liquid body: one main blob covers the area; satellites bulge and split
     off as gooey lobes, then all of them drain back into the button. */
  const goo = document.createElementNS(NS, "g");
  goo.setAttribute("filter", `url(#${filterId})`);
  goo.setAttribute("fill", "var(--color-brand)");

  const r0 = Math.max(20, button.width / 2);
  const expand = [
    { transform: "translate(0px, 0px) scale(1)", offset: 0 },
    { transform: "translate(0px, 0px) scale(1.18)", offset: 0.08 },
    {
      transform: `translate(${w / 2 - cx}px, ${h / 2 - cy}px) scale(${(Math.hypot(w, h) * 1.1) / r0})`,
      offset: 0.47,
    },
    {
      transform: `translate(${w / 2 - cx}px, ${h / 2 - cy}px) scale(${(Math.hypot(w, h) * 1.1) / r0})`,
      offset: 0.58,
    },
    { transform: "translate(0px, 0px) scale(1)", offset: 1 },
  ];
  const main = circle(r0);
  goo.appendChild(main);
  animations.push(
    main.animate(expand, {
      duration,
      easing: "cubic-bezier(0.32, 0.72, 0, 1)",
      fill: "both",
    }),
  );

  const angles = [-2.55, -1.95, -1.25, -0.55, 0.2, 2.85];
  const radii = [14, 10, 15, 11, 13, 9];
  angles.forEach((angle, i) => {
    const rad = radii[i]!;
    const dist = (Math.min(w, h) / 2) * (0.55 + (i % 3) * 0.12);
    const tx = cx + Math.cos(angle) * dist * 1.35;
    const ty = cy + Math.sin(angle) * dist;
    const lobe = circle(rad);
    goo.appendChild(lobe);
    const delay = 12 + i * 14;
    const frames = [
      { transform: "translate(0px, 0px) scale(1)", offset: 0 },
      {
        transform: `translate(${tx - cx}px, ${ty - cy}px) scale(${2.8 + (i % 3) * 0.5})`,
        offset: 0.5,
      },
      {
        transform: `translate(${tx - cx}px, ${ty - cy}px) scale(${2.8 + (i % 3) * 0.5})`,
        offset: 0.58,
      },
      { transform: "translate(0px, 0px) scale(1)", offset: 1 },
    ];
    animations.push(
      lobe.animate(frames, {
        duration,
        delay,
        easing: "cubic-bezier(0.32, 0.72, 0, 1)",
        fill: "both",
      }),
    );
  });

  /* Droplets fly further than the body, then get swallowed again. */
  const drops = [5, 8, 4, 7, 6, 9, 5, 8];
  drops.forEach((radius, i) => {
    const angle = -2.9 + i * 0.78;
    const reach = (Math.min(w, h) / 2) * (0.92 + (i % 4) * 0.16);
    const tx = cx + Math.cos(angle) * reach * 1.45;
    const ty = cy + Math.sin(angle) * reach;
    const drop = circle(radius);
    goo.appendChild(drop);
    animations.push(
      drop.animate(
        [
          { transform: "translate(0px, 0px) scale(1)", offset: 0 },
          {
            transform: `translate(${tx - cx}px, ${ty - cy}px) scale(${1.4 + (i % 3) * 0.3})`,
            offset: 0.46,
          },
          {
            transform: `translate(${tx - cx}px, ${ty - cy}px) scale(${1.4 + (i % 3) * 0.3})`,
            offset: 0.58,
          },
          { transform: "translate(0px, 0px) scale(0.6)", offset: 1 },
        ],
        {
          duration,
          delay: 24 + i * 10,
          easing: "cubic-bezier(0.32, 0.72, 0, 1)",
          fill: "both",
        },
      ),
    );
  });

  goo.animate(
    [
      { opacity: 1, offset: 0 },
      { opacity: 1, offset: 0.88 },
      { opacity: 0, offset: 1 },
    ],
    { duration, fill: "both" },
  );
  svg.appendChild(goo);

  /* Crisp sparkles spin out from the button. */
  const starShape =
    "M0 -9C1.8 -3 3 -1.8 9 0C3 1.8 1.8 3 0 9C-1.8 3 -3 1.8 -9 0C-3 -1.8 -1.8 -3 0 -9Z";
  const starAngles = [-2.45, -1.75, -1.05, -0.35, 0.35, 2.75];
  starAngles.forEach((angle, i) => {
    const star = document.createElementNS(NS, "path");
    star.setAttribute("d", starShape);
    star.setAttribute("fill", "var(--color-paper)");
    star.style.transformBox = "fill-box";
    star.style.transformOrigin = "center";
    const dist = (Math.min(w, h) / 2) * (0.6 + (i % 3) * 0.14);
    const dx = Math.cos(angle) * dist * 1.35;
    const dy = Math.sin(angle) * dist;
    const startScale = 0.5 + (i % 3) * 0.25;
    svg.appendChild(star);
    animations.push(
      star.animate(
        [
          {
            transform: `translate(${cx}px, ${cy}px) scale(${startScale * 0.3}) rotate(-50deg)`,
            opacity: 0,
            offset: 0,
          },
          {
            transform: `translate(${cx + dx * 0.55}px, ${cy + dy * 0.55}px) scale(${startScale}) rotate(35deg)`,
            opacity: 1,
            offset: 0.4,
          },
          {
            transform: `translate(${cx + dx}px, ${cy + dy}px) scale(${startScale * 0.35}) rotate(150deg)`,
            opacity: 0,
            offset: 1,
          },
        ],
        {
          duration: 520,
          delay: 20 + i * 22,
          easing: "cubic-bezier(0.23, 1, 0.32, 1)",
          fill: "both",
        },
      ),
    );
  });

  /* Three curls of steam rise off the splash. */
  const steamShape =
    "M0 0C-7 -10 7 -20 0 -32C-6 -42 4 -50 0 -58";
  [-16, 0, 16].forEach((offset, i) => {
    const steam = document.createElementNS(NS, "path");
    steam.setAttribute("d", steamShape);
    steam.setAttribute("fill", "none");
    steam.setAttribute("stroke", "var(--color-paper)");
    steam.setAttribute("stroke-width", "2.4");
    steam.setAttribute("stroke-linecap", "round");
    steam.style.transformBox = "fill-box";
    steam.style.transformOrigin = "center bottom";
    svg.appendChild(steam);
    animations.push(
      steam.animate(
        [
          {
            transform: `translate(${cx + offset}px, ${cy - 8}px) translateY(8px) scaleY(0.5)`,
            opacity: 0,
            offset: 0,
          },
          {
            transform: `translate(${cx + offset}px, ${cy - 8}px) translateY(-26px) scaleY(0.9)`,
            opacity: 0.8,
            offset: 0.35,
          },
          {
            transform: `translate(${cx + offset}px, ${cy - 8}px) translateY(-74px) scaleY(1.15)`,
            opacity: 0,
            offset: 1,
          },
        ],
        {
          duration: 560,
          delay: 30 + i * 30,
          easing: "cubic-bezier(0.23, 1, 0.32, 1)",
          fill: "both",
        },
      ),
    );
  });

  wrapper.appendChild(svg);
  document.body.appendChild(wrapper);

  const coverTimer = window.setTimeout(() => onCovered(), coverAt);
  const endTimer = window.setTimeout(() => {
    animations.forEach((animation) => animation.cancel());
    wrapper.remove();
  }, duration + 50);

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
  headerIconRef,
  inputRef,
}: {
  open: boolean;
  onClose: () => void;
  panelRef: RefObject<HTMLDivElement | null>;
  headerIconRef: RefObject<HTMLSpanElement | null>;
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
          <span
            ref={headerIconRef}
            className="agent-header-icon flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand text-on-brand"
          >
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
  const headerIconRef = useRef<HTMLSpanElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const closeTimer = useRef<number | null>(null);
  const splashRef = useRef<(() => void) | null>(null);

  const requestClose = useCallback(() => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    splashRef.current?.();
    splashRef.current = null;

    const panel = panelRef.current;
    const button = buttonRef.current;
    if (panel && button && !prefersReducedMotion()) {
      splashRef.current = playSplash(
        button.getBoundingClientRect(),
        panel.getBoundingClientRect(),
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
    splashRef.current?.();
    splashRef.current = null;
    flushSync(() => setMounted(true));
    inputRef.current?.focus({ preventScroll: true });

    const panel = panelRef.current;
    const button = buttonRef.current;
    if (panel && button && !prefersReducedMotion()) {
      splashRef.current = playSplash(
        button.getBoundingClientRect(),
        panel.getBoundingClientRect(),
        () => {
          setOpen(true);
          panel.animate(
            [
              { transform: "translateY(10px) scale(0.985)" },
              { transform: "none" },
            ],
            {
              duration: 340,
              easing: "cubic-bezier(0.32, 0.72, 0, 1)",
            },
          );
          flySparkle(buttonRef.current, headerIconRef.current);
        },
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
      splashRef.current?.();
      splashRef.current = null;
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
              headerIconRef={headerIconRef}
              inputRef={inputRef}
            />,
            document.body,
          )
        : null}
    </>
  );
}
