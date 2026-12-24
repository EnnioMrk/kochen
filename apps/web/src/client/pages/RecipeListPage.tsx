import { useMemo, useState } from "react";
import type { RecipeSummary, Tag } from "@rezeptor/contracts";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Archive, BookOpen, ChevronDown, Heart, Link2, Plus, Search, SlidersHorizontal } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { api, qk } from "../lib/api";
import { preloadEditor } from "../lib/preload";
import { cn, errorText, plural } from "../lib/utils";
import { Button, EmptyState, IconButton, Input, Modal, PageHeader } from "../components/ui";
import { RecipeCard, RecipeCardSkeleton } from "../components/recipes/RecipeCard";
import { RecentSearchesMenu } from "../components/search/RecentSearchesMenu";

/** A tag with the theme it belongs to. The theme is a plain word: "Küche", "Anlass". */
type ListedTag = Tag & { theme?: string | null };

const OTHER_THEME = "Weitere";
/** How many themes sit on the page beside the picker button. */
const QUICK_THEMES = 5;

/** One tag. It is a filter, so it says how many recipes carry it. */
function TagChip({
  tag,
  active,
  onToggle,
  className,
}: {
  tag: ListedTag;
  active: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onToggle}
      className={cn(
        "tap min-h-9 shrink-0 rounded-full border px-2.5 text-xs font-medium transition",
        active
          ? "border-ink bg-ink text-on-ink"
          : "border-line bg-surface text-ink-soft hover:border-ink/30 hover:text-ink",
        className,
      )}
    >
      {tag.label}
      {tag.usage > 0 && (
        <span className={cn("ml-1 tabular-nums", active ? "text-on-ink/60" : "text-ink-soft/70")}>{tag.usage}</span>
      )}
    </button>
  );
}

