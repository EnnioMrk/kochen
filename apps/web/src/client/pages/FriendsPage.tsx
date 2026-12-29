import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PersonSearchResponse, PersonSearchResult, PublicUser } from "@rezeptor/contracts";
import { Check, Copy, QrCode, RefreshCw, Search, UserPlus, Users, X } from "lucide-react";
import { ApiError, api, qk } from "../lib/api";
import { cssVar } from "../lib/theme";
import { useMe } from "../lib/session";
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  PageHeader,
  Skeleton,
  useToast,
} from "../components/ui";
import { formatDate, relativeTime } from "../lib/utils";

type Suggestion = PublicUser & { mutualCount: number };

type RequestRow = {
  id: string;
  createdAt: string;
  fromId: string;
  fromName: string;
  fromDeleted: string | null;
  toId: string;
  toName: string;
  status: "pending" | "accepted" | "denied";
};

type QrOptions = {
  width?: number;
  margin?: number;
  color?: { dark?: string; light?: string };
};
type QrModule = { toDataURL?: (text: string, options?: QrOptions) => Promise<string> };

function inviteError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "rate_limited") return "Zu viele Anfragen. Bitte warte einen Moment.";
    if (error.code === "unauthenticated" || error.code === "not_member") return "Bitte melde dich an.";
    return error.message || "Die Einladung konnte nicht erstellt werden.";
  }
  return "Die Einladung konnte nicht erstellt werden.";
}

