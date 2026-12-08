import { describe, expect, it } from "vitest";
import { parseIngredientLine } from "./ingredient-line";
import { cupMlFor } from "./normalize";

/** Recipes write one amount in many ways; every form must reach amount and unit. */
describe("ingredient line", () => {
  it("reads the amount and the unit in front", () => {
    expect(parseIngredientLine("200 g Mehl")).toMatchObject({ amount: 200, unit: "g", name: "Mehl" });
    expect(parseIngredientLine("1,5 kg Kartoffeln")).toMatchObject({ amount: 1.5, unit: "kg" });
    expect(parseIngredientLine("1 1/2 Tassen Milch")).toMatchObject({ amount: 1.5, unit: "tasse" });
    expect(parseIngredientLine("1/2 TL Salz")).toMatchObject({ amount: 0.5, unit: "tl" });
    expect(parseIngredientLine("2 Äpfel")).toMatchObject({ amount: 2, unit: "stueck", name: "Äpfel" });
  });

  it("converts imperial and local measures to metric", () => {
    expect(parseIngredientLine("1-1/4 pounds bulk Italian sausage")).toMatchObject({
      amount: 565,
      unit: "g",
      name: "bulk Italian sausage",
    });
    expect(parseIngredientLine("8 ounces dried Pad Thai rice noodles")).toMatchObject({
      amount: 225,
      unit: "g",
      name: "dried Pad Thai rice noodles",
    });
    expect(parseIngredientLine("10 dl brun kraft")).toMatchObject({ amount: 1000, unit: "ml" });
    expect(parseIngredientLine("4 cl eau")).toMatchObject({ amount: 40, unit: "ml" });
    expect(parseIngredientLine("2 cups flour")).toMatchObject({ amount: 480, unit: "ml" });
    expect(parseIngredientLine("1 tbsp olive oil")).toMatchObject({ amount: 1, unit: "el" });
    expect(parseIngredientLine("2 msk socker")).toMatchObject({ amount: 2, unit: "el" });
    expect(parseIngredientLine("400 gramos de arroz redondo")).toMatchObject({
      amount: 400,
      unit: "g",
      name: "arroz redondo",
    });
    expect(parseIngredientLine("700 gramów mąki pszennej")).toMatchObject({
      amount: 700,
      unit: "g",
      name: "mąki pszennej",
    });
    expect(parseIngredientLine("1 yemek kaşığı zeytinyağı")).toMatchObject({ amount: 1, unit: "el" });
    expect(parseIngredientLine("1 cuillère à soupe de beurre")).toMatchObject({ amount: 1, unit: "el" });
    expect(parseIngredientLine("大さじ2 醤油")).toMatchObject({ amount: 2, unit: "el" });
  });

  it("keeps the original of a converted measure in the note", () => {
    const parsed = parseIngredientLine("1-1/4 pounds sausage");
    expect(parsed?.note).toContain("1-1/4 pounds");
  });

  it("reads a range with its lower bound", () => {
    expect(parseIngredientLine("2 to 3 tablespoons sugar")).toMatchObject({
      amount: 2,
      unit: "el",
      name: "sugar",
    });
    expect(parseIngredientLine("2–3 Eier")).toMatchObject({ amount: 2, unit: "stueck", name: "Eier" });
  });

  it("reads the amount at the end of the line", () => {
    expect(parseIngredientLine("Spaghetti 320 g")).toMatchObject({ amount: 320, unit: "g", name: "Spaghetti" });
    expect(parseIngredientLine("Spaghetti: 320 g")).toMatchObject({ amount: 320, unit: "g", name: "Spaghetti" });
    expect(parseIngredientLine("・じゃがいも 2～3コ")).toMatchObject({
      amount: 2,
      unit: "stueck",
      name: "じゃがいも",
    });
  });

  it("reads a pack size and a conversion note", () => {
    // One can: the weight inside is the usable amount, the can is a note.
    const can = parseIngredientLine("1 (28-oz) can tomatoes");
    expect(can).toMatchObject({ amount: 795, unit: "g", name: "tomatoes" });
    expect(can?.note).toContain("28 oz");

    // Two cans: the count stays, the pack weight is a note.
    const cans = parseIngredientLine("2 (28-oz) can tomatoes");
    expect(cans).toMatchObject({ amount: 2, unit: "dose", name: "tomatoes" });
    expect(cans?.note).toContain("795 g");

    const dates = parseIngredientLine("175g/6oz dates");
    expect(dates).toMatchObject({ amount: 175, unit: "g", name: "dates" });
    expect(dates?.note).toMatch(/6\s*oz/);
  });

  it("multiplies a repeated measure", () => {
    const repeated = parseIngredientLine("2 x 400 g tins tomatoes");
    expect(repeated).toMatchObject({ amount: 800, unit: "g", name: "tomatoes" });
    expect(repeated?.note).toContain("tins");
  });

  it("decodes entities and tags before the split", () => {
    expect(parseIngredientLine("200&nbsp;g&nbsp;Mehl")).toMatchObject({ amount: 200, unit: "g", name: "Mehl" });
    expect(parseIngredientLine("<span>2</span> EL Öl")).toMatchObject({ amount: 2, unit: "el", name: "Öl" });
    expect(parseIngredientLine("1 Prise Salz")).toMatchObject({ amount: 1, unit: "prise", name: "Salz" });
  });

  it("never makes a mass measure a Stück", () => {
    for (const line of ["175 g Mehl", "1 lb Hack", "6 oz Butter", "2 dl Milch", "3 cups Wasser"]) {
      const parsed = parseIngredientLine(line);
      expect(parsed?.unit).not.toBe("stueck");
    }
  });

  it("keeps a vague measure vague instead of calling it a piece", () => {
    // "2 Handvoll" has no exact size: the amount survives, the unit stays open.
    expect(parseIngredientLine("2 Handvoll Spinat")).toMatchObject({
      amount: 2,
      unit: null,
      name: "Spinat",
      note: "2 Handvoll",
    });
  });

  it("keeps a line without an amount as a name", () => {
    expect(parseIngredientLine("Salz")).toMatchObject({ amount: null, unit: null, name: "Salz" });
    expect(parseIngredientLine("Salz und Pfeffer nach Geschmack")).toMatchObject({
      amount: null,
      unit: null,
      name: "Salz und Pfeffer nach Geschmack",
    });
  });
});

