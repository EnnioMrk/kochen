import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Check,
  FlipHorizontal2,
  Loader2,
  RotateCcw,
  RotateCw,
  ScanLine,
  Undo2,
} from "lucide-react";
import { Button, Modal } from "../ui";
import { contentTypeFor } from "./upload";
import {
  clampCrop,
  cornerAt,
  CROP_CORNER_HIT_RADIUS,
  CROP_HANDLE_HIT_SIZE,
  CROP_HANDLE_VISIBLE_SIZE,
  cropCorners,
  fitInside,
  fullCrop,
  MAX_EDIT_EDGE,
  oppositeCorner,
  outputMime,
  outputName,
  rectFromPoints,
  type CropRect,
  type PhotoPoint,
} from "../../lib/photo-edit";

type Op =
  | { type: "rotate"; degrees: 90 | -90 }
  | { type: "flip" };

const JPEG_QUALITY = 0.92;

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("decode_failed"));
    };
    image.src = url;
  });
}

/**
 * Decode the file and cap its long edge. The server stores 1920 px, so 2560 px
 * leaves room for a crop without keeping a 50 MP canvas in memory.
 */
async function decodePhoto(file: File): Promise<HTMLCanvasElement> {
  let source: ImageBitmap | HTMLImageElement;
  let width: number;
  let height: number;
  let bitmap: ImageBitmap | null = null;

  if (typeof createImageBitmap === "function") {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      bitmap = null;
    }
  }

  if (bitmap) {
    source = bitmap;
    width = bitmap.width;
    height = bitmap.height;
  } else {
    const image = await loadImage(file);
    source = image;
    width = image.naturalWidth;
    height = image.naturalHeight;
  }

  if (width <= 0 || height <= 0) throw new Error("decode_failed");

  const scale = Math.min(1, MAX_EDIT_EDGE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas_unavailable");
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  if (bitmap) bitmap.close();
  return canvas;
}

function rotateCanvas(source: HTMLCanvasElement, degrees: 90 | -90): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.height;
  canvas.height = source.width;
  const context = canvas.getContext("2d");
  if (!context) return source;
  context.imageSmoothingQuality = "high";
  if (degrees === 90) {
    context.translate(canvas.width, 0);
    context.rotate(Math.PI / 2);
  } else {
    context.translate(0, canvas.height);
    context.rotate(-Math.PI / 2);
  }
  context.drawImage(source, 0, 0);
  return canvas;
}

function flipCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const context = canvas.getContext("2d");
  if (!context) return source;
  context.translate(canvas.width, 0);
  context.scale(-1, 1);
  context.drawImage(source, 0, 0);
  return canvas;
}

function renderOps(source: HTMLCanvasElement, ops: Op[]): HTMLCanvasElement {
  let current = source;
  for (const op of ops) {
    current = op.type === "rotate" ? rotateCanvas(current, op.degrees) : flipCanvas(current);
  }
  return current;
}

function cropCanvas(source: HTMLCanvasElement, rect: CropRect): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = rect.width;
  canvas.height = rect.height;
  const context = canvas.getContext("2d");
  if (!context) return source;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    source,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    0,
    0,
    rect.width,
    rect.height,
  );
  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("encode_failed"))),
      type,
      JPEG_QUALITY,
    );
  });
}

/**
 * Edit one photo before it is uploaded: rotate, mirror and crop on a canvas.
 * The result replaces the selected file, so the upload path stays unchanged.
 * A file the browser cannot decode (some HEIC builds) can still be used as is.
 */
