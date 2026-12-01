import { useMemo, useState } from "react";
import type { RecipeSummary, Tag } from "@rezeptor/contracts";
import { useQuery } from "@tanstack/react-query";
import { Archive, BookOpen, Link2, Plus, Search, SlidersHorizontal } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { api, qk } from "../lib/api";
import { cn, errorText, plural } from "../lib/utils";
import { Button, EmptyState, PageHeader } from "../components/ui";
import { RecipeCard, RecipeCardSkeleton } from "../components/recipes/RecipeCard";

/** A tag with the theme it belongs to. The theme is a plain word: "Küche", "Anlass". */
type ListedTag = Tag & { theme?: string | null };

const OTHER_THEME = "Weitere";
const THEMES_AT_FIRST = 4;

const linkButton =
  "tap inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink shadow-sm transition hover:border-ink/30";

export function RecipeListPage({ scope }: { scope: "mine" | "all" }) {
  const navigate = useNavigate();
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [archived, setArchived] = useState(false);

  const tags = useQuery({
    queryKey: qk.tags(`scope:${scope}`),
    queryFn: () => api<Tag[]>(`/api/tags?scope=${scope}`),
    staleTime: 120_000,
  });

  const query = new URLSearchParams({
    scope,
    archived: archived ? "true" : "false",
    limit: "60",
  });
  if (selectedTags.length > 0) query.set("tags", selectedTags.join(","));

  const list = useQuery({
    queryKey: [...qk.recipes(scope), selectedTags.join(","), archived] as const,
    queryFn: () => api<{ items: RecipeSummary[] }>(`/api/recipes?${query.toString()}`),
  });

  const items = list.data?.items ?? [];
  const filtered = selectedTags.length > 0 || archived;

  const allTags = (tags.data ?? []) as ListedTag[];
  // The order from the server already follows the themes.
  const themes = useMemo(() => {
    const groups = new Map<string, ListedTag[]>();
    for (const tag of allTags) {
      const theme = tag.theme ?? OTHER_THEME;
      const list = groups.get(theme) ?? [];
      list.push(tag);
      groups.set(theme, list);
    }
    return [...groups.entries()];
  }, [allTags]);
  const [showAllThemes, setShowAllThemes] = useState(false);
  const shownThemes = showAllThemes ? themes : themes.slice(0, THEMES_AT_FIRST);
  const hiddenThemeCount = Math.max(0, themes.length - shownThemes.length);
  const selected = allTags.filter((tag) => selectedTags.includes(tag.slug));

  const toggleTag = (slug: string) => {
    setSelectedTags((current) =>
      current.includes(slug)
        ? current.filter((item) => item !== slug)
        : [...current, slug],
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={scope === "mine" ? "Meine Rezepte" : "Entdecken"}
        subtitle={
          scope === "mine"
            ? "Deine eigenen Rezepte und deine Varianten."
            : "Rezepte, die Freunde und andere Mitglieder geteilt haben."
        }
        actions={
          <>
            <Button
              variant={archived ? "sage" : "secondary"}
              size="sm"
              aria-pressed={archived}
              onClick={() => setArchived((current) => !current)}
            >
              <Archive className="size-4" />
              Archiv
            </Button>
            <Link to="/suche" className={cn(linkButton, "max-sm:hidden")}>
              <Search className="size-4" />
              Suche
            </Link>
          </>
        }
      />

      <div className="rounded-2xl border border-line bg-surface/60 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.1em] text-ink-soft">
            <SlidersHorizontal className="size-3.5" />
            Nach Themen filtern
          </p>
          {selected.length > 0 && (
            <Button variant="ghost" size="sm" className="text-xs" onClick={() => setSelectedTags([])}>
              Filter zurücksetzen
            </Button>
          )}
        </div>

        {allTags.length === 0 && <p className="mt-2 text-xs text-ink-soft">Noch keine Tags.</p>}

        <div className="mt-2 space-y-2.5">
          {shownThemes.map(([theme, list]) => (
            <div key={theme} className="grid gap-1.5 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:items-start">
              <p className="pt-1 text-xs font-medium text-ink-soft">{theme}</p>
              <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0">
                {list.map((tag) => {
                  const active = selectedTags.includes(tag.slug);
                  return (
                    <button
                      key={tag.slug}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleTag(tag.slug)}
                      className={cn(
                        "tap tap-target min-h-8 shrink-0 rounded-full border px-2.5 text-xs font-medium transition",
                        active
                          ? "border-ink bg-ink text-on-ink"
                          : "border-line bg-surface text-ink-soft hover:border-ink/30 hover:text-ink",
                      )}
                    >
                      {tag.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {(hiddenThemeCount > 0 || showAllThemes) && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-2 text-xs"
            aria-expanded={showAllThemes}
            onClick={() => setShowAllThemes((current) => !current)}
          >
            {showAllThemes ? "Weniger Themen" : `Alle Themen (${themes.length})`}
          </Button>
        )}
      </div>

      {archived && (
        <p className="rounded-xl border border-gold/40 bg-gold/[0.08] px-3 py-2 text-sm text-ink">
          Du siehst das Archiv. Diese Rezepte sind ausgeblendet, aber nicht
          gelöscht.
        </p>
      )}

      {list.isLoading && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <RecipeCardSkeleton key={index} />
          ))}
        </div>
      )}

      {list.isError && (
        <EmptyState
          title="Rezepte konnten nicht geladen werden"
          body={errorText(list.error)}
          icon={<BookOpen className="size-8" />}
          action={
            <Button variant="secondary" onClick={() => void list.refetch()}>
              Erneut versuchen
            </Button>
          }
        />
      )}

      {!list.isLoading && !list.isError && items.length === 0 && (
        <EmptyState
          title={filtered ? "Keine Treffer" : scope === "mine" ? "Noch keine Rezepte" : "Nichts zu entdecken"}
          body={
            filtered
              ? "Ändere den Filter oder sieh im Archiv nach."
              : scope === "mine"
                ? "Füge einen Link ein. Die KI liest das Rezept und du prüfst den Entwurf."
                : "Sobald Freunde oder Mitglieder Rezepte teilen, erscheinen sie hier."
          }
          icon={<BookOpen className="size-8" />}
          action={
            filtered ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setSelectedTags([]);
                  setArchived(false);
                }}
              >
                Filter zurücksetzen
              </Button>
            ) : scope === "mine" ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button onClick={() => navigate("/erfassen")} data-tour="capture">
                  <Link2 className="size-4" />
                  Rezept per Link erfassen
                </Button>
                <Button variant="ghost" onClick={() => navigate("/neu")}>
                  <Plus className="size-4" />
                  Selbst schreiben
                </Button>
              </div>
            ) : undefined
          }
        />
      )}

      {items.length > 0 && (
        <>
          <p className="text-xs text-ink-soft">
            {items.length} {plural(items.length, "Rezept", "Rezepte")}
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((recipe) => (
              <RecipeCard key={recipe.id} recipe={recipe} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