/** Sources outside DE/EN write units the first table missed (evaluation run 2). */
describe("ingredient line — units of more languages", () => {
  it("reads Greek, Spanish, Portuguese and Vietnamese measures", () => {
    expect(parseIngredientLine("250 γρ. νερό")).toMatchObject({ amount: 250, unit: "g", name: "νερό" });
    expect(parseIngredientLine("2 κ.σ. ζάχαρη")).toMatchObject({ amount: 2, unit: "el", name: "ζάχαρη" });
    expect(parseIngredientLine("2 xícaras de farinha")).toMatchObject({ amount: 480, unit: "ml", name: "farinha" });
    expect(parseIngredientLine("1 colher de chá de canela")).toMatchObject({ amount: 1, unit: "tl", name: "canela" });
    expect(parseIngredientLine("Una pizca generosa de sal fina")).toMatchObject({ amount: 1, unit: "prise", name: "sal fina" });
    expect(parseIngredientLine("2 unidades de yemas de huevo")).toMatchObject({ amount: 2, unit: "stueck", name: "yemas de huevo" });
    expect(parseIngredientLine("1 thìa canh nước mắm")).toMatchObject({ amount: 1, unit: "el", name: "nước mắm" });
    expect(parseIngredientLine("1 lata de leite condensado")).toMatchObject({ amount: 1, unit: "dose", name: "leite condensado" });
  });

  it("keeps a pack weight as the amount, not as a word in the name", () => {
    expect(parseIngredientLine("(12 ounces) shredded cheese")).toMatchObject({ amount: 340, unit: "g", name: "shredded cheese" });
    expect(parseIngredientLine("(1/4 cup) tahini")).toMatchObject({ amount: 60, unit: "ml", name: "tahini" });
    expect(parseIngredientLine("1 (8-oz) block sharp Cheddar")).toMatchObject({ amount: 225, unit: "g", name: "sharp Cheddar" });
    expect(parseIngredientLine("2 (28-ounce) can tomatoes")).toMatchObject({ amount: 2, unit: "dose", name: "tomatoes" });
    expect(parseIngredientLine("3 cups (12 ounces) cheese")).toMatchObject({ amount: 720, unit: "ml", name: "cheese" });
  });

  it("reads the colon form and the second quantity of a compound line", () => {
    expect(parseIngredientLine("Gin: 30 ml by Area8")).toMatchObject({ amount: 30, unit: "ml", name: "Gin" });
    const sugar = parseIngredientLine("150 g de sucre + 4 cuillères à soupe");
    expect(sugar).toMatchObject({ amount: 150, unit: "g", name: "sucre" });
    expect(sugar?.note).toContain("4 cuillères");
    const eggs = parseIngredientLine("3 jaunes d'oeufs + 3 blancs");
    expect(eggs).toMatchObject({ amount: 3, name: "jaunes d'oeufs" });
    expect(eggs?.note).toContain("3 blancs");
  });

  it("never invents a count for 'a few' or 'a squeeze'", () => {
    expect(parseIngredientLine("a few sprigs of fresh coriander")).toMatchObject({ amount: null, name: "fresh coriander" });
    expect(parseIngredientLine("a good squeeze lemon or lime juice")).toMatchObject({ amount: null, name: "lemon or lime juice" });
    expect(parseIngredientLine("etwas Öl zum Anbraten")).toMatchObject({ amount: null, name: "Öl zum Anbraten" });
    // The alternative measure in brackets is a real amount.
    expect(parseIngredientLine("a decent handful (or ⅓ cup) bean shoots")).toMatchObject({ amount: 80, unit: "ml", name: "bean shoots" });
  });
});

