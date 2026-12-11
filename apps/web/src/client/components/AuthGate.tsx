import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { Button, Field, Input, Textarea } from "./ui";
import { BrandMark, BrandWordmark } from "./Brand";
import { AccessNotify } from "./AccessNotify";
import {
  accessState,
  login as platformLogin,
  logout as platformLogout,
  PlatformError,
  PROJECT,
  requestAccess,
  requestFor,
  resendVerification,
  session as platformSession,
  signup as platformSignup,
  verifyCode,
  type AccessRequest,
} from "../lib/platform";
import { ApiError, redeemAccessInvite, setDevToken } from "../lib/api";
import { clearToken } from "../lib/platform";
import { clearImageCache } from "../lib/sw";
import { saveSignupName } from "../lib/signup-name";

type Mode =
  | "checking"
  | "login"
  | "signup"
  | "verify"
  | "request"
  | "pending"
  | "invite"
  | "stuck";

/* One automatic retry per half minute. Without it, a token that still lacks
   the grant after a refresh would bounce the gate forever. */
const RETRY_KEY = "rezeptor.gateRetryAt";

function retriedRecently(): boolean {
  try {
    const at = Number(sessionStorage.getItem(RETRY_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at < 30_000;
  } catch {
    return false;
  }
}

function markRetry(): void {
  try {
    sessionStorage.setItem(RETRY_KEY, String(Date.now()));
  } catch {
    // Private mode may refuse storage. The stack still retries once per mount.
  }
}

function clearRetry(): void {
  try {
    sessionStorage.removeItem(RETRY_KEY);
  } catch {
    // Nothing to clear when storage is refused.
  }
}

function inviteError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "validation_failed") {
      return error.detail === "self_invite"
        ? "Das ist dein eigener Einladungscode. Teile ihn mit einer anderen Person."
        : "Der Code hat nicht die richtige Form. Er sieht so aus: ABCD-2345.";
    }
    if (error.code === "not_found") {
      return "Dieser Einladungscode ist ungültig, abgelaufen oder schon benutzt.";
    }
    if (error.code === "rate_limited") return "Zu viele Versuche. Bitte warte eine Minute.";
    return error.message || "Der Code konnte nicht eingelöst werden.";
  }
  return "Der Code konnte nicht eingelöst werden.";
}

