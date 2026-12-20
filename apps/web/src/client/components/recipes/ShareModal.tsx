import { useEffect, useState } from "react";
import type { Visibility } from "@rezeptor/contracts";
import { Copy, Link2, QrCode, Share2, Trash2 } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { cssVar } from "../../lib/theme";
import { errorText } from "../../lib/utils";
import { Button, Modal, useToast } from "../ui";

/** The contracts package exports `PrivateLink` only as a schema, not as a type. */
type ShareLink = {
  id: string;
  url: string;
  createdAt: string;
  revokedAt: string | null;
};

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
  const [canNativeShare, setCanNativeShare] = useState(false);

  useEffect(() => {
    setCanNativeShare(typeof navigator !== "undefined" && typeof navigator.share === "function");
  }, []);

  const create = useMutation({
    mutationFn: async () => {
      const created = await api<ShareLink>(`/api/recipes/${recipeId}/links`, {
        method: "POST",
      });
      let image: string | null = null;
      try {
        // The QR encoder is large and rare. Load it only for a new link.
        const { toDataURL } = await import("qrcode");
        image = await toDataURL(created.url, {
          margin: 1,
          width: 240,
          color: { dark: cssVar("--color-ink", "#211c16"), light: cssVar("--color-surface", "#fffdfa") },
        });
      } catch {
        image = null;
      }
      return { created, image };
    },
    onSuccess: ({ created, image }) => {
      setLink(created);
      setQr(image);
    },
    onError: (error) => toast.push(errorText(error), "error"),
  });

  const revoke = useMutation({
    mutationFn: (linkId: string) =>
      api<{ revoked: boolean }>(`/api/recipes/${recipeId}/links/${linkId}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      setLink(null);
      setQr(null);
      create.reset();
      toast.push("Link widerrufen.", "success");
    },
    onError: (error) => toast.push(errorText(error), "error"),
  });

  useEffect(() => {
    if (!open) {
      setLink(null);
      setQr(null);
      create.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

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

  const isPrivate = visibility === "private";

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

        {!link && !isPrivate && (
          <Button
            className="w-full"
            loading={create.isPending}
            onClick={() => create.mutate()}
          >
            <Link2 className="size-4" />
            Link erstellen
          </Button>
        )}

        {link && (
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
