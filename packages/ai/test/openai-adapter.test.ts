import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { AiExtractionError } from "../src/provider";
import { createProvider, jsonBody } from "../src/gemini";

/**
 * The OpenAI-compatible adapter must survive what real models send: prose
 * around the JSON, a broken object, and an empty answer. It repairs once, then
 * reports `extraction_failed` — never a raw SyntaxError.
 */
describe("openai adapter", () => {
  let server: Server;
  let answers: string[] = [];
  let calls = 0;
  let lastBody = "";
  const saved = { ...process.env };

  beforeEach(async () => {
    answers = [];
    calls = 0;
    server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => {
        body += String(chunk);
      });
      request.on("end", () => {
        calls += 1;
        lastBody = body;
        response.setHeader("content-type", "application/json");
        response.end(
          JSON.stringify({ choices: [{ message: { content: answers.shift() ?? "" } }] }),
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    process.env.AI_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test-key";
    process.env.OPENAI_BASE_URL = `http://127.0.0.1:${port}`;
    process.env.OPENAI_MODEL = "test-model";
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    process.env = { ...saved };
  });

  afterAll(() => {
    process.env = saved;
  });

  const translate = async (): Promise<unknown> => {
    const provider = createProvider();
    return provider.translateRecipe({
      title: "Kanelbullar",
      description: null,
      ingredients: ["50 g jäst"],
      steps: ["Låt degen jäsa."],
      sourceLang: "sv",
    });
  };

  it("reads a JSON object that sits behind prose and a fence", async () => {
    answers = ['Hier ist die Antwort:\n```json\n{"title":"Zimtschnecken","ingredients":["50 g Hefe"],"steps":["Teig gehen lassen."]}\n```'];
    const result = (await translate()) as { title: string };
    expect(result.title).toBe("Zimtschnecken");
    expect(calls).toBe(1);
  });

  it("retries once when the answer is not JSON", async () => {
    answers = ["{oops", '{"title":"Zimtschnecken","ingredients":["50 g Hefe"],"steps":["Teig gehen lassen."]}'];
    const result = (await translate()) as { title: string };
    expect(result.title).toBe("Zimtschnecken");
    expect(calls).toBe(2);
  });

  it("retries once when the answer is empty", async () => {
    answers = ["", '{"title":"Zimtschnecken","ingredients":["50 g Hefe"],"steps":["Teig gehen lassen."]}'];
    const result = (await translate()) as { title: string };
    expect(result.title).toBe("Zimtschnecken");
    expect(calls).toBe(2);
  });

  it("reports extraction_failed after two bad answers, never a SyntaxError", async () => {
    answers = ["{oops", "still not json"];
    await expect(translate()).rejects.toBeInstanceOf(AiExtractionError);
    expect(calls).toBe(2);
  });

  it("asks for the read source text and keeps it in the draft", async () => {
    answers = [
      JSON.stringify({
        title: "Pfannkuchen",
        ingredients: [{ name: "Mehl", amount: 200, unit: "g" }],
        steps: [{ text: "Alles mischen." }],
        rawText: "Pfannkuchen\n200 g Mehl\nAlles mischen.",
      }),
    ];
    const result = await createProvider().extractRecipe({
      images: [{ data: "AAAA", mime: "image/jpeg" }],
    });
    expect(lastBody).toContain("rawText");
    expect(result.draft.rawText).toBe("Pfannkuchen\n200 g Mehl\nAlles mischen.");
  });
});

describe("json body", () => {
  it("cuts prose before and after the object", () => {
    expect(jsonBody('Sure!\n{"a":1}\nDone.')).toBe('{"a":1}');
    expect(jsonBody("```json\n{\"a\":1}\n```")).toBe('{"a":1}');
    expect(jsonBody('{"a":1}')).toBe('{"a":1}');
  });
});