/** Preparation brackets, note marks and a bare measure: evaluation run 2. */
describe("ingredient line — bracket and measure cleanup", () => {
  it("drops a note or preparation bracket from the name", () => {
    expect(parseIngredientLine("3 cloves garlic (minced (divided))")).toMatchObject({ amount: 3, unit: "zehe", name: "garlic" });
    expect(parseIngredientLine("6 tbsp water ((cold tap water))")).toMatchObject({ amount: 6, unit: "el", name: "water" });
    expect(parseIngredientLine("1 tsp ajwain seeds ((Note 1))")).toMatchObject({ amount: 1, unit: "tl", name: "ajwain seeds" });
  });

  it("finds the food inside a bracket that follows the amount", () => {
    expect(parseIngredientLine("2 cups (seeded, and finely chopped tomatoes)")).toMatchObject({
      amount: 480,
      unit: "ml",
      name: "seeded, and finely chopped tomatoes",
    });
  });

  it("reads a pinch as one Prise, never as one Stück", () => {
    expect(parseIngredientLine("pinch of sea salt flakes")).toMatchObject({ amount: 1, unit: "prise", name: "sea salt flakes" });
    expect(parseIngredientLine("Una pizca generosa de sal fina")).toMatchObject({ amount: 1, unit: "prise", name: "sal fina" });
  });

  it("names a per-pack weight as 'je', not as the total", () => {
    const cans = parseIngredientLine("2 (14-ounce) jars spaghetti sauce");
    expect(cans).toMatchObject({ amount: 2, unit: "packung", name: "spaghetti sauce" });
    expect(cans?.note).toContain("je 395 g");
  });

  it("keeps a Vietnamese spoon and bowl", () => {
    expect(parseIngredientLine("1 thìa Tỏi băm")).toMatchObject({ amount: 1, unit: "el", name: "Tỏi băm" });
    expect(parseIngredientLine("1 bát Nước dùng gà")).toMatchObject({ amount: 250, unit: "ml", name: "Nước dùng gà" });
  });
});

