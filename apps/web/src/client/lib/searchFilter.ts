import { FilterDsl, type FilterDsl as Filter, type FilterNode } from "@rezeptor/contracts";

const number = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });

function personLabel(person: string): string {
  return person === "me" ? "ich" : person;
}

export function ownerLabel(owner: Filter["owner"]): string {
  if (owner === "me") return "nur meine Rezepte";
  if (owner === "friends") return "nur von Freunden";
  return "alle sichtbaren Rezepte";
}

export function sortLabel(sort: Filter["sort"]): string {
  if (sort === "newest") return "neueste zuerst";
  if (sort === "title") return "Titel A–Z";
  return "beste Bewertung zuerst";
}

function matchLabel(match: Extract<FilterNode, { tag?: string }>): string {
  if ("tag" in match && match.tag) return `Tag „${match.tag}“`;
  if ("ingredient" in match && match.ingredient) return `Zutat „${match.ingredient}“`;
  if ("category" in match && match.category) return `Kategorie „${match.category}“`;
  if ("text" in match && match.text) return `Wort „${match.text}“`;
  return "";
}

/** The tree as a sentence: "X oder Y, und nicht Z". */
export function logicLabel(node: FilterNode): string {
  if ("not" in node) return `nicht ${logicLabel(node.not)}`;
  if ("and" in node) return node.and.map(logicLabel).join(" und ");
  if ("or" in node) return node.or.map(logicLabel).join(" oder ");
  return matchLabel(node);
}

/** One chip per condition, and the filter without it. */
export type SearchChip = { id: string; label: string; remove: Filter | null };

export function searchChips(filter: Filter): SearchChip[] {
  const chips: SearchChip[] = [];
  const without = (patch: Partial<Filter>): Filter => ({ ...filter, ...patch });
  for (const tag of filter.tagsAll) {
    chips.push({
      id: `tag:${tag}`,
      label: `Tag: ${tag}`,
      remove: without({ tagsAll: filter.tagsAll.filter((item) => item !== tag) }),
    });
  }
  for (const tag of filter.tagsNone) {
    chips.push({
      id: `none:${tag}`,
      label: `Nicht: ${tag}`,
      remove: without({ tagsNone: filter.tagsNone.filter((item) => item !== tag) }),
    });
  }
  if (filter.tagsAny.length > 0) {
    chips.push({
      id: "tagsAny",
      label: `Tag (einer): ${filter.tagsAny.join(", ")}`,
      remove: without({ tagsAny: [] }),
    });
  }
  for (const category of filter.categories) {
    chips.push({
      id: `category:${category}`,
      label: `Kategorie: ${category}`,
      remove: without({ categories: filter.categories.filter((item) => item !== category) }),
    });
  }
  for (const author of filter.authors) {
    chips.push({
      id: `author:${author}`,
      label: `Rezept von ${personLabel(author)}`,
      remove: without({ authors: filter.authors.filter((item) => item !== author) }),
    });
  }
  for (const ingredient of filter.ingredients) {
    chips.push({
      id: `ingredient:${ingredient}`,
      label: `Mit Zutat: ${ingredient}`,
      remove: without({ ingredients: filter.ingredients.filter((item) => item !== ingredient) }),
    });
  }
  for (const ingredient of filter.ingredientsExclude) {
    chips.push({
      id: `without:${ingredient}`,
      label: `Ohne Zutat: ${ingredient}`,
      remove: without({ ingredientsExclude: filter.ingredientsExclude.filter((item) => item !== ingredient) }),
    });
  }
  for (const word of filter.text) {
    chips.push({
      id: `text:${word}`,
      label: `Im Titel: ${word}`,
      remove: without({ text: filter.text.filter((item) => item !== word) }),
    });
  }
  if (filter.logic) {
    chips.push({ id: "logic", label: logicLabel(filter.logic), remove: without({ logic: null }) });
  }
  for (const person of filter.neverCookedBy) {
    chips.push({
      id: `never:${person}`,
      label: `Noch nie gekocht von ${personLabel(person)}`,
      remove: without({ neverCookedBy: filter.neverCookedBy.filter((item) => item !== person) }),
    });
  }
  if (filter.cookedBeforeDays !== null) {
    chips.push({
      id: "cooked",
      label: `Zuletzt gekocht vor mindestens ${filter.cookedBeforeDays} Tagen`,
      remove: without({ cookedBeforeDays: null }),
    });
  }
  if (filter.maxMinutes !== null) {
    chips.push({
      id: "minutes",
      label: `Höchstens ${filter.maxMinutes} Minuten`,
      remove: without({ maxMinutes: null }),
    });
  }
  if (filter.similarTo) {
    chips.push({
      id: "similar",
      label: `Ähnlich wie „${filter.similarTo}“`,
      remove: without({ similarTo: null }),
    });
  }
  for (const rating of filter.ratings) {
    chips.push({
      id: `rating:${rating.person}`,
      label: `Bewertung von ${personLabel(rating.person)}: ab ${number.format(rating.min)} Sternen`,
      remove: without({ ratings: filter.ratings.filter((item) => item !== rating) }),
    });
  }
  for (const person of filter.cookedBy) {
    chips.push({
      id: `cooked:${person}`,
      label: `Schon gekocht: ${personLabel(person)}`,
      remove: without({ cookedBy: filter.cookedBy.filter((item) => item !== person) }),
    });
  }
  chips.push({
    id: "owner",
    label: ownerLabel(filter.owner),
    remove: filter.owner === "all" ? null : without({ owner: "all" }),
  });
  chips.push({ id: "sort", label: sortLabel(filter.sort), remove: null });
  return chips;
}

/** A filter in the URL, so a reload and a shared tab need no model call. */
export function encodeFilter(filter: Filter): string {
  return JSON.stringify(filter);
}

export function decodeFilter(value: string | null): Filter | null {
  if (!value) return null;
  try {
    const parsed = FilterDsl.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
