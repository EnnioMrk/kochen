import { FilterDsl, type FilterDsl as Filter, type FilterNode } from "@rezeptor/contracts";
import { TAG_GENERA } from "@rezeptor/core";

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

/** A tag with the taxonomy the API sends beside it. */
export type TaxonomyTag = { slug: string; label: string; usage: number; genus: string | null };

export type GenusGroup = {
  id: string;
  label: string;
  meaning: string;
  /** Tags of this genus, strongest first. */
  tags: TaxonomyTag[];
  usage: number;
};

/** Tags without a genus keep their own group, so a legacy tag stays reachable. */
const NO_GENUS = "ohne";

/**
 * Tags grouped by their genus, in the order the taxonomy states. A genus is a
 * question; its tags are the differentiae that answer it.
 */
export function groupTagsByGenus(tags: TaxonomyTag[]): GenusGroup[] {
  const order = new Map<string, number>(TAG_GENERA.map((genus, index) => [genus.id, index]));
  const groups = new Map<string, GenusGroup>();
  for (const tag of tags) {
    const meta = TAG_GENERA.find((genus) => genus.id === tag.genus);
    const id = meta ? meta.id : NO_GENUS;
    const group = groups.get(id) ?? {
      id,
      label: meta?.label ?? "Ohne Gattung",
      meaning: meta?.meaning ?? "Altbestand ohne Einordnung",
      tags: [],
      usage: 0,
    };
    group.tags.push(tag);
    group.usage += tag.usage;
    groups.set(id, group);
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      tags: [...group.tags].sort((a, b) => b.usage - a.usage || a.label.localeCompare(b.label, "de")),
    }))
    .sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99));
}

/** A tag holds, must not hold, or one of the group is enough. */
export type TagCondition = "must" | "mustNot" | "oneOf";

/**
 * The same tag in exactly one list. Adding "Anlass: Geburtstag, darf nicht"
 * after "muss sein" must not leave the tag in both.
 */
export function addTagCondition(filter: Filter, slug: string, condition: TagCondition): Filter {
  const tagsAll = filter.tagsAll.filter((tag) => tag !== slug);
  const tagsAny = filter.tagsAny.filter((tag) => tag !== slug);
  const tagsNone = filter.tagsNone.filter((tag) => tag !== slug);
  if (condition === "must") return { ...filter, tagsAll: [...tagsAll, slug], tagsAny, tagsNone };
  if (condition === "mustNot") return { ...filter, tagsAll, tagsAny, tagsNone: [...tagsNone, slug] };
  return { ...filter, tagsAll, tagsAny: [...tagsAny, slug], tagsNone };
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
