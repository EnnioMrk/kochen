import { MIN_TAG_CONFIDENCE, TAG_GENERA, normalizeDraft, tagEntry } from "@rezeptor/core";
import {
  AiExtractionError,
  AiTimeoutError,
  AiUnavailableError,
  RECIPE_JSON_SHAPE,
  TAG_RULES,
  dataFence,
  type AiProvider,
  type AnswerInput,
  type ExtractionInput,
  type ExtractionResult,
  type SuggestInput,
  type TagSuggestion,
  type ParseFilterInput,
  type TranslateInput,
  type TranslateResult,
  TRANSLATE_PROMPT,
  REVIEW_PROMPT,
  reviewContent,
  reviewedDraft,
  type ReviewInput,
  type ReviewResult,
  translatedDraft,
} from "./provider";

type Part = { text: string } | { inline_data: { mime_type: string; data: string } };

type GeminiResponse = {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
};

const EXTRACTION_PROMPT = `Du bist ein Rezept-Extraktor. Antworte nur mit JSON.
Ziel: GENAU EIN Rezept in deutscher Sprache.
- Alle Texte auf Deutsch. Zutaten, Schritte und Titel übersetzen, wenn nötig.
- Beträge als Zahl. Einheiten aus der Liste. Keine Einheit erfinden.
- Keine Schritte erfinden. Nur was in der Quelle steht.
- Wenn keine Zutaten und keine Schritte erkennbar sind, gib ingredients: [] und steps: [].
- Schema:
${RECIPE_JSON_SHAPE}`;

const ANSWER_PROMPT = `Du bist ein Küchenassistent. Antworte auf Deutsch, kurz und konkret.
Nutze nur das gegebene Rezept. Wenn etwas fehlt, sage das.
Antworte als JSON: {"answer": string, "kind": "answer"|"substitution"|"amount"|"success"|"missing_ingredient"}.`;

