import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { History, Trash2 } from "lucide-react";
import { IconButton } from "../ui";
import {
  RECENT_SEARCHES_EVENT,
  clearRecentSearches,
  readRecentSearches,
} from "../../lib/recent-searches";

/** The stored list, kept current across tabs and views. */
function useRecentSearches(): string[] {
  const [list, setList] = useState<string[]>(readRecentSearches);
  useEffect(() => {
    const update = () => setList(readRecentSearches());
    window.addEventListener(RECENT_SEARCHES_EVENT, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(RECENT_SEARCHES_EVENT, update);
      window.removeEventListener("storage", update);
    };
  }, []);
  return list;
}

/**
 * The last search terms as a menu. It draws nothing until a term exists, so
 * the header never shows an empty control.
 */
export function RecentSearchesMenu() {
  const recents = useRecentSearches();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // A stale open menu over an empty list makes no sense.
  useEffect(() => {
    if (open && recents.length === 0) setOpen(false);
  }, [open, recents.length]);

  if (recents.length === 0) return null;

  return (
    <div ref={ref} className="relative flex items-center">
      <IconButton
        label="Letzte Suchen"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <History className="size-5" />
      </IconButton>
      {open && (
        <div
          role="menu"
          aria-label="Letzte Suchen"
          className="absolute right-0 top-full z-20 mt-1 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-lg"
        >
          {recents.map((term) => (
            <button
              key={term}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                navigate(`/suche?q=${encodeURIComponent(term)}`);
              }}
              className="tap flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink hover:bg-ink/5"
            >
              <History className="size-3.5 shrink-0 text-ink-soft" aria-hidden />
              <span className="truncate">{term}</span>
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              clearRecentSearches();
              setOpen(false);
            }}
            className="tap flex w-full items-center gap-2 border-t border-line/70 px-3 py-2 text-left text-sm text-ink-soft hover:bg-ink/5 hover:text-ink"
          >
            <Trash2 className="size-3.5 shrink-0" aria-hidden />
            Verlauf löschen
          </button>
        </div>
      )}
    </div>
  );
}
