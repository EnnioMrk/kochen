import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { CheckCircle2, Link2, Loader2 } from "lucide-react";
import { ApiError, redeemAccessInvite } from "../lib/api";
import { Button, Card, PageHeader } from "../components/ui";

function messageFor(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "not_found") return "Dieser Einladungscode ist ungültig, abgelaufen oder schon benutzt.";
    if (error.code === "validation_failed") {
      return error.detail === "self_invite"
        ? "Das ist dein eigener Einladungscode. Teile ihn mit einer anderen Person."
        : "Der Code hat nicht die richtige Form. Er sieht so aus: ABCD-2345.";
    }
    if (error.code === "rate_limited") return "Zu viele Versuche. Bitte warte eine Minute.";
    if (error.code === "unauthenticated" || error.code === "not_member") {
      return "Bitte melde dich an und öffne den Link erneut.";
    }
    return error.message || "Der Code konnte nicht eingelöst werden.";
  }
  return "Der Code konnte nicht eingelöst werden.";
}

/** `/e/:code` — the landing page after the gate let the account through. */
export function RedeemInvitePage() {
  const { code } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const [state, setState] = useState<"checking" | "ok" | "error">("checking");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!code) {
      setError("Der Link enthält keinen Code.");
      setState("error");
      return;
    }
    let alive = true;
    redeemAccessInvite(code)
      .then(() => {
        if (alive) setState("ok");
      })
      .catch((caught) => {
        if (!alive) return;
        setError(messageFor(caught));
        setState("error");
      });
    return () => {
      alive = false;
    };
  }, [code]);

  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Einladung" />
      <Card className="p-5">
        {state === "checking" && (
          <p className="flex items-center gap-3 text-sm text-ink-soft" role="status">
            <Loader2 className="size-4 animate-spin" />
            Der Zugang wird geprüft …
          </p>
        )}

        {state === "ok" && (
          <div className="text-center">
            <CheckCircle2 className="mx-auto size-10 text-sage" />
            <h2 className="mt-3 text-xl">Du bist dabei</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-soft">
              Der Zugang zu Rezeptor ist offen. Du kannst jetzt Rezepte erfassen, kochen und mit den anderen teilen.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button onClick={() => navigate("/")}>Zu den Rezepten</Button>
              <Button variant="secondary" onClick={() => navigate("/erfassen")}>
                Erstes Rezept erfassen
              </Button>
            </div>
          </div>
        )}

        {state === "error" && (
          <div className="text-center">
            <Link2 className="mx-auto size-10 text-ink-soft" />
            <h2 className="mt-3 text-xl">Der Code passt nicht</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-soft">{error}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button onClick={() => navigate("/")}>Zu den Rezepten</Button>
              <Link
                to="/einstellungen"
                className="inline-flex items-center text-sm text-ink-soft underline-offset-4 hover:underline"
              >
                Eigenen Code erstellen
              </Link>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
