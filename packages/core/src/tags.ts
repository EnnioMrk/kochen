/**
 * The genera a tag may belong to. One list decides three things: the prompt,
 * the validation of a model answer, and the reuse of an existing tag.
 * A genus states a question; the model picks the differentia inside it.
 * No example values live here: the model must find the words itself.
 * `aliases` catches the spellings a model writes instead of the label, so a
 * good answer is not lost to a slip of the tongue.
 */
export const TAG_GENERA = [
  {
    id: "anlass",
    label: "Anlass",
    meaning: "warum das Gericht auf dem Tisch steht",
    aliases: ["anlässe", "gelegenheit"],
  },
  {
    id: "aufwand",
    label: "Aufwand",
    meaning: "Zeit und Arbeit, die das Kochen kostet",
    aliases: ["zeitaufwand"],
  },
  {
    id: "speisenart",
    label: "Speisenart",
    meaning: "die Rolle im Menü",
    aliases: ["speiseart", "gang", "menuefolge"],
  },
  {
    id: "gerichtform",
    label: "Gerichtsform",
    meaning: "die Gestalt des fertigen Gerichts",
    aliases: ["gerichtform", "gerichtstyp", "gericht"],
  },
  {
    id: "kueche",
    label: "Küche",
    meaning: "die Herkunft des Rezepts",
    aliases: ["herkunft", "küchenrichtung"],
  },
  {
    id: "kuechenstil",
    label: "Küchenstil",
    meaning: "die Richtung innerhalb einer Küche",
    aliases: ["stil", "kochstil"],
  },
  {
    id: "saettigung",
    label: "Sättigung",
    meaning: "wie schwer das Gericht liegt",
    aliases: ["saettigend", "sättigend"],
  },
  {
    id: "garmethode",
    label: "Garmethode",
    meaning: "wie die Hitze auf das Essen wirkt",
    aliases: ["gartechnik", "garverfahren", "zubereitung"],
  },
  {
    id: "geraetebedarf",
    label: "Gerätebedarf",
    meaning: "das Gerät, das das Rezept verlangt oder ausschließt",
    aliases: ["gerät", "geräte", "küchengerät", "geraet"],
  },
  {
    id: "ernaehrungsform",
    label: "Ernährungsform",
    meaning: "was das Gericht auslässt oder worauf es aufbaut",
    aliases: ["ernährung", "ernaehrung", "ernährungsweise", "diät"],
  },
  {
    id: "saison",
    label: "Saison",
    meaning: "die Jahreszeit des Rezepts",
    aliases: ["jahreszeit", "saisonal"],
  },
  {
    id: "haltbarkeit",
    label: "Haltbarkeit",
    meaning: "wie lange das Gericht hält",
    aliases: ["haltbar", "lagerung", "vorrat"],
  },
] as const;

export type TagGenus = (typeof TAG_GENERA)[number]["id"];

const UMLAUTS: Record<string, string> = {
  ä: "ae", ö: "oe", ü: "ue", ß: "ss",
  é: "e", è: "e", ê: "e", á: "a", à: "a", í: "i", ó: "o", ú: "u", ñ: "n",
};

/** A genus key without case, umlauts, spaces or punctuation: "Gerätebedarf" → "geraetebedarf". */
function foldGenus(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[äöüßéèêáàíóúñ]/g, (char) => UMLAUTS[char] ?? char)
    .replace(/[^a-z0-9]+/g, "");
}

const BY_KEY = new Map<string, TagGenus>(
  TAG_GENERA.flatMap((genus) =>
    [genus.id, genus.label, ...genus.aliases].map((key) => [foldGenus(key), genus.id] as [string, TagGenus]),
  ),
);

/** A genus id, a genus label, a known alias or nothing. An unknown value is null. */
export function tagGenus(value: unknown): TagGenus | null {
  if (typeof value !== "string") return null;
  const key = foldGenus(value);
  if (!key) return null;
  return BY_KEY.get(key) ?? null;
}

/**
 * How many tags one question may take. A question has one answer; only the
 * kitchen and the occasion may carry a second one when both really apply.
 */
export const TAG_GENUS_MAX: Partial<Record<TagGenus, number>> = { kueche: 2, anlass: 2 };
export const TAG_GENUS_DEFAULT_MAX = 1;

/** One tag name as the database and the filters see it. */
export function slugifyTag(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[äöüßéèêáàíóúñ]/g, (char) => UMLAUTS[char] ?? char)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/** One tag name, folded for comparison but still readable. */
export function normalizeTagName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 60);
}

export function tagGenusLabel(id: string): string {
  return TAG_GENERA.find((genus) => genus.id === id)?.label ?? id;
}

/** The rules block both providers put into their prompt. No examples inside. */
export function tagRulesText(): string {
  const lines = [
    "- Ein Tag beantwortet genau eine Frage (Gattung). Er beschreibt das Gericht, nicht seinen Inhalt.",
    "- Gattungen. Nenne die Kennung in Klammern, nie eine andere:",
    ...TAG_GENERA.map((genus) => `  - ${genus.label} (${genus.id}): ${genus.meaning}`),
    "- Eine Frage hat eine Antwort: ein Tag je Gattung. Nur Küche und Anlass dürfen zwei nennen, wenn beide wirklich zutreffen.",
    "- Eine Gattung, auf die nichts zutrifft, bleibt leer. Lieber wenige sichere Tags als viele schwache.",
    "- Ein Tag ohne Gattung aus dieser Liste wird verworfen. Erfinde keine Gattung und lass die Gattung nie weg.",
    "- Das Wort muss seine Gattung klar beantworten. Passt es zu zwei Gattungen, wähle die, deren Frage es beantwortet.",
    "- Gerätebedarf nur, wenn das Gericht ohne das Gerät nicht gelingt und das Gerät nicht zum Grundgeschirr gehört.",
    "- Ein Tag ist ein kurzes Wort mit höchstens drei Wörtern, deutsch und klein geschrieben.",
    "- Nie eine Zutat, ein einzelnes Lebensmittel, ein Markenname, eine Menge oder ein Nährwert als Tag.",
    "- Nie den Rezepttitel als Tag wiederholen. Ein Tag = eine Eigenschaft.",
    "- Keine Doppelung: dasselbe Wort steht einmal, in genau einer Gattung.",
    "- Jeder Tag trägt eine Sicherheit (confidence) von 0 bis 1: wie sicher das Rezept diese Eigenschaft wirklich hat.",
    "- Unter 0,6 gehört der Tag nicht zum Rezept.",
  ];
  return lines.join("\n");
}
