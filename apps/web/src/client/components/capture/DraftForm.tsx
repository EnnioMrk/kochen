import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { RecipeInput, UnitKey } from "@rezeptor/contracts";
import { TAG_GENERA, tagGenus, tagGenusLabel } from "@rezeptor/core";
import { AlertTriangle, ArrowDown, ArrowUp, ChevronDown, Plus, Trash2, X } from "lucide-react";
import { Badge, Button, Card, Field, IconButton, Input, Select, Textarea } from "../ui";

const UNITS: Array<{ value: UnitKey; label: string }> = [
  { value: "g", label: "g" },
  { value: "kg", label: "kg" },
  { value: "ml", label: "ml" },
  { value: "l", label: "l" },
  { value: "tl", label: "TL" },
  { value: "el", label: "EL" },
  { value: "stueck", label: "Stück" },
  { value: "prise", label: "Prise" },
  { value: "bund", label: "Bund" },
  { value: "dose", label: "Dose" },
  { value: "packung", label: "Packung" },
  { value: "zehe", label: "Zehe" },
  { value: "scheibe", label: "Scheibe" },
  { value: "tasse", label: "Tasse" },
  { value: "min", label: "Min." },
];

type IngredientForm = { amount: string; unit: UnitKey | ""; name: string; note: string };
/** A row carries its own id so reordering and deleting never target a stale index. */
type IngredientRow = IngredientForm & { id: string };
type StepForm = { text: string; minutes: string };
/** A tag waits in a theme. A tag the member typed is not offered again after a delete. */
type TagItem = { name: string; theme: string; source: "model" | "member" };
/** A tag the model found but did not dare to apply: a plus button, not a tag. */
type TagIdea = { name: string; theme: string; confidence: number };
type ThemeGroup = { theme: string; label: string; tags: TagItem[]; ideas: TagIdea[] };
type FormState = {
  title: string;
  description: string;
  servings: string;
  servingsMax: string;
  bakingTemperature: string;
  bakingTime: string;
  ingredients: IngredientRow[];
  steps: StepForm[];
  tags: TagItem[];
  tagIdeas: TagIdea[];
};

const OTHER_THEME = "weitere";

/** The theme of a tag. Only a theme of the list counts; anything else has none. */
function themeValue(value: string): string {
  return tagGenus(value) ?? "";
}

function themeLabel(theme: string): string {
  if (!theme) return "Weitere";
  return tagGenusLabel(theme);
}

/** Tags and ideas under their theme, in the order the themes are defined. */
function groupTags(tags: TagItem[], ideas: TagIdea[]): ThemeGroup[] {
  const order = new Map<string, number>(TAG_GENERA.map((genus, index) => [genus.id, index]));
  const rank = (theme: string) => (theme ? (order.get(theme) ?? 50) : 99);
  const groups = new Map<string, ThemeGroup>();
  const group = (theme: string) => {
    const found = groups.get(theme) ?? { theme, label: themeLabel(theme), tags: [], ideas: [] };
    groups.set(theme, found);
    return found;
  };
  for (const tag of tags) group(tag.theme).tags.push(tag);
  for (const idea of ideas) group(idea.theme).ideas.push(idea);
  return [...groups.values()].sort(
    (a, b) => rank(a.theme) - rank(b.theme) || a.label.localeCompare(b.label, "de"),
  );
}

function newIngredientRow(): IngredientRow {
  return { id: rowId(), amount: "", unit: "", name: "", note: "" };
}

