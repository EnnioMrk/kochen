import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AiConfigError,
  AiProviderError,
  RecipeConfigError,
  RecipeConfigSchema,
  RecipeOutputError,
  buildExpansionRequest,
  buildGenerationRequest,
  generateRecipe,
  parseConfigText,
  parseRecipeConfig,
  resolveRecipeProvider,
  runCli,
} from "./generate-recipe";

const serverRecipe = {
  recipe_name: "Tomato Basil Pasta",
  visual_description: "A bright pasta with tomato and basil.",
  ingredients: [
    { name: "tomato", quantity: "4" },
    { name: "basil", quantity: "1 handful" },
  ],
  instructions: ["Boil the pasta.", "Add the tomato and basil."],
  cuisine_type: "Italian",
  notes: ["Serve warm."],
};

type MockReply =
  | { kind: "content"; content: string }
  | { kind: "status"; status: number; body: string }
  | { kind: "json"; status?: number; value: unknown };

const epicureEnvelope = {
  recipe: serverRecipe,
  sessionInfo: {
    sessionId: "session_server_1",
    tokenReused: false,
    costSaved: false,
  },
};

const turnstilePage = `<!doctype html>
<html><head><title>Epicure test</title></head><body>
<script>
window.__turnstileCounter = 0;
window.__pendingTurnstile = null;
window.turnstile = {
  render: function (container, options) {
    window.__pendingTurnstile = options;
    return "widget-1";
  },
  execute: function () {
    var options = window.__pendingTurnstile;
    window.__turnstileCounter += 1;
    var token = "mock-token-" + window.__turnstileCounter;
    setTimeout(function () { options.callback(token); }, 0);
  },
  remove: function () {},
};
</script>
</body></html>`;

function chromiumPath(): string | null {
  const candidates = [
    process.env.EPICURE_CHROME_PATH,
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return null;
}

let server: Server;
let baseUrl: string;
let replies: MockReply[] = [];
let requests: Array<Record<string, unknown>> = [];
let epicureReplies: MockReply[] = [];
let expansionReplies: MockReply[] = [];
let epicureRequests: Array<{
  path: string;
  body: Record<string, unknown>;
  authorization: string | null;
}> = [];

function jsonContent(value: unknown): MockReply {
  return { kind: "content", content: JSON.stringify(value) };
}

function envFor(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    RECIPE_PROVIDER: "openai",
    OPENAI_API_KEY: "test-key",
    OPENAI_BASE_URL: baseUrl,
    OPENAI_MODEL: "mock-model",
    OPENAI_SESSION_ID: "test-session",
    RECIPE_RETRY_DELAY_MS: "0",
    ...extra,
  };
}

function sendReply(response: ServerResponse, reply: MockReply): void {
  if (reply.kind === "status") {
    response.writeHead(reply.status, { "content-type": "text/plain" });
    response.end(reply.body);
    return;
  }
  if (reply.kind === "json") {
    response.writeHead(reply.status ?? 200, { "content-type": "application/json" });
    response.end(JSON.stringify(reply.value));
    return;
  }
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ choices: [{ message: { content: reply.content } }] }));
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

beforeAll(async () => {
  server = createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(turnstilePage);
      return;
    }
    if (request.method === "GET" && request.url === "/api/recaptcha/config") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ provider: "turnstile", siteKey: "test-site-key" }));
      return;
    }
    if (
      request.method === "POST" &&
      (request.url === "/api/generate-recipe" || request.url === "/api/generate_recipe")
    ) {
      const body = JSON.parse(await readBody(request)) as Record<string, unknown>;
      epicureRequests.push({
        path: request.url,
        body,
        authorization: request.headers.authorization ?? null,
      });
      const reply = epicureReplies.shift() ?? { kind: "json", value: epicureEnvelope };
      sendReply(response, reply);
      return;
    }
    if (request.method === "POST" && request.url === "/api/ingredient_recommender") {
      const body = JSON.parse(await readBody(request)) as Record<string, unknown>;
      epicureRequests.push({
        path: request.url,
        body,
        authorization: request.headers.authorization ?? null,
      });
      const reply = expansionReplies.shift() ?? {
        kind: "json",
        value: {
          success: true,
          recommendations: {
            recommended_ingredients: ["pasta", "olive oil", "garlic"],
          },
        },
      };
      sendReply(response, reply);
      return;
    }
    if (request.method !== "POST" || request.url !== "/chat/completions") {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "not found" }));
      return;
    }
    const body = JSON.parse(await readBody(request)) as Record<string, unknown>;
    requests.push(body);
    const reply = replies.shift() ?? jsonContent(serverRecipe);
    sendReply(response, reply);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