export function FriendsPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const me = useMe();

  const overview = useQuery({
    queryKey: qk.friendsOverview,
    queryFn: () =>
      api<{ friends: PublicUser[]; requests: RequestRow[]; suggestions: Suggestion[] }>(
        "/api/friends/overview",
      ),
  });
  const friends = overview.data?.friends ?? [];
  const requests = overview.data?.requests ?? [];
  const suggestions = overview.data?.suggestions ?? [];

  const [invite, setInvite] = useState<{ url: string; expiresAt: string } | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [qrFailed, setQrFailed] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteErrorText, setInviteErrorText] = useState<string | null>(null);

  const [removing, setRemoving] = useState<PublicUser | null>(null);
  const [showAllSuggestions, setShowAllSuggestions] = useState(false);

  const [peopleQuery, setPeopleQuery] = useState("");
  const [peopleTerm, setPeopleTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setPeopleTerm(peopleQuery.trim()), 300);
    return () => clearTimeout(timer);
  }, [peopleQuery]);

  const peopleSearch = useQuery({
    queryKey: qk.peopleSearch(peopleTerm),
    queryFn: () =>
      api<PersonSearchResponse>(`/api/people/search?q=${encodeURIComponent(peopleTerm)}`),
    enabled: peopleTerm.length >= 2,
  });
  const people = peopleSearch.data?.people ?? [];

  const sendRequest = useMutation({
    mutationFn: (person: PersonSearchResult) =>
      api<{ status: string }>("/api/friends/requests", {
        method: "POST",
        body: { userId: person.id },
      }),
    onSuccess: (result, person) => {
      toast.push(
        result.status === "accepted" ? "Freundschaft bestätigt." : "Anfrage gesendet.",
        "success",
      );
      void queryClient.invalidateQueries({ queryKey: qk.friendsOverview });
      void queryClient.invalidateQueries({ queryKey: qk.me });
      void queryClient.invalidateQueries({ queryKey: qk.profile(person.id) });
      void queryClient.setQueryData<PersonSearchResponse>(
        qk.peopleSearch(peopleTerm),
        (current) =>
          current
            ? {
                people: current.people.map((row) =>
                  row.id === person.id
                    ? { ...row, relation: result.status === "accepted" ? "friend" : "pending" }
                    : row,
                ),
              }
            : current,
      );
    },
    onError: () => toast.push("Die Anfrage konnte nicht gesendet werden.", "error"),
  });

  const respond = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "accept" | "deny" }) =>
      api(`/api/friends/requests/${id}/${action}`, { method: "POST" }),
    onSuccess: (_data, variables) => {
      toast.push(variables.action === "accept" ? "Freundschaft bestätigt." : "Anfrage abgelehnt.", "success");
      void queryClient.invalidateQueries({ queryKey: qk.friendsOverview });
      void queryClient.invalidateQueries({ queryKey: qk.me });
    },
    onError: () => toast.push("Die Anfrage konnte nicht bearbeitet werden.", "error"),
  });

  const removeFriend = useMutation({
    mutationFn: (id: string) => api(`/api/friends/${id}`, { method: "DELETE" }),
    onSuccess: (_data, id) => {
      toast.push("Freund entfernt.", "info");
      setRemoving(null);
      void queryClient.invalidateQueries({ queryKey: qk.friendsOverview });
      void queryClient.invalidateQueries({ queryKey: qk.me });
      void queryClient.invalidateQueries({ queryKey: qk.profile(id) });
    },
    onError: () => toast.push("Der Freund konnte nicht entfernt werden.", "error"),
  });

  const createInvite = async () => {
    setInviteBusy(true);
    setInviteErrorText(null);
    try {
      const result = await api<{ url: string; expiresAt: string }>("/api/friends/invites", { method: "POST" });
      setInvite(result);
    } catch (error) {
      setInviteErrorText(inviteError(error));
    } finally {
      setInviteBusy(false);
    }
  };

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

  const copy = async () => {
    if (!invite) return;
    try {
      await navigator.clipboard.writeText(invite.url);
      toast.push("Link kopiert.", "success");
    } catch {
      toast.push("Kopieren ging nicht. Markiere den Link und kopiere ihn von Hand.", "error");
    }
  };

  const incoming = requests.filter(
    (request) => request.status === "pending" && (me.data ? request.fromId !== me.data.id : false),
  );

  const friendListVisible = me.data?.friendListVisible ?? true;
  const shownSuggestions = showAllSuggestions ? suggestions : suggestions.slice(0, 5);

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Freunde" />

      <div className="space-y-4">
        {!friendListVisible && (
          <Card className="border-gold/40 bg-gold/5 p-4">
            <p className="text-sm leading-relaxed text-ink-soft">
              Deine Freundesliste ist ausgeblendet. Andere sehen deine Kontakte nicht.{" "}
              <Link to="/einstellungen" className="font-medium text-brand underline-offset-4 hover:underline">
                In den Einstellungen ändern
              </Link>
            </p>
          </Card>
        )}

        {incoming.length > 0 && (
          <Card className="p-4 sm:p-4">
            <h2 className="flex items-center gap-2 text-lg">
              <UserPlus className="size-5 text-brand" />
              Offene Anfragen
            </h2>
            <ul className="mt-3 divide-y divide-line/60">
              {incoming.map((request) => (
                <li key={request.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar name={request.fromName} size={36} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">
                        {request.fromDeleted ? "gelöschtes Konto" : request.fromName}
                      </span>
                      <span className="block text-xs text-ink-soft">{relativeTime(request.createdAt)}</span>
                    </span>
                  </div>
                  <span className="flex gap-2 max-sm:[&>button]:flex-1 sm:shrink-0">
                    <Button
                      size="sm"
                      loading={respond.isPending && respond.variables?.id === request.id}
                      onClick={() => respond.mutate({ id: request.id, action: "accept" })}
                    >
                      <Check className="size-4" />
                      Annehmen
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={respond.isPending}
                      onClick={() => respond.mutate({ id: request.id, action: "deny" })}
                    >
                      <X className="size-4" />
                      Ablehnen
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card className="p-4 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg">
              <QrCode className="size-5 text-sage" />
              Einladen
            </h2>
            {invite && (
              <Button variant="secondary" size="sm" loading={inviteBusy} onClick={() => void createInvite()}>
                <RefreshCw className="size-4" />
                Neuen Link erstellen
              </Button>
            )}
          </div>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            Erstelle einen Link oder QR-Code. Die andere Person öffnet ihn und sendet eine Anfrage. Du bestätigst sie
            danach hier.
          </p>

          {!invite && (
            <Button className="mt-3" loading={inviteBusy} onClick={() => void createInvite()}>
              <UserPlus className="size-4" />
              Einladungslink erstellen
            </Button>
          )}

          {inviteErrorText && (
            <p role="alert" className="mt-3 text-sm text-danger">
              {inviteErrorText}
            </p>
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
                <div className="min-w-0 flex-1 space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-soft">Einladungslink</p>
                  <Input
                    readOnly
                    value={invite.url}
                    aria-label="Einladungslink"
                    onFocus={(event) => event.target.select()}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={() => void copy()}>
                      <Copy className="size-4" />
                      Link kopieren
                    </Button>
                    <Badge tone="gold">gilt 7 Tage</Badge>
                    <Badge tone="neutral">nur einmal</Badge>
                  </div>
                  <p className="text-xs text-ink-soft">Gültig bis {formatDate(invite.expiresAt)}.</p>
                </div>
              </div>
            </div>
          )}
        </Card>

        <Card className="p-4 sm:p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Users className="size-5 text-sage" />
            <h2 className="text-lg">Deine Freunde</h2>
            {overview.data && (
              <Badge tone="neutral">
                {friends.length} {friends.length === 1 ? "Freund" : "Freunde"}
              </Badge>
            )}
          </div>

          {overview.isPending && (
            <div className="mt-3 space-y-2">
              {Array.from({ length: 3 }).map((_, index) => (
                <Skeleton key={index} className="h-12 w-full" />
              ))}
            </div>
          )}

          {overview.isError && (
            <p className="mt-3 text-sm text-danger">Die Freundesliste konnte nicht geladen werden.</p>
          )}

          {overview.data && friends.length === 0 && (
            <div className="mt-3">
              <EmptyState
                title="Noch keine Freunde"
                body="Lade jemanden mit einem Link oder QR-Code ein. Erst nach der Bestätigung seht ihr eure Rezepte."
              />
            </div>
          )}

          {overview.data && friends.length > 0 && (
            <ul className="mt-3 divide-y divide-line/60">
              {friends.map((friend) => (
                <li key={friend.id} className="flex items-center gap-3 py-2.5">
                  <Avatar name={friend.name} url={friend.avatarUrl} size={38} />
                  <Link
                    to={`/profil/${friend.id}`}
                    className="flex min-h-11 min-w-0 flex-1 items-center truncate text-sm font-medium text-ink underline-offset-4 hover:underline"
                  >
                    {friend.deletedAt ? "gelöschtes Konto" : friend.name}
                  </Link>
                  <Button variant="ghost" size="sm" className="text-danger" onClick={() => setRemoving(friend)}>
                    <X className="size-4" />
                    Entfernen
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {suggestions.length > 0 && (
          <Card className="p-4 sm:p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Users className="size-5 text-sage" />
              <h2 className="text-lg">Vielleicht kennst du sie</h2>
              <Badge tone="neutral">{suggestions.length}</Badge>
            </div>

            <ul className="mt-3 divide-y divide-line/60">
              {shownSuggestions.map((person) => (
                <li key={person.id} className="flex items-center gap-3 py-2.5">
                  <Avatar name={person.name} url={person.avatarUrl} size={38} />
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/profil/${person.id}`}
                      className="flex min-h-11 min-w-0 items-center truncate text-sm font-medium text-ink underline-offset-4 hover:underline"
                    >
                      {person.name}
                    </Link>
                    <span className="block text-xs text-ink-soft">
                      {person.mutualCount === 1
                        ? "1 gemeinsamer Freund"
                        : `${person.mutualCount} gemeinsame Freunde`}
                    </span>
                  </div>
                </li>
              ))}
            </ul>

            {!showAllSuggestions && suggestions.length > 5 && (
              <Button variant="secondary" size="sm" className="mt-3" onClick={() => setShowAllSuggestions(true)}>
                Mehr anzeigen ({suggestions.length - 5})
              </Button>
            )}
          </Card>
        )}

        <Card className="p-4 sm:p-4">
          <h2 className="flex items-center gap-2 text-lg">
            <Search className="size-5 text-sage" />
            Personen suchen
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            Finde Mitglieder nach Name und sende ihnen direkt eine Freundschaftsanfrage.
          </p>
          <div className="mt-3">
            <Input
              type="search"
              value={peopleQuery}
              onChange={(event) => setPeopleQuery(event.target.value)}
              placeholder="Name eingeben …"
              aria-label="Personen nach Name suchen"
              autoComplete="off"
            />
          </div>

          {peopleTerm.length < 2 ? (
            <p className="mt-3 text-sm text-ink-soft">
              Gib mindestens zwei Buchstaben ein, um Personen zu finden.
            </p>
          ) : peopleSearch.isPending ? (
            <div className="mt-3 space-y-2">
              {Array.from({ length: 2 }).map((_, index) => (
                <Skeleton key={index} className="h-12 w-full" />
              ))}
            </div>
          ) : peopleSearch.isError ? (
            <p className="mt-3 text-sm text-danger">
              Die Suche hat nicht geklappt. Bitte versuche es erneut.
            </p>
          ) : people.length === 0 ? (
            <p className="mt-3 text-sm text-ink-soft">
              Keine Personen für „{peopleTerm}“ gefunden.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-line/60">
              {people.map((person) => (
                <li key={person.id} className="flex items-center gap-3 py-2.5">
                  <Avatar name={person.name} url={person.avatarUrl} size={38} />
                  <Link
                    to={`/profil/${person.id}`}
                    className="flex min-h-11 min-w-0 flex-1 items-center truncate text-sm font-medium text-ink underline-offset-4 hover:underline"
                  >
                    {person.name}
                  </Link>
                  {person.relation === "friend" ? (
                    <Button variant="secondary" size="sm" disabled>
                      <Check className="size-4" />
                      Bereits befreundet
                    </Button>
                  ) : person.relation === "pending" ? (
                    <Button variant="secondary" size="sm" disabled>
                      <Check className="size-4" />
                      Anfrage gesendet
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      loading={sendRequest.isPending && sendRequest.variables?.id === person.id}
                      disabled={sendRequest.isPending}
                      onClick={() => sendRequest.mutate(person)}
                    >
                      <UserPlus className="size-4" />
                      Freund hinzufügen
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Modal
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title="Freund entfernen?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)}>
              Abbrechen
            </Button>
            <Button
              variant="danger"
              loading={removeFriend.isPending}
              onClick={() => removing && removeFriend.mutate(removing.id)}
            >
              Freund entfernen
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-ink-soft">
          {removing ? `„${removing.deletedAt ? "gelöschtes Konto" : removing.name}“ wird aus deiner Freundesliste entfernt.` : ""}
          {" "}Ihr könnt danach eine neue Anfrage senden.
        </p>
      </Modal>
    </div>
  );
}