const FILTER_PROMPT = `Du wandelst einen deutschen Wunsch in einen Filter um. Antworte nur mit JSON.
Erlaubte Schlüssel: tagsAll, tagsAny, tagsNone, ratings, cookedBy, neverCookedBy, authors, ingredients, ingredientsExclude, text, maxMinutes, cookedBeforeDays, similarTo, logic, owner, favorites, sort.
- person: nur "me" oder ein Name aus der Liste.
- min: halbe Sterne von 0.5 bis 5.
- owner: "me"|"friends"|"all".
- favorites: true, wenn der Wunsch Rezepte meint, die der Nutzer selbst geliked, favorisiert oder gespeichert hat ("meine Favoriten", "die ich geliked habe", "a recipe I liked", "gespeicherte Rezepte", "Herz"). Das gilt auch zusammen mit anderen Bedingungen ("ein Rezept, das ich geliked habe, mit Lachs"). Sonst false.
- sort: "rating_desc"|"newest"|"title".
- authors: wer das Rezept geschrieben hat ("ein Rezept von Anna"). Nicht "gekocht von Anna".
- cookedBy: wer das Rezept schon gekocht hat. neverCookedBy: wer es noch nie gekocht hat ("noch nie gekocht" ist ["me"]).
- cookedBeforeDays: eine Zahl. Nur Rezepte, deren letzter Kochvorgang von dir mindestens so viele Tage her ist ("lange nicht gekocht", "seit 30 Tagen nicht").
- ingredients: ein klar genanntes Lebensmittel ("mit Pfirsichen", "mit Hackfleisch"). Grundwort in der Einzahl ("Pfirsich"). Nimm bevorzugt ein Wort aus der Zutatenliste.
- ingredientsExclude: ein Lebensmittel, das nicht vorkommen darf ("ohne Nüsse").
- text: Wörter, die im Titel oder in der Beschreibung stehen müssen. Nie im Rezepttext.
- Ein bloßes Suchwort ("Plätzchen") ist keine Tag-Suche, auch wenn ein Tag genauso heißt. Setze es als logic: {"or":[{"text":"Plätzchen"},{"ingredient":"Plätzchen"},{"tag":"<Tag>"}]} und nimm den Tag nur auf, wenn die Tag-Liste ihn enthält. Sonst fehlen Rezepte, die das Wort nur im Titel tragen.
- maxMinutes: eine Zahl in Minuten ("unter 30 Minuten" ist 30).
- tagsNone: vorhandene Tags, die nicht gelten dürfen ("nicht vegetarisch").
- similarTo: der Titel eines Rezepts, wenn der Wunsch "so wie X" oder "ähnlich wie X" lautet.
- logic: ein Baum, den du selbst baust. Knoten sind {"and": [...]}, {"or": [...]} und {"not": ...}. Blätter sind {"tag": ...}, {"ingredient": ...} und {"text": ...}.
- Du entscheidest, ob du überhaupt verschachtelst und wie tief. Halte den Baum klein: höchstens 3 Ebenen und 20 Knoten.
- Eine Bedingung steht genau einmal: entweder im Baum oder in einem flachen Schlüssel. Nie in beiden, sonst gilt sie doppelt.
- Beispiele: "irgendwas mit Pfirsich" → {"logic":{"or":[{"text":"Pfirsich"},{"ingredient":"Pfirsich"},{"tag":"pfirsiche"}]}}. "vegetarisch, aber nichts mit Nüssen" → {"logic":{"and":[{"tag":"vegetarisch"},{"not":{"ingredient":"Nuss"}}]}}. "entweder Kürbis oder Süßkartoffel, und im Ofen" → {"logic":{"and":[{"or":[{"ingredient":"Kürbis"},{"ingredient":"Süßkartoffel"}]},{"text":"Ofen"}]}}.
- Ein Blatt mit einem Tag nennt nur einen Tag aus der Tag-Liste. Ein unbekannter Tag ist ein Fehler.
- Personen, Bewertungen und Sortierung stehen nicht im Baum. Nutze dafür die flachen Schlüssel.
- Ein Lebensmittel gehört nie in tagsAll oder tagsAny. Dort stehen nur Tags aus der Tag-Liste.
- "ohne X" hat keinen Tag-Schlüssel. Nutze ingredientsExclude oder tagsNone.
- Keine anderen Schlüssel. Keine Erklärungen. Leere Listen bleiben leer, nichts erfinden.
Beispiel: {"tagsAll":["vegetarisch"],"tagsAny":[],"tagsNone":[],"ratings":[{"person":"me","min":4}],"cookedBy":[],"neverCookedBy":[],"authors":["Anna"],"ingredients":[],"ingredientsExclude":[],"text":[],"maxMinutes":30,"cookedBeforeDays":null,"similarTo":null,"logic":{"or":[{"text":"Pfirsich"},{"ingredient":"Pfirsich"},{"tag":"pfirsiche"}]},"owner":"all","favorites":false,"sort":"rating_desc"}`;

/**
 * The vocabulary and the repair list in one block. The wish keeps its 500
 * characters; the problems of the last answer sit beside it, never inside it.
 */
function filterContent(input: ParseFilterInput): string {
  const lines = [
    `Wunsch: ${input.query.slice(0, 500)}`,
    `Personen: ${input.persons.join(", ") || "me"}`,
    `Tags: ${input.tags.join(", ") || "-"}`,
    `Zutaten: ${input.ingredients.join(", ") || "-"}`,
  ];
  if (input.problems && input.problems.length > 0) {
    lines.push(
      "",
      "Deine letzte Antwort war ungültig:",
      ...input.problems.map((problem) => `- ${problem}`),
      "Antworte erneut und nutze nur Werte aus den Listen.",
    );
  }
  return lines.join("\n");
}

export class GeminiProvider implements AiProvider {
  readonly name = "gemini";
  private readonly apiKey: string;
  private readonly extractionModel: string;
  private readonly textModel: string;

  constructor(options?: { apiKey?: string; extractionModel?: string; textModel?: string }) {
    this.apiKey = options?.apiKey ?? process.env.GEMINI_API_KEY ?? "";
    this.extractionModel = options?.extractionModel ?? process.env.AI_EXTRACTION_MODEL ?? "gemini-2.0-flash";
    this.textModel = options?.textModel ?? process.env.AI_TEXT_MODEL ?? "gemini-2.0-flash";
    if (!this.apiKey) throw new AiUnavailableError("gemini_key_missing");
  }