export function PhotoEditorDialog({
  file,
  onCancel,
  onSave,
}: {
  file: File;
  onCancel: () => void;
  onSave: (file: File) => void;
}) {
  const [source, setSource] = useState<HTMLCanvasElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [ops, setOps] = useState<Op[]>([]);
  const [selection, setSelection] = useState<CropRect | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const selectionRef = useRef<CropRect | null>(null);
  const dragRef = useRef<
    | { mode: "move"; start: PhotoPoint; origin: CropRect }
    | { mode: "resize"; anchor: PhotoPoint; previous: CropRect }
    | null
  >(null);

  const rendered = useMemo(() => (source ? renderOps(source, ops) : null), [source, ops]);
  const fit = rendered
    ? fitInside(rendered.width, rendered.height, box.width, box.height)
    : { width: 0, height: 0 };
  const scale = rendered && fit.width > 0 ? fit.width / rendered.width : 1;

  const setSelectionBoth = (rect: CropRect | null) => {
    selectionRef.current = rect;
    setSelection(rect);
  };

  /* ------------------------------------------------------------- loading */
  useEffect(() => {
    let cancelled = false;
    setSource(null);
    setFailed(false);
    setOps([]);
    setSelectionBoth(null);
    setError(null);
    decodePhoto(file)
      .then((canvas) => {
        if (!cancelled) setSource(canvas);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  /* A new rendered image always starts with a full frame. */
  useLayoutEffect(() => {
    if (!rendered) return;
    setSelectionBoth(fullCrop(rendered.width, rendered.height));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rendered]);

  /* Draw the current state into the visible canvas. */
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !rendered) return;
    canvas.width = rendered.width;
    canvas.height = rendered.height;
    const context = canvas.getContext("2d");
    context?.drawImage(rendered, 0, 0);
  }, [rendered]);

  /* The stage reserves padding for the corner hit targets; the image fits inside it. */
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const style = getComputedStyle(stage);
      const horizontal =
        (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const vertical =
        (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
      setBox({
        width: Math.max(0, stage.clientWidth - horizontal),
        height: Math.max(0, stage.clientHeight - vertical),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  /* ------------------------------------------------------------- pointers */
  const pointFromEvent = (event: ReactPointerEvent<HTMLDivElement>): PhotoPoint | null => {
    const bounds = canvasRef.current?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0 || bounds.height <= 0 || !rendered) return null;
    return {
      x: clamp((event.clientX - bounds.left) * (rendered.width / bounds.width), 0, rendered.width),
      y: clamp((event.clientY - bounds.top) * (rendered.height / bounds.height), 0, rendered.height),
    };
  };

  const insideCanvas = (event: ReactPointerEvent<HTMLDivElement>): boolean => {
    const bounds = canvasRef.current?.getBoundingClientRect();
    if (!bounds) return false;
    return (
      event.clientX >= bounds.left &&
      event.clientX <= bounds.right &&
      event.clientY >= bounds.top &&
      event.clientY <= bounds.bottom
    );
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!rendered || !selection || saving) return;
    if (!insideCanvas(event)) return;
    const point = pointFromEvent(event);
    if (!point) return;

    const bounds = canvasRef.current?.getBoundingClientRect();
    const displayScale = bounds && rendered.width > 0 ? bounds.width / rendered.width : 1;
    const reach = CROP_CORNER_HIT_RADIUS / displayScale;
    const handle = cornerAt(point, selection, reach);
    const frameIsFull =
      selection.x <= 0 &&
      selection.y <= 0 &&
      selection.width >= rendered.width &&
      selection.height >= rendered.height;

    if (handle >= 0) {
      dragRef.current = { mode: "resize", anchor: oppositeCorner(selection, handle), previous: selection };
    } else if (
      !frameIsFull &&
      point.x >= selection.x &&
      point.x <= selection.x + selection.width &&
      point.y >= selection.y &&
      point.y <= selection.y + selection.height
    ) {
      // A partial frame can be moved. The full frame cannot: a drag inside it
      // starts a new crop instead.
      dragRef.current = { mode: "move", start: point, origin: selection };
    } else {
      dragRef.current = { mode: "resize", anchor: point, previous: selection };
      setSelectionBoth({ x: point.x, y: point.y, width: 0, height: 0 });
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  const onCornerPointerDown = (event: ReactPointerEvent<HTMLDivElement>, index: number) => {
    if (!rendered || !selection || saving) return;
    event.stopPropagation();
    dragRef.current = {
      mode: "resize",
      anchor: oppositeCorner(selection, index),
      previous: selection,
    };
    stageRef.current?.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !rendered) return;
    const point = pointFromEvent(event);
    if (!point) return;

    if (drag.mode === "move") {
      const x = clamp(drag.origin.x + point.x - drag.start.x, 0, rendered.width - drag.origin.width);
      const y = clamp(drag.origin.y + point.y - drag.start.y, 0, rendered.height - drag.origin.height);
      setSelectionBoth({ ...drag.origin, x, y });
      return;
    }

    const next = rectFromPoints(drag.anchor, point);
    const clamped = clampCrop(next, rendered.width, rendered.height, 0);
    if (clamped) setSelectionBoth(clamped);
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    if (!rendered) return;
    const bounds = canvasRef.current?.getBoundingClientRect();
    const displayScale = bounds && rendered.width > 0 ? bounds.width / rendered.width : 1;
    const minimum = Math.max(8, Math.round(24 / displayScale));
    const clean = selectionRef.current
      ? clampCrop(selectionRef.current, rendered.width, rendered.height, minimum)
      : null;
    const fallback = drag.mode === "resize" ? drag.previous : fullCrop(rendered.width, rendered.height);
    setSelectionBoth(clean ?? fallback);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  /* --------------------------------------------------------------- saving */
  const resetSelection = () => {
    if (!rendered) return;
    setSelectionBoth(fullCrop(rendered.width, rendered.height));
  };

  const ready = Boolean(rendered) && Boolean(selection) && !failed;
  const cropFull =
    !rendered ||
    !selection ||
    (selection.x === 0 &&
      selection.y === 0 &&
      selection.width === rendered.width &&
      selection.height === rendered.height);

  const save = async () => {
    if (!rendered || saving) return;
    // No rotation, no mirror and a full frame: keep the original bytes, the
    // EXIF and any animation.
    if (ops.length === 0 && cropFull) {
      onSave(file);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const wanted = selectionRef.current ?? fullCrop(rendered.width, rendered.height);
      const rect = clampCrop(wanted, rendered.width, rendered.height, 1) ?? fullCrop(rendered.width, rendered.height);
      const cropped =
        rect.x === 0 &&
        rect.y === 0 &&
        rect.width === rendered.width &&
        rect.height === rendered.height
          ? rendered
          : cropCanvas(rendered, rect);
      const mime = outputMime(contentTypeFor(file));
      const blob = await canvasToBlob(cropped, mime);
      onSave(
        new File([blob], outputName(file.name, mime), {
          type: mime,
          lastModified: Date.now(),
        }),
      );
    } catch {
      setError("Das Foto konnte nicht gespeichert werden. Versuche es erneut.");
      setSaving(false);
    }
  };

  const corners = selection ? cropCorners(selection) : [];

  const footer = failed ? (
    <>
      <Button type="button" variant="secondary" onClick={onCancel}>
        Abbrechen
      </Button>
      <Button type="button" onClick={() => onSave(file)}>
        Unverändert verwenden
      </Button>
    </>
  ) : (
    <>
      <Button type="button" variant="secondary" onClick={onCancel} disabled={saving}>
        Abbrechen
      </Button>
      <Button type="button" onClick={() => void save()} loading={saving} disabled={!ready}>
        <Check className="size-4" />
        Foto übernehmen
      </Button>
    </>
  );

  return (
    <Modal open onClose={onCancel} title="Foto bearbeiten" footer={footer} fill>
      <p className="mb-3 shrink-0 text-sm text-ink-soft">
        Ziehe den Rahmen, um zuzuschneiden. Drehen und Spiegeln wirkt sofort.
      </p>

      <div
        ref={stageRef}
        className="relative flex min-h-0 w-full flex-1 touch-none select-none items-center justify-center overflow-hidden rounded-xl bg-paper-2/70 p-7"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {failed ? (
          <p className="max-w-xs px-4 text-center text-sm text-ink-soft">
            Dieses Foto kann der Browser nicht öffnen, zum Beispiel ein HEIC-Bild. Du kannst es
            unverändert hochladen.
          </p>
        ) : !rendered ? (
          <p className="flex items-center gap-2 text-sm text-ink-soft">
            <Loader2 className="size-4 animate-spin" />
            Foto wird geladen
          </p>
        ) : (
          <div className="relative" style={{ width: fit.width, height: fit.height }}>
            <canvas
              ref={canvasRef}
              role="img"
              aria-label="Vorschau des Fotos mit Ausschnittrahmen"
              className="block size-full rounded-lg"
            />
            {selection && (
              <>
                <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-lg">
                  <div
                    className="absolute border-2 border-white shadow-[0_0_0_9999px_rgb(0_0_0/0.45)]"
                    style={{
                      left: selection.x * scale,
                      top: selection.y * scale,
                      width: selection.width * scale,
                      height: selection.height * scale,
                    }}
                  >
                    <span className="absolute left-1/3 top-0 h-full w-px bg-white/40" aria-hidden />
                    <span className="absolute left-2/3 top-0 h-full w-px bg-white/40" aria-hidden />
                    <span className="absolute left-0 top-1/3 h-px w-full bg-white/40" aria-hidden />
                    <span className="absolute left-0 top-2/3 h-px w-full bg-white/40" aria-hidden />
                  </div>
                </div>
                {corners.map((corner, index) => (
                  <span
                    key={`dot-${index}`}
                    aria-hidden
                    className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-brand shadow"
                    style={{
                      left: corner.x * scale,
                      top: corner.y * scale,
                      width: CROP_HANDLE_VISIBLE_SIZE,
                      height: CROP_HANDLE_VISIBLE_SIZE,
                    }}
                  />
                ))}
                {corners.map((corner, index) => (
                  <div
                    key={`hit-${index}`}
                    aria-hidden
                    className="absolute z-10 -translate-x-1/2 -translate-y-1/2 touch-none select-none"
                    style={{
                      left: corner.x * scale,
                      top: corner.y * scale,
                      width: CROP_HANDLE_HIT_SIZE,
                      height: CROP_HANDLE_HIT_SIZE,
                      cursor: index === 0 || index === 3 ? "nwse-resize" : "nesw-resize",
                    }}
                    onPointerDown={(event) => onCornerPointerDown(event, index)}
                  />
                ))}
              </>
            )}
          </div>
        )}
      </div>

      <div className="mt-3 flex shrink-0 flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!ready || saving}
          onClick={() => setOps((current) => [...current, { type: "rotate", degrees: -90 }])}
        >
          <RotateCcw className="size-4" />
          Links drehen
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!ready || saving}
          onClick={() => setOps((current) => [...current, { type: "rotate", degrees: 90 }])}
        >
          <RotateCw className="size-4" />
          Rechts drehen
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!ready || saving}
          onClick={() => setOps((current) => [...current, { type: "flip" }])}
        >
          <FlipHorizontal2 className="size-4" />
          Spiegeln
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!ready || saving || ops.length === 0}
          onClick={() => setOps((current) => current.slice(0, -1))}
        >
          <Undo2 className="size-4" />
          Rückgängig
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!ready || saving || cropFull}
          onClick={resetSelection}
        >
          <ScanLine className="size-4" />
          Ganzer Bereich
        </Button>
      </div>

      {error && (
        <p role="alert" className="mt-3 shrink-0 text-sm text-danger">
          {error}
        </p>
      )}
    </Modal>
  );
}
