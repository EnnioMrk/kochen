import { useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { Profile } from "@rezeptor/contracts";
import {
  BookOpen,
  Check,
  ChevronLeft,
  Settings,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { api, qk } from "../lib/api";
import { useMe } from "../lib/session";
import { errorText } from "../lib/utils";
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Modal,
  PageHeader,
  Skeleton,
  useToast,
} from "../components/ui";
import { RecipeCard } from "../components/social/RecipeRow";

function Section({
  title,
  count,
  empty,
  children,
}: {
  title: string;
  count: number;
  empty: string;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-xl">{title}</h2>
        <Badge tone="neutral">{count}</Badge>
      </div>
      {count === 0 ? (
        <EmptyState title={empty} />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{children}</div>
      )}
    </section>
  );
}

export function ProfilePage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const me = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const admin = me.data?.role === "admin" || me.data?.role === "owner";
  const fromState = (location.state as { from?: unknown } | null)?.from;
  const adminBackHref =
    typeof fromState === "string" && fromState.startsWith("/admin")
      ? fromState
      : "/admin?tab=personen";
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDeleteRecipes, setConfirmDeleteRecipes] = useState(false);

  const profileQuery = useQuery({
    queryKey: qk.profile(id ?? ""),
    queryFn: () => api<Profile>(`/api/profiles/${id}`),
    enabled: Boolean(id),
    retry: false,
  });

  const removePerson = useMutation({
    mutationFn: () =>
      api<{ deleted: boolean; id: string }>(`/api/admin/people/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      setConfirmDelete(false);
      toast.push("Person gelöscht.", "success");
      void queryClient.invalidateQueries({ queryKey: ["admin", "people"] });
      queryClient.removeQueries({ queryKey: qk.profile(id ?? "") });
      navigate(adminBackHref, { replace: true });
    },
    onError: (error) => {
      setConfirmDelete(false);
      toast.push(errorText(error), "error");
    },
  });

  const removeRecipes = useMutation({
    mutationFn: () =>
      api<{ deleted: number; id: string }>(`/api/admin/people/${id}/recipes/delete`, {
        method: "POST",
      }),
    onSuccess: (data) => {
      setConfirmDeleteRecipes(false);
      toast.push(
        data.deleted === 1
          ? "1 Rezept in den Papierkorb verschoben."
          : `${data.deleted} Rezepte in den Papierkorb verschoben.`,
        "success",
      );
      void queryClient.invalidateQueries({ queryKey: qk.profile(id ?? "") });
      void queryClient.invalidateQueries({ queryKey: qk.trash });
      void queryClient.invalidateQueries({ queryKey: ["recipes"] });
      void queryClient.invalidateQueries({ queryKey: ["tags"] });
    },
    onError: (error) => {
      setConfirmDeleteRecipes(false);
      toast.push(errorText(error), "error");
    },
  });

  const requestFriend = useMutation({
    mutationFn: () =>
      api("/api/friends/requests", { method: "POST", body: { userId: id } }),
    onSuccess: () => {
      toast.push("Anfrage gesendet.", "success");
      void queryClient.invalidateQueries({ queryKey: qk.profile(id ?? "") });
      void queryClient.invalidateQueries({ queryKey: qk.friendsOverview });
      void queryClient.invalidateQueries({ queryKey: qk.me });
    },
    onError: () => toast.push("Die Anfrage konnte nicht gesendet werden.", "error"),
  });

  const respond = useMutation({
    mutationFn: ({ requestId, action }: { requestId: string; action: "accept" | "deny" }) =>
      api(`/api/friends/requests/${requestId}/${action}`, { method: "POST" }),
    onSuccess: (_data, variables) => {
      toast.push(variables.action === "accept" ? "Freundschaft bestätigt." : "Anfrage abgelehnt.", "success");
      void queryClient.invalidateQueries({ queryKey: qk.profile(id ?? "") });
      void queryClient.invalidateQueries({ queryKey: qk.friendsOverview });
      void queryClient.invalidateQueries({ queryKey: qk.me });
    },
    onError: () => toast.push("Die Anfrage konnte nicht bearbeitet werden.", "error"),
  });

  if (!id || profileQuery.isError) {
    return (
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Profil" />
        <EmptyState
          title="Profil nicht gefunden"
          body="Das Profil gibt es nicht oder du hast keinen Zugriff."
          action={
            <Button variant="secondary" onClick={() => navigate("/freunde")}>
              Zu den Freunden
            </Button>
          }
        />
      </div>
    );
  }

  if (profileQuery.isPending || !profileQuery.data) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <Card className="flex items-center gap-4 p-4">
          <Skeleton className="size-16 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-3 w-24" />
          </div>
        </Card>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="aspect-[4/3] w-full" />
          ))}
        </div>
      </div>
    );
  }

  const profile = profileQuery.data;
  const isSelf = me.data?.id === profile.user.id;
  const deleted = Boolean(profile.user.deletedAt);
  const friendRequest = profile.friendRequest ?? null;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <button
        type="button"
        className="tap inline-flex min-h-11 items-center gap-1 text-sm text-ink-soft underline-offset-4 hover:text-ink hover:underline"
        onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/"))}
      >
        <ChevronLeft className="size-4" />
        Zurück
      </button>

      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar name={profile.user.name} url={profile.user.avatarUrl} size={72} />
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl break-words">{deleted ? "gelöschtes Konto" : profile.user.name}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {isSelf && <Badge tone="brand">Dein Profil</Badge>}
              {admin && !isSelf && <Badge tone="neutral">Admin-Ansicht</Badge>}
              {deleted && <Badge tone="danger">gelöschtes Konto</Badge>}
              {!deleted && profile.isFriend && <Badge tone="sage">befreundet</Badge>}
              {!deleted && !isSelf && !profile.isFriend && friendRequest?.direction === "outgoing" && (
                <Badge tone="gold">Anfrage gesendet</Badge>
              )}
              {!deleted && !isSelf && !profile.isFriend && friendRequest?.direction === "incoming" && (
                <Badge tone="gold">Anfrage offen</Badge>
              )}
              {!deleted && !isSelf && !profile.isFriend && !friendRequest && (
                <Badge tone="neutral">kein Kontakt</Badge>
              )}
            </div>
          </div>
          {isSelf ? (
            <Button variant="secondary" size="sm" className="max-sm:w-full" onClick={() => navigate("/einstellungen")}>
              <Settings className="size-4" />
              Einstellungen
            </Button>
          ) : deleted || profile.isFriend ? null : friendRequest?.direction === "outgoing" ? (
            <Button variant="secondary" size="sm" className="max-sm:w-full" disabled>
              <UserPlus className="size-4" />
              Anfrage gesendet
            </Button>
          ) : friendRequest?.direction === "incoming" ? (
            <span className="flex gap-2 max-sm:w-full max-sm:[&>button]:flex-1">
              <Button
                size="sm"
                loading={respond.isPending && respond.variables?.requestId === friendRequest.id}
                onClick={() => respond.mutate({ requestId: friendRequest.id, action: "accept" })}
              >
                <Check className="size-4" />
                Annehmen
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={respond.isPending}
                onClick={() => respond.mutate({ requestId: friendRequest.id, action: "deny" })}
              >
                <X className="size-4" />
                Ablehnen
              </Button>
            </span>
          ) : (
            <Button
              size="sm"
              className="max-sm:w-full"
              loading={requestFriend.isPending}
              onClick={() => requestFriend.mutate()}
            >
              <UserPlus className="size-4" />
              Freundschaft anfragen
            </Button>
          )}
        </div>

        {!isSelf && !profile.isFriend && !deleted && friendRequest?.direction === "outgoing" && (
          <p className="mt-4 rounded-xl bg-paper-2/70 px-4 py-3 text-sm leading-relaxed text-ink-soft">
            Deine Anfrage wartet auf Bestätigung.
          </p>
        )}
        {!isSelf && !profile.isFriend && !deleted && friendRequest?.direction === "incoming" && (
          <p className="mt-4 rounded-xl bg-paper-2/70 px-4 py-3 text-sm leading-relaxed text-ink-soft">
            Diese Person möchte mit dir befreundet sein.
          </p>
        )}
      </Card>

      <Card className="p-4">
        <div className="flex items-center gap-2">
          <Users className="size-5 text-sage" />
          <h2 className="text-xl">Freunde</h2>
          {profile.friends && <Badge tone="neutral">{profile.friends.length}</Badge>}
        </div>
        {profile.friends ? (
          profile.friends.length === 0 ? (
            <p className="mt-2 text-sm text-ink-soft">Noch keine Freunde.</p>
          ) : (
            <ul className="mt-3 flex flex-wrap gap-2">
              {profile.friends.map((friend) => (
                <li key={friend.id}>
                  <Link
                    to={`/profil/${friend.id}`}
                    className="tap tap-target inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-3 text-sm text-ink transition hover:border-ink/20"
                  >
                    <Avatar name={friend.name} url={friend.avatarUrl} size={24} />
                    {friend.deletedAt ? "gelöschtes Konto" : friend.name}
                  </Link>
                </li>
              ))}
            </ul>
          )
        ) : (
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">
            {profile.friendListVisible
              ? "Die Freundesliste ist nicht sichtbar."
              : "Diese Person hat ihre Freundesliste ausgeblendet."}
          </p>
        )}
      </Card>

      <Section
        title="Rezepte"
        count={profile.recipes.length}
        empty={deleted ? "Keine Rezepte" : "Noch keine Rezepte"}
      >
        {profile.recipes.map((recipe) => (
          <RecipeCard key={recipe.id} recipe={recipe} />
        ))}
      </Section>

      <Section
        title="Varianten"
        count={profile.variations.length}
        empty="Noch keine Varianten"
      >
        {profile.variations.map((recipe) => (
          <RecipeCard key={recipe.id} recipe={recipe} />
        ))}
      </Section>

      {admin && !isSelf && !deleted && (
        <Card className="border-danger/30 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="flex items-center gap-2 text-lg text-danger">
                <Trash2 className="size-5" />
                Admin-Aktionen
              </h2>
              <p className="mt-1 text-sm text-ink-soft">
                Aktionen für dieses Konto.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:flex-col">
              <Button
                variant="secondary"
                disabled={removeRecipes.isPending}
                onClick={() => setConfirmDeleteRecipes(true)}
              >
                Rezepte löschen
              </Button>
              <Button
                variant="danger"
                disabled={removePerson.isPending}
                onClick={() => setConfirmDelete(true)}
              >
                Konto löschen
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Modal
        open={confirmDelete}
        onClose={() => {
          if (!removePerson.isPending) setConfirmDelete(false);
        }}
        title="Konto löschen?"
        footer={
          <>
            <Button
              variant="ghost"
              disabled={removePerson.isPending}
              onClick={() => setConfirmDelete(false)}
            >
              Abbrechen
            </Button>
            <Button
              variant="danger"
              loading={removePerson.isPending}
              disabled={removePerson.isPending}
              onClick={() => removePerson.mutate()}
            >
              Konto löschen
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-ink-soft">
          „{profile.user.name}“ wird gesperrt. Das lässt sich nicht rückgängig machen.
        </p>
      </Modal>

      <Modal
        open={confirmDeleteRecipes}
        onClose={() => {
          if (!removeRecipes.isPending) setConfirmDeleteRecipes(false);
        }}
        title="Alle Rezepte löschen?"
        footer={
          <>
            <Button
              variant="ghost"
              disabled={removeRecipes.isPending}
              onClick={() => setConfirmDeleteRecipes(false)}
            >
              Abbrechen
            </Button>
            <Button
              variant="danger"
              loading={removeRecipes.isPending}
              disabled={removeRecipes.isPending}
              onClick={() => removeRecipes.mutate()}
            >
              Rezepte löschen
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-ink-soft">
          Alle Rezepte von „{profile.user.name}“ landen im Papierkorb.
        </p>
      </Modal>

      <div className="flex items-center gap-2 text-xs text-ink-soft">
        <BookOpen className="size-4" />
        {admin && !isSelf
          ? "Admin-Ansicht: zeigt auch private Rezepte und die Freundesliste."
          : "Private Rezepte erscheinen hier nicht."}
      </div>
    </div>
  );
}
