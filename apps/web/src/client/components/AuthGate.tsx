import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button, Field, Input, Textarea } from "./ui";
import { BrandMark, BrandWordmark } from "./Brand";
import { AccessNotify } from "./AccessNotify";
import {
  accessState,
  login as platformLogin,
  logout as platformLogout,
  PROJECT,
  requestAccess,
  requestFor,
  signup as platformSignup,
  type AccessRequest,
} from "../lib/platform";
import { setDevToken } from "../lib/api";
import { clearToken } from "../lib/platform";

type Mode = "checking" | "login" | "signup" | "request" | "pending";

export function AuthGate({ code, onRetry }: { code: string | undefined; onRetry: () => void }) {
  const [mode, setMode] = useState<Mode>(code === "not_member" ? "checking" : "login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dev, setDev] = useState("");
  const [answer, setAnswer] = useState<AccessRequest | null>(null);

  /* `onRetry` is a fresh closure on every render. Keep it in a ref so the
     gate check runs once per code, not once per render. */
  const retry = useRef(onRetry);
  retry.current = onRetry;

  /**
   * A known account without access lands here on every reload. Ask the
   * platform what it already knows before showing the form: a pending request
   * belongs on the waiting screen, not behind a second request.
   */
  useEffect(() => {
    if (code !== "not_member") {
      setMode("login");
      return;
    }
    let alive = true;
    setMode("checking");
    accessState()
      .then((state) => {
        if (!alive) return;
        if (state.projects.includes(PROJECT)) {
          retry.current();
          return;
        }
        const request = requestFor(state.requests, PROJECT);
        setAnswer(request);
        if (request?.status === "pending") {
          setMode("pending");
          return;
        }
        if (request?.status === "approved") {
          retry.current();
          return;
        }
        setMode("request");
      })
      .catch(() => {
        if (alive) setMode("request");
      });
    return () => {
      alive = false;
    };
  }, [code]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "login") {
        await platformLogin(email.trim(), password);
      } else if (mode === "signup") {
        await platformSignup(email.trim(), password, name.trim());
      } else if (mode === "request") {
        await requestAccess(message.trim());
        setMode("pending");
        return;
      }
      clearToken();
      onRetry();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Das hat nicht geklappt.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    clearToken();
    await platformLogout().catch(() => undefined);
    setMode("login");
    setPassword("");
    onRetry();
  }

  const title =
    mode === "login"
      ? "Willkommen zurück"
      : mode === "signup"
        ? "Konto erstellen"
        : mode === "request"
          ? "Zugang anfragen"
          : mode === "pending"
            ? "Anfrage ist unterwegs"
            : "Einen Moment";

  const lede =
    mode === "login"
      ? "Melde dich mit deinem ennio.vip-Konto an."
      : mode === "signup"
        ? "Ein Konto reicht für alle privaten Seiten. Der Zugang zu Rezeptor wird danach freigegeben."
        : mode === "request"
          ? "Dein Konto ist bekannt, aber Rezeptor ist noch nicht freigegeben. Schreib eine kurze Nachricht – der Betreiber antwortet."
          : mode === "pending"
            ? "Der Betreiber sieht deine Anfrage. Du bekommst eine E-Mail, sobald sie beantwortet ist."
            : "Wir prüfen, ob für dieses Konto schon eine Anfrage offen ist.";

  return (
    <div
      className="paper-grain flex min-h-dvh items-center justify-center px-4"
      style={{
        paddingTop: "calc(2rem + var(--safe-top))",
        paddingBottom: "calc(2rem + var(--safe-bottom))",
      }}
    >
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <BrandMark className="mx-auto mb-3 h-16 w-auto" />
          <h1 className="flex justify-center">
            <BrandWordmark className="h-9 w-auto text-ink" label="Rezeptor" />
          </h1>
          <p className="mt-2 text-sm text-ink-soft">Rezepte für Familie und Freunde.</p>
        </div>

        <div className="rounded-[var(--radius-card)] border border-line bg-surface/85 p-6 shadow-sm">
          <h2 className="text-xl">{title}</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">{lede}</p>

          {mode === "checking" ? (
            <div className="mt-6 flex items-center gap-2 text-sm text-ink-soft">
              <Loader2 className="size-4 animate-spin text-brand" />
              Zugang wird geprüft …
            </div>
          ) : mode === "pending" ? (
            <div className="mt-6 space-y-3">
              <div className="rounded-xl bg-sage-soft px-4 py-3 text-sm text-sage-text">
                Deine Anfrage liegt beim Betreiber. Nichts weiter zu tun.
              </div>
              <AccessNotify />
              <Button variant="secondary" className="w-full" onClick={() => void signOut()}>
                Abmelden
              </Button>
            </div>
          ) : (
            <form className="mt-5 space-y-3" onSubmit={submit}>
              {mode === "request" && answer?.status === "denied" && (
                <p className="rounded-lg bg-ink/5 px-3 py-2 text-sm leading-relaxed text-ink-soft">
                  Die letzte Anfrage wurde abgelehnt.{answer.note ? ` ${answer.note}` : ""} Du kannst es erneut
                  versuchen.
                </p>
              )}
              {mode === "signup" && (
                <Field label="Name">
                  <Input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
                </Field>
              )}
              {mode !== "request" && (
                <>
                  <Field label="E-Mail">
                    <Input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                    />
                  </Field>
                  <Field label="Passwort">
                    <Input
                      type="password"
                      required
                      minLength={8}
                      autoComplete={mode === "signup" ? "new-password" : "current-password"}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                    />
                  </Field>
                </>
              )}
              {mode === "request" && (
                <Field label="Nachricht" hint="Optional. Ein Satz reicht.">
                  <Textarea
                    value={message}
                    onChange={(event) => setMessage(event.target.value)}
                    maxLength={1000}
                    rows={3}
                    placeholder="Wer bist du?"
                  />
                </Field>
              )}

              {error && (
                <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
                  {error}
                </p>
              )}

              <Button type="submit" className="w-full" loading={busy}>
                {mode === "login" ? "Anmelden" : mode === "signup" ? "Konto erstellen" : "Anfrage senden"}
              </Button>

              {mode === "login" && (
                <div className="flex items-center justify-between pt-1 text-sm">
                  <button
                    type="button"
                    className="text-ink-soft underline-offset-4 hover:text-ink hover:underline"
                    onClick={() => {
                      setMode("signup");
                      setError(null);
                    }}
                  >
                    Konto erstellen
                  </button>
                  <a
                    href="https://ennio.vip/login"
                    className="text-ink-soft underline-offset-4 hover:text-ink hover:underline"
                  >
                    Passwort vergessen?
                  </a>
                </div>
              )}

              {mode === "signup" && (
                <button
                  type="button"
                  className="w-full text-sm text-ink-soft underline-offset-4 hover:text-ink hover:underline"
                  onClick={() => {
                    setMode("login");
                    setError(null);
                  }}
                >
                  Ich habe schon ein Konto
                </button>
              )}

              {mode === "request" && (
                <Button type="button" variant="ghost" className="w-full" onClick={() => void signOut()}>
                  Mit einem anderen Konto anmelden
                </Button>
              )}
            </form>
          )}
        </div>

        <p className="mt-6 text-center text-xs leading-relaxed text-ink-soft">
          Zugang nur für freigegebene Konten. Keine öffentliche Seite.
          <br />
          Ein Dienst von{" "}
          <a href="https://ennio.vip" className="underline underline-offset-2 hover:text-ink">
            ennio.vip
          </a>
          .
        </p>

        {import.meta.env.DEV && (
          <details className="mt-6 text-center text-xs text-ink-soft">
            <summary className="cursor-pointer">Lokale Entwicklung</summary>
            <div className="mt-2 space-y-2">
              <Input value={dev} onChange={(event) => setDev(event.target.value)} placeholder="dev:sub:email:Name" />
              <Button
                variant="secondary"
                size="sm"
                className="w-full"
                onClick={() => {
                  setDevToken(dev);
                  onRetry();
                }}
              >
                Mit Dev-Token laden
              </Button>
            </div>
          </details>
        )}
      </div>
    </div>
  );
}

export function LoadingScreen() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <div className="flex items-center gap-3 text-ink-soft">
        <Loader2 className="size-5 animate-spin text-brand" />
        <BrandWordmark className="h-5 w-auto" label="Rezeptor" />
        <span className="text-sm">wird geladen …</span>
      </div>
    </div>
  );
}
