import { useEffect, useMemo, useRef, useState } from "react";
import type { Limits } from "@rezeptor/contracts";
import { AlertTriangle, AudioLines, Mic, RefreshCw, Square, Upload } from "lucide-react";
import { Button } from "../ui";
import { cn } from "../../lib/utils";
import { checkFiles, formatMb, formatMinutes, readAudioDuration } from "./upload";
import {
  baseAudioType,
  formatRecordingClock,
  pickRecordingMime,
  recordingErrorMessage,
  recordingFileName,
} from "./recording";

type Phase = "idle" | "starting" | "recording" | "stopping" | "recorded";
type Origin = "recording" | "file";

function recorderAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof MediaRecorder !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function"
  );
}

/**
 * Import audio: record a voice note in the browser or choose an audio file.
 * Both paths upload as the "audio" import kind: duration check, speech-to-text,
 * draft.
 */
export function AudioCapture({
  limits,
  busy,
  onImport,
}: {
  limits: Limits;
  busy: boolean;
  onImport: (file: File) => void;
}) {
  const [supported] = useState(recorderAvailable);
  const [phase, setPhase] = useState<Phase>("idle");
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [limitReached, setLimitReached] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const mimeRef = useRef<string | null>(null);
  const tickRef = useRef<number | null>(null);
  const limitTimerRef = useRef<number | null>(null);
  const stoppingRef = useRef(false);
  const discardRef = useRef(false);
  const mountedRef = useRef(true);
  const runIdRef = useRef(0);

  const maxMs = Math.max(1000, limits.maxAudioMinutes * 60_000);

  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  const clearTimers = () => {
    if (tickRef.current !== null) {
      window.clearInterval(tickRef.current);
      tickRef.current = null;
    }
    if (limitTimerRef.current !== null) {
      window.clearTimeout(limitTimerRef.current);
      limitTimerRef.current = null;
    }
  };

  const releaseStream = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
      discardRef.current = true;
      clearTimers();
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // The recorder stopped on its own.
        }
      }
      releaseStream();
    };
  }, []);

  const stopRecorder = (auto: boolean) => {
    if (auto) setLimitReached(true);
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive" || stoppingRef.current) return;
    stoppingRef.current = true;
    setPhase("stopping");
    recorder.stop();
  };

  const startRecording = async () => {
    if (phase === "starting" || phase === "recording" || phase === "stopping") return;
    if (!supported) return;
    setError(null);
    setLimitReached(false);
    setOrigin(null);
    setFile(null);
    setDurationMs(0);
    setElapsedMs(0);
    chunksRef.current = [];
    discardRef.current = false;
    stoppingRef.current = false;
    const runId = ++runIdRef.current;
    setPhase("starting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current || runIdRef.current !== runId) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const mime = pickRecordingMime((type) => MediaRecorder.isTypeSupported(type));
      mimeRef.current = mime;
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        discardRef.current = true;
        stoppingRef.current = false;
        clearTimers();
        releaseStream();
        recorderRef.current = null;
        if (!mountedRef.current) return;
        setFile(null);
        setOrigin(null);
        setError("Bei der Aufnahme ist ein Fehler aufgetreten. Bitte starte sie neu.");
        setPhase("idle");
      };
      recorder.onstop = () => {
        const recorded = chunksRef.current;
        chunksRef.current = [];
        stoppingRef.current = false;
        clearTimers();
        releaseStream();
        recorderRef.current = null;
        const elapsed = Math.max(0, Date.now() - startedAtRef.current);
        if (!mountedRef.current) return;
        if (discardRef.current) {
          discardRef.current = false;
          setPhase("idle");
          return;
        }
        const rawType = recorder.mimeType || mimeRef.current || "audio/webm";
        const type = baseAudioType(rawType) || "audio/webm";
        const blob = new Blob(recorded, { type });
        if (blob.size === 0) {
          setFile(null);
          setOrigin(null);
          setError("Die Aufnahme ist leer. Bitte nimm sie neu auf.");
          setPhase("idle");
          return;
        }
        const next = new File([blob], recordingFileName(type), { type });
        const problem = checkFiles([next], "audio", limits);
        if (problem) {
          setFile(null);
          setOrigin(null);
          setError(problem);
          setPhase("idle");
          return;
        }
        setFile(next);
        setOrigin("recording");
        setDurationMs(Math.min(elapsed, maxMs));
        setElapsedMs(Math.min(elapsed, maxMs));
        setPhase("recorded");
      };

      startedAtRef.current = Date.now();
      recorder.start();
      setPhase("recording");

      tickRef.current = window.setInterval(() => {
        const elapsed = Date.now() - startedAtRef.current;
        setElapsedMs(Math.min(elapsed, maxMs));
        if (elapsed >= maxMs) stopRecorder(true);
      }, 250);
      limitTimerRef.current = window.setTimeout(() => stopRecorder(true), maxMs);
    } catch (caught) {
      if (!mountedRef.current || runIdRef.current !== runId) return;
      stoppingRef.current = false;
      releaseStream();
      setError(recordingErrorMessage(caught));
      setPhase("idle");
    }
  };

  const clearAudio = () => {
    runIdRef.current += 1;
    discardRef.current = true;
    clearTimers();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      stoppingRef.current = true;
      try {
        recorder.stop();
      } catch {
        // The recorder stopped on its own.
      }
    }
    releaseStream();
    setFile(null);
    setOrigin(null);
    setDurationMs(0);
    setElapsedMs(0);
    setLimitReached(false);
    setChecking(false);
    setError(null);
    setPhase("idle");
  };

  const chooseFile = (picked: File | null) => {
    if (!picked) return;
    const problem = checkFiles([picked], "audio", limits);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setLimitReached(false);
    setDurationMs(0);
    setElapsedMs(0);
    setOrigin("file");
    setFile(picked);
    setPhase("recorded");
  };

  const submit = async () => {
    if (!file || busy || checking) return;
    const problem = checkFiles([file], "audio", limits);
    if (problem) {
      setError(problem);
      return;
    }
    setChecking(true);
    setError(null);
    const seconds = await readAudioDuration(file);
    setChecking(false);
    if (seconds !== null && seconds > limits.maxAudioMinutes * 60) {
      setError(
        `Die Audiodatei ist ${formatMinutes(seconds)} lang. Erlaubt sind ${limits.maxAudioMinutes} Minuten.`,
      );
      return;
    }
    onImport(file);
  };

  return (
    <>
      <div>
        <h2 className="text-xl">Audio importieren</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Nimm eine Sprachnotiz auf oder wähle eine Audiodatei. Die KI verschriftet das Audio und
          baut daraus einen Entwurf.
        </p>
      </div>

      <input
        ref={fileInputRef}
        id="audio-file-input"
        type="file"
        accept="audio/*,.m4a,.mp3,.wav,.ogg,.webm"
        className="sr-only"
        onChange={(event) => {
          chooseFile(event.target.files?.[0] ?? null);
          event.target.value = "";
        }}
      />

      {(phase === "idle" || phase === "starting") && (
        <>
          {supported ? (
            <div className="rounded-xl border border-line bg-paper-2/50 p-4">
              <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-ink">Audio aufnehmen</p>
                  <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                    Höchstens {formatMinutes(maxMs / 1000)}. Die Aufnahme stoppt automatisch.
                  </p>
                </div>
                <Button size="lg" loading={phase === "starting"} onClick={() => void startRecording()}>
                  {phase !== "starting" && <Mic className="size-4" />}
                  Aufnahme starten
                </Button>
              </div>
            </div>
          ) : (
            <p role="alert" className="rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger">
              Dieser Browser kann kein Audio aufnehmen. Nutze eine aktuelle Version über HTTPS oder
              wähle eine Audiodatei.
            </p>
          )}

          <div className="flex items-center gap-3 text-xs uppercase tracking-wide text-ink-soft">
            <span className="h-px flex-1 bg-line" />
            oder
            <span className="h-px flex-1 bg-line" />
          </div>

          <label
            htmlFor="audio-file-input"
            className="tap flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line bg-paper/60 px-4 py-8 text-center transition hover:border-brand/50"
          >
            <AudioLines className="size-6 text-brand" />
            <span className="text-sm font-medium text-ink">Audiodatei auswählen</span>
            <span className="text-xs text-ink-soft">MP3, M4A, WAV, OGG oder WebM</span>
          </label>
        </>
      )}

      {(phase === "recording" || phase === "stopping") && (
        <div className="rounded-xl border border-line bg-paper-2/50 p-4">
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="flex items-center gap-2 text-sm font-medium text-ink">
                <span
                  className={cn(
                    "inline-block size-2.5 rounded-full bg-danger",
                    phase === "recording" && "animate-pulse motion-reduce:animate-none",
                  )}
                  aria-hidden
                />
                {phase === "recording" ? "Aufnahme läuft" : "Aufnahme wird gespeichert"}
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">
                {formatRecordingClock(elapsedMs)}
                <span className="ml-2 text-sm font-normal text-ink-soft">
                  von {formatRecordingClock(maxMs)}
                </span>
              </p>
            </div>
            <Button
              variant="secondary"
              size="lg"
              loading={phase === "stopping"}
              onClick={() => stopRecorder(false)}
            >
              {phase !== "stopping" && <Square className="size-4 fill-current" />}
              Aufnahme stoppen
            </Button>
          </div>
        </div>
      )}

      {phase === "recorded" && file && (
        <div className="space-y-3 rounded-xl border border-line bg-paper-2/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-ink">
              {origin === "recording" ? "Aufnahme fertig" : "Audiodatei ausgewählt"}
            </p>
            <p className="min-w-0 max-w-full truncate text-xs tabular-nums text-ink-soft">
              {file.name} · {formatMb(file.size)}
              {origin === "recording" ? ` · ${formatRecordingClock(durationMs)}` : ""}
            </p>
          </div>
          {previewUrl && <audio controls preload="metadata" src={previewUrl} className="w-full" />}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="lg" loading={busy || checking} onClick={() => void submit()}>
              <Upload className="size-4" />
              Audio importieren
            </Button>
            {supported && (
              <Button variant="secondary" size="lg" disabled={busy || checking} onClick={() => void startRecording()}>
                <RefreshCw className="size-4" />
                Neu aufnehmen
              </Button>
            )}
            <Button
              variant="secondary"
              size="lg"
              disabled={busy || checking}
              onClick={() => fileInputRef.current?.click()}
            >
              <AudioLines className="size-4" />
              Andere Datei wählen
            </Button>
            <Button variant="ghost" size="sm" disabled={busy || checking} onClick={clearAudio}>
              Entfernen
            </Button>
          </div>
        </div>
      )}

      {limitReached && (
        <p className="text-xs leading-relaxed text-ink-soft">
          Die Höchstlänge von {formatMinutes(maxMs / 1000)} ist erreicht. Die Aufnahme wurde gestoppt.
        </p>
      )}

      {error && (
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-danger/30 bg-danger/5 px-4 py-3">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
          <p className="flex-1 text-sm text-danger">{error}</p>
        </div>
      )}
    </>
  );
}