beforeEach(() => {
  replies = [];
  requests = [];
  epicureReplies = [];
  expansionReplies = [];
  epicureRequests = [];
});

function modelRequest(index: number): Record<string, unknown> {
  const request = requests[index];
  if (!request) throw new Error(`missing model request ${index}`);
  return request;
}

describe("config validation and request building", () => {
  it("applies website defaults to a minimal config", () => {
    const config = parseRecipeConfig({ ingredients: ["tomato", "basil"] });
    expect(config).toMatchObject({
      flavor_profile: "savory",
      dish_type: "main",
      complexity: "standard",
      number_of_servings: 4,
      dietary: "none",
      mode: "epicure",
      language: "en",
      expand_ingredients: false,
    });
    expect(buildGenerationRequest(config)).toEqual({
      ingredients: ["tomato", "basil"],
      flavor_profile: "savory",
      dish_type: "main",
      complexity: "standard",
      number_of_servings: 4,
    });
  });

  it("builds the full website-style request", () => {
    const config = parseRecipeConfig({
      ingredients: ["tomato", "basil"],
      flavor_profile: "savory",
      dish_type: "soup",
      complexity: "fine-dining",
      number_of_servings: 6,
      cuisine: "Italian",
      special_requests: "no garlic",
      dietary: "vegetarian",
      language: "de",
      mode: "epicure",
    });
    expect(buildGenerationRequest(config)).toEqual({
      ingredients: ["tomato", "basil"],
      flavor_profile: "savory",
      dish_type: "soup",
      complexity: "fine-dining",
      number_of_servings: 6,
      special_requests: "vegetarian, Italian cuisine, no garlic",
    });
  });

  it("defaults sweet dishes to dessert and rejects a mismatched dish type", () => {
    const sweet = parseRecipeConfig({
      ingredients: ["chocolate"],
      flavor_profile: "sweet",
    });
    expect(sweet.dish_type).toBe("dessert");

    expect(() =>
      parseRecipeConfig({
        ingredients: ["chocolate"],
        flavor_profile: "sweet",
        dish_type: "main",
      }),
    ).toThrow(RecipeConfigError);
  });

  it("does not double the cuisine suffix", () => {
    const config = parseRecipeConfig({
      ingredients: ["tomato"],
      cuisine: "Italian cuisine",
    });
    expect(buildGenerationRequest(config).special_requests).toBe("Italian cuisine");
  });

  it("supports Pro ingredient comments and rejects them in other modes", () => {
    const config = parseRecipeConfig({
      mode: "pro",
      ingredients: [{ name: "tomato", comment: "ripe" }, "basil"],
    });
    expect(buildGenerationRequest(config).ingredients).toEqual([
      { name: "tomato", comment: "ripe" },
      "basil",
    ]);

    expect(() =>
      parseRecipeConfig({
        ingredients: [{ name: "tomato", comment: "ripe" }],
      }),
    ).toThrow(RecipeConfigError);
  });

  it("requires an ingredient array with unique, non-empty names", () => {
    expect(() => parseRecipeConfig({ ingredients: [] })).toThrow(RecipeConfigError);
    expect(() => parseRecipeConfig({ ingredients: ["   "] })).toThrow(RecipeConfigError);
    expect(() => parseRecipeConfig({ ingredients: ["tomato", "TOMATO"] })).toThrow(
      RecipeConfigError,
    );
    expect(() => parseRecipeConfig({ ingredients: "tomato" })).toThrow(RecipeConfigError);
  });

  it("enforces ingredient count and string limits", () => {
    expect(parseRecipeConfig({ ingredients: Array.from({ length: 30 }, (_, n) => `item-${n}`) })).toBeTruthy();
    expect(() =>
      parseRecipeConfig({ ingredients: Array.from({ length: 31 }, (_, n) => `item-${n}`) }),
    ).toThrow(RecipeConfigError);
    expect(parseRecipeConfig({ ingredients: ["a".repeat(80)] })).toBeTruthy();
    expect(() => parseRecipeConfig({ ingredients: ["a".repeat(81)] })).toThrow(RecipeConfigError);
  });

  it("enforces serving bounds and rejects non-integers", () => {
    expect(parseRecipeConfig({ ingredients: ["x"], number_of_servings: 1 }).number_of_servings).toBe(1);
    expect(() => parseRecipeConfig({ ingredients: ["x"], number_of_servings: 0 })).toThrow(
      RecipeConfigError,
    );
    expect(() => parseRecipeConfig({ ingredients: ["x"], number_of_servings: 1.5 })).toThrow(
      RecipeConfigError,
    );
    expect(() => parseRecipeConfig({ ingredients: ["x"], number_of_servings: "4" })).toThrow(
      RecipeConfigError,
    );
  });

  it("rejects unknown fields and wrong root types", () => {
    expect(() => parseRecipeConfig({ ingredients: ["tomato"], flavor: "savory" })).toThrow(
      RecipeConfigError,
    );
    expect(() => parseRecipeConfig([])).toThrow(RecipeConfigError);
    expect(() => parseRecipeConfig(null)).toThrow(RecipeConfigError);
  });

  it("allows ingredient expansion only in Wizard mode with a pool", () => {
    expect(() =>
      parseRecipeConfig({ ingredients: ["tomato"], expand_ingredients: true }),
    ).toThrow(RecipeConfigError);

    expect(() =>
      parseRecipeConfig({
        mode: "wizard",
        ingredients: ["tomato"],
        expand_ingredients: true,
        ingredient_pool: ["tomato"],
      }),
    ).not.toThrow();

    expect(() =>
      parseRecipeConfig({
        mode: "wizard",
        ingredients: ["tomato"],
        ingredient_pool: ["tomato"],
      }),
    ).toThrow(RecipeConfigError);
  });

  it("builds the same expansion count and context as the website", () => {
    const config = parseRecipeConfig({
      mode: "wizard",
      ingredients: ["tomato", "basil"],
      flavor_profile: "savory",
      cuisine: "Italian",
      dietary: "plant-based",
      expand_ingredients: true,
      ingredient_pool: ["tomato", "basil"],
    });
    expect(buildExpansionRequest(config)).toEqual({
      ingredients: ["tomato", "basil"],
      num_recommendations: 3,
      cuisine_context: "savory Italian cuisine",
      dietary_preferences: ["plant-based"],
      ingredient_pool: ["tomato", "basil"],
    });
  });

  it("rejects config files that are empty, malformed, or too big", () => {
    expect(() => parseConfigText("")).toThrow(RecipeConfigError);
    expect(() => parseConfigText("{")).toThrow(RecipeConfigError);
    expect(() => parseConfigText("x".repeat(64 * 1024 + 1))).toThrow(RecipeConfigError);
  });
});