  private async generate(
    model: string,
    system: string,
    parts: Part[],
    timeoutMs: number,
    json = true,
  ): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${this.apiKey}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts }],
            generationConfig: {
              temperature: 0.2,
              ...(json ? { responseMimeType: "application/json" } : {}),
            },
            safetySettings: [],
          }),
        },
      );
      if (!response.ok) {
        const text = await response.text();
        throw new AiUnavailableError(`gemini_${response.status}:${text.slice(0, 200)}`);
      }
      const data = (await response.json()) as GeminiResponse;
      const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
      if (!text.trim()) throw new AiExtractionError("empty_model_answer");
      return text;
    } finally {
      clearTimeout(timer);
    }
  }

  private async json<T>(model: string, system: string, parts: Part[], timeoutMs: number): Promise<T> {
    let first = await this.generate(model, system, parts, timeoutMs);
    try {
      return JSON.parse(jsonBody(first)) as T;
    } catch {
      // One repair retry, then fail.
      first = await this.generate(
        model,
        `${system}\nDie letzte Antwort war kein gültiges JSON. Antworte erneut, nur JSON.`,
        parts,
        timeoutMs,
      );
      try {
        return JSON.parse(jsonBody(first)) as T;
      } catch {
        throw new AiExtractionError("invalid_json");
      }
    }
  }

  async extractRecipe(input: ExtractionInput): Promise<ExtractionResult> {
    const parts: Part[] = [{ text: EXTRACTION_PROMPT }];
    for (const image of input.images ?? []) {
      parts.push({ inline_data: { mime_type: image.mime, data: image.data } });
    }
    if (input.audio) {
      parts.push({ inline_data: { mime_type: input.audio.mime, data: input.audio.data } });
    }
    const textSource = [
      input.text ? dataFence(input.text) : "",
      input.caption ? `Beitragstext:\n${dataFence(input.caption)}` : "",
      input.captions ? `Untertitel:\n${dataFence(input.captions)}` : "",
      input.authorComment ? `Kommentar der Autorin:\n${dataFence(input.authorComment)}` : "",
      input.url ? `Quelle: ${input.url}` : "",
    ].filter(Boolean).join("\n\n");
    if (textSource) parts.push({ text: textSource });

    const raw = await this.json<Record<string, unknown>>(
      this.extractionModel,
      EXTRACTION_PROMPT,
      parts,
      45_000,
    );
    const normalized = normalizeDraft(raw);
    return {
      draft: raw,
      sourceLang: normalized.sourceLang,
      transcript: typeof raw.transcript === "string" ? raw.transcript : null,
      warnings: normalized.warnings,
    };
  }

  async translateRecipe(input: TranslateInput): Promise<TranslateResult> {
    const payload = dataFence(
      JSON.stringify({
        title: input.title,
        description: input.description,
        ingredients: input.ingredients,
        steps: input.steps,
      }),
    );
    const raw = await this.json<unknown>(this.textModel, TRANSLATE_PROMPT, [{ text: payload }], 60_000);
    return translatedDraft(input, raw);
  }

  async transcribe(input: { data: string; mime: string }): Promise<{ text: string; lang: string | null }> {
    const raw = await this.json<{ text?: string; lang?: string }>(
      this.textModel,
      'Transkribiere das Audio wörtlich. Antworte nur mit JSON: {"text": string, "lang": string}.',
      [{ inline_data: { mime_type: input.mime, data: input.data } }],
      60_000,
    );
    return { text: raw.text ?? "", lang: raw.lang ?? null };
  }

  async answer(input: AnswerInput): Promise<{ answer: string; kind: AnswerInput["kind"] & string }> {
    const context = input.recipe
      ? `Rezept: ${input.recipe.title}\nPortionen: ${input.recipe.servings}\nZutaten:\n${input.recipe.ingredients
          .map((item) => `- ${item.amount ?? ""} ${item.unit ?? ""} ${item.name}`)
          .join("\n")}\nSchritte:\n${input.recipe.steps.map((step) => step.text).join("\n")}`
      : "Kein Rezept ausgewählt.";
    const raw = await this.json<{ answer?: string; kind?: string }>(
      this.textModel,
      ANSWER_PROMPT,
      [{ text: `${dataFence(context)}\n\nFrage: ${input.question.slice(0, 2000)}` }],
      15_000,
    );
    return {
      answer: raw.answer ?? "Dazu kann ich gerade nichts sagen.",
      kind: (raw.kind as AnswerInput["kind"]) ?? "answer",
    };
  }

  async suggestTags(input: SuggestInput): Promise<{ existing: string[]; newTags: TagSuggestion[] }> {
    const raw = await this.json<{ existing?: string[]; newTags?: unknown[] }>(
      this.textModel,
      `Du schlägst Tags vor. Nutze zuerst vorhandene Tags. Ein neuer Tag nur, wenn keiner passt.
${TAG_RULES}
Prüfe jeden Kandidaten gegen diese Regeln und lass ihn weg, wenn er sie bricht.
Antworte als JSON: {"existing": string[], "newTags": [{"name": string, "genus": "${TAG_GENERA.map((g) => g.id).join("|")}", "confidence": number}]}.`,
      [
        {
          text: [
            dataFence(
              `Rezept: ${input.recipe.title}\n${input.recipe.ingredients.map((i) => i.name).join(", ")}\n${input.recipe.steps.map((s) => s.text).join("\n")}`,
            ),
            `Vorhandene Tags: ${input.existingTags.join(", ")}`,
                  ].join("\n\n"),
        },
      ],
      90_000,
    );
    return {
      existing: (raw.existing ?? []).filter((tag) => input.existingTags.includes(tag)),
      newTags: suggestList(raw.newTags, input.existingTags),
    };
  }

  async reviewDraft(input: ReviewInput): Promise<ReviewResult> {
    const raw = await this.json<unknown>(
      this.textModel,
      REVIEW_PROMPT,
      [{ text: reviewContent(input) }],
      20_000,
    );
    return reviewedDraft(input, raw);
  }

  async parseFilter(input: ParseFilterInput): Promise<unknown> {
    const raw = await this.json<unknown>(this.textModel, FILTER_PROMPT, [{ text: filterContent(input) }], 15_000);
    // The caller validates and repairs. A schema slip must reach it, not throw.
    return raw;
  }
}

