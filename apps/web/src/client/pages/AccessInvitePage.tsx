import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Link2, QrCode, RefreshCw, Trash2, UserPlus } from "lucide-react";
import { ApiError, api, qk } from "../lib/api";
import { cssVar } from "../lib/theme";
import { formatDate } from "../lib/utils";
import { Badge, Button, Card, Input, PageHeader, Skeleton, useToast } from "../components/ui";

type Invite = { id: string; code: string; url: string; expiresAt: string };

type QrOptions = {
  width?: number;
  margin?: number;
  color?: { dark?: string; light?: string };
};
type QrModule = { toDataURL?: (text: string, options?: QrOptions) => Promise<string> };

function inviteError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "rate_limited") return "Zu viele Einladungen in kurzer Zeit. Bitte warte einen Moment.";
    if (error.code === "unauthenticated" || error.code === "not_member") return "Bitte melde dich an.";
    return error.message || "Die Einladung konnte nicht erstellt werden.";
  }
  return "Die Einladung konnte nicht erstellt werden.";
}

/** `/einladen` — a member makes one code per person. The code opens Rezeptor. */
export function AccessInvitePage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [qr, setQr] = useState<string | null>(null);
  const [qrFailed, setQrFailed] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  const inviteQuery = useQuery({
    queryKey: qk.accessInvite,
    queryFn: () => api<Invite | null>("/api/access-invites"),
  });

  const create = useMutation({
    mutationFn: () => api<Invite>("/api/access-invites", { method: "POST" }),
    onSuccess: (data) => {
      toast.push("Einladung erstellt.", "success");
      setConfirmRevoke(false);
      queryClient.setQueryData(qk.accessInvite, data);
      void queryClient.invalidateQueries({ queryKey: qk.accessInvite });
    },
    onError: (error) => toast.push(inviteError(error), "error"),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => api(`/api/access-invites/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.push("Einladung zurückgezogen.", "info");
      setConfirmRevoke(false);
      queryClient.setQueryData(qk.accessInvite, null);
      void queryClient.invalidateQueries({ queryKey: qk.accessInvite });
    },
    onError: (error) => toast.push(inviteError(error), "error"),
  });

  const invite = inviteQuery.data ?? null;

  useEffect(() => {
    let cancelled = false;
    if (!invite?.url) {
      setQr(null);
      return;
    }
    setQrFailed(false);
    void (async () => {
      try {
        // qrcode ships without type declarations.
        const module = (await import("qrcode")) as { default?: QrModule } & QrModule;
        const generator = module.default?.toDataURL ?? module.toDataURL;
        if (!generator) throw new Error("qr_missing");
        const dataUrl = await generator(invite.url, {
          width: 220,
          margin: 1,
          color: { dark: cssVar("--color-ink", "#211c16"), light: cssVar("--color-surface", "#fffdfa") },
        });
        if (!cancelled) setQr(dataUrl);
      } catch {
        if (!cancelled) {
          setQr(null);
          setQrFailed(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [invite?.url]);

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.push(`${label} kopiert.`, "success");
    } catch {
      toast.push("Kopieren ging nicht. Markiere den Text und kopiere ihn von Hand.", "error");
    }
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Zugang teilen"
        subtitle="Ein Link oder Code öffnet Rezeptor für eine neue Person. Kein Warten auf eine Freigabe."
      />

      <div className="space-y-4">
        <Card className="p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">
              <UserPlus className="size-5" />
            </span>
            <div>
              <h2 className="text-lg">Neue Person einladen</h2>
              <p className="mt-1 text-sm leading-relaxed text-ink-soft">
                Wer den Link öffnet und sich mit einem ennio.vip-Konto anmeldet, ist sofort dabei. Der Code gilt sieben
                Tage und nur einmal. Du kannst ihn jederzeit zurückziehen. Ein neuer Code ersetzt den alten.
              </p>
            </div>
          </div>

          {inviteQuery.isPending && (
            <div className="mt-4 space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-2/3" />
            </div>
          )}

          {inviteQuery.isError && (
            <div className="mt-4">
              <p className="text-sm text-danger">Die Einladung konnte nicht geladen werden.</p>
              <Button variant="secondary" size="sm" className="mt-2" onClick={() => void inviteQuery.refetch()}>
                Erneut versuchen
              </Button>
            </div>
          )}

          {!inviteQuery.isPending && !inviteQuery.isError && !invite && (
            <Button className="mt-4" loading={create.isPending} onClick={() => create.mutate()}>
              <Link2 className="size-4" />
              Einladung erstellen
            </Button>
          )}

          {invite && (
            <div className="mt-4 rounded-xl border border-line/70 bg-paper/60 p-4">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                {qr ? (
                  <img
                    src={qr}
                    alt="QR-Code für den Einladungslink"
                    width={160}
                    height={160}
                    className="size-40 shrink-0 self-center rounded-lg border border-line bg-surface p-1 sm:self-start"
                  />
                ) : (
                  <div className="flex size-40 shrink-0 items-center justify-center self-center rounded-lg border border-dashed border-line p-3 text-center text-xs leading-relaxed text-ink-soft sm:self-start">
                    {qrFailed ? "QR-Code nicht verfügbar. Der Link funktioniert trotzdem." : "QR-Code wird erstellt …"}
                  </div>
                )}

                <div className="min-w-0 flex-1 space-y-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-soft">Code zum Eintippen</p>
                    <p className="mt-1 font-mono text-2xl tracking-[0.18em] text-ink" aria-label="Einladungscode">
                      {invite.code}
                    </p>
                  </div>

                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-soft">Link</p>
                    <Input
                      readOnly
                      value={invite.url}
                      aria-label="Einladungslink"
                      onFocus={(event) => event.target.select()}
                      className="mt-1"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={() => void copy(invite.url, "Link")}>
                      <Copy className="size-4" />
                      Link kopieren
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => void copy(invite.code, "Code")}>
                      <Copy className="size-4" />
                      Code kopieren
                    </Button>
                    <Badge tone="gold">7 Tage</Badge>
                    <Badge tone="neutral">einmal</Badge>
                  </div>

                  <p className="text-xs text-ink-soft">Gültig bis {formatDate(invite.expiresAt)}.</p>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button variant="ghost" size="sm" loading={create.isPending} onClick={() => create.mutate()}>
                      <RefreshCw className="size-4" />
                      Neuen Code erstellen
                    </Button>
                    {confirmRevoke ? (
                      <>
                        <Button
                          variant="danger"
                          size="sm"
                          loading={revoke.isPending}
                          onClick={() => revoke.mutate(invite.id)}
                        >
                          Wirklich zurückziehen
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setConfirmRevoke(false)}>
                          Abbrechen
                        </Button>
                      </>
                    ) : (
                      <Button variant="ghost" size="sm" onClick={() => setConfirmRevoke(true)}>
                        <Trash2 className="size-4" />
                        Zurückziehen
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </Card>

        <Card className="p-4">
          <h2 className="flex items-center gap-2 text-lg">
            <QrCode className="size-5 text-sage" />
            So funktioniert es
          </h2>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-ink-soft">
            <li>Du erstellst einen Code und schickst den Link oder den Code weiter.</li>
            <li>Die Person meldet sich mit einem ennio.vip-Konto an oder legt eines an.</li>
            <li>Der Zugang ist sofort offen. Ein Code gilt für genau eine Person.</li>
          </ol>
          <p className="mt-3 text-xs leading-relaxed text-ink-soft">
            Behandle den Code wie ein Passwort. Wer ihn hat, kommt hinein. Wenn ein Code verloren geht, zieh ihn zurück
            und erstelle einen neuen.
          </p>
        </Card>
      </div>
    </div>
  );
}
