import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Circle } from "lucide-react";
import { cn } from "../lib/utils";
import {
  estimatePassword,
  loadPasswordChecker,
  PASSWORD_MIN_LENGTH,
  type PasswordChecker,
  type PasswordTone,
  type PasswordVerdict,
} from "../lib/password";

const TONE_TEXT: Record<PasswordTone, string> = {
  danger: "text-danger",
  gold: "text-gold-text",
  sage: "text-sage-text",
  muted: "text-ink-soft",
};

const TONE_FILL: Record<PasswordTone, string> = {
  danger: "bg-danger",
  gold: "bg-gold",
  sage: "bg-sage",
  muted: "bg-ink/15",
};

/**
 * The verdict for one password, measured 120 ms after the last keystroke.
 * The heavy dictionaries load here, so a page that never opens the account
 * form never pays for them.
 */
export function usePasswordVerdict(password: string, userInputs: string[]): PasswordVerdict {
  const [checker, setChecker] = useState<PasswordChecker | null>(null);
  const [verdict, setVerdict] = useState<PasswordVerdict>(() => estimatePassword(password, null));
  /* The array is rebuilt on every render; the joined text is a stable key. */
  const inputsKey = useMemo(() => userInputs.filter(Boolean).join("\u0000"), [userInputs]);
  const inputs = useMemo(() => inputsKey.split("\u0000"), [inputsKey]);
  const latest = useRef({ password, inputs });
  latest.current = { password, inputs };

  useEffect(() => {
    let live = true;
    void loadPasswordChecker().then((loaded) => {
      if (live && loaded) setChecker(loaded);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!checker) {
      setVerdict(estimatePassword(password, null));
      return;
    }
    if (!password) {
      setVerdict(estimatePassword("", checker));
      return;
    }
    const timer = setTimeout(() => {
      const current = latest.current;
      setVerdict(estimatePassword(current.password, checker, current.inputs));
    }, 120);
    return () => clearTimeout(timer);
  }, [password, checker, inputsKey]);

  return verdict;
}

/**
 * Safety of the password, right under its field. The bar shows the zxcvbn
 * score in five steps; the rules below it name what is still missing.
 */
export function PasswordStrength({
  password,
  verdict,
  showRules,
}: {
  password: string;
  verdict: PasswordVerdict;
  showRules: boolean;
}) {
  if (!password) {
    return showRules ? (
      <div className="mt-2 space-y-1.5">
        <p className="text-xs leading-relaxed text-ink-soft">
          Drei Wörter, die nur du kennst, sind sicher und leicht zu merken.
        </p>
        <Rule ok={false} label={`Mindestens ${PASSWORD_MIN_LENGTH} Zeichen`} quiet />
        <Rule ok={false} label="Nicht leicht zu erraten" quiet />
      </div>
    ) : null;
  }

  const score = verdict.score;
  const filled = score === null ? 0 : score + 1;
  const label = score === null ? "Sicherheit wird geprüft …" : verdict.label;

  return (
    <div className="mt-2 space-y-2">
      <div className="flex items-center gap-2">
        <div className="flex flex-1 gap-1" aria-hidden>
          {[0, 1, 2, 3, 4].map((step) => (
            <span
              key={step}
              className={cn(
                "h-1.5 flex-1 rounded-full transition-colors duration-200",
                step < filled ? TONE_FILL[verdict.tone] : "bg-ink/10",
              )}
            />
          ))}
        </div>
        <span
          className={cn("shrink-0 text-xs font-medium tabular-nums", TONE_TEXT[verdict.tone])}
          aria-live="polite"
        >
          {label}
        </span>
      </div>

      {verdict.hint && (
        <p className="text-xs leading-relaxed text-ink-soft">{verdict.hint}</p>
      )}

      {showRules && (
        <div className="space-y-1.5">
          <Rule ok={verdict.longEnough} label={`Mindestens ${PASSWORD_MIN_LENGTH} Zeichen`} />
          <Rule ok={verdict.strongEnough} label="Nicht leicht zu erraten" />
        </div>
      )}
    </div>
  );
}

function Rule({ ok, label, quiet = false }: { ok: boolean; label: string; quiet?: boolean }) {
  const Icon = ok ? Check : Circle;
  return (
    <p className={cn("flex items-center gap-1.5 text-xs", ok ? "text-sage-text" : quiet ? "text-ink-soft" : "text-ink-soft")}>
      <Icon className={cn("size-3.5 shrink-0", ok ? "text-sage-text" : "text-ink-soft/70")} aria-hidden />
      <span className="sr-only">{ok ? "erfüllt:" : "offen:"}</span>
      {label}
    </p>
  );
}
