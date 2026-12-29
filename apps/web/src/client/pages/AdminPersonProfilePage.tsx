import { Link, useLocation, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { AdminPersonProfile } from "@rezeptor/contracts";
import { BookOpen, ChevronLeft, KeyRound, Users } from "lucide-react";
import { api, qk } from "../lib/api";
import { useMe } from "../lib/session";
import { errorText, formatDate } from "../lib/utils";
import { Avatar, Badge, Card, EmptyState, PageHeader, Skeleton } from "../components/ui";
import { RecipeCard } from "../components/social/RecipeRow";

const ROLE_LABELS: Record<AdminPersonProfile["person"]["role"], string> = {
  owner: "Betreiber",
  admin: "Admin",
  member: "Mitglied",
};

function roleTone(role: AdminPersonProfile["person"]["role"]): "gold" | "sage" | "neutral" {
  if (role === "owner") return "gold";
  if (role === "admin") return "sage";
  return "neutral";
}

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

export function AdminPersonProfilePage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const me = useMe();
  const admin = me.data?.role === "admin" || me.data?.role === "owner";

  const fromState = (location.state as { from?: unknown } | null)?.from;
  const backHref =
    typeof fromState === "string" && fromState.startsWith("/admin") ? fromState : "/admin?tab=personen";

  const personQuery = useQuery({
    queryKey: qk.adminPerson(id ?? ""),
    queryFn: () => api<AdminPersonProfile>(`/api/admin/people/${id}`),
    enabled: Boolean(id) && admin,
    retry: false,
  });

  if (me.isPending) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full rounded-[var(--radius-card)]" />
      </div>
    );
  }

  if (!admin) {
    return (
      <EmptyState
        title="Kein Zugang"
        body="Diese Seite gehört dem Betreiber."
        icon={<KeyRound className="size-8" />}
      />
    );
  }

  if (!id || personQuery.isError) {
    return (
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Person" />
        <EmptyState
          title="Person nicht gefunden"
          body={
            personQuery.isError
              ? errorText(personQuery.error)
              : "Das Konto gibt es nicht mehr oder die Adresse ist ungültig."
          }
          action={
            <Link
              to={backHref}
              className="tap inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-surface px-4 text-sm font-medium text-ink transition hover:border-ink/30"
            >
              Zur Personenliste
            </Link>
          }
        />
      </div>
    );
  }

  if (personQuery.isPending || !personQuery.data) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <Skeleton className="h-11 w-48" />
        <Card className="flex items-center gap-4 p-4">
          <Skeleton className="size-16 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-3 w-24" />
          </div>
        </Card>
      </div>
    );
  }

  const { person, profile } = personQuery.data;
  const deleted = Boolean(profile.user.deletedAt);

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <Link
        to={backHref}
        className="tap inline-flex min-h-11 items-center gap-1 text-sm text-ink-soft underline-offset-4 hover:text-ink hover:underline"
      >
        <ChevronLeft className="size-4" />
        Zurück zur Personenliste
      </Link>

      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar name={profile.user.name} url={profile.user.avatarUrl} size={72} />
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl break-words">
              {deleted ? "gelöschtes Konto" : profile.user.name}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Badge tone={roleTone(person.role)}>{ROLE_LABELS[person.role]}</Badge>
              {deleted && <Badge tone="danger">gelöschtes Konto</Badge>}
              <Badge tone="neutral">Admin-Ansicht</Badge>
            </div>
            <dl className="mt-3 grid gap-1 text-sm text-ink-soft">
              <div className="flex flex-wrap gap-x-2">
                <dt>E-Mail:</dt>
                <dd className="break-all text-ink">{person.email ?? "ohne E-Mail"}</dd>
              </div>
              <div className="flex flex-wrap gap-x-2">
                <dt>Beigetreten am:</dt>
                <dd className="text-ink">{formatDate(person.createdAt)}</dd>
              </div>
            </dl>
          </div>
        </div>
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
                    to={`/admin/personen/${friend.id}`}
                    state={{ from: backHref }}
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
          <p className="mt-2 text-sm text-ink-soft">Keine Freunde eingetragen.</p>
        )}
      </Card>

      <Section title="Rezepte" count={profile.recipes.length} empty="Noch keine Rezepte">
        {profile.recipes.map((recipe) => (
          <RecipeCard key={recipe.id} recipe={recipe} />
        ))}
      </Section>

      <Section title="Varianten" count={profile.variations.length} empty="Noch keine Varianten">
        {profile.variations.map((recipe) => (
          <RecipeCard key={recipe.id} recipe={recipe} />
        ))}
      </Section>

      <div className="flex items-center gap-2 text-xs text-ink-soft">
        <BookOpen className="size-4" />
        Admin-Ansicht: zeigt auch private Rezepte und die Freundesliste.
      </div>
    </div>
  );
}