/**
 * A kitchen measure is not always a weight. An egg is one piece, a can is one
 * can, a pinch is one pinch. The parser must keep those, and must not invent a
 * number for a measure the source leaves open.
 */
describe("ingredient line — non-metric measures stay", () => {
  it("keeps a pure count", () => {
    expect(parseIngredientLine("2 Eier")).toMatchObject({ amount: 2, unit: "stueck", name: "Eier" });
    expect(parseIngredientLine("3 Zwiebeln")).toMatchObject({ amount: 3, unit: "stueck" });
    expect(parseIngredientLine("2 Lorbeerblätter")).toMatchObject({ amount: 2, unit: "stueck" });
    expect(parseIngredientLine("4 chicken thighs")).toMatchObject({ amount: 4, unit: "stueck" });
    expect(parseIngredientLine("2 Zehen Knoblauch")).toMatchObject({ amount: 2, unit: "zehe", name: "Knoblauch" });
    expect(parseIngredientLine("3 Scheiben Speck")).toMatchObject({ amount: 3, unit: "scheibe", name: "Speck" });
    expect(parseIngredientLine("1 Bund Petersilie")).toMatchObject({ amount: 1, unit: "bund", name: "Petersilie" });
  });

  it("keeps a container and its stated content", () => {
    expect(parseIngredientLine("1 Dose Tomaten (400 g)")).toMatchObject({ amount: 1, unit: "dose", name: "Tomaten", note: "= 400 g" });
    expect(parseIngredientLine("1 Glas Pesto")).toMatchObject({ amount: 1, unit: "packung", name: "Pesto" });
    expect(parseIngredientLine("1 Flasche Weißwein")).toMatchObject({ amount: 1, unit: "packung", name: "Weißwein" });
    expect(parseIngredientLine("1 Würfel Hefe (42 g)")).toMatchObject({ amount: 1, unit: "packung", name: "Hefe", note: "= 42 g" });
  });

  it("keeps a pinch, a knife tip and a head", () => {
    expect(parseIngredientLine("1 Prise Salz")).toMatchObject({ amount: 1, unit: "prise" });
    expect(parseIngredientLine("1 Msp. Zimt")).toMatchObject({ amount: 1, unit: "prise", name: "Zimt" });
    expect(parseIngredientLine("1 Kopf Salat")).toMatchObject({ amount: 1, unit: "stueck", name: "Salat" });
    expect(parseIngredientLine("2 Stangen Sellerie")).toMatchObject({ amount: 2, unit: "stueck", name: "Sellerie" });
  });

  it("leaves a vague measure as a note, never as a piece", () => {
    for (const line of ["1 Handvoll Basilikum", "1 handful basil", "1 Schuss Sahne", "2 Spritzer Tabasco", "1 knob ginger", "2 dashes bitters"]) {
      const parsed = parseIngredientLine(line);
      expect(parsed).toMatchObject({ unit: null });
      expect(parsed?.name ?? "").not.toMatch(/Handvoll|handful|Schuss|Spritzer|knob|dash/i);
      expect(parsed?.note).toMatch(/Handvoll|handful|Schuss|Spritzer|knob|dash/i);
    }
  });

  it("moves a stated weight of a counted item to the note", () => {
    expect(parseIngredientLine("1 gigot d agneau de 1,8 kg")).toMatchObject({
      amount: 1,
      unit: "stueck",
      name: "gigot d agneau",
      note: "1,8 kg",
    });
  });

  it("finds a unit inside a German compound noun", () => {
    expect(parseIngredientLine("1 Knoblauchzehe")).toMatchObject({ amount: 1, unit: "zehe", name: "Knoblauch" });
    expect(parseIngredientLine("2 Tomatenscheiben")).toMatchObject({ amount: 2, unit: "scheibe", name: "Tomaten" });
  });

  it("keeps each language's own glass size", () => {
    expect(parseIngredientLine("1 cup flour")).toMatchObject({ amount: 240, unit: "ml" });
    expect(parseIngredientLine("1 カップ 水")).toMatchObject({ amount: 200, unit: "ml" });
    expect(parseIngredientLine("1 su bardağı su")).toMatchObject({ amount: 200, unit: "ml" });
    expect(parseIngredientLine("1 szklanka mąki")).toMatchObject({ amount: 250, unit: "ml" });
  });
});

