import { useMemo, useState } from "react";
import type { RecipeSummary, Tag } from "@rezeptor/contracts";
import { useQuery } from "@tanstack/react-query";
import { Archive, BookOpen, ChevronDown, Link2, Plus, Search, SlidersHorizontal } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { api, qk } from "../lib/api";
import { cn, errorText, plural } from "../lib/utils";
import { Button, EmptyState, Input, Modal, PageHeader } from "../components/ui";
import { RecipeCard, RecipeCardSkeleton } from "../components/recipes/RecipeCard";

/** A tag with the theme it belongs to. The theme is a plain word: "Küche", "Anlass". */
type ListedTag = Tag & { theme?: string | null };

const OTHER_THEME = "Weitere";
/** How many tags sit on the page beside the picker button. */
const QUICK_TAGS = 6;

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
  const selected = allTags.filter((tag) => selectedTags.includes(tag.slug));
  // Only a few tags stay on the page. The rest waits in one list behind a button.
  const quickTags = useMemo(
    () => [...allTags].sort((a, b) => b.usage - a.usage).slice(0, QUICK_TAGS),
    [allTags],
  );
  const themes = useMemo(() => {
    const seen = new Map<string, number>();
    for (const tag of allTags) {
      const theme = tag.theme ?? OTHER_THEME;
      seen.set(theme, (seen.get(theme) ?? 0) + 1);
    }
    return [...seen.entries()];
  }, [allTags]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTheme, setPickerTheme] = useState<string>("all");
  const [pickerQuery, setPickerQuery] = useState("");
  const pickerTags = allTags.filter((tag) => {
    if (pickerTheme !== "all" && (tag.theme ?? OTHER_THEME) !== pickerTheme) return false;
    const query = pickerQuery.trim().toLowerCase();
    return !query || tag.label.toLowerCase().includes(query);
  });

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

      <div className="no-scrollbar scroll-fade -mx-4 flex items-center gap-1.5 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:overflow-visible md:px-0 md:pb-0">
        <span className="mr-1 inline-flex shrink-0 items-center gap-1 text-xs font-semibold uppercase tracking-[0.1em] text-ink-soft">
          <SlidersHorizontal className="size-3.5" />
          Tags
        </span>
        {(selected.length > 0 ? selected : quickTags).map((tag) => {
          const active = selectedTags.includes(tag.slug);
          return (
            <button
              key={tag.slug}
              type="button"
              aria-pressed={active}
              onClick={() => toggleTag(tag.slug)}
              className={cn(
                "tap tap-target min-h-9 shrink-0 rounded-full border px-3 text-xs font-medium transition",
                active
                  ? "border-ink bg-ink text-on-ink"
                  : "border-line bg-surface text-ink-soft hover:border-ink/30 hover:text-ink",
              )}
            >
              {tag.label}
              {tag.usage > 0 && (
                <span className={cn("ml-1 tabular-nums", active ? "text-on-ink/60" : "text-ink-soft/70")}>
                  {tag.usage}
                </span>
              )}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          aria-haspopup="dialog"
          className="tap tap-target inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-dashed border-line px-3 text-xs font-medium text-ink-soft transition hover:border-ink/30 hover:text-ink"
        >
          Alle Tags
          <ChevronDown className="size-3.5" />
        </button>
        {selectedTags.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 text-xs"
            onClick={() => setSelectedTags([])}
          >
            Filter zurücksetzen
          </Button>
        )}
      </div>

      <Modal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title="Tags filtern"
        footer={
          <>
            {selectedTags.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setSelectedTags([])}>
                Alle entfernen
              </Button>
            )}
            <Button size="sm" onClick={() => setPickerOpen(false)}>
              Fertig
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            value={pickerQuery}
            onChange={(event) => setPickerQuery(event.target.value)}
            placeholder="Tag suchen"
            aria-label="Tag suchen"
            autoComplete="off"
          />

          <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
            {[["all", `Alle ${allTags.length}`] as const, ...themes.map(([theme, count]) => [theme, `${theme} ${count}`] as const)].map(
              ([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={pickerTheme === value}
                  onClick={() => setPickerTheme(value)}
                  className={cn(
                    "tap min-h-8 shrink-0 rounded-full border px-2.5 text-xs font-medium transition",
                    pickerTheme === value
                      ? "border-ink bg-ink text-on-ink"
                      : "border-line bg-surface text-ink-soft hover:border-ink/30 hover:text-ink",
                  )}
                >
                  {label}
                </button>
              ),
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {pickerTags.length === 0 && (
              <p className="text-xs text-ink-soft">Kein Tag passt zu dieser Suche.</p>
            )}
            {pickerTags.map((tag) => {
              const active = selectedTags.includes(tag.slug);
              return (
                <button
                  key={tag.slug}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleTag(tag.slug)}
                  className={cn(
                    "tap min-h-9 rounded-full border px-2.5 text-xs font-medium transition",
                    active
                      ? "border-ink bg-ink text-on-ink"
                      : "border-line bg-surface text-ink-soft hover:border-ink/30 hover:text-ink",
                  )}
                >
                  {tag.label}
                  {tag.usage > 0 && (
                    <span className={cn("ml-1 tabular-nums", active ? "text-on-ink/60" : "text-ink-soft/70")}>
                      {tag.usage}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </Modal>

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
