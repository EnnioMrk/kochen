import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent, type ReactNode, type TouchEvent } from "react";
import type { RecipeDetail } from "@rezeptor/contracts";
import { ChefHat, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "../../lib/utils";
import { MediaImage } from "../ui";

export type GalleryPhoto = {
  id?: string;
  url: string;
  /** Screen-sized copy for the page hero. */
  displayUrl: string;
  /** Full image for the lightbox. */
  fullUrl: string;
  /** Card-sized copy for the gallery grid. */
  thumbUrl?: string;
};

/**
 * Every photo of one recipe, title picture first. A recipe without stored
 * images keeps working from its single cover URL.
 */
export function recipePhotos(
  recipe: Pick<RecipeDetail, "images" | "coverUrl" | "coverFullUrl">,
): GalleryPhoto[] {
  const images = recipe.images ?? [];
  if (images.length === 0) {
    return recipe.coverUrl
      ? [
          {
            url: recipe.coverUrl,
            displayUrl: recipe.coverUrl,
            fullUrl: recipe.coverFullUrl ?? recipe.coverUrl,
          },
        ]
      : [];
  }
  const cover = images.find((image) => image.kind === "cover") ?? images[0];
  if (!cover) return [];
  const ordered = [cover, ...images.filter((image) => image.id !== cover.id)];
  return ordered.map((image) => ({
    id: image.id,
    url: image.url,
    displayUrl: image.id === cover.id ? (recipe.coverUrl ?? image.url) : image.url,
    fullUrl: image.id === cover.id ? (recipe.coverFullUrl ?? image.url) : image.url,
    thumbUrl: image.thumbUrl,
  }));
}

type DragPoint = { x: number; y: number };

/**
 * Swipeable hero gallery. A horizontal drag changes the photo, a tap opens the
 * fullscreen lightbox at the visible one. Vertical page scrolling stays native.
 */
export function RecipeCarousel({
  photos,
  title,
  onOpen,
  loading = "eager",
  empty,
  className,
}: {
  photos: GalleryPhoto[];
  title: string;
  onOpen: (index: number) => void;
  loading?: "eager" | "lazy";
  empty?: ReactNode;
  className?: string;
}) {
  const [index, setIndex] = useState(0);
  const drag = useRef<DragPoint | null>(null);
  const suppressClick = useRef(false);
  const timer = useRef<number | null>(null);
  const count = photos.length;

  useEffect(() => {
    setIndex((current) => Math.min(current, Math.max(0, count - 1)));
  }, [count]);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  if (count === 0) {
    return <>{empty ?? null}</>;
  }

  const go = (delta: number) => {
    if (count < 2) return;
    setIndex((current) => (current + delta + count) % count);
  };

  const begin = (x: number, y: number) => {
    if (count < 2) return;
    drag.current = { x, y };
    suppressClick.current = false;
  };

  const finish = (x: number, y: number) => {
    const start = drag.current;
    drag.current = null;
    if (!start || count < 2) return;
    const dx = x - start.x;
    const dy = y - start.y;
    if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      suppressClick.current = true;
      go(dx < 0 ? 1 : -1);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        suppressClick.current = false;
        timer.current = null;
      }, 120);
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch" || (event.pointerType === "mouse" && event.button !== 0)) return;
    begin(event.clientX, event.clientY);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch") return;
    finish(event.clientX, event.clientY);
  };
  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    if (touch) begin(touch.clientX, touch.clientY);
  };
  const onTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.changedTouches[0];
    if (touch) finish(touch.clientX, touch.clientY);
  };

  const open = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (suppressClick.current) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    onOpen(index);
  };

  return (
    <div
      className={cn("relative size-full touch-pan-y select-none overflow-hidden bg-paper-2", className)}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onTouchCancel={() => {
        drag.current = null;
      }}
    >
      <div
        className="flex h-full transition-transform duration-300 ease-out motion-reduce:transition-none"
        style={{ transform: `translateX(-${index * 100}%)` }}
      >
        {photos.map((photo, position) => (
          <button
            key={photo.id ?? `photo-${position}`}
            type="button"
            className="relative block h-full w-full shrink-0 cursor-zoom-in"
            aria-label={`Bild ${position + 1} von ${count} in voller Größe öffnen`}
            onClick={open}
          >
            <MediaImage
              src={photo.displayUrl}
              alt={position === 0 ? `Titelbild von ${title}` : `Bild ${position + 1} von ${title}`}
              loading={loading}
              className="pointer-events-none absolute inset-0 size-full object-cover"
              fallback={
                <span className="paper-grain flex size-full min-h-48 items-center justify-center bg-paper-2">
                  <ChefHat className="size-16 text-brand/30" strokeWidth={1.2} />
                </span>
              }
            />
          </button>
        ))}
      </div>

      {count > 1 && (
        <>
          <button
            type="button"
            aria-label="Vorheriges Bild"
            className="tap-target absolute left-2 top-1/2 z-10 flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/80 bg-transparent text-white transition hover:border-white active:scale-95"
            onPointerDown={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              go(-1);
            }}
          >
            <ChevronLeft className="size-5 drop-shadow-[0_1px_1px_rgba(0,0,0,0.35)]" />
          </button>
          <button
            type="button"
            aria-label="Nächstes Bild"
            className="tap-target absolute right-2 top-1/2 z-10 flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/80 bg-transparent text-white transition hover:border-white active:scale-95"
            onPointerDown={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              go(1);
            }}
          >
            <ChevronRight className="size-5 drop-shadow-[0_1px_1px_rgba(0,0,0,0.35)]" />
          </button>
          <div className="absolute inset-x-0 bottom-3 flex items-center justify-center gap-1">
            {photos.map((photo, position) => (
              <button
                key={photo.id ?? `dot-${position}`}
                type="button"
                aria-label={`Bild ${position + 1} von ${count}`}
                aria-current={position === index ? "true" : undefined}
                className="flex h-5 items-center justify-center px-1"
                onPointerDown={(event) => event.stopPropagation()}
                onTouchStart={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  setIndex(position);
                }}
              >
                <span
                  aria-hidden
                  className={cn(
                    "block h-1.5 rounded-full transition-all",
                    position === index ? "w-4 bg-surface shadow-sm" : "w-1.5 bg-surface/70 hover:bg-surface/90",
                  )}
                />
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