/**
 * Preparation words and pack weights must never become units. "cut into
 * pieces" is a remark, not a piece count, and a weight in brackets belongs to
 * the note of a counted item.
 */
describe("ingredient line — a preparation word is not a unit", () => {
  it("keeps the whole name when the tail is a remark", () => {
    expect(parseIngredientLine("4 chicken thighs, cut into pieces")).toMatchObject({
      amount: 4,
      unit: "stueck",
      name: "chicken thighs, cut into pieces",
    });
    expect(parseIngredientLine("2 tomatoes, cut into pieces")).toMatchObject({
      amount: 2,
      unit: "stueck",
      name: "tomatoes, cut into pieces",
    });
    expect(parseIngredientLine("2 Zwiebeln, in Scheiben")).toMatchObject({
      amount: 2,
      unit: "stueck",
      name: "Zwiebeln, in Scheiben",
    });
  });

  it("turns a bracketed weight of a counted item into a note", () => {
    expect(parseIngredientLine("1 whole chicken (about 1.5 kg)")).toMatchObject({
      amount: 1,
      unit: "stueck",
      name: "whole chicken",
      note: "1.5 kg",
    });
    expect(parseIngredientLine("1 bar chocolate (100 g)")).toMatchObject({
      amount: 1,
      unit: "stueck",
      name: "chocolate",
      note: "= 100 g",
    });
  });

  it("keeps every common kitchen noun", () => {
    expect(parseIngredientLine("3 stalks celery, chopped")).toMatchObject({ amount: 3, unit: "stueck", name: "celery, chopped" });
    expect(parseIngredientLine("1 sheet puff pastry")).toMatchObject({ amount: 1, unit: "stueck", name: "puff pastry" });
    expect(parseIngredientLine("1 punnet strawberries")).toMatchObject({ amount: 1, unit: "packung", name: "strawberries" });
    expect(parseIngredientLine("1 good pinch of salt")).toMatchObject({ amount: 1, unit: "prise", name: "salt" });
    expect(parseIngredientLine("1 çorba kaşığı un")).toMatchObject({ amount: 1, unit: "el", name: "un" });
  });

  it("reads a short cup and a pound sign", () => {
    expect(parseIngredientLine("2 c. flour")).toMatchObject({ amount: 480, unit: "ml", name: "flour" });
    expect(parseIngredientLine("1 # ground beef")).toMatchObject({ amount: 455, unit: "g", name: "ground beef" });
  });

  it("drops a partitive that follows a unit dot", () => {
    expect(parseIngredientLine("250 g. de agua")).toMatchObject({ amount: 250, unit: "g", name: "agua" });
  });
});

/**
 * The source language decides what a "cup" holds, a preparation remark is not
 * a unit, and a Turkish "un" is flour, not an article.
 */
