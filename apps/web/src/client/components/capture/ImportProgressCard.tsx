import { useEffect, useMemo, useRef, useState } from "react";
import type { ImportJob } from "@rezeptor/contracts";
import { Check, Clock, Loader2 } from "lucide-react";
import { Card } from "../ui";
import { cn } from "../../lib/utils";
import { ImportPushHint } from "./ImportPushHint";
import {
  SOURCE_LABELS,
  defaultStepMs,
  formatDuration,
  formatStepMs,
  nextProgress,
  progressAtTime,
  stepLabel,
} from "../../lib/import-progress";

/** Fallback headline while no step is running (between steps, or a retry). */
const FALLBACK_TITLE: Record<string, string> = {
  queued: "Der Import wartet",
  fetching: "Die Quelle wird geladen",
  normalizing: "Die Dateien werden vorbereitet",
  understanding: "Das Rezept wird erkannt",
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
 * The worker reports named steps while it runs. Each step owns a share of the
 * bar in proportion to the average time of that step in earlier imports. The
 * bar moves through the running share at a steady rate, eases into the next
 * step, and never moves backwards.
 */
export function ImportProgressCard({
  job,
  complete = false,
}: {
  job: ImportJob;
  /** The draft is ready: fill the rest of the bar to 100 in 100 ms. */
  complete?: boolean;
}) {
  const steps = job.steps;
  const source = job.source;
  const visible = steps.filter((step) => step.status !== "skipped");
  const current = steps.find((step) => step.status === "current") ?? null;
  const currentIndex = current ? visible.findIndex((step) => step.id === current.id) : -1;
  const reduced = useReducedMotion();
  const now = useTick(true);

  // Server timestamps stay in the server's clock. `offset` turns the local
  // clock into server time, so a phone whose clock is off still sees the
  // right elapsed time.
  const offset = useMemo(() => Date.parse(job.serverNow) - Date.now(), [job.serverNow]);
  const jobStart = Date.parse(job.createdAt);
  const stepStart = job.stepStartedAt ? Date.parse(job.stepStartedAt) : jobStart;

  // The expected times are frozen for this plan. Polls update the status of
  // steps, not their expected times, so a finished step cannot move them.
  const plan = steps.map((step) => step.id).join("|");
  const expected = useMemo(() => {
    const expectedMs: Record<string, number> = {};
    for (const step of steps) {
      expectedMs[step.id] = step.averageMs ?? defaultStepMs(step.id, source);
    }
    return {
      expectedMs,
      totalMs: Object.values(expectedMs).reduce((sum, value) => sum + value, 0),
    };
  }, [plan, source]);

  const initial = Math.max(
    0,
    Math.min(
      96,
      progressAtTime(
        steps,
        expected.expectedMs,
        Math.max(0, Date.now() + offset - jobStart),
        Math.max(0, Date.now() + offset - stepStart),
      ),
    ),
  );

  const fillRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const percentRef = useRef<HTMLSpanElement>(null);
  const displayRef = useRef(initial);
  const stepsRef = useRef(steps);
  const expectedRef = useRef(expected.expectedMs);
  const offsetRef = useRef(offset);
  const jobStartRef = useRef(jobStart);
  const stepStartRef = useRef(stepStart);
  const shownRef = useRef(Math.round(initial));
  const [shown, setShown] = useState(() => Math.round(initial));
  const completeRef = useRef(complete);
  const fillStartRef = useRef<{ at: number; from: number } | null>(null);

  useEffect(() => {
    completeRef.current = complete;
    fillStartRef.current = complete
      ? { at: performance.now(), from: displayRef.current }
      : null;
  }, [complete]);

  useEffect(() => {
    stepsRef.current = steps;
    expectedRef.current = expected.expectedMs;
    offsetRef.current = offset;
    jobStartRef.current = jobStart;
    stepStartRef.current = stepStart;
  }, [steps, expected.expectedMs, offset, jobStart, stepStart]);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();

    const tick = (time: number) => {
      const delta = Math.min(0.25, Math.max(0, (time - last) / 1000));
      last = time;

      if (completeRef.current) {
        const start = fillStartRef.current;
        const value =
          !start || reduced
            ? 100
            : Math.min(100, start.from + (100 - start.from) * ((time - start.at) / 100));
        displayRef.current = value;
        // The closing fill writes straight to the DOM. A React state update
        // for every percent would re-render the whole step list each frame.
        if (fillRef.current) fillRef.current.style.transform = `scaleX(${(value / 100).toFixed(4)})`;
        const rounded = Math.round(value);
        if (rounded !== shownRef.current) {
          shownRef.current = rounded;
          if (percentRef.current) percentRef.current.textContent = `${rounded} %`;
          barRef.current?.setAttribute("aria-valuenow", String(rounded));
          barRef.current?.setAttribute("aria-valuetext", `${rounded} Prozent`);
        }
        frame = requestAnimationFrame(tick);
        return;
      }

      const nowServer = Date.now() + offsetRef.current;
      const elapsed = Math.max(0, nowServer - jobStartRef.current);
      const local = Math.max(0, nowServer - stepStartRef.current);
      const value = nextProgress(
        displayRef.current,
        stepsRef.current,
        expectedRef.current,
        local,
        delta,
        reduced,
        elapsed,
      );
      displayRef.current = value;
      if (fillRef.current) fillRef.current.style.transform = `scaleX(${(value / 100).toFixed(4)})`;
      const rounded = Math.round(value);
      if (rounded !== shownRef.current) {
        shownRef.current = rounded;
        setShown(rounded);
      }
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [reduced]);

  const elapsed = Math.max(0, now + offset - stepStart);
  const position = job.position ?? null;

  return (
    <Card className="p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-lg leading-tight">
          {complete
            ? "Fertig"
            : current
              ? stepLabel(current.id)
              : (FALLBACK_TITLE[job.state] ?? "Der Import läuft")}
        </h2>
        <span ref={percentRef} className="tabular-nums text-sm font-medium text-ink-soft">
          {complete ? 100 : shown} %
        </span>
      </div>

      <div
        ref={barRef}
        className="relative mt-3 h-2 overflow-hidden rounded-full bg-ink/10"
        role="progressbar"
        aria-label="Import-Fortschritt"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={complete ? 100 : shown}
        aria-valuetext={`${complete ? 100 : shown} Prozent`}
      >
        <div
          ref={fillRef}
          className="absolute inset-0 origin-left rounded-full bg-brand"
          style={{ transform: `scaleX(${(displayRef.current / 100).toFixed(4)})` }}
        />
      </div>

      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-soft">
        <span>{SOURCE_LABELS[source]}</span>
        <span aria-hidden>·</span>
        {current?.id === "queue" ? (
          <>
            <Clock className="size-3.5" aria-hidden />
            {position !== null ? `Wartet an Position ${position + 1}` : "Wartet auf einen freien Platz"}
          </>
        ) : (
          <span className="tabular-nums">{elapsedText(elapsed)}</span>
        )}
        {currentIndex >= 0 && (
          <>
            <span aria-hidden>·</span>
            <span className="tabular-nums">
              Schritt {currentIndex + 1} von {visible.length}
            </span>
          </>
        )}
      </p>

      <ol className="mt-4 space-y-1.5">
        {visible.map((step) => {
          const done = step.status === "done";
          const running = step.status === "current";
          const timing = formatStepMs(step.ms);
          return (
            <li key={step.id} className="flex items-center gap-2 text-sm">
              <span
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center rounded-full border",
                  done
                    ? "border-sage bg-sage-soft text-sage-text"
                    : running
                      ? "border-brand text-brand"
                      : "border-line text-ink-soft/50",
                )}
              >
                {done ? (
                  <Check className="size-3" />
                ) : running ? (
                  <Loader2 className="size-2.5 animate-spin" />
                ) : (
                  <span className="size-1 rounded-full bg-current" />
                )}
              </span>
              <span className={cn("min-w-0 flex-1", done || running ? "text-ink" : "text-ink-soft/70")}>
                {stepLabel(step.id)}
              </span>
              {done && timing && (
                <span className="tabular-nums text-xs text-ink-soft">{timing}</span>
              )}
            </li>
          );
        })}
      </ol>

      <p className="mt-4 text-xs leading-relaxed text-ink-soft">
        <span className="tabular-nums">Etwa {formatDuration(expected.totalMs)}.</span> Die Seite
        aktualisiert sich automatisch.
      </p>

      <ImportPushHint />
    </Card>
  );
}
