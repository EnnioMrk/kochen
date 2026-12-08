import type { UnitKey } from "@rezeptor/contracts";

/**
 * One ingredient line, split into the parts the recipe shape needs.
 *
 * Recipe sources write the same amount in many ways: in front ("200 g Mehl"),
 * at the end ("Spaghetti 320 g", "じゃがいも 2～3コ"), as a range ("2 to 3
 * tablespoons"), as a mixed fraction ("1-1/4 pounds"), with a pack size
 * ("1 (28-oz) can"), or with a conversion note ("175g/6oz"). The parser reads
 * all of them.
 */
export type ParsedIngredientLine = {
  amount: number | null;
  unit: UnitKey | null;
  name: string;
  note: string | null;
};

/** The source page decides what one "cup" means: 240 ml in the US, 250 ml in the UK. */
export type IngredientLineOptions = { cupMl?: number };

type UnitAlias = {
  unit: UnitKey;
  /** Multiply the amount by this to reach the unit above. */
  factor?: number;
};

/**
 * Alias to unit. The table is the whole vocabulary: a metric measure always
 * lands on a metric unit, and an imperial one is converted, so no shopping row
 * says "1 stueck pounds".
 */
const UNIT_ALIASES: Record<string, UnitAlias> = {};

function addUnit(unit: UnitKey, aliases: string[], factor?: number): void {
  for (const alias of aliases) {
    UNIT_ALIASES[alias] = factor === undefined ? { unit } : { unit, factor };
  }
}

// Mass. An imperial measure becomes grams; the note keeps the original.
addUnit("g", ["g", "gr", "gm", "gramm", "grams", "gram", "gramme", "grammes", "gramos", "gramów", "gramas", "grama", "gr.", "γρ.", "γρ", "γραμμάριο", "γραμμάρια", "克", "グラム"]);
addUnit("g", ["mg"], 0.001);
// A Hungarian or Czech "dkg" is ten grams.
addUnit("g", ["dkg"], 10);
addUnit("g", ["г", "гр", "гр.", "g."], 1);
addUnit("kg", ["kg", "kilo", "kilogramm", "kilograms", "kilogram", "kilos", "κιλό", "κιλά", "κιλ."]);
addUnit("g", ["oz", "ounce", "ounces", "ozs"], 28.35);
addUnit("g", ["lb", "lbs", "pound", "pounds"], 453.6);
addUnit("g", ["#"], 453.6);

// Volume. A cup is the US cup (240 ml); a German Tasse stays a Tasse.
addUnit("ml", ["ml", "mls", "milliliter", "millilitre", "milliliters", "millilitres", "mililitro", "mililitros", "mililitr", "mililitry", "mililitrów", "μλ", "毫升", "ミリリットル"]);
addUnit("ml", ["cl", "centiliter", "centilitre"], 10);
addUnit("ml", ["cc"], 1);
addUnit("ml", ["мл", "мл.", "мл"], 1);
addUnit("ml", ["dl", "deciliter", "decilitre", "deciliters"], 100);
addUnit("l", ["l", "liter", "litre", "litros", "litro", "λίτρο", "λίτρα", "λτ", "lít", "リットル", "л", "л."]);
addUnit("ml", ["стакан", "стакана", "стаканов"], 200);
addUnit("ml", ["fl oz", "fl. oz.", "fl.oz", "fluid ounce", "fluid ounces"], 30);
addUnit("ml", ["c.", "c", "cup", "cups", "xícara", "xícaras", "xicara", "xicaras", "taza", "tazas", "tazza", "tazze", "φλιτζάνι", "φλ.", "杯"], 240);
// A Japanese cup is 200 ml, a Turkish tea glass measures 200 ml, and a
// Polish szklanka or a Vietnamese bát is 250 ml. One number for all of them
// would invent a precision the source does not have.
addUnit("ml", ["カップ", "su bardağı", "su bardagi"], 200);
addUnit("ml", ["szklanka", "szklanki", "bát", "hrnek", "hrnku", "sklenice", "sklenic", "стекло"], 250);
addUnit("tasse", ["tasse", "tassen"]);