describe("recipe generation", () => {
  it("generates a recipe and returns the request echo", async () => {
    replies = [jsonContent(serverRecipe)];
    const result = await generateRecipe(
      { ingredients: ["tomato", "basil"], number_of_servings: 2 },
      { env: envFor() },
    );
    expect(result.recipe.recipe_name).toBe("Tomato Basil Pasta");
    expect(result.recipe.request).toEqual({
      ingredients: ["tomato", "basil"],
      flavor_profile: "savory",
      dish_type: "main",
      complexity: "standard",
      number_of_servings: 2,
    });
    expect(result.meta.provider).toBe("openai");
    expect(result.meta.expanded_ingredients).toEqual([]);
    expect(requests).toHaveLength(1);
    expect(modelRequest(0).model).toBe("mock-model");
  });

  it("expands Wizard ingredients before generating the recipe", async () => {
    replies = [
      jsonContent({ recommended_ingredients: ["pasta", "olive oil", "garlic"] }),
      jsonContent(serverRecipe),
    ];
    const result = await generateRecipe(
      {
        mode: "wizard",
        ingredients: ["tomato", "basil"],
        expand_ingredients: true,
        ingredient_pool: ["tomato", "basil"],
      },
      { env: envFor() },
    );

    expect(requests).toHaveLength(2);
    expect(JSON.parse(String(modelRequest(0).messages && (modelRequest(0).messages as Array<{ content: string }>)[1]?.content))).toEqual({
      data: {
        ingredients: ["tomato", "basil"],
        num_recommendations: 3,
        cuisine_context: "savory",
        dietary_preferences: [],
        ingredient_pool: ["tomato", "basil"],
      },
    });
    expect(result.meta.expanded_ingredients).toEqual(["pasta", "olive oil", "garlic"]);
    expect(result.recipe.request.ingredients).toEqual([
      "tomato",
      "basil",
      "pasta",
      "olive oil",
      "garlic",
    ]);
  });

  it("fails when a Wizard recommendation returns duplicates", async () => {
    replies = [
      jsonContent({ recommended_ingredients: ["tomato", "pasta", "garlic"] }),
      jsonContent({ recommended_ingredients: ["tomato", "pasta", "garlic"] }),
    ];
    await expect(
      generateRecipe(
        {
          mode: "wizard",
          ingredients: ["tomato", "basil"],
          expand_ingredients: true,
        },
        { env: envFor() },
      ),
    ).rejects.toMatchObject({ code: "invalid_model_output" });
  });

  it("fails early when the provider key is missing", async () => {
    await expect(
      generateRecipe({ ingredients: ["tomato"] }, { env: { RECIPE_PROVIDER: "openai" } }),
    ).rejects.toBeInstanceOf(AiConfigError);
    expect(requests).toHaveLength(0);
  });

  it("retries a retryable HTTP error once", async () => {
    replies = [
      { kind: "status", status: 503, body: "busy" },
      jsonContent(serverRecipe),
    ];
    const result = await generateRecipe({ ingredients: ["tomato"] }, { env: envFor() });
    expect(result.recipe.recipe_name).toBe("Tomato Basil Pasta");
    expect(requests).toHaveLength(2);
  });

  it("does not retry a 4xx error", async () => {
    replies = [{ kind: "status", status: 400, body: "bad request" }];
    await expect(
      generateRecipe({ ingredients: ["tomato"] }, { env: envFor() }),
    ).rejects.toBeInstanceOf(AiProviderError);
    expect(requests).toHaveLength(1);
  });

  it("repairs one malformed JSON answer", async () => {
    replies = [
      { kind: "content", content: "not json" },
      jsonContent(serverRecipe),
    ];
    const result = await generateRecipe({ ingredients: ["tomato"] }, { env: envFor() });
    expect(result.recipe.recipe_name).toBe("Tomato Basil Pasta");
    expect(requests).toHaveLength(2);
  });

  it("repairs one schema-invalid recipe answer", async () => {
    replies = [
      jsonContent({ recipe_name: "Bad", ingredients: [] }),
      jsonContent(serverRecipe),
    ];
    const result = await generateRecipe({ ingredients: ["tomato"] }, { env: envFor() });
    expect(result.recipe.recipe_name).toBe("Tomato Basil Pasta");
    expect(requests).toHaveLength(2);
  });

  it("fails after two invalid model answers", async () => {
    replies = [
      { kind: "content", content: "not json" },
      { kind: "content", content: "still not json" },
    ];
    await expect(
      generateRecipe({ ingredients: ["tomato"] }, { env: envFor() }),
    ).rejects.toBeInstanceOf(RecipeOutputError);
    expect(requests).toHaveLength(2);
  });
});