/** crypto.randomUUID needs a secure context; plain http on a LAN does not have one. */
function rowId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `row-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function ingredientNameId(id: string): string {
  return `draft-ingredient-${id}-name`;
}

function parseAmount(value: string): number | null {
  const clean = value.trim().replace(/\s/g, "").replace(",", ".");
  if (!clean) return null;
  const fraction = clean.match(/^(\d+)\/(\d+)$/);
  if (fraction) {
    const top = Number(fraction[1]);
    const bottom = Number(fraction[2]);
    if (!Number.isFinite(top) || !Number.isFinite(bottom) || bottom === 0 || top <= 0) return null;
    return top / bottom;
  }
  const amount = Number(clean);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function toForm(draft: RecipeInput): FormState {
  return {
    title: draft.title,
    description: draft.description ?? "",
    servings: String(draft.servings),
    servingsMax: draft.servingsMax ? String(draft.servingsMax) : "",
    bakingTemperature: draft.bakingTemperature ?? "",
    bakingTime: draft.bakingTime ?? "",
    ingredients: draft.ingredients.map((ingredient) => ({
      id: rowId(),
      amount: ingredient.amount === null ? "" : String(ingredient.amount).replace(".", ","),
      unit: ingredient.unit ?? "",
      name: ingredient.name,
      note: ingredient.note ?? "",
    })),
    steps: draft.steps.map((step) => ({
      text: step.text,
      minutes: step.durationS ? String(Math.round((step.durationS / 60) * 10) / 10).replace(".", ",") : "",
    })),
    tags: draft.tagNames.map((name) => ({
      name,
      theme: themeValue(draft.tagGenera?.[name.toLowerCase()] ?? ""),
      source: "model" as const,
    })),
    tagIdeas: (draft.tagSuggestions ?? []).map((idea) => ({
      name: idea.name,
      theme: themeValue(idea.theme ?? ""),
      confidence: idea.confidence,
    })),
  };
}

const WARNING_TEXT: Record<string, string> = {
  titel_fehlt: "Der Titel fehlt. Bitte ergänze ihn.",
  portionen_fehlen: "Die Portionszahl fehlt. Bitte ergänze sie.",
  zu_viele_zutaten: "Es wurden sehr viele Zutaten erkannt. Prüfe die Liste.",
  zu_viele_schritte: "Es wurden sehr viele Schritte erkannt. Prüfe die Liste.",
  kein_rezept_gefunden:
    "Im Bild wurde kein klares Rezept erkannt. Prüfe den Entwurf oder reiche einen Screenshot nach.",
  schema_reparatur: "Die Antwort der KI war nicht ganz sauber. Prüfe die Angaben besonders sorgfältig.",
};

export function warningText(warning: string): string {
  return WARNING_TEXT[warning] ?? warning;
}

function buildInput(form: FormState, draft: RecipeInput): RecipeInput | string {
  const title = form.title.trim();
  if (!title) return "Bitte gib einen Titel ein.";
  if (title.length > 200) return "Der Titel ist zu lang (höchstens 200 Zeichen).";

  const servings = Number.parseInt(form.servings, 10);
  if (!Number.isFinite(servings) || servings < 1 || servings > 100) {
    return "Portionen müssen zwischen 1 und 100 liegen.";
  }
  let servingsMax: number | null = null;
  if (form.servingsMax.trim()) {
    const max = Number.parseInt(form.servingsMax, 10);
    if (!Number.isFinite(max) || max < 1 || max > 100) {
      return "Die obere Portionszahl muss zwischen 1 und 100 liegen.";
    }
    if (max <= servings) {
      return "Die obere Portionszahl muss über der unteren liegen.";
    }
    servingsMax = max;
  }

  const bakingTemperature = form.bakingTemperature.trim();
  const bakingTime = form.bakingTime.trim();
  if (bakingTemperature.length > 80) return "Die Backtemperatur ist zu lang (höchstens 80 Zeichen).";
  if (bakingTime.length > 80) return "Die Backzeit ist zu lang (höchstens 80 Zeichen).";

  for (const ingredient of form.ingredients) {
    if (!ingredient.name.trim() && ingredient.amount.trim()) {
      return "Eine Zutat hat eine Menge, aber keine Bezeichnung.";
    }
    if (ingredient.name.trim().length > 200) {
      return "Ein Zutatenname ist zu lang (höchstens 200 Zeichen).";
    }
    if (ingredient.amount.trim() && parseAmount(ingredient.amount) === null) {
      return `Die Menge „${ingredient.amount.trim()}“ ist ungültig. Schreibe zum Beispiel 1,5.`;
    }
  }

  for (const step of form.steps) {
    if (step.text.trim().length > 4000) return "Ein Schritt ist zu lang (höchstens 4000 Zeichen).";
    if (step.minutes.trim() && (parseAmount(step.minutes) === null || (parseAmount(step.minutes) ?? 0) > 1440)) {
      return "Eine Dauer ist ungültig. Gib Minuten zwischen 1 und 1440 an.";
    }
  }

  const tagNames: string[] = [];
  for (const tag of form.tags) {
    const name = tag.name.trim();
    if (!name) continue;
    if (name.length > 60) return "Ein Tag ist zu lang (höchstens 60 Zeichen).";
    // A tag without a theme answers no question, and the server would drop it.
    if (!tag.theme) return `Der Tag „${name}“ hat kein Thema. Wähle ein Thema oder entferne ihn.`;
    if (!tagNames.includes(name)) tagNames.push(name);
  }
  if (tagNames.length > 30) return "Es sind höchstens 30 Tags erlaubt.";
  if (form.tags.length + form.tagIdeas.length > 80) {
    return "Es sind zu viele Tags.";
  }

  const ingredients = form.ingredients
    .filter((ingredient) => ingredient.name.trim().length > 0)
    .map((ingredient, position) => ({
      position,
      amount: parseAmount(ingredient.amount),
      unit: ingredient.unit === "" ? null : ingredient.unit,
      name: ingredient.name.trim(),
      note: ingredient.note.trim() || null,
    }));

  const steps = form.steps
    .filter((step) => step.text.trim().length > 0)
    .map((step, position) => {
      const minutes = parseAmount(step.minutes);
      return {
        position,
        text: step.text.trim(),
        durationS: minutes === null ? null : Math.round(minutes * 60),
      };
    });

  return {
    ...draft,
    title,
    description: form.description.trim() || null,
    servings,
    servingsMax,
    bakingTemperature: bakingTemperature || null,
    bakingTime: bakingTime || null,
    ingredients,
    steps,
    tagNames,
    // A tag the member left untouched keeps the fit the model gave it.
    tagWeights: Object.fromEntries(
      form.tags
        .filter((tag) => tagNames.includes(tag.name))
        .map((tag) => [tag.name.toLowerCase(), draft.tagWeights?.[tag.name.toLowerCase()] ?? 1] as const),
    ),
    tagGenera: Object.fromEntries(
      form.tags
        .filter((tag) => tagNames.includes(tag.name) && tag.theme)
        .map((tag) => [tag.name.toLowerCase(), tag.theme] as const),
    ),
  };
}

export function DraftForm({
  draft,
  warnings,
  submitting,
  error,
  servingsEstimated = false,
  onSubmit,
}: {
  draft: RecipeInput;
  warnings: string[];
  submitting: boolean;
  error: string | null;
  servingsEstimated?: boolean;
  onSubmit: (input: RecipeInput) => void;
}) {
  const [form, setForm] = useState<FormState>(() => toForm(draft));
  const [localError, setLocalError] = useState<string | null>(null);
  const [estimated, setEstimated] = useState(servingsEstimated);
  const [showServingsMax, setShowServingsMax] = useState(Boolean(draft.servingsMax));
  const [focusId, setFocusId] = useState<string | null>(null);

  // New rows are inserted at the top; focus their name field once, after the render.
  useEffect(() => {
    if (!focusId) return;
    document.getElementById(ingredientNameId(focusId))?.focus();
    setFocusId(null);
  }, [focusId]);

  const update = (patch: Partial<FormState>) => setForm((current) => ({ ...current, ...patch }));

  const updateIngredient = (id: string, patch: Partial<IngredientForm>) => {
    setForm((current) => ({
      ...current,
      ingredients: current.ingredients.map((ingredient) =>
        ingredient.id === id ? { ...ingredient, ...patch } : ingredient,
      ),
    }));
  };

  const addIngredient = () => {
    const row = newIngredientRow();
    setForm((current) => ({ ...current, ingredients: [row, ...current.ingredients] }));
    setFocusId(row.id);
  };

  const removeIngredient = (id: string) => {
    setForm((current) => ({
      ...current,
      ingredients: current.ingredients.filter((ingredient) => ingredient.id !== id),
    }));
  };

  // Tags live under their theme. A removed tag goes back to its theme as an
  // offer, so nothing is lost and the member can put it back with one tap.
  const themeGroups = useMemo(() => groupTags(form.tags, form.tagIdeas), [form.tags, form.tagIdeas]);
  const [tagDrafts, setTagDrafts] = useState<Record<string, string>>({});
  const [newTagTheme, setNewTagTheme] = useState("");
  const [newTagName, setNewTagName] = useState("");

  const addTag = (theme: string, raw: string, source: "model" | "member" = "member") => {
    const name = raw.trim().slice(0, 60);
    if (!name || !theme) return;
    setForm((current) => {
      if (current.tags.some((tag) => tag.name.toLowerCase() === name.toLowerCase())) return current;
      if (current.tags.length >= 30) return current;
      return {
        ...current,
        tags: [...current.tags, { name, theme, source }],
        tagIdeas: current.tagIdeas.filter((idea) => idea.name.toLowerCase() !== name.toLowerCase()),
      };
    });
    setTagDrafts((current) => ({ ...current, [theme]: "" }));
  };

  const removeTag = (tag: TagItem) => {
    setForm((current) => {
      const tags = current.tags.filter((item) => item.name !== tag.name);
      // A tag the model gave comes back as an offer. A tag the member typed
      // is gone on purpose, so it is not offered again.
      if (tag.source === "member") return { ...current, tags };
      return {
        ...current,
        tags,
        tagIdeas: current.tagIdeas.some((idea) => idea.name === tag.name)
          ? current.tagIdeas
          : [{ name: tag.name, theme: tag.theme, confidence: 1 }, ...current.tagIdeas],
      };
    });
  };

  const addIdea = (idea: TagIdea) => {
    setForm((current) => ({
      ...current,
      tagIdeas: current.tagIdeas.filter((item) => item.name !== idea.name),
      tags: current.tags.some((tag) => tag.name === idea.name)
        ? current.tags
        : [...current.tags, { name: idea.name, theme: idea.theme, source: "model" as const }],
    }));
  };

  const moveIngredient = (id: string, direction: -1 | 1) => {
    setForm((current) => {
      const from = current.ingredients.findIndex((ingredient) => ingredient.id === id);
      const to = from + direction;
      if (from < 0 || to < 0 || to >= current.ingredients.length) return current;
      const next = [...current.ingredients];
      const [moved] = next.splice(from, 1);
      if (!moved) return current;
      next.splice(to, 0, moved);
      return { ...current, ingredients: next };
    });
  };

  const updateStep = (index: number, patch: Partial<StepForm>) => {
    setForm((current) => ({
      ...current,
      steps: current.steps.map((step, itemIndex) => (itemIndex === index ? { ...step, ...patch } : step)),
    }));
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = buildInput(form, draft);
    if (typeof result === "string") {
      setLocalError(result);
      return;
    }
    setLocalError(null);
    onSubmit(result);
  };

  return (
    <form onSubmit={submit} className="space-y-5">
      {warnings.length > 0 && (
        <Card className="border-gold/40 bg-gold/5 p-4">
          <p className="flex items-center gap-2 text-sm font-medium text-ink">
            <AlertTriangle className="size-4 text-gold" />
            Bitte prüfe diese Hinweise
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-soft">
            {warnings.map((warning, index) => (
              <li key={index}>{warningText(warning)}</li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="space-y-4 p-4 sm:p-5">
        <Field label="Titel">
          <Input
            value={form.title}
            maxLength={200}
            onChange={(event) => update({ title: event.target.value })}
            placeholder="Name des Gerichts"
          />
        </Field>
        <Field label="Beschreibung" hint="Kurz erklären, worum es geht. Kann leer bleiben.">
          <Textarea
            value={form.description}
            maxLength={4000}
            rows={3}
            onChange={(event) => update({ description: event.target.value })}
          />
        </Field>
        <div className="max-w-64">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <span id="draft-servings-label" className="text-sm font-medium text-ink">
              Portionen
            </span>
            {estimated && <Badge tone="gold">geschätzt</Badge>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="draft-servings"
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              aria-labelledby="draft-servings-label"
              value={form.servings}
              onChange={(event) => {
                setEstimated(false);
                update({ servings: event.target.value });
              }}
              className="w-24"
            />
            {showServingsMax ? (
              <>
                <span className="text-ink-soft" aria-hidden>–</span>
                <Input
                  id="draft-servings-max"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={100}
                  aria-label="Portionen bis"
                  autoFocus
                  value={form.servingsMax}
                  onChange={(event) => {
                    setEstimated(false);
                    update({ servingsMax: event.target.value });
                  }}
                  className="w-24"
                />
                <button
                  type="button"
                  className="text-xs font-medium text-ink-soft underline-offset-2 hover:text-ink hover:underline"
                  onClick={() => {
                    update({ servingsMax: "" });
                    setShowServingsMax(false);
                  }}
                >
                  Eine Zahl
                </button>
              </>
            ) : (
              <button
                type="button"
                className="text-xs font-medium text-ink-soft underline-offset-2 hover:text-ink hover:underline"
                onClick={() => {
                  setEstimated(false);
                  setShowServingsMax(true);
                }}
              >
                Bereich
              </button>
            )}
          </div>
          {estimated && (
            <p className="mt-1 text-xs text-ink-soft">
              Die Quelle nennt keine Portionszahl. Der Wert ist geschätzt.
            </p>
          )}
        </div>
      </Card>

      <Card className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg">Zutaten</h2>
          <Button type="button" variant="secondary" size="sm" onClick={addIngredient}>
            <Plus className="size-4" />
            Zutat hinzufügen
          </Button>
        </div>
        {form.ingredients.length === 0 ? (
          <p className="text-sm text-ink-soft">Noch keine Zutaten erkannt. Du kannst sie hier ergänzen.</p>
        ) : (
          <div className="space-y-3">
            {form.ingredients.map((ingredient, index) => (
              <div key={ingredient.id} className="rounded-xl border border-line/70 bg-paper/50 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-ink">Zutat {index + 1}</span>
                  <div className="flex items-center gap-1">
                    <IconButton
                      type="button"
                      label={`Zutat ${index + 1} nach oben`}
                      disabled={index === 0}
                      onClick={() => moveIngredient(ingredient.id, -1)}
                    >
                      <ArrowUp className="size-4" />
                    </IconButton>
                    <IconButton
                      type="button"
                      label={`Zutat ${index + 1} nach unten`}
                      disabled={index === form.ingredients.length - 1}
                      onClick={() => moveIngredient(ingredient.id, 1)}
                    >
                      <ArrowDown className="size-4" />
                    </IconButton>
                    <IconButton
                      type="button"
                      label={`Zutat ${index + 1} entfernen`}
                      className="text-danger"
                      onClick={() => removeIngredient(ingredient.id)}
                    >
                      <Trash2 className="size-4" />
                    </IconButton>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-[5rem_7rem_minmax(0,1fr)_minmax(0,1fr)] md:items-center">
                  <Input
                    value={ingredient.amount}
                    inputMode="decimal"
                    maxLength={20}
                    aria-label={`Menge für Zutat ${index + 1}`}
                    placeholder="Menge"
                    onChange={(event) => updateIngredient(ingredient.id, { amount: event.target.value })}
                  />
                  <Select
                    value={ingredient.unit}
                    aria-label={`Einheit für Zutat ${index + 1}`}
                    onChange={(event) =>
                      updateIngredient(ingredient.id, { unit: event.target.value as UnitKey | "" })
                    }
                  >
                    <option value="">ohne Einheit</option>
                    {UNITS.map((unit) => (
                      <option key={unit.value} value={unit.value}>
                        {unit.label}
                      </option>
                    ))}
                  </Select>
                  <Input
                    id={ingredientNameId(ingredient.id)}
                    className="col-span-2 md:col-span-1"
                    value={ingredient.name}
                    maxLength={200}
                    aria-label={`Zutat ${index + 1}`}
                    placeholder="Zutat"
                    onChange={(event) => updateIngredient(ingredient.id, { name: event.target.value })}
                  />
                  <Input
                    className="col-span-2 text-sm md:col-span-1"
                    value={ingredient.note}
                    maxLength={300}
                    aria-label={`Hinweis für Zutat ${index + 1}`}
                    placeholder="Hinweis (optional)"
                    onChange={(event) => updateIngredient(ingredient.id, { note: event.target.value })}
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Field label="Backtemperatur">
            <Input
              value={form.bakingTemperature}
              maxLength={80}
              placeholder="z. B. 180 °C Ober-/Unterhitze"
              onChange={(event) => update({ bakingTemperature: event.target.value })}
            />
          </Field>
          <Field label="Backzeit">
            <Input
              value={form.bakingTime}
              maxLength={80}
              placeholder="z. B. 35 Min."
              onChange={(event) => update({ bakingTime: event.target.value })}
            />
          </Field>
        </div>
      </Card>

      <Card className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg">Schritte</h2>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => update({ steps: [...form.steps, { text: "", minutes: "" }] })}
          >
            <Plus className="size-4" />
            Schritt hinzufügen
          </Button>
        </div>
        {form.steps.length === 0 ? (
          <p className="text-sm text-ink-soft">Noch keine Schritte erkannt. Du kannst sie hier ergänzen.</p>
        ) : (
          <div className="space-y-3">
            {form.steps.map((step, index) => (
              <div key={index} className="rounded-xl border border-line/70 bg-paper/50 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-ink">Schritt {index + 1}</span>
                  <IconButton
                    type="button"
                    label={`Schritt ${index + 1} entfernen`}
                    className="text-danger"
                    onClick={() => update({ steps: form.steps.filter((_, itemIndex) => itemIndex !== index) })}
                  >
                    <Trash2 className="size-4" />
                  </IconButton>
                </div>
                <Textarea
                  value={step.text}
                  rows={3}
                  maxLength={4000}
                  aria-label={`Text für Schritt ${index + 1}`}
                  onChange={(event) => updateStep(index, { text: event.target.value })}
                />
                <div className="mt-2 max-w-44">
                  <Field label="Dauer in Minuten (optional)">
                    <Input
                      value={step.minutes}
                      inputMode="decimal"
                      aria-label={`Dauer für Schritt ${index + 1} in Minuten`}
                      placeholder="z. B. 30"
                      onChange={(event) => updateStep(index, { minutes: event.target.value })}
                    />
                  </Field>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className="text-sm font-medium text-ink">Tags</h2>
          <p className="text-xs text-ink-soft">
            Jeder Tag steht in einem Thema. Ein Tag beschreibt das Gericht, keine Zutat.
          </p>
        </div>

        {themeGroups.map((group) => (
          <div key={group.theme || "weitere"} className="rounded-xl border border-line/70 bg-paper/40 p-3">
            <p className="text-xs font-semibold uppercase tracking-[0.1em] text-ink-soft">{group.label}</p>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {group.tags.length === 0 && (
                <span className="text-xs text-ink-soft">Noch kein Tag in diesem Thema.</span>
              )}
              {group.tags.map((tag) => (
                <span
                  key={tag.name}
                  className="inline-flex items-center gap-1 rounded-full border border-line bg-surface py-1 pl-2.5 pr-1 text-xs text-ink"
                >
                  {tag.name}
                  <button
                    type="button"
                    aria-label={`Tag ${tag.name} entfernen`}
                    onClick={() => removeTag(tag)}
                    className="tap inline-flex size-5 items-center justify-center rounded-full text-ink-soft transition hover:bg-ink/10 hover:text-ink"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}

              {/* The field sits beside the chips and wraps to the next line when narrow.
                  No nested form: the page has one form already. */}
              <div className="ml-auto flex min-w-40 flex-1 items-center justify-end gap-1 sm:flex-none">
                <Input
                  value={tagDrafts[group.theme] ?? ""}
                  maxLength={60}
                  aria-label={`Tag zu ${group.label} hinzufügen`}
                  placeholder="Tag hinzufügen"
                  onChange={(event) => setTagDrafts((current) => ({ ...current, [group.theme]: event.target.value }))}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    addTag(group.theme, tagDrafts[group.theme] ?? "");
                  }}
                  className="h-7 min-w-28 rounded-full text-xs sm:w-40"
                />
                <button
                  type="button"
                  aria-label={`Tag zu ${group.label} hinzufügen`}
                  disabled={!(tagDrafts[group.theme] ?? "").trim()}
                  onClick={() => addTag(group.theme, tagDrafts[group.theme] ?? "")}
                  className="tap inline-flex size-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink-soft transition hover:border-ink/30 hover:text-ink disabled:opacity-40"
                >
                  <Plus className="size-3.5" />
                </button>
              </div>
            </div>

            {group.ideas.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] uppercase tracking-[0.08em] text-ink-soft">Vorschläge</span>
                {group.ideas.map((idea) => (
                  <button
                    key={idea.name}
                    type="button"
                    onClick={() => addIdea(idea)}
                    title={`Von der KI vorgeschlagen, Sicherheit ${Math.round(idea.confidence * 100)} %`}
                    className="tap inline-flex items-center gap-1 rounded-full border border-dashed border-line px-2 py-0.5 text-xs text-ink-soft transition hover:border-ink/30 hover:text-ink"
                  >
                    <Plus className="size-3" />
                    {idea.name}
                  </button>
                ))}
              </div>
            )}

          </div>
        ))}

        <div className="flex flex-wrap items-center gap-1.5 border-t border-line/70 pt-3">
          <span className="text-xs text-ink-soft">Neuer Tag</span>
          {/* A plain select: it sizes to its longest theme and centres the text itself. */}
          <div className="relative inline-flex shrink-0 items-center">
            <select
              value={newTagTheme}
              aria-label="Thema für den neuen Tag"
              onChange={(event) => setNewTagTheme(event.target.value)}
              className="h-8 w-auto appearance-none rounded-full border border-line bg-surface pl-3 pr-8 text-xs text-ink outline-none transition focus:border-brand focus:ring-2 focus:ring-brand/15"
            >
              <option value="" disabled>
                Thema wählen
              </option>
              {TAG_GENERA.map((genus) => (
                <option key={genus.id} value={genus.id}>
                  {genus.label}
                </option>
              ))}
            </select>
            <ChevronDown aria-hidden className="pointer-events-none absolute right-2.5 size-3.5 text-ink-soft" />
          </div>
          <Input
            value={newTagName}
            maxLength={60}
            aria-label="Name des neuen Tags"
            placeholder="Tag"
            onChange={(event) => setNewTagName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              addTag(newTagTheme, newTagName);
              setNewTagName("");
            }}
            className="h-8 min-w-32 flex-1 px-2.5 py-0 text-xs"
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="text-xs"
            disabled={!newTagName.trim() || !newTagTheme}
            onClick={() => {
              addTag(newTagTheme, newTagName);
              setNewTagName("");
            }}
          >
            Hinzufügen
          </Button>
        </div>
      </Card>

      {(localError || error) && (
        <p role="alert" className="rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger">
          {localError ?? error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="lg" loading={submitting}>
          Rezept speichern
        </Button>
        <span className="text-xs text-ink-soft">Du kannst die Angaben vor dem Speichern frei ändern.</span>
      </div>
    </form>
  );
}