describe("ingredient line — source language and false positives", () => {
  it("keeps a preparation remark in the name", () => {
    expect(parseIngredientLine("1 orange, cut into 8 slices")).toMatchObject({
      amount: 1,
      unit: "stueck",
      name: "orange, cut into 8 slices",
    });
    expect(parseIngredientLine("1 cucumber, cut into thin slices")).toMatchObject({
      amount: 1,
      unit: "stueck",
      name: "cucumber, cut into thin slices",
    });
    expect(parseIngredientLine("2 tomatoes, sliced into 4 rounds")).toMatchObject({
      amount: 2,
      unit: "stueck",
      name: "tomatoes, sliced into 4 rounds",
    });
  });

  it("reads a cup as 250 ml on a UK or Australian page", () => {
    expect(parseIngredientLine("1 cup milk", { cupMl: 250 })).toMatchObject({ amount: 250, unit: "ml", name: "milk" });
    expect(parseIngredientLine("1 cup milk", { cupMl: 240 })).toMatchObject({ amount: 240, unit: "ml", name: "milk" });
    // "c." is the same measure as "cup".
    expect(parseIngredientLine("2 c. flour", { cupMl: 250 })).toMatchObject({ amount: 500, unit: "ml", name: "flour" });
    expect(cupMlFor("en-GB")).toBe(250);
    expect(cupMlFor("en-AU")).toBe(250);
    expect(cupMlFor("en-US")).toBe(240);
    expect(cupMlFor("de-DE")).toBeUndefined();
  });

  it("reads the Hungarian, Czech, French and Cyrillic measures of run 3", () => {
    expect(parseIngredientLine("4 ek Gyümölcscukor")).toMatchObject({ amount: 4, unit: "el", name: "Gyümölcscukor" });
    expect(parseIngredientLine("2 tk só")).toMatchObject({ amount: 2, unit: "tl", name: "só" });
    expect(parseIngredientLine("3 db Tojássárgája")).toMatchObject({ amount: 3, unit: "stueck", name: "Tojássárgája" });
    expect(parseIngredientLine("10 dkg Mazsola")).toMatchObject({ amount: 100, unit: "g", name: "Mazsola" });
    expect(parseIngredientLine("1,5 ČL perníkové koření")).toMatchObject({ amount: 1.5, unit: "tl", name: "perníkové koření" });
    expect(parseIngredientLine("1 PL mouka")).toMatchObject({ amount: 1, unit: "el", name: "mouka" });
    expect(parseIngredientLine("4 ks jarní cibulka")).toMatchObject({ amount: 4, unit: "stueck", name: "jarní cibulka" });
    expect(parseIngredientLine("1 svazek kopr")).toMatchObject({ amount: 1, unit: "bund", name: "kopr" });
    expect(parseIngredientLine("1 c à s gros sel")).toMatchObject({ amount: 1, unit: "el", name: "gros sel" });
    expect(parseIngredientLine("1 c. à soupe Miel")).toMatchObject({ amount: 1, unit: "el", name: "Miel" });
    expect(parseIngredientLine("1 unité chou")).toMatchObject({ amount: 1, unit: "stueck", name: "chou" });
    // A Russian source writes the name first: "Сухие дрожжи, 9 г".
    expect(parseIngredientLine("Сухие дрожжи, 9 г")).toMatchObject({ amount: 9, unit: "g", name: "Сухие дрожжи" });
    expect(parseIngredientLine("Сахар, 1 чайная ложка")).toMatchObject({ amount: 1, unit: "tl", name: "Сахар" });
    expect(parseIngredientLine("Вода, 120 мл")).toMatchObject({ amount: 120, unit: "ml", name: "Вода" });
    expect(parseIngredientLine("しめじ 1パック(100g)")).toMatchObject({ amount: 1, unit: "packung" });
    expect(parseIngredientLine("양파 1개")).toMatchObject({ amount: 1, unit: "stueck", name: "양파" });
  });

  it("moves a restated measure out of the name", () => {
    expect(parseIngredientLine("4 łyżki cukru pudru - 60 g")).toMatchObject({
      amount: 4,
      unit: "el",
      name: "cukru pudru",
      note: "= 60 g",
    });
    expect(parseIngredientLine("200 g miękkiego masła - 1 klasyczna kostka")).toMatchObject({
      amount: 200,
      unit: "g",
      name: "miękkiego masła",
    });
    // A dash that names no measure stays in the name.
    expect(parseIngredientLine("500 g truskawek - świeże lub mrożone")).toMatchObject({
      name: "truskawek - świeże lub mrożone",
    });
  });

  it("keeps the Turkish word for flour", () => {
    expect(parseIngredientLine("1 un elenmiş")).toMatchObject({ amount: 1, name: "un elenmiş" });
    expect(parseIngredientLine("2 su bardağı un")).toMatchObject({ amount: 400, unit: "ml", name: "un" });
  });
});
