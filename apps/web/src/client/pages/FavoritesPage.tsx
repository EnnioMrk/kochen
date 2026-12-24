import type { RecipeSummary } from "@rezeptor/contracts";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Heart, Search } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { api, qk } from "../lib/api";
import { errorText, plural } from "../lib/utils";
import { Button, EmptyState, PageHeader } from "../components/ui";
import { RecipeCard, RecipeCardSkeleton } from "../components/recipes/RecipeCard";

export function FavoritesPage() {
  const navigate = useNavigate();
  const favorites = useQuery({
    queryKey: qk.favorites,
    queryFn: () => api<{ items: RecipeSummary[] }>("/api/recipes/favorites"),
  });
  const items = favorites.data?.items ?? [];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Favoriten"
        subtitle="Rezepte, die du mit dem Herz gespeichert hast."
        actions={
          <Link
            to="/suche"
            className="tap tap-target inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink shadow-sm transition hover:border-ink/30 active:scale-[0.98]"
          >
            <Search className="size-4" />
            Suche
          </Link>
        }
      />

      {favorites.isLoading && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <RecipeCardSkeleton key={index} />
          ))}
        </div>
      )}

      {favorites.isError && (
        <EmptyState
          title="Favoriten konnten nicht geladen werden"
          body={errorText(favorites.error)}
          icon={<Heart className="size-8" />}
          action={
            <Button variant="secondary" onClick={() => void favorites.refetch()}>
              Erneut versuchen
            </Button>
          }
        />
      )}

      {!favorites.isLoading && !favorites.isError && items.length === 0 && (
        <EmptyState
          title="Noch keine Favoriten"
          body="Tippe auf das Herz auf einer Rezeptseite, um das Rezept hier zu speichern."
          icon={<BookOpen className="size-8" />}
          action={
            <Button onClick={() => navigate("/entdecken")}>
              <Heart className="size-4" />
              Rezepte entdecken
            </Button>
          }
        />
      )}

      {items.length > 0 && (
        <>
          <p className="text-xs text-ink-soft">
            {items.length} {plural(items.length, "Favorit", "Favoriten")}
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((recipe) => (
              <RecipeCard key={recipe.id} recipe={recipe} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