describe("Epicure API provider", () => {
  it("defaults to epicure and rejects unknown providers", () => {
    expect(resolveRecipeProvider({})).toBe("epicure");
    expect(resolveRecipeProvider({ RECIPE_PROVIDER: "epicure" })).toBe("epicure");
    expect(resolveRecipeProvider({ RECIPE_PROVIDER: "openai" })).toBe("openai");
    expect(resolveRecipeProvider({ RECIPE_PROVIDER: "gemini" })).toBe("gemini");
    expect(() => resolveRecipeProvider({ RECIPE_PROVIDER: "nope" })).toThrow(
      AiConfigError,
    );
  });

  it("uses the direct API with a bearer token and normalizes instructions", async () => {
    const rawRecipe = { ...serverRecipe } as Record<string, unknown>;
    delete rawRecipe.visual_description;
    rawRecipe.instructions = [{ step: "Boil the pasta." }, { text: "Add the tomato and basil." }];
    rawRecipe.image_url = "https://example.com/recipe.png";
    rawRecipe.nutrition = { calories: 420 };
    epicureReplies = [
      {
        kind: "json",
        value: {
          recipe: rawRecipe,
          sessionInfo: { sessionId: "session_direct_1", tokenReused: true, costSaved: true },
        },
      },
    ];
    const result = await generateRecipe(
      { ingredients: ["tomato", "basil"], number_of_servings: 2 },
      {
        env: {
          RECIPE_PROVIDER: "epicure",
          EPICURE_API_TOKEN: "test-token",
          EPICURE_API_URL: baseUrl,
          RECIPE_RETRY_DELAY_MS: "0",
        },
      },
    );
    expect(result.meta).toMatchObject({
      provider: "epicure",
      model: "epicure-api",
      language: "en",
      session: { sessionId: "session_direct_1", tokenReused: true, costSaved: true },
    });
    expect(result.recipe).toMatchObject({
      recipe_name: "Tomato Basil Pasta",
      visual_description: "",
      instructions: ["Boil the pasta.", "Add the tomato and basil."],
      image_url: "https://example.com/recipe.png",
      nutrition: { calories: 420 },
      request: {
        ingredients: ["tomato", "basil"],
        flavor_profile: "savory",
        dish_type: "main",
        complexity: "standard",
        number_of_servings: 2,
      },
    });
    expect(epicureRequests).toHaveLength(1);
    expect(epicureRequests[0]!.path).toBe("/api/generate_recipe");
    expect(epicureRequests[0]!.authorization).toBe("Bearer test-token");
    expect(epicureRequests[0]!.body).toEqual({
      ingredients: ["tomato", "basil"],
      flavor_profile: "savory",
      dish_type: "main",
      complexity: "standard",
      number_of_servings: 2,
    });
  });

  it("expands ingredients through the direct API", async () => {
    expansionReplies = [
      {
        kind: "json",
        value: {
          success: true,
          recommendations: {
            recommended_ingredients: ["pasta", "olive oil", "garlic"],
          },
        },
      },
    ];
    const result = await generateRecipe(
      {
        mode: "wizard",
        ingredients: ["tomato", "basil"],
        expand_ingredients: true,
        ingredient_pool: ["tomato", "basil"],
        cuisine: "Italian",
      },
      {
        env: {
          RECIPE_PROVIDER: "epicure",
          EPICURE_API_TOKEN: "test-token",
          EPICURE_API_URL: baseUrl,
        },
      },
    );
    expect(epicureRequests.map((entry) => entry.path)).toEqual([
      "/api/ingredient_recommender",
      "/api/generate_recipe",
    ]);
    expect(epicureRequests[0]!.authorization).toBe("Bearer test-token");
    expect(epicureRequests[0]!.body).toEqual({
      ingredients: ["tomato", "basil"],
      num_recommendations: 3,
      cuisine_context: "savory Italian cuisine",
      dietary_preferences: [],
      ingredient_pool: ["tomato", "basil"],
    });
    expect(result.meta.expanded_ingredients).toEqual(["pasta", "olive oil", "garlic"]);
    expect(result.recipe.request.ingredients).toEqual([
      "tomato",
      "basil",
      "pasta",
      "olive oil",
      "garlic",
    ]);
  });

  it("maps a direct API 401 to epicure_auth_failed without retry", async () => {
    epicureReplies = [
      {
        kind: "status",
        status: 401,
        body: JSON.stringify({ error: "Authentication required" }),
      },
    ];
    await expect(
      generateRecipe(
        { ingredients: ["tomato"] },
        {
          env: {
            RECIPE_PROVIDER: "epicure",
            EPICURE_API_TOKEN: "bad-token",
            EPICURE_API_URL: baseUrl,
          },
        },
      ),
    ).rejects.toMatchObject({ code: "epicure_auth_failed", status: 401 });
    expect(epicureRequests).toHaveLength(1);
  });

  it("rejects a malformed Epicure recipe response", async () => {
    epicureReplies = [
      { kind: "json", value: { recipe: { recipe_name: "", ingredients: [] } } },
    ];
    await expect(
      generateRecipe(
        { ingredients: ["tomato"] },
        {
          env: {
            RECIPE_PROVIDER: "epicure",
            EPICURE_API_TOKEN: "test-token",
            EPICURE_API_URL: baseUrl,
          },
        },
      ),
    ).rejects.toMatchObject({ code: "invalid_epicure_response" });
  });

  const browserPath = chromiumPath();
  describe.skipIf(!browserPath)("website browser flow", () => {
    function browserEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
      return {
        RECIPE_PROVIDER: "epicure",
        EPICURE_WEB_URL: baseUrl,
        EPICURE_HEADLESS: "1",
        EPICURE_CHROME_PATH: browserPath ?? "",
        EPICURE_TURNSTILE_TIMEOUT_MS: "5000",
        RECIPE_TIMEOUT_MS: "30000",
        ...extra,
      };
    }

    it("calls the website API with a real Turnstile token in the page", async () => {
      const result = await generateRecipe(
        {
          ingredients: ["tomato", "basil"],
          number_of_servings: 2,
          cuisine: "Italian",
          dietary: "vegetarian",
        },
        { env: browserEnv() },
      );
      expect(result.meta).toMatchObject({
        provider: "epicure",
        model: "epicure-website",
        language: "en",
        session: { sessionId: "session_server_1", tokenReused: false, costSaved: false },
      });
      expect(result.recipe.request).toEqual({
        ingredients: ["tomato", "basil"],
        flavor_profile: "savory",
        dish_type: "main",
        complexity: "standard",
        number_of_servings: 2,
        special_requests: "vegetarian, Italian cuisine",
      });
      expect(epicureRequests).toHaveLength(1);
      const request = epicureRequests[0]!;
      expect(request.path).toBe("/api/generate-recipe");
      expect(request.body).toMatchObject({
        ingredients: ["tomato", "basil"],
        flavor_profile: "savory",
        dish_type: "main",
        complexity: "standard",
        number_of_servings: 2,
        special_requests: "vegetarian, Italian cuisine",
        recaptchaToken: "mock-token-1",
      });
      expect(String(request.body.sessionId)).toMatch(/^session_\d+_1$/);
    });

    it("expands Wizard ingredients in the page before generating", async () => {
      const result = await generateRecipe(
        {
          mode: "wizard",
          ingredients: ["tomato", "basil"],
          expand_ingredients: true,
          ingredient_pool: ["tomato", "basil"],
          cuisine: "Italian",
        },
        { env: browserEnv() },
      );
      expect(epicureRequests.map((entry) => entry.path)).toEqual([
        "/api/ingredient_recommender",
        "/api/generate-recipe",
      ]);
      expect(epicureRequests[0]!.body).toEqual({
        ingredients: ["tomato", "basil"],
        num_recommendations: 3,
        cuisine_context: "savory Italian cuisine",
        dietary_preferences: [],
        ingredient_pool: ["tomato", "basil"],
      });
      expect(result.meta.expanded_ingredients).toEqual(["pasta", "olive oil", "garlic"]);
      expect(result.recipe.request.ingredients).toEqual([
        "tomato",
        "basil",
        "pasta",
        "olive oil",
        "garlic",
      ]);
    });

    it("retries once with a new session when Turnstile action is already used", async () => {
      epicureReplies = [
        {
          kind: "json",
          status: 403,
          value: {
            error: "reCAPTCHA verification failed",
            details: ["ACTION_ALREADY_USED"],
          },
        },
        { kind: "json", value: epicureEnvelope },
      ];
      const result = await generateRecipe(
        { ingredients: ["tomato", "basil"] },
        { env: browserEnv() },
      );
      expect(result.meta.provider).toBe("epicure");
      expect(epicureRequests).toHaveLength(2);
      expect(epicureRequests[0]!.body.recaptchaToken).toBe("mock-token-1");
      expect(epicureRequests[1]!.body.recaptchaToken).toBe("mock-token-2");
      expect(String(epicureRequests[0]!.body.sessionId)).toMatch(/_1$/);
      expect(String(epicureRequests[1]!.body.sessionId)).toMatch(/_2$/);
    });
  });
});

