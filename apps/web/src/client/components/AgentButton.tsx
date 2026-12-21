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
      duration: 420,
      delay: 40,
      easing: "cubic-bezier(0.23, 1, 0.32, 1)",
      fill: "both",
    },
  );
  animation.onfinish = () => node.remove();
  animation.oncancel = () => node.remove();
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
  const rafRef = useRef<number | null>(null);

  const requestClose = useCallback(() => {
    setOpen(false);
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setMounted(false), 360);
  }, []);

  function openPanel() {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    flushSync(() => setMounted(true));
    inputRef.current?.focus({ preventScroll: true });
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = window.requestAnimationFrame(() => {
        setOpen(true);
        const button = buttonRef.current;
        const target = headerIconRef.current;
        flySparkle(button, target);
      });
    });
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
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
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
