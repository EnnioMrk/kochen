import { useEffect, useMemo, useRef, useState } from "react";
import type { ImportJob } from "@rezeptor/contracts";
import { Check, Clock, Loader2 } from "lucide-react";
import { Card } from "../ui";
import { cn } from "../../lib/utils";
import {
  BANDS,
  PHASES,
  advance,
  bandTarget,
  clampValue,
  formatStepMs,
  phaseExpectedMs,
  phaseFraction,
  phaseOf,
  type ImportPhase,
} from "../../lib/import-progress";

/** Headline for the step that runs now. */
const PHASE_TEXT: Record<ImportPhase, string> = {
  queued: "Der Import wartet",
  fetching: "Die Quelle wird geladen",
  normalizing: "Die Dateien werden vorbereitet",
  understanding: "Das Rezept wird erkannt",
};

/** Short label in the step list. */
const STEP_TEXT: Record<ImportPhase, string> = {
  queued: "Warteschlange",
  fetching: "Quelle laden",
  normalizing: "Dateien vorbereiten",
  understanding: "Rezept erkennen",
};

const STEP_TIMING: Record<
  ImportPhase,
  "waitMs" | "fetchMs" | "normalizeMs" | "understandMs"
> = {
  queued: "waitMs",
  fetching: "fetchMs",
  normalizing: "normalizeMs",
  understanding: "understandMs",
};

function useTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

function elapsedText(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 3) return "Gerade gestartet";
  if (seconds < 60) return `Läuft seit ${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return `Läuft seit ${minutes}:${String(seconds % 60).padStart(2, "0")} min`;
}

/**
 * The worker reports four coarse states. Between them this card runs its own
 * value: it eases through the range that belongs to the running step at the
 * speed this member's finished imports measured, and never moves backwards.
 */
export function ImportProgressCard({ job }: { job: ImportJob }) {
  const phase = phaseOf(job.state);
  const reduced = useReducedMotion();
  const now = useTick(phase !== null);

  const offset = useMemo(() => Date.parse(job.serverNow) - Date.now(), [job.serverNow]);
  const expected = phase ? phaseExpectedMs(phase, job.kind, job.estimate, job.position) : 1;
  const startedAt = Date.parse(job.updatedAt) + offset;
  const initial = phase ? Math.min(BANDS[phase].to, Math.max(0, job.progress)) : 0;

  const fillRef = useRef<HTMLDivElement>(null);
  const displayRef = useRef(initial);
  const anchorRef = useRef(initial);
  const phaseRef = useRef<ImportPhase | null>(null);
  const startedRef = useRef(startedAt);
  const expectedRef = useRef(expected);
  const shownRef = useRef(initial);
  const [shown, setShown] = useState(() => Math.round(initial));

  // A new step starts where the bar already stands, so the change never jumps.
  useEffect(() => {
    if (!phase) return;
    if (phaseRef.current !== phase) {
      phaseRef.current = phase;
      anchorRef.current = Math.max(displayRef.current, BANDS[phase].from);
      startedRef.current = startedAt;
    }
    expectedRef.current = Math.max(1, expected);
  }, [phase, expected, startedAt]);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();

    const tick = (time: number) => {
      const delta = Math.min(0.25, Math.max(0, (time - last) / 1000));
      last = time;
      const current = phaseRef.current;
      if (current) {
        const ratio = (Date.now() - startedRef.current) / Math.max(1, expectedRef.current);
        const target = bandTarget(anchorRef.current, current, phaseFraction(ratio));
        const eased = reduced ? target : advance(displayRef.current, target, delta);
        // Never draw below what is already shown, even after a retry that
        // sends the job back to an earlier step.
        const value = clampValue(displayRef.current, current, eased);
        displayRef.current = value;
        if (fillRef.current) fillRef.current.style.transform = `scaleX(${(value / 100).toFixed(4)})`;
        const rounded = Math.round(value);
        if (rounded !== shownRef.current) {
          shownRef.current = rounded;
          setShown(rounded);
        }
      }
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [reduced]);

  if (!phase) return null;

  const elapsed = Math.max(0, now + offset - startedAt);
  const currentIndex = PHASES.indexOf(phase);
  const position = job.position ?? null;

  return (
    <Card className="p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-lg leading-tight">{PHASE_TEXT[phase]}</h2>
        <span className="tabular-nums text-sm font-medium text-ink-soft">{shown} %</span>
      </div>

      <div
        className="relative mt-3 h-2 overflow-hidden rounded-full bg-ink/10"
        role="progressbar"
        aria-label="Import-Fortschritt"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={shown}
        aria-valuetext={`${shown} Prozent`}
      >
        <div
          ref={fillRef}
          className="absolute inset-0 origin-left rounded-full bg-brand"
          style={{ transform: `scaleX(${(displayRef.current / 100).toFixed(4)})` }}
        />
      </div>

      <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-soft">
        {phase === "queued" && (
          <>
            <Clock className="size-3.5" aria-hidden />
            {position !== null ? `Wartet an Position ${position + 1}` : "Wartet auf einen freien Platz"}
          </>
        )}
        {phase !== "queued" && <span className="tabular-nums">{elapsedText(elapsed)}</span>}
      </p>

      <ol className="mt-4 space-y-2">
        {PHASES.map((step, index) => {
          const done = index < currentIndex;
          const current = index === currentIndex;
          const timing = formatStepMs(job.timings?.[STEP_TIMING[step]]);
          return (
            <li key={step} className="flex items-center gap-2 text-sm">
              <span
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-full border",
                  done
                    ? "border-sage bg-sage-soft text-sage-text"
                    : current
                      ? "border-brand text-brand"
                      : "border-line text-ink-soft/50",
                )}
              >
                {done ? (
                  <Check className="size-3.5" />
                ) : current ? (
                  <Loader2 className="size-3 animate-spin" />
                ) : (
                  <span className="size-1.5 rounded-full bg-current" />
                )}
              </span>
              <span className={cn("min-w-0 flex-1", done || current ? "text-ink" : "text-ink-soft/70")}>
                {STEP_TEXT[step]}
              </span>
              {done && timing && (
                <span className="tabular-nums text-xs text-ink-soft">{timing}</span>
              )}
            </li>
          );
        })}
      </ol>

      <p className="mt-4 text-xs leading-relaxed text-ink-soft">
        Die Seite aktualisiert sich automatisch. Das dauert meist unter einer Minute.
      </p>
    </Card>
  );
}