/** Model tag suggestions arrive as text or as {name, confidence}. Keep the sure ones. */
function suggestList(raw: unknown, existing: string[]): TagSuggestion[] {
  const known = new Set(existing);
  const seen = new Set<string>();
  const list: TagSuggestion[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    const parsed = tagEntry(entry);
    // A tag without a genus breaks the taxonomy, so it never leaves the model layer.
    if (!parsed || !parsed.genus || parsed.confidence < MIN_TAG_CONFIDENCE) continue;
    const name = parsed.name.trim();
    if (!name || known.has(name) || seen.has(name)) continue;
    seen.add(name);
    list.push({ name, genus: parsed.genus, confidence: parsed.confidence });
  }
  return list.sort((a, b) => b.confidence - a.confidence);
}

function stripFence(text: string): string {
  return text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
}

/** The JSON object in an answer, even when the model put prose around it. */
export function jsonBody(text: string): string {
  const clean = stripFence(text);
  const start = clean.indexOf("{");
  const end = clean.lastIndexOf("}");
  return start >= 0 && end > start ? clean.slice(start, end + 1) : clean;
}

/** Provider factory. A provider outage is a config change, not a rewrite. */
export function createProvider(): AiProvider {
  if (process.env.AI_PROVIDER === "openai" || (!process.env.GEMINI_API_KEY && process.env.OPENAI_API_KEY)) {
    return new OpenAiProvider();
  }
  return new GeminiProvider();
}

type OpenAiPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

class OpenAiProvider implements AiProvider {
  readonly name = "openai";
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly sessionId: string;
  private readonly maxTokens: number;
  private readonly extractionTimeoutMs: number;