// Spoons. tbsp and tsp stay EL and TL; the Nordic and Turkish spoons too.
addUnit("el", [
  "el", "tbsp", "tablespoon", "tablespoons", "esslöffel", "essloeffel", "essl",
  "msk", "ss", "yemek kaşığı", "yemek kasigi", "cuillère à soupe", "cuillere a soupe",
  "cucharada", "cucharadas", "łyżka", "łyżki", "łyżek", "大さじ",
  "colher de sopa", "colheres de sopa", "cucchiaio", "cucchiai", "eetlepel", "eetlepels",
  "κ.σ.", "κσ", "κουταλιά της σούπας", "çorba kaşığı", "corba kasigi", "muỗng canh", "thìa canh", "muỗng súp", "muong canh", "thia canh", "thìa", "thia", "muỗng", "muong",
  // French "c. à s." and its short forms.
  "c à s", "c. à s", "c. à s.", "c à soupe", "c. à soupe", "cuil. à soupe", "cuillères à soupe",
  // Hungarian "ek" (evőkanál) and Czech "lžíce".
  "ek", "evőkanál", "evőkanálnyi", "evk", "lžíce", "lžic", "polévková lžíce", "pl", "pl.", "ст. л.", "ст.л.", "столовая ложка", "столовых ложек", "큰술",
]);
addUnit("tl", [
  "tl", "tsp", "teaspoon", "teaspoons", "teelöffel", "teeloeffel",
  "tsk", "ts", "çay kaşığı", "cay kasigi", "cuillère à café", "cuillere a cafe",
  "cucharadita", "cucharaditas", "łyżeczka", "łyżeczki", "小さじ",
  "colher de chá", "colheres de chá", "cucchiaino", "cucchiaini", "theelepel", "theelepels",
  "κ.γ.", "κγ", "κουταλάκι του γλυκού", "muỗng cà phê", "thìa cà phê", "muong ca phe", "thia ca phe",
  "c à c", "c. à c", "c. à c.", "c à café", "c. à café", "cuil. à café", "cuillères à café",
  "tk", "teáskanál", "teáskanálnyi", "kávéskanál", "lžička", "lžičky", "čajová lžička", "čl", "čl.",
  "ч. л.", "ч.л.", "чайная ложка", "чайных ложек", "작은술",
]);
addUnit("prise", ["prise", "prisen", "pinch", "pinches", "krm", "msp", "msp.", "messerspitze", "pizca", "pizcas", "pizzico", "pizzichi", "pincée", "pincee", "snufje", "snufjes", "pitada", "pitadas", "tutam", "ひとつまみ", "csipet", "csipetnyi", "špetka", "špetky", "щепотка", "щепотки"]);

// Counts. A bare count is a Stück; these words name the piece.
addUnit("stueck", [
  "stueck", "stück", "stk", "st", "piece", "pieces", "pcs", "pc",
  "sprig", "sprigs", "stiel", "stiele", "kopf", "köpfe", "stange", "stangen", "head", "heads",
  "stalk", "stalks", "sheet", "sheets", "square", "squares", "bar", "bars", "cube", "cubes", "pod", "pods",
  "brin", "brins", "unidad", "unidades", "unidade", "unidades",
  "adet", "τεμάχιο", "τεμάχια", "τεμ.", "κομμάτι", "κομμάτια",
  "quả", "trái", "củ", "个", "個", "隻", "本", "枚", "片", "玉", "かたまり",
  "コ", "かけ", "개", "장", "마리", "쪽", "대", "모",
  "db", "darab", "gerezd", "gerezdnyi", "ks", "kus", "kusy", "шт", "шт.", "штук",
]);
addUnit("bund", ["bund", "bunch", "bunches", "束", "maço", "maços", "manojo", "manojos", "botte", "bottes", "mazzetto", "mazzetti", "bosje", "bosjes", "pęczek", "pęczki", "demet", "demetler", "bó", "svazek", "svazku"]);
addUnit("dose", ["dose", "dosen", "can", "cans", "tin", "tins", "lata", "latas", "caixa", "caixas", "boîte", "boite", "boîtes", "boites", "lattina", "lattine", "blikje", "blikjes", "burk", "burkar", "puszka", "puszki", "kutu", "kutular", "hộp", "κουτί", "κουτιά", "罐", "缶"]);
addUnit("packung", ["packung", "packungen", "punnet", "punnets", "pack", "packs", "package", "packages", "pkg", "pacote", "pacotes", "paquet", "paquets", "päckchen", "sachet", "sachets", "paquete", "paquetes", "über", "sobre", "bustina", "bustine", "pakje", "pakjes", "påse", "påsar", "opakowanie", "paket", "paketler", "gói", "συσκευασία", "φακελάκι", "包", "袋"]);
addUnit("zehe", ["zehe", "zehen", "clove", "cloves", "gousse", "gousses", "spicchio", "spicchi", "teen", "teentjes", "klyfta", "klyftor", "ząbek", "ząbki", "diş", "dente", "dentes", "瓣", "stroužek", "stroužky", "зубчик", "зубчика", "зубчиков"]);
addUnit("packung", ["block", "blocks", "container", "containers", "jar", "jars", "bottle", "bottles", "box", "boxes", "packet", "packets", "パック",
  "glas", "flasche", "flaschen", "beutel", "würfel", "wuerfel", "tube", "tub", "tray", "becher", "tetra", "sachet"]);
addUnit("scheibe", ["scheibe", "scheiben", "slice", "slices", "tranche", "tranches", "fetta", "fette", "plak", "plakken", "skiva", "skivor", "plaster", "plastry", "dilim", "dilimler", "fatia", "fatias", "rebanada", "rebanadas", "φέτα", "φέτες", "lát", "片"]);
// A unité is one item; a branch or a stalk is one sprig.
addUnit("stueck", ["unité", "unité(s)", "unite", "branche", "branches", "poignée", "poignée(s)", "poignee", "tige", "tiges"]);

const SORTED_ALIASES = Object.keys(UNIT_ALIASES).sort((a, b) => b.length - a.length);

/** A pack size is useful only when it names a real amount of food. */
const MASS_OR_VOLUME = new Set<UnitKey>(["g", "kg", "ml", "l", "tasse", "el", "tl", "prise"]);

/** "ca.", "about", "aproximadamente": a hedge in front of the amount. */
const AMOUNT_PREFIX =
  /^(?:approximately|aproximadamente|ungef(?:ä|ae)hr|circa|approx\.?|aprox\.?|environ|ongeveer|omkring|around|roughly|about|etwa|cirka|ok\.?|ca\.?|約|大约)(?![\p{L}])[\s.:]*/iu;

