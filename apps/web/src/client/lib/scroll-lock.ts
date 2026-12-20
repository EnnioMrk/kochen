/**
 * Freeze the page behind a modal and return the function that releases it.
 * A fixed body keeps the current scroll offset and also stops iOS Safari,
 * where `overflow: hidden` alone can still let the page move.
 */
export function lockPageScroll(): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") return () => undefined;

  const body = document.body;
  const root = document.documentElement;
  const scrollY = window.scrollY;
  const previous = {
    bodyOverflow: body.style.overflow,
    bodyPosition: body.style.position,
    bodyTop: body.style.top,
    bodyLeft: body.style.left,
    bodyRight: body.style.right,
    bodyWidth: body.style.width,
    rootOverflow: root.style.overflow,
  };

  body.style.overflow = "hidden";
  root.style.overflow = "hidden";
  body.style.position = "fixed";
  body.style.top = `-${scrollY}px`;
  body.style.left = "0";
  body.style.right = "0";
  body.style.width = "100%";

  let released = false;
  return () => {
    if (released) return;
    released = true;
    body.style.overflow = previous.bodyOverflow;
    body.style.position = previous.bodyPosition;
    body.style.top = previous.bodyTop;
    body.style.left = previous.bodyLeft;
    body.style.right = previous.bodyRight;
    body.style.width = previous.bodyWidth;
    root.style.overflow = previous.rootOverflow;
    window.scrollTo(0, scrollY);
  };
}