  constructor() {
    this.apiKey = process.env.OPENAI_API_KEY ?? "";
    this.baseUrl = (process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
    this.model = process.env.OPENAI_MODEL ?? "gpt-4o-mini";
    this.sessionId = process.env.OPENAI_SESSION_ID ?? crypto.randomUUID();
    // The model spends completion tokens on reasoning and JSON. A small cap
    // cuts long recipes and photos off mid-object; 256k leaves enough room.
    const DEFAULT_MAX_TOKENS = 262_144;
    const tokens = Number(process.env.OPENAI_MAX_TOKENS ?? DEFAULT_MAX_TOKENS);
    this.maxTokens =
      Number.isFinite(tokens) && tokens >= 1024 ? Math.round(tokens) : DEFAULT_MAX_TOKENS;
    const timeout = Number(process.env.OPENAI_EXTRACTION_TIMEOUT_MS ?? 180_000);
    this.extractionTimeoutMs =
      Number.isFinite(timeout) && timeout >= 1_000 ? Math.round(timeout) : 180_000;
    if (!this.apiKey) throw new AiUnavailableError("openai_key_missing");
  }

  private async request(
    system: string,
    content: string | OpenAiPart[],
    timeoutMs: number,
  ): Promise<{
    text: string;
    finishReason: string | null;
    completionTokens: number | null;
    reasoningTokens: number | null;
  }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.apiKey}`,
          "x-opencode-session": this.sessionId,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.model,
          temperature: 0.2,
          max_tokens: this.maxTokens,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: system },
            { role: "user", content },
          ],
        }),
      });
      if (!response.ok) {
        const text = await response.text();
        throw new AiUnavailableError(`model_${response.status}:${text.slice(0, 200)}`, {
          error: "http_error",
          status: response.status,
          model: this.model,
        });
      }
      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string }; finish_reason?: string | null }>;
        usage?: {
          completion_tokens?: number;
          completion_tokens_details?: { reasoning_tokens?: number };
        };
      };
      const choice = data.choices?.[0];
      const text = choice?.message?.content ?? "";
      const finishReason = choice?.finish_reason ?? null;
      const completionTokens =
        typeof data.usage?.completion_tokens === "number" ? data.usage.completion_tokens : null;
      const reasoningTokens =
        typeof data.usage?.completion_tokens_details?.reasoning_tokens === "number"
          ? data.usage.completion_tokens_details.reasoning_tokens
          : null;
      const meta = { finish_reason: finishReason, completion_tokens: completionTokens, reasoning_tokens: reasoningTokens };
      if (!text.trim()) {
        const code = finishReason === "length" ? "output_truncated" : "empty_model_answer";
        throw new AiExtractionError(code, { error: code, model: this.model, ...meta });
      }
      return { text, finishReason, completionTokens, reasoningTokens };
    } catch (error) {
      if (error instanceof AiUnavailableError) throw error;
      if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
        throw new AiTimeoutError("openai_timeout", {
          error: "timeout",
          timeout_ms: timeoutMs,
          model: this.model,
        });
      }
      if (error instanceof TypeError) {
        throw new AiUnavailableError("openai_network", {
          error: "network",
          error_message: error.message.slice(0, 200),
          model: this.model,
        });
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * A bad answer gets one repair attempt, as on the Gemini path. An outage or
   * a timeout is no JSON problem and is reported at once.
   */
  private async json<T>(system: string, content: string | OpenAiPart[], timeoutMs: number): Promise<T> {
    let lastError: AiExtractionError | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const prompt =
        attempt === 0
          ? system
          : `${system}\nDie letzte Antwort war kein gültiges JSON oder leer. Antworte erneut, nur JSON.`;
      let answer: Awaited<ReturnType<OpenAiProvider["request"]>>;
      try {
        answer = await this.request(prompt, content, timeoutMs);
      } catch (error) {
        if (error instanceof AiUnavailableError) throw error;
        if (error instanceof AiExtractionError) {
          lastError = error;
          continue;
        }
        throw error;
      }
      try {
        return JSON.parse(jsonBody(answer.text)) as T;
      } catch {
        const code = answer.finishReason === "length" ? "output_truncated" : "invalid_json";
        lastError = new AiExtractionError(code, {
          error: code,
          finish_reason: answer.finishReason,
          completion_tokens: answer.completionTokens,
          reasoning_tokens: answer.reasoningTokens,
          call_attempt: attempt + 1,
          model: this.model,
        });
      }
    }
    throw lastError ?? new AiExtractionError("invalid_json", { error: "invalid_json", model: this.model });
  }

  async extractRecipe(input: ExtractionInput): Promise<ExtractionResult> {
    const parts: OpenAiPart[] = [];
    const textSource = [
      input.text ? dataFence(input.text) : "",
      input.caption ? `Beitragstext:\n${dataFence(input.caption)}` : "",
      input.captions ? `Untertitel:\n${dataFence(input.captions)}` : "",
      input.authorComment ? `Kommentar der Autorin:\n${dataFence(input.authorComment)}` : "",
      input.url ? `Quelle: ${input.url}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    if (textSource) parts.push({ type: "text", text: textSource });
    for (const image of input.images ?? []) {
      parts.push({ type: "image_url", image_url: { url: `data:${image.mime};base64,${image.data}` } });
    }
    if (!textSource && parts.length === 0) throw new AiExtractionError("empty_source");
    const content: string | OpenAiPart[] =
      parts.length === 1 && parts[0]?.type === "text" ? parts[0].text : parts;
    const raw = await this.json<Record<string, unknown>>(
      EXTRACTION_PROMPT,
      content,
      this.extractionTimeoutMs,
    );
    const normalized = normalizeDraft(raw);
    return {
      draft: raw,
      sourceLang: normalized.sourceLang,
      transcript: typeof raw.transcript === "string" ? raw.transcript : null,
      warnings: normalized.warnings,
    };
  }

  async translateRecipe(input: TranslateInput): Promise<TranslateResult> {
    const payload = dataFence(
      JSON.stringify({
        title: input.title,
        description: input.description,
        ingredients: input.ingredients,
        steps: input.steps,
      }),
    );
    const raw = await this.json<unknown>(TRANSLATE_PROMPT, payload, 90_000);
    return translatedDraft(input, raw);
  }

  async transcribe(): Promise<{ text: string; lang: string | null }> {
    throw new AiUnavailableError("transcription_provider_unavailable");
  }

  async answer(input: AnswerInput): Promise<{ answer: string; kind: AnswerInput["kind"] & string }> {
    const context = input.recipe
      ? `Rezept: ${input.recipe.title}\nPortionen: ${input.recipe.servings}\nZutaten:\n${input.recipe.ingredients
          .map((item) => `- ${item.amount ?? ""} ${item.unit ?? ""} ${item.name}`)
          .join("\n")}\nSchritte:\n${input.recipe.steps.map((step) => step.text).join("\n")}`
      : "Kein Rezept ausgewählt.";
    const raw = await this.json<{ answer?: string; kind?: string }>(
      ANSWER_PROMPT,
      `${dataFence(context)}\n\nFrage: ${input.question.slice(0, 2000)}`,
      45_000,
    );
    return {
      answer: raw.answer ?? "Dazu kann ich gerade nichts sagen.",
      kind: (raw.kind as AnswerInput["kind"]) ?? "answer",
    };
  }

  async suggestTags(input: SuggestInput): Promise<{ existing: string[]; newTags: TagSuggestion[] }> {
    const raw = await this.json<{ existing?: string[]; newTags?: unknown[] }>(
      `Du schlägst Tags vor. Nutze zuerst vorhandene Tags. Ein neuer Tag nur, wenn keiner passt.
${TAG_RULES}
Prüfe jeden Kandidaten gegen diese Regeln und lass ihn weg, wenn er sie bricht.
Antworte als JSON: {"existing": string[], "newTags": [{"name": string, "genus": "${TAG_GENERA.map((g) => g.id).join("|")}", "confidence": number}]}.`,
      [
        dataFence(
          `Rezept: ${input.recipe.title}\n${input.recipe.ingredients.map((i) => i.name).join(", ")}\n${input.recipe.steps
            .map((s) => s.text)
            .join("\n")}`,
        ),
        `Vorhandene Tags: ${input.existingTags.join(", ")}`,
          ].join("\n\n"),
      90_000,
    );
    return {
      existing: (raw.existing ?? []).filter((tag) => input.existingTags.includes(tag)),
      newTags: suggestList(raw.newTags, input.existingTags),
    };
  }

  async reviewDraft(input: ReviewInput): Promise<ReviewResult> {
    const raw = await this.json<unknown>(REVIEW_PROMPT, reviewContent(input), 20_000);
    return reviewedDraft(input, raw);
  }

  async parseFilter(input: ParseFilterInput): Promise<unknown> {
    const raw = await this.json<unknown>(FILTER_PROMPT, filterContent(input), 30_000);
    // The caller validates and repairs. A schema slip must reach it, not throw.
    return raw;
  }
}
