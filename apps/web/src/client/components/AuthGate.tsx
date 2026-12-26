import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { AlertCircle, Eye, EyeOff, Loader2, X } from "lucide-react";
import { Button, Field, Input, Textarea } from "./ui";
import { PasswordStrength, usePasswordVerdict } from "./PasswordStrength";
import { estimatePassword, loadPasswordChecker } from "../lib/password";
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
import { clearOfflineCaches } from "../lib/sw";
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

type FieldKey = "firstName" | "lastName" | "email" | "password" | "code";
type FieldErrors = Partial<Record<FieldKey, string>>;

/* Good enough to catch a typo before the round trip. The platform has the
   final word on whether the address exists. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const FIELD_ORDER: FieldKey[] = ["firstName", "lastName", "email", "password", "code"];

/** One problem with the whole form, not with a single field. */
function FormAlert({ children, onDismiss }: { children: React.ReactNode; onDismiss?: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-xl border border-danger/25 bg-danger/[0.06] px-3 py-2.5 text-sm leading-relaxed text-danger"
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{children}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Hinweis schließen"
          className="-mr-1 -mt-0.5 rounded-md p-1 text-danger/70 transition hover:bg-danger/10 hover:text-danger"
        >
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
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
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [showPassword, setShowPassword] = useState(false);
  const [verifyNote, setVerifyNote] = useState<string | null>(null);
  const [dev, setDev] = useState("");
  const [answer, setAnswer] = useState<AccessRequest | null>(null);
  const [codeInput, setCodeInput] = useState(inviteCode ?? "");
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [inviteNote, setInviteNote] = useState<string | null>(null);

  const fieldRefs = useRef<Partial<Record<FieldKey, HTMLInputElement | null>>>({});
  const verdict = usePasswordVerdict(password, [email, firstName, lastName]);

  function clearFieldError(key: FieldKey): void {
    setFieldErrors((previous) => {
      if (!previous[key]) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  }

  function clearErrors(): void {
    setError(null);
    setFieldErrors({});
  }

  function focusFirstInvalid(errors: FieldErrors): void {
    const key = FIELD_ORDER.find((name) => errors[name]);
    if (key) fieldRefs.current[key]?.focus();
  }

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

  /* Keep the invite code from `/e/<code>` in the field on every fallback
     screen, so an auto-redeem failure never loses it. */
  useEffect(() => {
    if (inviteCode) setCodeInput(inviteCode);
  }, [inviteCode]);

  /* One redeem per mount. The code is single use; a reload after the grant
     finds the grant in `me` and never shows this gate again. Runs once the
     gate knows the visitor is authenticated, not only in "invite" mode. */
  useEffect(() => {
    if (code !== "not_member" || !inviteCode) return;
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
  }, [code, inviteCode]);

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

  /**
   * Every rule the form can decide on its own, in German and next to the
   * field it belongs to. The platform request only runs when this list is
   * empty, so a typo never costs a round trip.
   */
  async function validate(): Promise<FieldErrors> {
    const next: FieldErrors = {};
    const address = email.trim();
    const first = firstName.trim();
    const last = lastName.trim();

    if (mode === "signup") {
      if (!first) next.firstName = "Bitte trage deinen Vornamen ein.";
      if (!last) next.lastName = "Bitte trage deinen Nachnamen ein.";
    }
    if (mode === "login" || mode === "signup") {
      if (!address) next.email = "Bitte trage deine E-Mail-Adresse ein.";
      else if (!EMAIL_SHAPE.test(address)) next.email = "Diese Adresse sieht unvollständig aus. Beispiel: name@beispiel.de";
      if (!password) {
        next.password = "Bitte trage dein Passwort ein.";
      } else if (mode === "signup") {
        const checker = await loadPasswordChecker();
        const measured = estimatePassword(password, checker, [address, first, last]);
        if (checker && !measured.strongEnough) {
          next.password =
            "Dieses Passwort ist zu leicht zu erraten. Nimm mehr Zeichen oder eine Wortfolge, die niemand errät.";
        }
      }
    }
    if (mode === "verify" && digits.length !== 4) next.code = "Der Code hat vier Ziffern.";
    return next;
  }

  /** Where a refusal from the platform belongs, and what it means in German. */
  function failureFor(caught: unknown): { field?: FieldKey; text: string } {
    if (caught instanceof PlatformError) {
      if (caught.status === 0) {
        return { text: "Keine Verbindung zum Kontodienst. Prüfe dein Netz und versuche es erneut." };
      }
      if (caught.code === "conflict") {
        return { field: "email", text: "Für diese Adresse gibt es schon ein Konto. Melde dich stattdessen an." };
      }
      if (caught.status === 401) {
        return { text: "E-Mail oder Passwort stimmen nicht. Prüfe beides und versuche es erneut." };
      }
      if (caught.status === 429) {
        return { text: "Zu viele Versuche in kurzer Zeit. Warte eine Minute und versuche es erneut." };
      }
      /* The platform owns its own password rule. Show what it said, in
         German, next to the password field. */
      if (caught.status === 400 && mode === "signup") {
        return { field: "password", text: caught.message };
      }
      if (caught.status >= 500) {
        return { text: "Der Kontodienst hat gerade ein Problem. Das liegt nicht an dir. Versuche es in einer Minute erneut." };
      }
      return { text: caught.message };
    }
    return { text: "Das hat nicht geklappt. Versuche es erneut." };
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const address = email.trim();
    const first = firstName.trim();
    const last = lastName.trim();
    const problems = await validate();
    if (Object.keys(problems).length > 0) {
      setFieldErrors(problems);
      setError(null);
      focusFirstInvalid(problems);
      return;
    }
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      if (mode === "login" || mode === "signup") {
        const result =
          mode === "login"
            ? await platformLogin(address, password)
            : await platformSignup(address, password, first);
        /* Only the first name goes to the platform. The last name waits in
           this browser until the account can save its rezeptor name. */
        if (mode === "signup") saveSignupName(address, first, last);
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
      const failure = failureFor(caught);
      if (failure.field) {
        setFieldErrors({ [failure.field]: failure.text });
        fieldRefs.current[failure.field]?.focus();
      } else {
        setError(failure.text);
      }
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setResending(true);
    setError(null);
    setFieldErrors({});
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
    clearOfflineCaches();
    clearRetry();
    await platformLogout().catch(() => undefined);
    setMode("login");
    setPassword("");
    setDigits("");
    setVerifyNote(null);
    setFieldErrors({});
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
          onChange={(event) => {
            setCodeInput(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void redeem();
            }
          }}
          autoCapitalize="characters"
          autoComplete="one-time-code"
          spellCheck={false}
          maxLength={80}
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
              {error && <FormAlert onDismiss={() => setError(null)}>{error}</FormAlert>}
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
            <form className="mt-4 space-y-3" onSubmit={submit} noValidate>
              {(mode === "login" || mode === "signup") && inviteCode && (
                <p className="rounded-lg bg-sage-soft px-3 py-2 text-sm leading-relaxed text-sage-text">
                  Du folgst einer Einladung. Nach der Anmeldung ist der Zugang sofort frei.
                </p>
              )}
              {mode === "request" && inviteNote && (
                <FormAlert>
                  {inviteNote} Du kannst trotzdem eine Anfrage senden.
                </FormAlert>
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
                    <Field label="Vorname" error={fieldErrors.firstName}>
                      <Input
                        ref={(element) => {
                          fieldRefs.current.firstName = element;
                        }}
                        value={firstName}
                        onChange={(event) => {
                          setFirstName(event.target.value);
                          clearFieldError("firstName");
                          setError(null);
                        }}
                        autoComplete="given-name"
                        maxLength={60}
                        required
                        aria-invalid={Boolean(fieldErrors.firstName)}
                      />
                    </Field>
                    <Field label="Nachname" error={fieldErrors.lastName}>
                      <Input
                        ref={(element) => {
                          fieldRefs.current.lastName = element;
                        }}
                        value={lastName}
                        onChange={(event) => {
                          setLastName(event.target.value);
                          clearFieldError("lastName");
                          setError(null);
                        }}
                        autoComplete="family-name"
                        maxLength={60}
                        required
                        aria-invalid={Boolean(fieldErrors.lastName)}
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
                  <Field label="E-Mail" error={fieldErrors.email}>
                    <Input
                      ref={(element) => {
                        fieldRefs.current.email = element;
                      }}
                      type="email"
                      inputMode="email"
                      required
                      autoComplete="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={email}
                      onChange={(event) => {
                        setEmail(event.target.value);
                        clearFieldError("email");
                        setError(null);
                      }}
                      aria-invalid={Boolean(fieldErrors.email)}
                    />
                  </Field>
                  <div>
                    <label htmlFor="auth-password" className="mb-1.5 block text-sm font-medium text-ink">
                      Passwort
                    </label>
                    <div className="relative">
                      <Input
                        id="auth-password"
                        ref={(element) => {
                          fieldRefs.current.password = element;
                        }}
                        type={showPassword ? "text" : "password"}
                        required
                        autoComplete={mode === "signup" ? "new-password" : "current-password"}
                        value={password}
                        onChange={(event) => {
                          setPassword(event.target.value);
                          clearFieldError("password");
                          setError(null);
                        }}
                        aria-invalid={Boolean(fieldErrors.password)}
                        aria-describedby={mode === "signup" ? "auth-password-strength" : undefined}
                        className="pr-12"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((shown) => !shown)}
                        aria-label={showPassword ? "Passwort verbergen" : "Passwort anzeigen"}
                        aria-pressed={showPassword}
                        className="absolute right-1 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-lg text-ink-soft transition hover:text-ink"
                      >
                        {showPassword ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                      </button>
                    </div>
                    {mode === "signup" && (
                      <div id="auth-password-strength">
                        <PasswordStrength password={password} verdict={verdict} showRules />
                      </div>
                    )}
                    {fieldErrors.password && (
                      <p role="alert" className="mt-1.5 flex items-start gap-1.5 text-xs leading-relaxed text-danger">
                        <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                        <span>{fieldErrors.password}</span>
                      </p>
                    )}
                  </div>
                </>
              )}
              {mode === "verify" && (
                <Field label="Code" hint="Vier Ziffern aus der E-Mail." error={fieldErrors.code}>
                  <Input
                    ref={(element) => {
                      fieldRefs.current.code = element;
                    }}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]*"
                    maxLength={4}
                    required
                    autoFocus
                    placeholder="0000"
                    className="text-center text-lg tracking-[0.5em]"
                    value={digits}
                    onChange={(event) => {
                      setDigits(event.target.value.replace(/\D/g, "").slice(0, 4));
                      clearFieldError("code");
                      setError(null);
                    }}
                    aria-invalid={Boolean(fieldErrors.code)}
                  />
                </Field>
              )}
              {mode === "request" && (
                <Field label="Nachricht" hint="Optional. Ein Satz reicht.">
                  <Textarea
                    value={message}
                    onChange={(event) => {
                      setMessage(event.target.value);
                      setError(null);
                    }}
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

              {error && <FormAlert onDismiss={() => setError(null)}>{error}</FormAlert>}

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
                      setShowPassword(false);
                      clearErrors();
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
                    setShowPassword(false);
                    clearErrors();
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
