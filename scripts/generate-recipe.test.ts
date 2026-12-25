import { createServer, type IncomingMessage, type Server } from "node:http";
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
  | { kind: "status"; status: number; body: string };

let server: Server;
let baseUrl: string;
let replies: MockReply[] = [];
let requests: Array<Record<string, unknown>> = [];

function jsonContent(value: unknown): MockReply {
  return { kind: "content", content: JSON.stringify(value) };
}

function envFor(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    AI_PROVIDER: "openai",
    OPENAI_API_KEY: "test-key",
    OPENAI_BASE_URL: baseUrl,
    OPENAI_MODEL: "mock-model",
    OPENAI_SESSION_ID: "test-session",
    RECIPE_RETRY_DELAY_MS: "0",
    ...extra,
  };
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
    if (request.method !== "POST" || request.url !== "/chat/completions") {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "not found" }));
      return;
    }
    const body = JSON.parse(await readBody(request)) as Record<string, unknown>;
    requests.push(body);
    const reply = replies.shift() ?? jsonContent(serverRecipe);
    if (reply.kind === "status") {
      response.writeHead(reply.status, { "content-type": "text/plain" });
      response.end(reply.body);
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({ choices: [{ message: { content: reply.content } }] }),
    );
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
      generateRecipe({ ingredients: ["tomato"] }, { env: { AI_PROVIDER: "openai" } }),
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
