import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { FilterDsl, SearchResult } from "@rezeptor/contracts";
import { AlertTriangle, Search, Sparkles } from "lucide-react";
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

const number = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });

const EXAMPLES = [
  "Schnelle vegetarische Gerichte unter 30 Minuten",
  "Rezepte von Anna mit vier Sternen",
  "Was ich noch nie gekocht habe",
];

function personLabel(person: string): string {
  return person === "me" ? "ich" : person;
}

function ownerLabel(owner: FilterDsl["owner"]): string {
  if (owner === "me") return "nur meine Rezepte";
  if (owner === "friends") return "nur von Freunden";
  return "alle sichtbaren Rezepte";
}

function sortLabel(sort: FilterDsl["sort"]): string {
  if (sort === "newest") return "neueste zuerst";
  if (sort === "title") return "Titel A–Z";
  return "beste Bewertung zuerst";
}

type FilterNode = NonNullable<FilterDsl["logic"]>;

function matchLabel(match: Extract<FilterNode, { tag?: string }>): string {
  if ("tag" in match && match.tag) return `Tag „${match.tag}“`;
  if ("ingredient" in match && match.ingredient) return `Zutat „${match.ingredient}“`;
  if ("category" in match && match.category) return `Kategorie „${match.category}“`;
  if ("text" in match && match.text) return `Wort „${match.text}“`;
  return "";
}

/** The tree as a sentence: "X oder Y, und nicht Z". */
function logicLabel(node: FilterNode): string {
  if ("not" in node) return `nicht ${logicLabel(node.not)}`;
  if ("and" in node) return node.and.map(logicLabel).join(" und ");
  if ("or" in node) return node.or.map(logicLabel).join(" oder ");
  return matchLabel(node);
}

function filterChips(filter: FilterDsl): string[] {
  const chips: string[] = [];
  for (const tag of filter.tagsAll) chips.push(`Tag: ${tag}`);
  for (const tag of filter.tagsNone) chips.push(`Nicht: ${tag}`);
  for (const author of filter.authors) chips.push(`Rezept von ${personLabel(author)}`);
  for (const ingredient of filter.ingredients) chips.push(`Mit Zutat: ${ingredient}`);
  for (const ingredient of filter.ingredientsExclude) chips.push(`Ohne Zutat: ${ingredient}`);
  for (const word of filter.text) chips.push(`Im Titel: ${word}`);
  if (filter.logic) chips.push(logicLabel(filter.logic));
  for (const person of filter.neverCookedBy) chips.push(`Noch nie gekocht von ${personLabel(person)}`);
  if (filter.cookedBeforeDays !== null) chips.push(`Zuletzt gekocht vor mindestens ${filter.cookedBeforeDays} Tagen`);
  if (filter.maxMinutes !== null) chips.push(`Höchstens ${filter.maxMinutes} Minuten`);
  if (filter.similarTo) chips.push(`Ähnlich wie „${filter.similarTo}“`);
  for (const tag of filter.tagsAny) chips.push(`Tag (einer): ${tag}`);
  for (const category of filter.categories) chips.push(`Kategorie: ${category}`);
  for (const rating of filter.ratings) {
    chips.push(`Bewertung von ${personLabel(rating.person)}: ab ${number.format(rating.min)} Sternen`);
  }
  for (const person of filter.cookedBy) chips.push(`Schon gekocht: ${personLabel(person)}`);
  chips.push(ownerLabel(filter.owner));
  chips.push(sortLabel(filter.sort));
  return chips;
}

/** The score as a share of the named recipe's features: 0 to 100 percent. */
function similarityNote(score: number | undefined): string | undefined {
  if (typeof score !== "number") return undefined;
  return `Ähnlichkeit ${Math.round(score * 100)} %`;
}

function searchErrorText(error: unknown): string {
  if (error instanceof ApiError) {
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
  const [text, setText] = useState(query);

  useEffect(() => {
    setText(query);
  }, [query]);

  const search = useQuery({
    queryKey: qk.search(query),
    queryFn: ({ signal }) => api<SearchResult>("/api/search", { method: "POST", body: { query }, signal }),
    enabled: query.length > 0,
    retry: false,
    staleTime: 5 * 60_000,
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = text.trim();
    if (!next) return;
    if (next === query) {
      if (search.isError) void search.refetch();
      return;
    }
    setParams({ q: next });
  };

  const chips = useMemo(() => (search.data ? filterChips(search.data.filter) : []), [search.data]);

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
              if (next !== query) setParams({ q: next });
              else if (search.isError) void search.refetch();
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-ink-soft">{text.length} von 500 Zeichen</span>
            <Button type="submit" loading={search.isFetching} disabled={!text.trim()}>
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

      {!query && (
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

      {query && search.isPending && (
        <Card className="mt-5 space-y-4 p-4">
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

      {query && search.isError && (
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

      {query && search.data && (
        <div className="mt-5 space-y-3">
          <div>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-ink-soft">
              So wurde dein Wunsch gelesen
            </h2>
            <ul className="flex flex-wrap gap-1.5">
              {chips.map((chip, index) => (
                <li key={`${chip}-${index}`}>
                  <Badge tone={index < 4 ? "brand" : "neutral"}>{chip}</Badge>
                </li>
              ))}
            </ul>
          </div>

          {search.data.notes.length > 0 && (
            <ul className="space-y-1">
              {search.data.notes.map((note) => (
                <li key={note} className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/[0.06] px-3 py-2 text-xs text-ink">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
                  {note}
                </li>
              ))}
            </ul>
          )}

          <Card className="p-2 sm:p-3">
            {search.data.recipes.length === 0 ? (
              <div className="p-2">
                <EmptyState
                  title="Kein Rezept gefunden"
                  body="Der Filter war gültig, aber kein Rezept passt. Formuliere den Wunsch anders."
                />
              </div>
            ) : (
              <>
                <p aria-live="polite" className="px-2 pb-1 pt-2 text-sm text-ink-soft">
                  {search.data.recipes.length >= 60
                    ? `Erste 60 Rezepte`
                    : `${search.data.recipes.length} ${plural(search.data.recipes.length, "Rezept", "Rezepte")}`} gefunden
                </p>
                <div className="divide-y divide-line/60">
                  {search.data.recipes.map((recipe) => (
                    <RecipeRow
                      key={recipe.id}
                      recipe={recipe}
                      note={similarityNote(search.data.similarity[recipe.id])}
                    />
                  ))}
                </div>
              </>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
