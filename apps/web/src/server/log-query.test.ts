import { describe, expect, it } from "vitest";
import { buildLogQuery, parseLogFilters, toLogEntry } from "./log-query";

describe("parseLogFilters", () => {
  it("accepts the known level and source", () => {
    expect(parseLogFilters({ level: "warn", source: "worker" })).toMatchObject({
      level: "warn",
      source: "worker",
    });
  });

  it("drops an unknown level and source", () => {
    expect(parseLogFilters({ level: "info", source: "database" })).toMatchObject({
      level: null,
      source: null,
    });
  });

  it("clamps the limit and trims the search", () => {
    expect(parseLogFilters({ limit: "5000" }).limit).toBe(100);
    expect(parseLogFilters({ limit: "0" }).limit).toBe(1);
    expect(parseLogFilters({ limit: "abc" }).limit).toBe(40);
    expect(parseLogFilters({ q: "  kaputt  " }).q).toBe("kaputt");
  });

  it("accepts only a positive whole cursor", () => {
    expect(parseLogFilters({ before: "42" }).before).toBe(42);
    expect(parseLogFilters({ before: "0" }).before).toBeNull();
    expect(parseLogFilters({ before: "1.5" }).before).toBeNull();
    expect(parseLogFilters({ before: "x" }).before).toBeNull();
  });
});

describe("buildLogQuery", () => {
  it("always reads newest first with one row extra", () => {
    const { text, values } = buildLogQuery(parseLogFilters({}));
    expect(text).toContain("order by l.id desc");
    expect(text).toContain("limit $1");
    expect(text).toContain("left join jobs j on j.id = l.job_id");
    expect(text).toContain('j.state as "jobState"');
    expect(values).toEqual([41]);
  });

  it("binds level, source, search and cursor as values", () => {
    const { text, values } = buildLogQuery(
      parseLogFilters({ level: "error", source: "web", q: "kaputt", before: "42", limit: "10" }),
    );
    expect(text).toContain("l.level = $1");
    expect(text).toContain("l.source = $2");
    expect(text).toContain("l.message ilike $3");
    expect(text).toContain("l.id < $4");
    expect(text).toContain("limit $5");
    expect(values).toEqual(["error", "web", "%kaputt%", 42, 11]);
  });

  it("escapes LIKE wildcards in the search", () => {
    const { values } = buildLogQuery(parseLogFilters({ q: "100%" }));
    expect(values[0]).toBe("%100\\%%");
  });
});

describe("toLogEntry", () => {
  it("converts the row to the API shape", () => {
    const entry = toLogEntry({
      id: "7",
      createdAt: new Date("2026-12-07T12:00:00Z"),
      level: "error",
      source: "web",
      code: "internal",
      ref: "AB12CD34",
      message: "kaputt",
      path: "/api/recipes",
      method: "GET",
      jobId: "11111111-1111-4111-8111-111111111111",
      jobState: "done",
      userName: "Anna Beispiel",
      detail: { stack: "..." },
    });
    expect(entry).toMatchObject({
      id: 7,
      createdAt: "2026-12-07T12:00:00.000Z",
      userName: "Anna Beispiel",
      jobState: "done",
      ref: "AB12CD34",
    });
  });

  it("keeps a missing detail as null", () => {
    const entry = toLogEntry({
      id: 1,
      createdAt: "2026-12-07T12:00:00Z",
      level: "warn",
      source: "worker",
      code: null,
      ref: null,
      message: "x",
      path: null,
      method: null,
      jobId: null,
      jobState: null,
      userName: null,
      detail: null,
    });
    expect(entry.detail).toBeNull();
  });
});
