import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { Category, FilterDsl, SearchResult } from "@rezeptor/contracts";
import { AlertTriangle, Plus, Search, Sparkles, X } from "lucide-react";
import { ApiError, api, qk } from "../lib/api";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Skeleton,
  Textarea,
} from "../components/ui";
import { RecipeRow } from "../components/social/RecipeRow";
import { plural } from "../lib/utils";
import {
  addTagCondition,
  decodeFilter,
  encodeFilter,
  groupTagsByGenus,
  searchChips,
  type TagCondition,
  type TaxonomyTag,
} from "../lib/searchFilter";

const CONDITIONS: Array<{ id: TagCondition; label: string; hint: string }> = [
  { id: "must", label: "muss sein", hint: "Das Rezept trägt diese Eigenschaft." },
  { id: "mustNot", label: "darf nicht", hint: "Das Rezept trägt sie nicht." },
  { id: "oneOf", label: "eines von", hint: "Eine der Eigenschaften dieser Gattung genügt." },
];

const EXAMPLES = [
  "Schnelle vegetarische Gerichte unter 30 Minuten",
  "Rezepte von Anna mit vier Sternen",
  "Was ich noch nie gekocht habe",
];

/** The score as a share of the named recipe's features: 0 to 100 percent. */
function similarityNote(score: number | undefined, shared: string[] | undefined): string | undefined {
  if (typeof score !== "number") return undefined;
  const percent = `Ähnlichkeit ${Math.round(score * 100)} %`;
  if (!shared || shared.length === 0) return percent;
  return `${percent} · teilt ${shared.join(", ")}`;
}

function searchErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    // The server explains what it could not do. Show its words, not a default.
    if (typeof error.detail === "string" && error.detail.length > 0) return error.detail;
    if (error.code === "ai_unavailable") {
      return "Die Suche ist gerade nicht verfügbar. Die KI antwortet nicht. Deine Eingabe bleibt erhalten.";
    }
    if (error.code === "rate_limited") {
      return "Zu viele Suchanfragen. Bitte warte einen Moment.";
    }
    if (error.code === "busy") {
      return "Gerade suchen viele Leute. Bitte in einem Moment erneut.";
    }
    if (error.code === "conflict") {
      return "Eine neue Suche hat diese Anfrage abgelöst. Bitte erneut suchen.";
    }
    if (error.code === "validation_failed") {
      return "Die Suche konnte den Wunsch nicht lesen. Formuliere ihn bitte anders.";
    }
    if (error.code === "unauthenticated" || error.code === "not_member" || error.code === "forbidden") {
      return "Du hast keinen Zugriff auf die Suche.";
    }
  }
  return "Die Suche ist fehlgeschlagen. Bitte versuche es erneut.";
}

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const query = params.get("q")?.trim() ?? "";
  const urlFilter = useMemo(() => decodeFilter(params.get("f")), [params]);
  const [text, setText] = useState(query);
  const [adding, setAdding] = useState(false);
  const [genus, setGenus] = useState("");
  const [tagSlug, setTagSlug] = useState("");
  const adopted = useRef<string | null>(null);

  useEffect(() => {
    setText(query);
  }, [query]);

  const search = useInfiniteQuery({
    queryKey: qk.search(urlFilter ? `f:${JSON.stringify(urlFilter)}` : `q:${query}`),
    queryFn: ({ pageParam, signal }) =>
      urlFilter
        ? api<SearchResult>("/api/search/refine", {
            method: "POST",
            body: { filter: urlFilter, offset: pageParam },
            signal,
          })
        : api<SearchResult>("/api/search", { method: "POST", body: { query, offset: pageParam }, signal }),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.hasMore ? last.offset + last.recipes.length : undefined),
    enabled: Boolean(urlFilter || query),
    retry: false,
    staleTime: 5 * 60_000,
    // A chip edit sends a new filter; the old page stays visible until the
    // new one arrives, so the list does not flash.
    placeholderData: (previous) => previous,
  });

  const pages = search.data?.pages ?? [];
  const first = pages[0];
  const recipes = pages.flatMap((page) => page.recipes);
  const total = first?.total ?? 0;
  const filter = first?.filter ?? urlFilter;
  const chips = useMemo(() => (filter ? searchChips(filter) : []), [filter]);
  const notes = first?.notes ?? [];
  const relax = first?.relax ?? [];

  // The server may prune a condition the viewer's world does not know. Adopt
  // its filter, so the chips and the result agree.
  useEffect(() => {
    if (!first) return;
    const canonical = encodeFilter(first.filter);
    if (adopted.current === canonical) return;
    if (params.get("f") === canonical) {
      adopted.current = canonical;
      return;
    }
    if (!params.get("f") || urlFilter) {
      adopted.current = canonical;
      setParams({ q: query, f: canonical }, { replace: true });
    }
  }, [first, params, query, setParams, urlFilter]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = text.trim();
    if (!next) return;
    adopted.current = null;
    if (next === query && !urlFilter) {
      if (search.isError) void search.refetch();
      return;
    }
    setParams({ q: next });
  };

  const refine = (next: FilterDsl) => {
    setParams({ q: query, f: encodeFilter(next) });
  };

  const reset = () => {
    adopted.current = null;
    setParams(query ? { q: query } : {});
  };

  const tags = useQuery({
    queryKey: qk.tags("search-scope"),
    queryFn: () => api<TaxonomyTag[]>("/api/tags?scope=all"),
    enabled: adding,
    staleTime: 10 * 60_000,
  });
  const categories = useQuery({
    queryKey: qk.categories,
    queryFn: () => api<Category[]>("/api/categories"),
    enabled: adding,
    staleTime: 10 * 60_000,
  });

  const genera = useMemo(() => groupTagsByGenus(tags.data ?? []), [tags.data]);
  const chosenGenus = genera.find((group) => group.id === genus) ?? null;
  const chosenTag = chosenGenus?.tags.find((tag) => tag.slug === tagSlug) ?? null;
  const existingCondition = chosenTag && filter
    ? filter.tagsAll.includes(chosenTag.slug)
      ? "muss sein"
      : filter.tagsNone.includes(chosenTag.slug)
        ? "darf nicht"
        : filter.tagsAny.includes(chosenTag.slug)
          ? "eines von"
          : null
    : null;

  const addCondition = (kind: "tag" | "category", value: string) => {
    if (!filter || !value) return;
    setAdding(false);
    refine(
      kind === "tag"
        ? { ...filter, tagsAll: [...new Set([...filter.tagsAll, value])] }
        : { ...filter, categories: [...new Set([...filter.categories, value])] },
    );
  };

  /** Genus, then differentia, then how the condition should hold. */
  const applyTagCondition = (condition: TagCondition) => {
    if (!filter || !chosenTag) return;
    setAdding(false);
    refine(addTagCondition(filter, chosenTag.slug, condition));
  };

  const openAdder = () => {
    setGenus("");
    setTagSlug("");
    setAdding((open) => !open);
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Suche"
        subtitle="Sage in deinen Worten, was du kochen möchtest. Die Suche liest daraus einen Filter."
      />

      <Card className="p-4 sm:p-5">
        <form onSubmit={submit} className="space-y-3">
          <label htmlFor="search-query" className="block text-sm font-medium text-ink">
            Beschreibe, was du suchst
          </label>
          <Textarea
            id="search-query"
            value={text}
            rows={3}
            maxLength={500}
            placeholder="Zum Beispiel: schnelle vegetarische Gerichte unter 30 Minuten, die ich noch nie gekocht habe."
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey) return;
              event.preventDefault();
              const next = text.trim();
              if (!next) return;
              adopted.current = null;
              if (next !== query) setParams({ q: next });
              else if (search.isError) void search.refetch();
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-ink-soft">{text.length} von 500 Zeichen</span>
            <Button type="submit" loading={search.isFetching && !search.isFetchingNextPage} disabled={!text.trim()}>
              <Search className="size-4" />
              Suchen
            </Button>
          </div>
        </form>
        <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-ink-soft">
          <Sparkles className="mt-0.5 size-3.5 shrink-0 text-sage" />
          Die Suche versteht Tags, Kategorien, Personen, Bewertungen und Sortierung. Es gibt kein zweites Suchfeld.
        </p>
      </Card>

      {!query && !urlFilter && (
        <Card className="mt-5 p-5">
          <h2 className="text-lg">Noch keine Suche</h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            Beschreibe einen Wunsch in eigenen Worten. Zum Beispiel:
          </p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {EXAMPLES.map((example) => (
              <li key={example}>
                <button
                  type="button"
                  onClick={() => {
                    setText(example);
                    adopted.current = null;
                    setParams({ q: example });
                  }}
                  className="rounded-full border border-line bg-surface px-3 py-1.5 text-sm text-ink-soft transition hover:border-ink/25 hover:text-ink"
                >
                  {example}
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {(query || urlFilter) && search.isPending && (
        <Card className="mt-5 space-y-4 p-4" aria-busy="true">
          <p className="text-sm text-ink-soft">Die Suche liest deinen Wunsch …</p>
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="flex items-center gap-3">
              <Skeleton className="size-14 shrink-0" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-1/3" />
              </div>
            </div>
          ))}
        </Card>
      )}

      {(query || urlFilter) && search.isError && (
        <div role="alert">
          <Card className="mt-5 border-danger/30 bg-danger/5 p-4">
            <p className="flex items-start gap-2 text-sm text-danger">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              {searchErrorText(search.error)}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => void search.refetch()}>
                Erneut versuchen
              </Button>
              <span className="self-center text-xs text-ink-soft">Dein Text bleibt im Feld.</span>
            </div>
          </Card>
        </div>
      )}

      {first && (
        <div className="mt-5 space-y-3" aria-busy={search.isFetching}>
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-soft">
                So wurde dein Wunsch gelesen
              </h2>
              <button
                type="button"
                aria-expanded={adding}
                onClick={openAdder}
                className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-xs text-ink-soft transition hover:border-ink/25 hover:text-ink"
              >
                <Plus className="size-3.5" />
                Bedingung
              </button>
            </div>
            <ul className="flex flex-wrap gap-1.5">
              {chips.map((chip) => (
                <li key={chip.id}>
                  <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface pl-2.5 pr-1 text-xs text-ink">
                    {chip.label}
                    {chip.remove && filter && (
                      <button
                        type="button"
                        aria-label={`${chip.label} entfernen`}
                        onClick={() => refine(chip.remove!)}
                        className="rounded-full p-1 text-ink-soft transition hover:bg-ink/5 hover:text-ink"
                      >
                        <X className="size-3" />
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            {adding && filter && (
              <div className="mt-2 space-y-3 rounded-xl border border-line bg-paper-2 p-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs text-ink-soft">
                    Gattung
                    <select
                      value={genus}
                      onChange={(event) => {
                        setGenus(event.target.value);
                        setTagSlug("");
                      }}
                      className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-sm text-ink"
                    >
                      <option value="">Gattung wählen …</option>
                      {genera.map((group) => (
                        <option key={group.id} value={group.id}>
                          {group.label} ({group.tags.length})
                        </option>
                      ))}
                    </select>
                    <span className="mt-1 block leading-relaxed">
                      {chosenGenus ? chosenGenus.meaning : "Die Gattung sagt, welche Frage der Tag beantwortet."}
                    </span>
                  </label>

                  <label className="block text-xs text-ink-soft">
                    Eigenschaft
                    <select
                      value={tagSlug}
                      disabled={!chosenGenus}
                      onChange={(event) => setTagSlug(event.target.value)}
                      className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-sm text-ink disabled:opacity-50"
                    >
                      <option value="">
                        {chosenGenus ? "Eigenschaft wählen …" : "Zuerst eine Gattung"}
                      </option>
                      {(chosenGenus?.tags ?? []).map((tag) => (
                        <option key={tag.slug} value={tag.slug}>
                          {tag.label} ({tag.usage})
                        </option>
                      ))}
                    </select>
                    <span className="mt-1 block leading-relaxed">
                      {chosenTag
                        ? `${chosenTag.usage} ${plural(chosenTag.usage, "Rezept", "Rezepte")} mit diesem Tag.`
                        : "Die Eigenschaft ist der Tag innerhalb der Gattung."}
                    </span>
                  </label>
                </div>

                <fieldset disabled={!chosenTag} className="disabled:opacity-50">
                  <legend className="mb-1 text-xs text-ink-soft">Bedingung</legend>
                  <div className="flex flex-wrap gap-2">
                    {CONDITIONS.map((condition) => (
                      <button
                        key={condition.id}
                        type="button"
                        title={condition.hint}
                        onClick={() => applyTagCondition(condition.id)}
                        className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-ink transition hover:border-brand/40 hover:text-brand-dark"
                      >
                        {condition.label}
                      </button>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-ink-soft">
                    {existingCondition
                      ? `Dieser Tag steht schon auf „${existingCondition}“. Die neue Bedingung ersetzt sie.`
                      : chosenTag
                        ? "Die Bedingung sagt, wie der Tag gelten soll."
                        : "Erst eine Eigenschaft wählen."}
                  </p>
                </fieldset>

                <div className="flex flex-wrap items-end gap-2 border-t border-line pt-2">
                  <label className="min-w-40 flex-1 text-xs text-ink-soft">
                    Oder eine Kategorie
                    <select
                      className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-sm text-ink"
                      defaultValue=""
                      onChange={(event) => addCondition("category", event.target.value)}
                    >
                      <option value="">Kategorie wählen …</option>
                      {(categories.data ?? [])
                        .filter((category) => !filter.categories.includes(category.name))
                        .map((category) => (
                          <option key={category.id} value={category.name}>
                            {category.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button type="button" onClick={reset} className="text-xs text-ink-soft underline">
                    Filter zurücksetzen
                  </button>
                </div>
              </div>
            )}
          </div>

          {notes.length > 0 && (
            <ul className="space-y-1">
              {notes.map((note) => (
                <li key={note} className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/[0.06] px-3 py-2 text-xs text-ink">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
                  {note}
                </li>
              ))}
            </ul>
          )}

          {relax.length > 0 && (
            <div className="rounded-xl border border-dashed border-gold/50 bg-gold/[0.06] px-3 py-3">
              <p className="text-sm text-ink">
                <span className="font-medium">Kein Treffer.</span> Eine Bedingung weniger würde helfen:
              </p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {relax.map((option) => {
                  const chip = chips.find((item) => item.id === option.id);
                  if (!chip?.remove) return null;
                  return (
                    <li key={option.id}>
                      <button
                        type="button"
                        onClick={() => refine(chip.remove!)}
                        className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-ink transition hover:border-ink/25"
                      >
                        Ohne {option.label}: <span className="tabular-nums">{option.count}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <Card className="p-2 sm:p-3">
            {recipes.length === 0 ? (
              <div className="p-2">
                <EmptyState
                  title="Kein Rezept gefunden"
                  body="Der Filter war gültig, aber kein Rezept passt. Nimm eine Bedingung weg oder formuliere den Wunsch anders."
                />
              </div>
            ) : (
              <>
                <p aria-live="polite" className="px-2 pb-1 pt-2 text-sm text-ink-soft">
                  {total} {plural(total, "Rezept", "Rezepte")} gefunden
                </p>
                <div className="divide-y divide-line/60">
                  {recipes.map((recipe) => (
                    <RecipeRow
                      key={recipe.id}
                      recipe={recipe}
                      note={similarityNote(first.similarity[recipe.id], first.shared[recipe.id])}
                    />
                  ))}
                </div>
                {search.hasNextPage && (
                  <div className="flex justify-center p-3">
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={search.isFetchingNextPage}
                      onClick={() => void search.fetchNextPage()}
                    >
                      Mehr laden
                    </Button>
                  </div>
                )}
              </>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