describe("CLI boundary", () => {
  it("prints a dry-run request without a provider key", async () => {
    const result = await runCli(
      ["-", "--dry-run"],
      {
        env: {},
        stdinText: JSON.stringify({
          ingredients: ["tomato", "basil"],
          cuisine: "Italian",
          dietary: "vegetarian",
        }),
      },
    );
    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout) as {
      valid: boolean;
      request: { special_requests: string };
    };
    expect(output.valid).toBe(true);
    expect(output.request.special_requests).toBe("vegetarian, Italian cuisine");
  });

  it("generates through the CLI with the Epicure direct API", async () => {
    epicureReplies = [{ kind: "json", value: epicureEnvelope }];
    const result = await runCli(["-"], {
      env: {
        RECIPE_PROVIDER: "epicure",
        EPICURE_API_TOKEN: "test-token",
        EPICURE_API_URL: baseUrl,
      },
      stdinText: JSON.stringify({ ingredients: ["tomato", "basil"] }),
    });
    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout) as {
      meta: { provider: string; model: string };
      recipe: { recipe_name: string };
    };
    expect(output.meta.provider).toBe("epicure");
    expect(output.meta.model).toBe("epicure-api");
    expect(output.recipe.recipe_name).toBe("Tomato Basil Pasta");
    expect(epicureRequests).toHaveLength(1);
    expect(epicureRequests[0]!.body).toMatchObject({
      ingredients: ["tomato", "basil"],
      flavor_profile: "savory",
      dish_type: "main",
      complexity: "standard",
      number_of_servings: 4,
    });
  });

  it("reports missing files and usage errors", async () => {
    const missing = await runCli(["/tmp/definitely-not-a-recipe-config.json", "--dry-run"], {
      env: {},
    });
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain("config_read_failed");

    const noPath = await runCli([], { env: {} });
    expect(noPath.exitCode).toBe(2);
    expect(noPath.stderr).toContain("missing config file path");

    const unknown = await runCli(["--wat"], { env: {} });
    expect(unknown.exitCode).toBe(2);
  });
});