const linkButton =
  "tap tap-target inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-3 pr-4 text-sm font-medium text-ink shadow-sm transition hover:border-ink/30 active:scale-[0.98]";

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

  // A page ends where the next one begins: the cursor is the last updatedAt.
  const list = useInfiniteQuery({
    queryKey: [...qk.recipes(scope), selectedTags.join(","), archived] as const,
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams(query);
      if (pageParam) params.set("before", pageParam);
      return api<{ items: RecipeSummary[] }>(`/api/recipes?${params.toString()}`);
    },
    getNextPageParam: (last) =>
      last.items.length >= 60 ? last.items[last.items.length - 1]?.updatedAt : undefined,
  });

  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = selectedTags.length > 0 || archived;

  const allTags = (tags.data ?? []) as ListedTag[];
  const selected = allTags.filter((tag) => selectedTags.includes(tag.slug));
  // A theme holds its tags. The page names the themes; the tags wait inside.
  const themes = useMemo(() => {
    const groups = new Map<string, ListedTag[]>();
    for (const tag of allTags) {
      const theme = tag.theme ?? OTHER_THEME;
      const list = groups.get(theme) ?? [];
      list.push(tag);
      groups.set(theme, list);
    }
    return [...groups.entries()]
      .map(([theme, list]) => ({ theme, tags: list, usage: list.reduce((sum, tag) => sum + tag.usage, 0) }))
      .sort((a, b) => b.usage - a.usage || a.theme.localeCompare(b.theme, "de"));
  }, [allTags]);
  // Rank the tags by how many recipes carry them, then take the first themes
  // that appear, so the page offers the themes people really use.
  const quickThemes = useMemo(() => {
    const ranked = [...allTags].sort((a, b) => b.usage - a.usage);
    const chosen: typeof themes = [];
    const seen = new Set<string>();
    for (const tag of ranked) {
      const theme = tag.theme ?? OTHER_THEME;
      if (seen.has(theme)) continue;
      seen.add(theme);
      const group = themes.find((entry) => entry.theme === theme);
      if (group) chosen.push(group);
      if (chosen.length >= QUICK_THEMES) break;
    }
    return chosen;
  }, [allTags, themes]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTheme, setPickerTheme] = useState<string | null>(null);
  const [pickerQuery, setPickerQuery] = useState("");
  const pickerQueryText = pickerQuery.trim().toLowerCase();
  const pickerMatches = pickerQueryText
    ? allTags.filter((tag) => tag.label.toLowerCase().includes(pickerQueryText))
    : [];

  const toggleTag = (slug: string) => {
    setSelectedTags((current) =>
      current.includes(slug)
        ? current.filter((item) => item !== slug)
        : [...current, slug],
    );
  };

  const openTagPicker = () => {
    setPickerTheme(null);
    setPickerOpen(true);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={scope === "mine" ? "Meine Rezepte" : "Entdecken"}
        actions={
          <>
            {/* A fixed width for Neu and the free rest for Suche: the two
                controls keep one height, one icon size and one text size. */}
            <div className="flex shrink-0 items-center">
              <Button
                variant="secondary"
                size="sm"
                className="pr-4"
                onClick={() => navigate("/neu")}
                onMouseEnter={preloadEditor}
                onFocus={preloadEditor}
                onTouchStart={preloadEditor}
              >
                <Plus className="size-4" />
                Neu
              </Button>
            </div>
            <Link to="/suche" data-tour="search" className={cn(linkButton, "min-w-0 flex-1")}>
              <Search className="size-4" />
              Suche
            </Link>
            <RecentSearchesMenu />
            <div className="flex items-center gap-0.5">
              <IconButton
                label={archived ? "Archiv schließen" : "Archiv öffnen"}
                aria-pressed={archived}
                onClick={() => setArchived((current) => !current)}
                className={archived ? "bg-sage text-on-sage hover:bg-sage/90 hover:text-on-sage" : ""}
              >
                <Archive className="size-5" />
              </IconButton>
              {scope === "mine" && (
                <Link
                  to="/favoriten"
                  className="tap tap-target inline-flex size-10 items-center justify-center rounded-full text-ink-soft transition hover:bg-ink/5 hover:text-ink"
                  aria-label="Favoriten"
                  title="Favoriten"
                >
                  <Heart className="size-5" />
                </Link>
              )}
            </div>
          </>
        }
      />

      <div className="no-scrollbar scroll-fade -mx-4 flex items-center gap-1.5 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:overflow-visible md:px-0 md:pb-0">
        <span className="mr-1 inline-flex shrink-0 items-center gap-1 text-xs font-semibold uppercase tracking-[0.1em] text-ink-soft">
          <SlidersHorizontal className="size-3.5" />
          Tags
        </span>

        {selected.length > 0
          ? selected.map((tag) => (
              <TagChip key={tag.slug} tag={tag} active onToggle={() => toggleTag(tag.slug)} />
            ))
          : quickThemes.map((group) => (
              <button
                key={group.theme}
                type="button"
                onClick={openTagPicker}
                aria-haspopup="dialog"
                className="tap min-h-9 shrink-0 rounded-full border border-line bg-surface px-3 text-xs font-medium text-ink-soft transition hover:border-ink/30 hover:text-ink"
              >
                {group.theme}
                <span className="ml-1 tabular-nums text-ink-soft/70">{group.tags.length}</span>
              </button>
            ))}

        <button
          type="button"
          onClick={openTagPicker}
          aria-haspopup="dialog"
          className="tap inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-dashed border-line px-3 text-xs font-medium text-ink-soft transition hover:border-ink/30 hover:text-ink"
        >
          Alle Tags
          <ChevronDown className="size-3.5" />
        </button>

        {selectedTags.length > 0 && (
          <Button variant="ghost" size="sm" className="shrink-0 text-xs" onClick={() => setSelectedTags([])}>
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

          {pickerQueryText ? (
            // A search reaches every tag, whatever its theme.
            <div className="flex flex-wrap gap-1.5">
              {pickerMatches.length === 0 && <p className="text-xs text-ink-soft">Kein Tag passt zu dieser Suche.</p>}
              {pickerMatches.map((tag) => (
                <TagChip key={tag.slug} tag={tag} active={selectedTags.includes(tag.slug)} onToggle={() => toggleTag(tag.slug)} />
              ))}
            </div>
          ) : (
            <div className="divide-y divide-line/70">
              {themes.map((group) => {
                const open = pickerTheme === group.theme;
                return (
                  <div key={group.theme}>
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setPickerTheme(open ? null : group.theme)}
                      className="tap flex min-h-11 w-full items-center justify-between gap-3 py-2 text-left"
                    >
                      <span className="text-sm font-medium text-ink">
                        {group.theme}
                        <span className="ml-1.5 text-xs font-normal tabular-nums text-ink-soft">{group.tags.length}</span>
                      </span>
                      <ChevronDown className={cn("size-4 shrink-0 text-ink-soft transition", open && "rotate-180")} />
                    </button>
                    {open && (
                      <div className="mb-2.5 flex flex-wrap gap-1.5">
                        {group.tags.map((tag) => (
                          <TagChip
                            key={tag.slug}
                            tag={tag}
                            active={selectedTags.includes(tag.slug)}
                            onToggle={() => toggleTag(tag.slug)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Modal>

      {archived && (
        <p className="rounded-xl border border-gold/40 bg-gold/[0.08] px-3 py-2 text-sm text-ink">
          Du siehst das Archiv. Diese Rezepte sind ausgeblendet, aber nicht
          gelöscht.
        </p>
      )}

      {list.isLoading && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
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
                ? "Füge einen Link ein, lade Fotos, ein Video oder ein PDF hoch, oder tippe den Text ein. Die KI liest das Rezept und du prüfst den Entwurf."
                : "Sobald Freunde Rezepte teilen, erscheinen sie hier."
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
                  Erfassen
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((recipe) => (
              <RecipeCard key={recipe.id} recipe={recipe} />
            ))}
          </div>
          {list.hasNextPage && (
            <div className="flex justify-center pt-2">
              <Button
                variant="secondary"
                loading={list.isFetchingNextPage}
                onClick={() => void list.fetchNextPage()}
              >
                Mehr laden
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
