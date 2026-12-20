import { useEffect, useRef, useState } from "react";
import type { Visibility } from "@rezeptor/contracts";
import { AlertCircle, Check, Copy, QrCode, RefreshCw, Share2, Trash2 } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { cssVar } from "../../lib/theme";
import { errorText } from "../../lib/utils";
import { reusableShareLink, type ListedShareLink, type ShareLink } from "../../lib/share-links";
import { Button, Modal, Spinner, useToast } from "../ui";

async function makeQr(url: string): Promise<string | null> {
  try {
    // The QR encoder is large and rare. Load it only when a link is shown.
    const { toDataURL } = await import("qrcode");
    return await toDataURL(url, {
      margin: 1,
      width: 240,
      color: { dark: cssVar("--color-ink", "#211c16"), light: cssVar("--color-surface", "#fffdfa") },
    });
  } catch {
    return null;
  }
}

export function ShareModal({
  recipeId,
  title,
  visibility,
  open,
  onClose,
}: {
  recipeId: string;
  title?: string;
  visibility: Visibility;
  open: boolean;
  onClose: () => void;
}) {
  const toast = useToast();
  const [link, setLink] = useState<ShareLink | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [revoked, setRevoked] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);
  const startedFor = useRef<string | null>(null);

  useEffect(() => {
    setCanNativeShare(typeof navigator !== "undefined" && typeof navigator.share === "function");
  }, []);

  const create = useMutation({
    mutationFn: async () => {
      // Ask for the active link first. The POST below also reuses one on the
      // server, so two tabs or a lost list answer cannot make duplicates.
      const listed = await api<ListedShareLink[]>(`/api/recipes/${recipeId}/links`);
      const existing = reusableShareLink(listed);
      const created =
        existing ??
        (await api<ShareLink>(`/api/recipes/${recipeId}/links`, {
          method: "POST",
        }));
      return { created, image: await makeQr(created.url) };
    },
    onSuccess: ({ created, image }) => {
      setLink(created);
      setQr(image);
      setRevoked(false);
    },
  });

  const revoke = useMutation({
    mutationFn: (linkId: string) =>
      api<{ revoked: boolean }>(`/api/recipes/${recipeId}/links/${linkId}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      setLink(null);
      setQr(null);
      setRevoked(true);
      toast.push("Link widerrufen.", "success");
    },
    onError: (error) => toast.push(errorText(error), "error"),
  });

  const isPrivate = visibility === "private";

  /* Opening the dialog creates the link on its own. The ref keeps React's
     development double effect from asking twice for the same open. */
  useEffect(() => {
    if (!open) {
      startedFor.current = null;
      setLink(null);
      setQr(null);
      setRevoked(false);
      create.reset();
      return;
    }
    if (isPrivate) return;
    if (startedFor.current === recipeId) return;
    startedFor.current = recipeId;
    setLink(null);
    setQr(null);
    setRevoked(false);
    create.reset();
    create.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isPrivate, recipeId]);

  const retry = () => {
    setLink(null);
    setQr(null);
    setRevoked(false);
    create.reset();
    create.mutate();
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.push("Link kopiert.", "success");
    } catch {
      toast.push("Kopieren ging nicht. Markiere den Link und kopiere ihn von Hand.", "error");
    }
  };

  const nativeShare = async () => {
    if (!link) return;
    try {
      await navigator.share({
        title: title ?? "Rezept",
        text: title ? `${title} auf Rezeptor` : "Ein Rezept auf Rezeptor",
        url: link.url,
      });
    } catch (error) {
      if ((error as { name?: string } | null)?.name !== "AbortError") {
        toast.push("Teilen ging nicht. Kopiere den Link stattdessen.", "error");
      }
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Rezept teilen"
      footer={
        <Button variant="secondary" onClick={onClose}>
          Schließen
        </Button>
      }
    >
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-ink-soft">
          Wer den Link öffnet, kann das Rezept lesen – auch ohne Konto und ohne
          Anmeldung. Bearbeiten kann es niemand.
        </p>

        {isPrivate && (
          <p className="rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink">
            Private Rezepte lassen sich nicht teilen. Stelle die Sichtbarkeit
            zuerst auf Freunde oder Mitglieder.
          </p>
        )}

        {!isPrivate && revoked && (
          <div className="rounded-xl border border-line bg-surface px-3 py-3 text-sm leading-relaxed text-ink">
            <p className="flex items-center gap-2 font-medium">
              <Check className="size-4 text-sage" />
              Link widerrufen
            </p>
            <p className="mt-1 text-ink-soft">
              Der Link ist nicht mehr gültig. Beim nächsten Öffnen wird automatisch ein neuer
              Link erstellt.
            </p>
          </div>
        )}

        {!isPrivate && !revoked && !link && create.isError && (
          <div
            role="alert"
            className="space-y-3 rounded-xl border border-danger/25 bg-danger/[0.06] px-3 py-3 text-sm leading-relaxed text-danger"
          >
            <p className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{errorText(create.error)}</span>
            </p>
            <Button variant="secondary" size="sm" loading={create.isPending} onClick={retry}>
              <RefreshCw className="size-4" />
              Erneut versuchen
            </Button>
          </div>
        )}

        {!isPrivate && !revoked && !link && !create.isError && (
          <div
            role="status"
            className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-surface/50 px-3 py-10 text-center text-sm text-ink-soft"
          >
            <Spinner className="size-5 text-brand" />
            Freigabelink wird erstellt …
          </div>
        )}

        {!isPrivate && !revoked && link && (
          <div className="space-y-3">
            {qr ? (
              <img
                src={qr}
                alt="QR-Code zum Rezept"
                className="mx-auto size-52 rounded-xl border border-line bg-surface p-2"
              />
            ) : (
              <div className="mx-auto flex size-52 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line text-center text-xs text-ink-soft">
                <QrCode className="size-6" />
                Kein QR-Code verfügbar.
              </div>
            )}
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                readOnly
                value={link.url}
                aria-label="Freigabelink"
                onFocus={(event) => event.currentTarget.select()}
                className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 py-2.5 text-sm text-ink"
              />
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  className="flex-1 sm:flex-none"
                  onClick={() => void copy(link.url)}
                >
                  <Copy className="size-4" />
                  Kopieren
                </Button>
                {canNativeShare && (
                  <Button
                    variant="secondary"
                    className="flex-1 sm:flex-none"
                    onClick={() => void nativeShare()}
                  >
                    <Share2 className="size-4" />
                    Teilen
                  </Button>
                )}
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="text-danger"
              loading={revoke.isPending}
              onClick={() => revoke.mutate(link.id)}
            >
              <Trash2 className="size-4" />
              Link widerrufen
            </Button>
            <p className="text-xs leading-relaxed text-ink-soft">
              Der Link läuft nicht ab. Du kannst ihn jederzeit widerrufen.
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
}