/** Number words a source writes instead of a digit. */
const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, half: 0.5,
  ein: 1, eine: 1, einen: 1, einem: 1, une: 1, un: 1, uno: 1, una: 1,
};

/**
 * A measure with no exact size: "a handful", "a knob", "a splash". The amount
 * stays, the unit stays open, and the source word goes to the note, so a
 * German cook reads "1 Handvoll" and not "1 Stück".
 */
const VAGUE_MEASURE =
  /^(?:good\s+|decent\s+|large\s+|small\s+)?(handful|handfuls|handvoll|knob|knobs|manciata|manciate|dash|dashes|splash|schuss|schluck|spritzer|drizzle|squeeze|glug|stick|sticks|recipe|rezept)\b\s*(?:of\s+)?/i;

/** "1 good pinch", "2 generous dashes": a size word in front of a measure. */
const ADJECTIVE_MEASURE =
  /^(good|decent|nice|big|large|small|heaped|rounded|level|generous)\s+(?=(?:pinch|prise|pizca|pinc[ée]e|tutam|handful|handvoll|manciata|dash|splash|knob|sprig|stalk|sheet|stick)\b)/i;

/** "a pinch of", "a handful of": a measure with an unstated count of one. */
const ONE_MEASURE = /^(?:a\s+)?(pinch|prise|pizca|pinc[ée]e)\s+(?:of\s+)?/i;

/** "a few", "some", "etwas": words that name no amount at all. */
const FILLER =
  /^(?:a\s+)?(?:(?:decent|good|small|large|big)\s+)?(?:few|little|bit of|bit|handful of|handful|good squeeze|squeeze of|squeeze|pinch of|dash of|touch of|some|couple of|etwas|ein wenig|une pincée de|un poco de)\s+/i;

/** "level", "rounded", "gestrichen": a qualifier of the amount, not a name. */
const ADJECTIVE =
  /^(level|rounded|heaped|generous|generosa|generoso|scant|gestrichen|gehäuft|gehaeuft|knapp|gro(?:ß|ss)e?|gro(?:ß|ss)er|kleine?|kleiner|mittelgro(?:ß|ss)e?|large|small|medium|big)\s+/i;

const UNICODE_FRACTIONS: Record<string, number> = {
  "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125,
  "⅜": 0.375, "⅝": 0.625, "⅞": 0.875,
};

export function decodeEntities(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/?[a-z][^<>]{0,200}>/gi, " ")
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]{1,10});/gi, (whole, code: string) => {
      const key = code.toLowerCase();
      if (key.startsWith("#x")) {
        const point = Number.parseInt(key.slice(2), 16);
        return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : " ";
      }
      if (key.startsWith("#")) {
        const point = Number.parseInt(key.slice(1), 10);
        return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : " ";
      }
      const named: Record<string, string> = {
        nbsp: " ", amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'",
        ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”",
        deg: "°", frac12: "½", frac14: "¼", frac34: "¾", times: "×", szlig: "ß",
        auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü",
      };
      return named[key] ?? whole;
    });
}

