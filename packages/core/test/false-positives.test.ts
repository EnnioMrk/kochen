// Probes for benign input. A rule must not rewrite a reading that is already
// right. A warming or drying temperature and a warming time are intended: the
// app reports the oven setting in use. A core temperature, a preheat time that
// answers a bake time, and a lost caps ingredient are false positives.
import { describe, expect, it } from "vitest";
import { normalizeDraft } from "../src/normalize";
import { detectBaking, durationFromStepText } from "../src/import-quality";
import { compileFilter, ingredientKey } from "../src/filter";

const bake = (steps: string[]) =>
  normalizeDraft({ title: "Probe", ingredients: ["1 kg Zutat"], steps }).recipe;

describe("baking detector: temperature false positives", () => {
  it("does not read a core temperature as the oven setting", () => {
    const r = bake(["Lasse das Fleisch im Ofen garen, bis es 65 °C Kerntemperatur erreicht."]);
    expect(r.bakingTemperature).toBeNull();
  });

  it("reports the warming step's oven setting", () => {
    const r = bake(["Heize den Ofen auf 60 °C vor und wärme die Teller darin."]);
    expect(r.bakingTemperature).toBe("60 °C");
  });

  it("reports the drying step's oven setting", () => {
    const r = bake(["Den Ofen auf 100 °C vorheizen. Das Brot darin trocknen."]);
    expect(r.bakingTemperature).toBe("100 °C");
  });

  it("does not read a stated core temperature in front of the number", () => {
    const r = bake(["Im Ofen garen, bis eine Kerntemperatur von 65 °C erreicht ist."]);
    expect(r.bakingTemperature).toBeNull();
  });
});

describe("baking detector: time false positives", () => {
  it("keeps the bake time, not the cooling time after it", () => {
    const r = bake([
      "Den Kuchen bei 180 °C 30 Minuten backen.",
      "Nach dem Backen 10 Minuten in der Form abkühlen lassen.",
    ]);
    expect(r.bakingTime).toBe("30 Min.");
  });

  it("keeps the bake time, not the preheat time", () => {
    const r = bake(["Den Ofen 10 Minuten vorheizen, dann 20 Minuten backen."]);
    expect(r.bakingTime).toBe("20 Min.");
  });

  it("reports the warming time as the oven time", () => {
    const r = bake(["Heize den Ofen auf 60 °C vor und wärme die Teller 10 Minuten darin."]);
    expect(r.bakingTime).toBe("10 Min.");
  });

  it("still reports a preheat-only step", () => {
    const r = bake(["Den Ofen 10 Minuten vorheizen."]);
    expect(r.bakingTime).toBe("10 Min.");
  });
});

describe("baking detector: correct readings stay correct", () => {
  it("reads 180 °C and 35 min", () => {
    const r = bake(["Im vorgeheizten Backofen bei 180 °C Ober-/Unterhitze 35 Min. backen."]);
    expect(r.bakingTemperature).toBe("180 °C Ober-/Unterhitze");
    expect(r.bakingTime).toBe("35 Min.");
  });

  it("keeps a sear duration out of the bake time", () => {
    const r = bake(["Das Fleisch 5 Minuten in der Pfanne anbraten."]);
    expect(r.bakingTime).toBeNull();
  });
});

describe("ingredient headings", () => {
  it("keeps a capitalised bought sauce as an ingredient", () => {
    const r = normalizeDraft({
      title: "Pasta",
      ingredients: ["500 g Spaghetti", "SAUCE", "50 g Parmesan"],
      steps: ["Kochen."],
    }).recipe;
    expect(r.ingredients.map((i) => i.name)).toContain("SAUCE");
  });

  it("still drops a caps heading in a list written in capitals", () => {
    const r = normalizeDraft({
      title: "T",
      ingredients: ["MEHL", "FILLING", "2 EGGS"],
      steps: ["Kochen."],
    }).recipe;
    expect(r.ingredients.map((i) => i.name)).toEqual(["MEHL", "EGGS"]);
  });

  it("keeps an amount-bearing sauce row", () => {
    const r = normalizeDraft({
      title: "Pasta",
      ingredients: ["1 Glas Sauce", "500 g Spaghetti"],
      steps: ["Kochen."],
    }).recipe;
    expect(r.ingredients.map((i) => i.name)).toContain("Sauce");
  });

  it("drops a real heading", () => {
    const r = normalizeDraft({
      title: "Salat",
      ingredients: ["Für die Sauce:", "100 ml Öl", "1 Gurke"],
      steps: ["Mischen."],
    }).recipe;
    expect(r.ingredients.map((i) => i.name)).not.toContain("Für die Sauce");
  });
});

describe("duration", () => {
  it("does not read a clock time as a duration", () => {
    expect(durationFromStepText("Um 9:30 Uhr den Teig in die Form geben.")).toBeNull();
    expect(durationFromStepText("Um 14:30 Uhr den Teig in die Form geben.")).toBeNull();
  });

  it("keeps a cooling time that is the step's own", () => {
    expect(durationFromStepText("Die Creme 2 Stunden vor dem Servieren kühlen.")).toBe(7200);
  });
});

describe("step split", () => {
  it("does not split one action that states its own duration", () => {
    const r = normalizeDraft({
      title: "Kartoffeln",
      ingredients: ["1 kg Kartoffeln"],
      steps: ["Die Kartoffeln 20 Minuten bei 180 °C backen."],
    }).recipe;
    expect(r.steps).toHaveLength(1);
  });
});

describe("avoidance filter", () => {
  const ctx = {
    viewerId: "u1",
    friendIds: [],
    persons: { me: "u1" },
    knownTags: [],
    similarToId: null,
  };
  const base = {
    tagsAll: [], tagsAny: [], tagsNone: [], ratings: [], cookedBy: [], authors: [],
    ingredients: [], ingredientsExclude: [], text: [], neverCookedBy: [],
    cookedBeforeDays: null, maxMinutes: null, similarTo: null, owner: "all" as const,
    sort: "rating" as const, logic: null,
  };
  const likeParam = (food: string) => {
    const { params } = compileFilter({ ...base, ingredientsExclude: [food] }, ctx);
    return params.find((p) => typeof p === "string" && p.startsWith("%")) as string;
  };

  it("does not key nutmeg as a nut", () => {
    // LIKE pattern for "ohne Nüsse" against the ingredient key of nutmeg.
    expect(ingredientKey("Muskatnuss").includes("nuss")).toBe(false);
    expect(likeParam("Nüsse")).toBe("%nuss%");
  });

  it("does not exclude coconut milk for 'ohne Milch'", () => {
    expect(compileFilter({ ...base, ingredientsExclude: ["Milch"] }, ctx).whereSql).toContain("<> all");
  });
});