export function AuthGate({ code, onRetry }: { code: string | undefined; onRetry: () => void }) {
  const location = useLocation();
  const inviteCode = (() => {
    const match = location.pathname.match(/^\/e\/([^/]+)\/?$/);
    if (!match?.[1]) return null;
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  })();
  const [mode, setMode] = useState<Mode>(code === "not_member" ? "checking" : "login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [message, setMessage] = useState("");
  const [digits, setDigits] = useState("");
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verifyNote, setVerifyNote] = useState<string | null>(null);
  const [dev, setDev] = useState("");
  const [answer, setAnswer] = useState<AccessRequest | null>(null);
  const [codeInput, setCodeInput] = useState("");
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [inviteNote, setInviteNote] = useState<string | null>(null);

  /* `onRetry` is a fresh closure on every render. Keep it in a ref so the
     gate check runs once per code, not once per render. */
  const retry = useRef(onRetry);
  retry.current = onRetry;

  /**
   * A known account without access lands here on every reload. Ask the
   * platform what it already knows before showing the form: a pending request
   * belongs on the waiting screen, not behind a second request, and an
   * unconfirmed address belongs on the code screen, not behind a refusal.
   */
  useEffect(() => {
    if (code !== "not_member") {
      clearRetry();
      setMode("login");
      return;
    }
    let alive = true;
    /* An invite link is the answer to the missing grant. Do not send the
       person through the request form first. */
    if (inviteCode) {
      setMode("invite");
      return () => {
        alive = false;
      };
    }
    setMode("checking");
    Promise.all([accessState(), platformSession().catch(() => ({ user: null }))])
      .then(([state, { user }]) => {
        if (!alive) return;
        if (state.projects.includes(PROJECT)) {
          if (retriedRecently()) {
            setMode("stuck");
            return;
          }
          markRetry();
          retry.current();
          return;
        }
        clearRetry();
        if (user && user.emailVerified === false) {
          setEmail(user.email);
          setMode("verify");
          return;
        }
        const request = requestFor(state.requests, PROJECT);
        setAnswer(request);
        if (request?.status === "pending") {
          setMode("pending");
          return;
        }
        if (request?.status === "approved") {
          if (retriedRecently()) {
            setMode("stuck");
            return;
          }
          markRetry();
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
  }, [code, inviteCode]);

  /* One redeem per mount. The code is single use; a reload after the grant
     finds the grant in `me` and never shows this gate again. */
  useEffect(() => {
    if (mode !== "invite" || !inviteCode) return;
    let alive = true;
    const doneKey = `rezeptor.inviteDone:${inviteCode}`;
    try {
      if (sessionStorage.getItem(doneKey)) {
        setMode("stuck");
        return;
      }
    } catch {
      // Private mode may refuse storage. The grant still lands.
    }
    void (async () => {
      try {
        await redeemAccessInvite(inviteCode);
        if (!alive) return;
        try {
          sessionStorage.setItem(doneKey, "1");
        } catch {
          // Storage is only a loop guard.
        }
        /* Stay on the invite URL: its page shows the welcome and the way in. */
        window.location.replace(window.location.pathname);
      } catch (caught) {
        if (!alive) return;
        setInviteNote(inviteError(caught));
        setError(null);
        setMode("request");
      }
    })();
    return () => {
      alive = false;
    };
  }, [mode, inviteCode]);

  /** The code from a message, on the request or waiting screen. */
  async function redeem() {
    const value = codeInput.trim();
    if (!value || redeemBusy) return;
    setRedeemBusy(true);
    setError(null);
    try {
      await redeemAccessInvite(value);
      window.location.replace("/");
    } catch (caught) {
      setError(inviteError(caught));
    } finally {
      setRedeemBusy(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const first = firstName.trim();
    const last = lastName.trim();
    if (mode === "signup" && (!first || !last)) {
      setError("Bitte trage deinen Vor- und Nachnamen ein.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (mode === "login" || mode === "signup") {
        const result =
          mode === "login"
            ? await platformLogin(email.trim(), password)
            : await platformSignup(email.trim(), password, first);
        /* Only the first name goes to the platform. The last name waits in
           this browser until the account can save its rezeptor name. */
        if (mode === "signup") saveSignupName(email.trim(), first, last);
        /* The code screen owns the session now; a project token would only
           bounce back as a member without a grant. */
        if (result.user && result.user.emailVerified === false) {
          clearToken();
          setVerifyNote(null);
          setDigits("");
          setMode("verify");
          return;
        }
      } else if (mode === "verify") {
        await verifyCode(digits);
        clearToken();
        onRetry();
        return;
      } else if (mode === "request") {
        await requestAccess(message.trim());
        setMode("pending");
        return;
      }
      clearToken();
      onRetry();
    } catch (caught) {
      if (caught instanceof PlatformError && caught.code === "email_unverified") {
        setVerifyNote("Bestätige zuerst deine E-Mail-Adresse. Danach kannst du den Zugang anfragen.");
        setMode("verify");
        return;
      }
      setError(caught instanceof Error ? caught.message : "Das hat nicht geklappt.");
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setResending(true);
    setError(null);
    setVerifyNote(null);
    try {
      const result = await resendVerification();
      setVerifyNote(
        result.alreadyVerified
          ? "Die Adresse ist schon bestätigt. Lade die Seite neu."
          : result.sent
            ? "Eine neue E-Mail ist unterwegs. Der Code aus der alten E-Mail gilt nicht mehr."
            : "Ein neuer Code liegt bereit. Im Entwicklungsmodus gibt es keinen Versand.",
      );
      setDigits("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Die E-Mail konnte nicht gesendet werden.");
    } finally {
      setResending(false);
    }
  }

  async function signOut() {
    clearToken();
    clearImageCache();
    clearRetry();
    await platformLogout().catch(() => undefined);
    setMode("login");
    setPassword("");
    setDigits("");
    setVerifyNote(null);
    setError(null);
    onRetry();
  }

  const title =
    mode === "login"
      ? "Willkommen zurück"
      : mode === "signup"
        ? "Konto erstellen"
        : mode === "verify"
          ? "E-Mail bestätigen"
          : mode === "request"
            ? "Zugang anfragen"
            : mode === "pending"
              ? "Anfrage ist unterwegs"
              : mode === "invite"
                ? "Einladung wird geprüft"
                : mode === "stuck"
                  ? "Sitzung ist alt"
                  : "Einen Moment";

  const lede =
    mode === "login"
      ? "Melde dich mit deinem ennio.vip-Konto an."
      : mode === "signup"
        ? "Ein Konto reicht für alle privaten Seiten. Bestätige danach deine E-Mail-Adresse, dann kannst du den Zugang anfragen."
        : mode === "verify"
          ? `Wir haben einen vierstelligen Code an ${email || "deine Adresse"} geschickt. Tippe ihn hier ein. Der Zugang zu Rezeptor lässt sich erst danach anfragen.`
          : mode === "request"
            ? "Dein Konto ist bekannt, aber Rezeptor ist noch nicht freigegeben. Schreib eine kurze Nachricht – der Betreiber antwortet."
            : mode === "pending"
              ? "Der Betreiber sieht deine Anfrage. Du bekommst eine E-Mail, sobald sie beantwortet ist."
              : mode === "invite"
                ? "Der Link öffnet Rezeptor für dieses Konto. Das dauert nur einen Moment."
                : mode === "stuck"
                  ? "Dein Zugang ist freigegeben, aber dieser Tab hält noch eine alte Anmeldung. Lade die Seite neu."
                  : "Wir prüfen, ob für dieses Konto schon eine Anfrage offen ist.";

  /* One screen while the gate checks. The spinner inside the card made the
     page flash between two layouts on every check. */
  if (mode === "checking") return <LoadingScreen />;

  const codeRedeem = (
    <div className="rounded-xl border border-line/70 bg-paper/60 p-3">
      <p className="text-sm font-medium text-ink">Einladungscode</p>
      <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">
        Hast du einen Code bekommen? Dann ist keine Anfrage nötig. Der Code schaltet den Zugang sofort frei.
      </p>
      <div className="mt-2 flex gap-2">
        <Input
          value={codeInput}
          onChange={(event) => setCodeInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void redeem();
            }
          }}
          autoCapitalize="characters"
          autoComplete="one-time-code"
          spellCheck={false}
          maxLength={20}
          placeholder="ABCD-2345"
          aria-label="Einladungscode"
          className="min-w-0 flex-1"
        />
        <Button
          type="button"
          variant="secondary"
          loading={redeemBusy}
          disabled={!codeInput.trim()}
          onClick={() => void redeem()}
        >
          Einlösen
        </Button>
      </div>
    </div>
  );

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

          {mode === "pending" ? (
            <div className="mt-6 space-y-3">
              <div className="rounded-xl bg-sage-soft px-4 py-3 text-sm text-sage-text">
                Deine Anfrage liegt beim Betreiber. Nichts weiter zu tun.
              </div>
              {codeRedeem}
              {error && (
                <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
                  {error}
                </p>
              )}
              <AccessNotify />
              <Button variant="secondary" className="w-full" onClick={() => void signOut()}>
                Abmelden
              </Button>
            </div>
          ) : mode === "invite" ? (
            <div className="mt-6 flex items-center gap-3 rounded-xl bg-ink/5 px-4 py-3 text-sm text-ink-soft">
              <Loader2 className="size-4 shrink-0 animate-spin" />
              Zugang wird freigeschaltet …
            </div>
          ) : mode === "stuck" ? (
            <div className="mt-6 space-y-3">
              <Button className="w-full" onClick={() => window.location.reload()}>
                Neu laden
              </Button>
              <Button variant="ghost" className="w-full" onClick={() => void signOut()}>
                Abmelden
              </Button>
            </div>
          ) : (
            <form className="mt-4 space-y-3" onSubmit={submit}>
              {(mode === "login" || mode === "signup") && inviteCode && (
                <p className="rounded-lg bg-sage-soft px-3 py-2 text-sm leading-relaxed text-sage-text">
                  Du folgst einer Einladung. Nach der Anmeldung ist der Zugang sofort frei.
                </p>
              )}
              {mode === "request" && inviteNote && (
                <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
                  {inviteNote} Du kannst trotzdem eine Anfrage senden.
                </p>
              )}
              {mode === "request" && answer?.status === "denied" && (
                <p className="rounded-lg bg-ink/5 px-3 py-2 text-sm leading-relaxed text-ink-soft">
                  Die letzte Anfrage wurde abgelehnt.{answer.note ? ` ${answer.note}` : ""} Du kannst es erneut
                  versuchen.
                </p>
              )}
              {mode === "signup" && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Vorname">
                      <Input
                        value={firstName}
                        onChange={(event) => setFirstName(event.target.value)}
                        autoComplete="given-name"
                        maxLength={60}
                        required
                      />
                    </Field>
                    <Field label="Nachname">
                      <Input
                        value={lastName}
                        onChange={(event) => setLastName(event.target.value)}
                        autoComplete="family-name"
                        maxLength={60}
                        required
                      />
                    </Field>
                  </div>
                  <p className="text-xs leading-relaxed text-ink-soft">
                    An ennio.vip geht nur dein Vorname. Den Nachnamen speichert Rezeptor.
                  </p>
                </>
              )}
              {(mode === "login" || mode === "signup") && (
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
              {mode === "verify" && (
                <Field label="Code" hint="Vier Ziffern aus der E-Mail.">
                  <Input
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]*"
                    maxLength={4}
                    required
                    autoFocus
                    placeholder="0000"
                    className="text-center text-lg tracking-[0.5em]"
                    value={digits}
                    onChange={(event) => setDigits(event.target.value.replace(/\D/g, "").slice(0, 4))}
                  />
                </Field>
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
              {mode === "request" && codeRedeem}

              {verifyNote && mode === "verify" && (
                <p className="rounded-lg bg-sage-soft px-3 py-2 text-sm leading-relaxed text-sage-text">
                  {verifyNote}
                </p>
              )}

              {error && (
                <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
                  {error}
                </p>
              )}

              <Button type="submit" className="w-full" loading={busy}>
                {mode === "login"
                  ? "Anmelden"
                  : mode === "signup"
                    ? "Konto erstellen"
                    : mode === "verify"
                      ? "Code bestätigen"
                      : "Anfrage senden"}
              </Button>

              {mode === "verify" && (
                <div className="flex items-center justify-between pt-1 text-sm">
                  <button
                    type="button"
                    className="text-ink-soft underline-offset-4 hover:text-ink hover:underline disabled:opacity-60"
                    disabled={resending}
                    onClick={() => void resend()}
                  >
                    {resending ? "Wird gesendet …" : "Neue E-Mail anfordern"}
                  </button>
                  <button
                    type="button"
                    className="text-ink-soft underline-offset-4 hover:text-ink hover:underline"
                    onClick={() => void signOut()}
                  >
                    Anderes Konto
                  </button>
                </div>
              )}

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

        {/* The install page needs no account. Offer it here, where a visitor
            without one lands. */}
        <p className="mt-4 text-center">
          <Link
            to="/installieren"
            className="inline-flex min-h-9 items-center gap-1.5 text-sm text-ink-soft underline-offset-4 transition hover:text-ink hover:underline"
          >
            Rezeptor als App installieren
          </Link>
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