function cleanSpaces(value: string): string {
  return decodeEntities(value.replace(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, "$1"))
    .replace(/[\u00a0\u2007\u202f\u3000]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Read one amount at the start of the text. */
function readOne(text: string): { value: number; length: number } | null {
  const mixedHyphen = /^(\d+)\s*[-+]\s*(\d+)\s*\/\s*(\d+)/.exec(text);
  if (mixedHyphen) {
    const den = Number(mixedHyphen[3]);
    if (den <= 0) return null;
    return {
      value: Number(mixedHyphen[1]) + Number(mixedHyphen[2]) / den,
      length: mixedHyphen[0].length,
    };
  }
  const mixedSpace = /^(\d+)\s+(\d+)\s*\/\s*(\d+)/.exec(text);
  if (mixedSpace) {
    const den = Number(mixedSpace[3]);
    if (den <= 0) return null;
    return {
      value: Number(mixedSpace[1]) + Number(mixedSpace[2]) / den,
      length: mixedSpace[0].length,
    };
  }
  const fraction = /^(\d+)\s*\/\s*(\d+)/.exec(text);
  if (fraction) {
    const den = Number(fraction[2]);
    if (den <= 0) return null;
    return { value: Number(fraction[1]) / den, length: fraction[0].length };
  }
  const wholeGlyph = /^(\d+)\s*([½¼¾⅓⅔⅛⅜⅝⅞])/.exec(text);
  if (wholeGlyph) {
    return {
      value: Number(wholeGlyph[1]) + (UNICODE_FRACTIONS[wholeGlyph[2] as string] ?? 0),
      length: wholeGlyph[0].length,
    };
  }
  const glyph = /^([½¼¾⅓⅔⅛⅜⅝⅞])/.exec(text);
  if (glyph) {
    return { value: UNICODE_FRACTIONS[glyph[1] as string] ?? 0, length: glyph[0].length };
  }
  const decimal = /^\d+(?:[.,]\d+)?/.exec(text);
  if (decimal) {
    return { value: Number(decimal[0].replace(",", ".")), length: decimal[0].length };
  }
  return null;
}

const RANGE_SEPARATOR = /^\s*(?:[-–—~～]|bis|to|à|a)\s*/i;

function readOneWord(text: string): { value: number; length: number } | null {
  const match = /^([A-Za-zÄÖÜäöüß]+)\b/.exec(text);
  if (!match) return null;
  const value = NUMBER_WORDS[(match[1] ?? "").toLowerCase()];
  return value === undefined ? null : { value, length: match[0].length };
}

/** An amount at the start, with the range it may span ("2 to 3", "1–2"). */
function readAmount(text: string): { value: number; length: number; range: string | null } | null {
  const first = readOneWord(text) ?? readOne(text);
  if (!first) return null;
  const rest = text.slice(first.length);
  const separator = RANGE_SEPARATOR.exec(rest);
  if (separator) {
    const second = readOneWord(rest.slice(separator[0].length)) ?? readOne(rest.slice(separator[0].length));
    if (second) {
      const length = first.length + separator[0].length + second.length;
      return { value: first.value, length, range: text.slice(0, length).trim() };
    }
  }
  return { value: first.value, length: first.length, range: null };
}

function readUnit(text: string, cupMl?: number): { alias: string; spec: UnitAlias; length: number } | null {
  const lower = text.toLowerCase();
  for (const alias of SORTED_ALIASES) {
    if (!lower.startsWith(alias)) continue;
    const after = lower.slice(alias.length);
    // The alias must end the token: "g" never eats the first letter of "gelb".
    // A non-Latin alias glues to its amount ("大さじ2"), so it has no boundary.
    const glued = /[^\x00-\x7f]/.test(alias);
    if (!glued && after && /[\p{L}\p{N}]/u.test(after[0] as string)) continue;
    const spec = UNIT_ALIASES[alias] as UnitAlias;
    // "cup" is the one alias whose size follows the page language.
    if (cupMl !== undefined && /^(?:cup|cups|c\.|c)$/.test(alias) && spec.factor !== undefined) {
      return { alias, spec: { ...spec, factor: cupMl }, length: alias.length };
    }
    return { alias, spec, length: alias.length };
  }
  return null;
}

export function roundConverted(value: number, unit: UnitKey): number {
  if (!Number.isFinite(value) || value <= 0) return 0.1;
  if (unit === "g") {
    const rounded = value < 10 ? Math.round(value * 2) / 2 : Math.round(value / 5) * 5;
    return Math.max(0.1, rounded);
  }
  if (unit === "ml") {
    const rounded = value < 20 ? Math.round(value) : value < 100 ? Math.round(value / 5) * 5 : Math.round(value / 10) * 10;
    return Math.max(1, rounded);
  }
  return Math.max(0.1, Math.round(value * 100) / 100);
}

/** Drop a trailing "de", "de la", "du" that a French or Spanish line keeps. */
function stripPartitive(name: string): string {
  return name.replace(/^(?:de\s+la|de\s+l['’]|of\s+the|of|de|du|des|di|do|da|del)\s+(?=\S)/i, "").trim();
}

/**
 * Drop a trailing bracket group when it is a note or a preparation remark:
 * "garlic (minced)", "water ((cold tap water))", "(Note 3)". The scan counts
 * depth, so a nested group leaves as a whole.
 */
function stripNoteParens(raw: string): string {
  let text = raw.trim();
  for (let round = 0; round < 4; round += 1) {
    if (!text.endsWith(")")) return text;
    let depth = 0;
    let start = -1;
    for (let i = text.length - 1; i >= 0; i -= 1) {
      const char = text[i];
      if (char === ")") depth += 1;
      else if (char === "(") {
        depth -= 1;
        if (depth === 0) { start = i; break; }
      }
    }
    if (start < 0) return text;
    const inner = text.slice(start + 1, -1).trim();
    const head = text.slice(0, start).trim();
    // The bracket must be a note, and a food must stay in front of it.
    if (!head || head.replace(/[^\p{L}]/gu, "").length < 3) return text;
    if (inner.length > 60 || /[.!?]\s+\p{L}/u.test(inner)) return text;
    text = head;
    if (text.endsWith(",")) text = text.slice(0, -1).trim();
  }
  return text;
}

/** Drop a trailing parenthetical sub-amount such as "(400 g)". Nothing else. */
function stripTrailingSubAmount(name: string): string {
  const match = /^(.*?)\s*\(([^()]{1,40})\)\s*$/.exec(name);
  if (!match) return name;
  const inner = (match[2] ?? "").trim();
  if (!/^(?:ca\.?\s*|about\s+|aprox\.?\s*|approx\.?\s*|ongeveer\s+)?[\d½¼¾⅓⅔⅛]/.test(inner)) return name;
  const head = (match[1] ?? "").trim();
  return head || name;
}

function cleanName(raw: string): string {
  let source = cleanSpaces(raw);
  // "2 cups (seeded, and chopped tomatoes)": the food sits inside the bracket.
  const whole = /^\(([^()]*(?:\([^()]*\)[^()]*)*)\)$/.exec(source.trim());
  if (whole) source = whole[1] ?? source;
  const name = stripPartitive(stripNoteParens(stripTrailingSubAmount(
    source.replace(/^[,;:.·•・･\-–—\s]+/, ""),
  )))
    // A source note in brackets "((Note 3))" or a list mark "(, plain)" is no name.
    .replace(/\(\(\s*note\s*\d+[^()]*\)\)/gi, " ")
    .replace(/\(\s*,[^()]*\)/g, " ")
    // "½ a cucumber": the article belongs to the source sentence, not the food.
    // "un" stays: in Turkish it is flour, not an article.
    .replace(/^(?:a|an)\s+(?=\p{L})/iu, "")
    .replace(/^[,;:.·•・･\-–—\s]+/, "")
    .replace(/[,;:.\s]+$/, "")
    .trim();
  return name.slice(0, 200);
}

function finish(
  amount: number,
  unit: UnitKey,
  spec: UnitAlias | null,
  original: string,
  range: string | null,
  rawName: string,
  qualifier: string | null,
): ParsedIngredientLine {
  let name = rawName;
  // "1 pizca generosa de sal": the adjective stands after the unit here.
  const adjective = ADJECTIVE.exec(name);
  if (adjective) {
    qualifier = [qualifier, adjective[1]].filter(Boolean).join(" ");
    name = name.slice(adjective[0].length);
  }
  // "150 g de sucre + 4 cuillères": the second quantity is a note, not a name.
  let extra: string | null = null;
  const compound = /^(.*?)\s*(?:\+|\bplus\b)\s*(\d.*)$/i.exec(name);
  if (compound) {
    name = (compound[1] ?? "").trim();
    extra = `+ ${(compound[2] ?? "").trim()}`;
  }
  // "2 tomatoes (or 1 15-oz can)": the alternative is a note, not a name.
  const alternative = /^(.*?)\s*\((?:or|oder|ou)\s+([^()]{1,60})\)\s*$/i.exec(name);
  if (alternative) {
    name = (alternative[1] ?? "").trim();
    extra = `${extra ? `${extra}; ` : ""}oder ${(alternative[2] ?? "").trim()}`;
  }
  const factor = spec?.factor;
  const converted = factor === undefined ? amount : roundConverted(amount * factor, unit);
  const notes: string[] = [];
  if (qualifier) notes.push(qualifier.toLowerCase());
  if (converted !== amount) notes.push(`aus ${original}`);
  if (range && converted === amount) notes.push(range);
  if (extra) notes.push(extra);
  return {
    amount: converted > 0 ? converted : null,
    unit,
    name: cleanName(name),
    note: notes.length > 0 ? notes.join("; ").slice(0, 300) : null,
  };
}

/** Leading amount, optional pack size, optional "x" multiplier, unit, name. */
function parseLeading(line: string, opts: IngredientLineOptions = {}): ParsedIngredientLine | null {
  let rest = line.replace(AMOUNT_PREFIX, "");
  const oneMeasure = ONE_MEASURE.exec(rest);
  if (oneMeasure) {
    rest = `1 prise ${rest.slice(oneMeasure[0].length)}`;
  }
  rest = rest.replace(FILLER, "");
  let qualifier: string | null = null;
  const adjective = ADJECTIVE.exec(rest);
  if (adjective) {
    qualifier = adjective[1] ?? null;
    rest = rest.slice(adjective[0].length);
  }

  const amount = readAmount(rest);
  if (!amount) return null;
  const amountText = rest.slice(0, amount.length);
  rest = rest.slice(amount.length).trim();
  let vagueWord: string | null = null;
  const vagueAfter = VAGUE_MEASURE.exec(rest);
  if (vagueAfter) {
    vagueWord = vagueAfter[1] ?? null;
    rest = rest.slice(vagueAfter[0].length).trim();
  }
  const afterAdjective = ADJECTIVE.exec(rest);
  if (afterAdjective) {
    qualifier = [qualifier, afterAdjective[1]].filter(Boolean).join(" ");
    rest = rest.slice(afterAdjective[0].length);
  }
  const sizeWord = ADJECTIVE_MEASURE.exec(rest);
  if (sizeWord) {
    qualifier = [qualifier, sizeWord[1]].filter(Boolean).join(" ");
    rest = rest.slice(sizeWord[0].length);
  }

  // A pack size in front of the unit: "1 (28-oz) can", "One 28-ounce can".
  let packSize: string | null = null;
  const packReading: { value: { amount: number; unit: UnitKey; text: string } | null } = { value: null };
  const readPack = (text: string): void => {
    // "(8-oz)" writes the unit with a hyphen: read it as "8 oz".
    const inner = text.trim().replace(/^(\d+(?:[.,]\d+)?)\s*-\s*(?=[a-zµμ])/i, "$1 ");
    const parsed = parseLeading(inner, opts);
    if (!parsed || parsed.amount === null || !parsed.unit) return;
    if (!MASS_OR_VOLUME.has(parsed.unit)) return;
    packSize = inner;
    packReading.value = { amount: parsed.amount, unit: parsed.unit, text: inner };
  };
  const measure = /^(\d+(?:[.,]\d+)?)\s*-?\s*(oz|ounce|ounces|pound|pounds|g|kg|ml|l)\b\s*/i.exec(rest);
  if (measure) {
    packSize = `${measure[1]} ${measure[2]}`;
    rest = rest.slice(measure[0].length);
  }
  const pack = /^\(([^()]{1,40})\)\s*/.exec(rest);
  if (pack) {
    readPack(pack[1] ?? "");
    packSize = packSize ?? (pack[1] ?? "").trim();
    rest = rest.slice(pack[0].length);
  }

  // A repeated measure: "2 x 400 g".
  let multiplier = 1;
  const repeated = /^[x×]\s*/.exec(rest);
  if (repeated && packSize === null) {
    const inner = readAmount(rest.slice(repeated[0].length));
    const innerUnit = inner ? readUnit(rest.slice(repeated[0].length + inner.length).trim(), opts.cupMl) : null;
    if (inner && innerUnit) {
      multiplier = amount.value;
      rest = rest.slice(repeated[0].length + inner.length);
      const unitText = rest.trim().slice(0, innerUnit.length);
      rest = rest.trim().slice(innerUnit.length);
      const converted = innerUnit.spec.factor === undefined
        ? inner.value * multiplier
        : roundConverted(inner.value * multiplier * innerUnit.spec.factor, innerUnit.spec.unit);
      // "1 x 400 g can tomatoes": a container word that follows is a note.
      let tail = rest.trim();
      let container: string | null = null;
      const containerUnit = readUnit(tail, opts.cupMl);
      if (containerUnit && tail.slice(containerUnit.length).trim() && containerUnit.spec.unit !== innerUnit.spec.unit) {
        container = tail.slice(0, containerUnit.length);
        tail = tail.slice(containerUnit.length);
      }
      const pieces = [packSize, `${amountText} × ${inner.value} ${unitText}`, container].filter(Boolean);
      return {
        amount: converted > 0 ? converted : null,
        unit: innerUnit.spec.unit,
        name: cleanName(tail),
        note: pieces.join("; ").slice(0, 300),
      };
    }
  }

  // A conversion note right after the unit: "175g/6oz dates".
  let conversion: string | null = null;
  const slash = /^\/\s*(\d+(?:[.,]\d+)?(?:\s*[½¼¾⅓⅔⅛])?)\s*([^\s\d/]{1,12})/.exec(rest);
  if (slash && readUnit(slash[2] ?? "", opts.cupMl)) {
    conversion = `${slash[1]} ${slash[2]}`.trim();
    rest = rest.slice(slash[0].length).trim();
  }

  const unit = readUnit(rest, opts.cupMl);
  if (!unit) {
    if (vagueWord) {
      return {
        amount: amount.value * multiplier,
        unit: null,
        name: cleanName(rest),
        note: `${amountText} ${vagueWord}`.slice(0, 300),
      };
    }
    // "1 gigot d'agneau de 1,8 kg", "1 chicken (about 1.5 kg)": the weight
    // is a note, the item stays a count.
    const sized = /^(.*?)(?:\s+(?:de|of|von|di|du)\s+|\s*[,(]\s*(?:about|ca\.?|circa|approx\.?|environ|ungef(?:ä|ae)hr|ongeveer|omkring|aprox\.?)?\s*)(\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l|oz|lb))\s*\)?\s*$/i.exec(rest);
    if (sized && (sized[1] ?? "").trim()) {
      return {
        amount: amount.value * multiplier,
        unit: "stueck",
        name: cleanName(sized[1] ?? ""),
        note: (sized[2] ?? "").trim().slice(0, 300),
      };
    }
    // "1 Knoblauchzehe": the unit hides inside a German compound noun.
    const compound = /^([\p{L}]{3,})(zehe|zehen|scheibe|scheiben|stange|stangen|kopf|köpfe|bund|dose|dosen|packung|packungen|beutel|würfel|prise|prisen)$/u.exec(rest.trim());
    if (compound) {
      const tailUnit = readUnit(compound[2] ?? "", opts.cupMl);
      if (tailUnit) {
        return finish(amount.value * multiplier, tailUnit.spec.unit, tailUnit.spec, amountText, amount.range, compound[1] ?? "", qualifier);
      }
    }
    // "1 garlic clove": the unit word stands at the end. "3 tomatoes, cut
    // into pieces" is a preparation remark, not a unit, and a bracket that is
    // still open is no place to end a name.
    const trailing = /^(.*\S)\s+([\p{L}]+)$/u.exec(rest);
    if (trailing) {
      const tailUnit = readUnit(trailing[2] ?? "", opts.cupMl);
      const head = (trailing[1] ?? "").trim();
      const dangling = /(?:^|[\s,;:])(?:in|into|onto|to|cut|sliced|diced|chopped|grated|shredded|torn|and|or|with|of|about|plus|about)$/i.test(head);
      const openParen = (head.match(/\(/g) ?? []).length !== (head.match(/\)/g) ?? []).length;
      // "1 orange, cut into 8 slices": the tail belongs to a preparation
      // remark, so it is no unit and the whole name stays.
      const preparing = /\b(?:cut|slice[ds]?|dice[ds]?|chop(?:ped)?|grat(?:ed|e)|shred(?:ded)?|torn|peel(?:ed)?|halve[ds]?|quarter(?:ed)?|divide[ds]?|broken)\b/i.test(head);
      if (tailUnit && head && !dangling && !openParen && !preparing) {
        const done = finish(amount.value * multiplier, tailUnit.spec.unit, tailUnit.spec, amountText, amount.range, head, qualifier);
        done.note = [done.note, vagueWord].filter(Boolean).join("; ").slice(0, 300) || null;
        return done;
      }
    }
    // "1 Handvoll Basilikum": the measure has no exact size, so it is a note.
    const vague = VAGUE_MEASURE.exec(rest);
    if (vague && rest.slice(vague[0].length).trim()) {
      const food = rest.slice(vague[0].length).trim();
      return {
        amount: amount.value * multiplier,
        unit: null,
        name: cleanName(food),
        note: `${amountText} ${vague[1]}`.slice(0, 300),
      };
    }
    // A bare count: "2 Äpfel". An unknown unit word stays in the name.
    return finish(amount.value * multiplier, "stueck", null, amountText, amount.range, rest, qualifier);
  }

  const unitText = rest.slice(0, unit.length);
  let name = rest.slice(unit.length).trim();
  // "500g/1": the source cut the second value; it is no name.
  let orphan: string | null = null;
  const orphanSlash = /^\/\s*(\d+(?:[.,]\d+)?)\s+/.exec(name);
  if (orphanSlash) {
    orphan = orphanSlash[1] ?? null;
    name = name.slice(orphanSlash[0].length).trim();
  }
  // A pack size after the unit: "2 jars (14 ounces each)", "3 cups (12 ounces)".
  let afterPack: string | null = null;
  const trailingPack = /^(.*?)\s*\(([^()]{1,32})\)\s*$/.exec(name);
  const afterPackMatch = /^\(([^()]{1,32})\)\s*/.exec(name);
  const convertedAmount = unit.spec.factor === undefined
    ? amount.value * multiplier
    : roundConverted(amount.value * multiplier * unit.spec.factor, unit.spec.unit);
  /** A bracket that restates the same amount adds nothing ("1 cup (240 ml)"). */
  const restates = (inner: ParsedIngredientLine): boolean =>
    inner.unit === unit.spec.unit && inner.amount !== null && Math.abs(inner.amount - convertedAmount) < 1;
  if (afterPackMatch) {
    const innerText = (afterPackMatch[1] ?? "").trim().replace(/^(?:or|oder|ou)\s+/i, "");
    const inner = parseLeading(innerText, opts);
    if (inner && inner.amount !== null && inner.unit && MASS_OR_VOLUME.has(inner.unit)) {
      if (!restates(inner)) afterPack = `= ${inner.amount} ${inner.unit}`;
      name = name.slice(afterPackMatch[0].length);
    } else if (inner && inner.amount !== null) {
      // "1/2 cup (1 stick) butter": the stick is a pack note, not a name.
      afterPack = `= ${innerText}`;
      name = name.slice(afterPackMatch[0].length);
    }
  } else if (trailingPack) {
    const inner = parseLeading((trailingPack[2] ?? "").trim(), opts);
    if (inner && inner.amount !== null && inner.unit && MASS_OR_VOLUME.has(inner.unit)) {
      if (!restates(inner)) afterPack = `= ${inner.amount} ${inner.unit}`;
      name = (trailingPack[1] ?? "").trim();
    }
  }
  // A conversion note can sit after the unit as well: "175g/6oz dates".
  const trailingSlash = /^\/\s*(\d+(?:[.,]\d+)?(?:\s*[½¼¾⅓⅔⅛])?)\s*([^\s\d/]{1,12})\s*/.exec(name);
  if (trailingSlash && readUnit(trailingSlash[2] ?? "", opts.cupMl)) {
    conversion = `${trailingSlash[1]} ${trailingSlash[2]}`.trim();
    name = name.slice(trailingSlash[0].length).trim();
  }
  const original = `${amountText} ${unitText}`.trim();
  const parsed = finish(
    amount.value * multiplier,
    unit.spec.unit,
    unit.spec,
    original,
    amount.range,
    name,
    qualifier,
  );
  // "1 (8-oz) block": the weight is the usable amount, the container is a note.
  const packRead = packReading.value;
  if (packRead && amount.value === 1 && multiplier === 1 &&
      (unit.spec.unit === "stueck" || unit.spec.unit === "packung" || unit.spec.unit === "dose")) {
    const container = `1 ${unitText} (${packRead.text})`.replace(/\s+/g, " ").trim();
    return {
      amount: packRead.amount,
      unit: packRead.unit,
      name: parsed.name,
      note: [container, parsed.note].filter(Boolean).join("; ").slice(0, 300),
    };
  }
  const perPack = amount.value * multiplier > 1;
  const packNote = packRead
    ? `${perPack ? "je" : "Packung"} ${packRead.amount} ${packRead.unit}`
    : packSize
      ? `Packung ${packSize}`
      : null;
  const extra = [packNote, afterPack, orphan ? `Quelle: ${orphan}` : null, conversion ? `= ${conversion}` : null].filter(Boolean);
  if (extra.length > 0) {
    parsed.note = [parsed.note, ...extra].filter(Boolean).join("; ").slice(0, 300);
  }
  return parsed;
}

/** Some pages write the spoon first: "大さじ2 醤油". */
function parseUnitFirst(line: string, opts: IngredientLineOptions = {}): ParsedIngredientLine | null {
  const unit = readUnit(line, opts.cupMl);
  if (!unit) return null;
  const after = line.slice(unit.length).trim().replace(AMOUNT_PREFIX, "");
  const amount = readAmount(after);
  if (!amount) return null;
  const rest = after.slice(amount.length).trim();
  const original = `${amount.range ?? after.slice(0, amount.length)}${unit.alias}`.trim();
  return finish(
    amount.value,
    unit.spec.unit,
    unit.spec,
    original,
    amount.range,
    rest,
    null,
  );
}

/** "Spaghetti 320 g", "Spaghetti: 320 g", "じゃがいも 2～3コ". */
function parseTrailing(line: string, opts: IngredientLineOptions = {}): ParsedIngredientLine | null {
  const parts = line.split(" ");
  for (let cut = parts.length - 1; cut >= 1; cut -= 1) {
    const head = parts.slice(0, cut).join(" ").replace(/[:：]\s*$/, "").trim();
    const tail = parts.slice(cut).join(" ");
    if (!head) continue;
    const parsed = parseLeading(tail, opts) ?? parseUnitFirst(tail, opts);
    // The tail must be the amount alone: a named unit and no name after it.
    if (parsed && parsed.unit && parsed.amount !== null && parsed.name === "") {
      return { ...parsed, name: cleanName(head) };
    }
  }
  return null;
}

/** "Casquinha de 1 limão": a count that a name-first line carries inside. */
function parseInnerCount(line: string): ParsedIngredientLine | null {
  const match = /\b(?:de|of|von|di)\s+(\d+|[a-z]+)\s+/i.exec(line);
  if (!match) return null;
  const word = (match[1] ?? "").toLowerCase();
  const amount = /^\d+$/.test(word) ? Number(word) : NUMBER_WORDS[word];
  if (amount === undefined || !Number.isFinite(amount) || amount <= 0) return null;
  const preposition = /^(de|of|von|di)\s+/i.exec(match[0])?.[1] ?? "";
  const name = `${line.slice(0, match.index)} ${preposition} ${line.slice(match.index + match[0].length)}`
    .replace(/\s+/g, " ")
    .trim();
  if (!name) return null;
  return { amount, unit: "stueck", name: cleanName(name), note: null };
}

/** "(12 ounces) shredded cheese": the pack weight is the amount. */
function parsePackFirst(line: string, opts: IngredientLineOptions = {}): ParsedIngredientLine | null {
  const match = /^\(([^()]{1,32})\)\s*(.+)$/.exec(line);
  if (!match) return null;
  const parsed = parseLeading((match[1] ?? "").trim().replace(/^(?:or|oder|ou)\s+/i, ""), opts);
  if (!parsed || parsed.amount === null || !parsed.unit || !MASS_OR_VOLUME.has(parsed.unit)) return null;
  return { ...parsed, name: cleanName(match[2] ?? "") };
}

/** "Gin: 30 ml by Area8": the group name is the ingredient, the rest a note. */
function parseColon(line: string, opts: IngredientLineOptions = {}): ParsedIngredientLine | null {
  const match = /^([^:0-9]{2,60}):\s*(.+)$/.exec(line);
  if (!match) return null;
  const head = (match[1] ?? "").trim();
  const parsed = parseLeading((match[2] ?? "").trim(), opts);
  if (!parsed || parsed.amount === null || !parsed.unit) return null;
  const tail = parsed.name || null;
  return {
    ...parsed,
    name: cleanName(head),
    note: [parsed.note, tail].filter(Boolean).join("; ").slice(0, 300) || null,
  };
}

/** A line with no amount: drop "a few", then a bare measure word ("sprigs"). */
function bareName(line: string, opts: IngredientLineOptions = {}): string {
  let text = line.replace(FILLER, "").trim();
  const unit = readUnit(text, opts.cupMl);
  if (unit && text.slice(unit.length).trim()) {
    text = text.slice(unit.length).trim();
  }
  return cleanName(text);
}

/** " - 60 g" at the end restates the amount in another measure. */
const DASH_TAIL =
  /^(.*\S)\s+[-–—]\s+((?:\d+(?:[.,]\d+)?\s*[x×]\s*)?\d+(?:[.,]\d+)?\s*[\p{L}.]{1,12}(?:\s+[\p{L}.]{1,12})?)$/u;

/** Parse one ingredient line the way a recipe source writes it. */
export function parseIngredientLine(raw: string, options: IngredientLineOptions = {}): ParsedIngredientLine | null {
  const line = cleanSpaces(String(raw ?? "")).replace(/^[•*·–—▪▫●○■□]\s*/, "").trim();
  if (!line) return null;
  // "cukru pudru - 60 g": the restated measure leaves the name and becomes a note.
  const dash = DASH_TAIL.exec(line);
  const body = dash ? (dash[1] ?? "").trim() : line;
  if (!body) return null;
  const withoutFiller = body.replace(FILLER, "");
  const parsed =
    parsePackFirst(withoutFiller, options) ??
    parseLeading(body, options) ??
    parseUnitFirst(body, options) ??
    parseColon(body, options) ??
    parseTrailing(body, options) ??
    parseInnerCount(body);
  if (parsed) {
    const result = parsed.name ? parsed : { ...parsed, name: cleanName(body) };
    if (!dash) return result;
    const tail = (dash[2] ?? "").trim();
    const pack = /^(\d+)\s*[x×]\s*\d/u.test(tail);
    return {
      ...result,
      unit: pack && !result.unit ? "packung" : result.unit,
      note: [result.note, `= ${tail}`].filter(Boolean).join("; ").slice(0, 300) || null,
    };
  }
  return {
    amount: null,
    unit: null,
    name: bareName(line, options) || line.slice(0, 200),
    note: null,
  };
}

/** The unit a word names, in any of the alias languages. */
export function unitOfAlias(value: unknown): UnitKey | null {
  return unitAliasReading(value)?.unit ?? null;
}

/**
 * A unit word and the factor that turns its amount into the unit's base.
 * `cupMl` gives a cup the size of the page language, as the line parser does.
 */
export function unitAliasReading(value: unknown, cupMl?: number): { unit: UnitKey; factor?: number } | null {
  if (typeof value !== "string") return null;
  const text = cleanSpaces(value).toLowerCase().replace(/\.$/, "");
  const spec = UNIT_ALIASES[text];
  if (!spec) return null;
  if (cupMl !== undefined && /^(?:cup|cups|c)$/.test(text)) return { unit: spec.unit, factor: cupMl };
  return { unit: spec.unit, factor: spec.factor };
}
