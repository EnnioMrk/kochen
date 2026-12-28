import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { LookupAddress } from "node:dns";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import { Readability } from "@mozilla/readability";
import { JSDOM } from "jsdom";
import { parseServings, detectBaking } from "@rezeptor/core";
import { JobFailure } from "./errors";
import { renderHtml } from "./imports/render-page";

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 10_000;
/** How long the browser may take to render a page the plain fetch could not read. */
const BROWSER_BUDGET_MS = 9_000;
/** How long the archive lookup and the snapshot may take together. */
const ARCHIVE_BUDGET_MS = 25_000;
const ARCHIVE_API = "https://archive.org/wayback/available";
/** How long the public reader proxy may take to return the page as HTML. */
const READER_BUDGET_MS = 25_000;
const READER_API = "https://r.jina.ai/";

export type FetchVia = "direct" | "browser" | "archive" | "reader";

/** What each fetch path did, written to the operator log when the fetch fails. */
export type FetchTrace = {
  direct?: string;
  browser?: string;
  archive?: string;
  reader?: string;
};

export type FetchedPage = {
  finalUrl: string;
  html: string;
  /** How the page reached the worker. Absent means a plain HTTP fetch. */
  via?: FetchVia;
  /** Archive timestamp in the form YYYYMMDDHHMMSS, set for `via: "archive"`. */
  archivedAt?: string;
};

export type FetchOptions = {
  /**
   * Try a real browser and then a web archive when the site blocks the plain
   * fetch. Off by default: the video paths have their own fallbacks.
   */
  fallback?: boolean;
};

/* ------------------------------------------------------------ SSRF helpers */

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  const a = parts[0] as number;
  const b = parts[1] as number;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51) return true;
  if (a === 203 && b === 0) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpv6(raw: string): boolean {
  const ip = (raw.toLowerCase().split("%")[0] ?? raw).trim();
  if (ip === "::" || ip === "::1") return true;
  if (ip.startsWith("fe8") || ip.startsWith("fe9") || ip.startsWith("fea") || ip.startsWith("feb")) {
    return true;
  }
  if (ip.startsWith("fc") || ip.startsWith("fd")) return true;
  if (ip.startsWith("ff")) return true;
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (dotted?.[1]) return isPrivateIpv4(dotted[1]);
  // ::ffff:7f00:1 (hex-encoded IPv4)
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  if (hex?.[1] && hex[2]) {
    const high = parseInt(hex[1], 16);
    const low = parseInt(hex[2], 16);
    const v4 = `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
    return isPrivateIpv4(v4);
  }
  return false;
}

export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPrivateIpv4(address);
  if (family === 6) return isPrivateIpv6(address);
  return true;
}

type LookupOptions = { family?: number; hints?: number; all?: boolean };
type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/** DNS lookup used by the request itself: rebinding cannot swap in a private IP. */
function guardedLookup(hostname: string, options: LookupOptions, callback: LookupCallback): void {
  lookup(hostname, { all: true, verbatim: true })
    .then((addresses) => {
      const publicAddresses = addresses.filter((entry) => !isPrivateAddress(entry.address));
      if (publicAddresses.length === 0 || publicAddresses.length !== addresses.length) {
        const error: NodeJS.ErrnoException = new Error("ssrf_blocked");
        error.code = "ESSRFBLOCKED";
        callback(error, "", 0);
        return;
      }
      const first = publicAddresses[0];
      if (!first) {
        callback(Object.assign(new Error("ssrf_blocked"), { code: "ESSRFBLOCKED" }), "", 0);
        return;
      }
      if (options.all) callback(null, publicAddresses);
      else callback(null, first.address, first.family);
    })
    .catch((error: NodeJS.ErrnoException) => callback(error, "", 0));
}

/* --------------------------------------------------------------- transport */

type RawResponse = {
  status: number;
  location: string | null;
  contentType: string;
  body: Buffer;
};

function decodeBody(body: Buffer, contentEncoding: string): Buffer {
  const options = { maxOutputLength: MAX_BYTES };
  try {
    if (contentEncoding.includes("br")) return brotliDecompressSync(body, options);
    if (contentEncoding.includes("gzip")) return gunzipSync(body, options);
    if (contentEncoding.includes("deflate")) return inflateSync(body, options);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "ERR_BUFFER_TOO_LARGE" || code === "ERR_OUT_OF_RANGE") {
      throw new JobFailure("limit_exceeded", "Die Seite ist größer als 5 MB und kann nicht gelesen werden.");
    }
    return body;
  }
  return body;
}

function readCapped(stream: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let stopped = false;
    stream.on("data", (chunk: Buffer) => {
      if (stopped) return;
      size += chunk.length;
      if (size > MAX_BYTES) {
        stopped = true;
        stream.destroy();
        reject(
          new JobFailure("limit_exceeded", "Die Seite ist größer als 5 MB und kann nicht gelesen werden."),
        );
        return;
      }
      chunks.push(chunk);
    });
    stream.on("end", () => {
      if (!stopped) resolve(Buffer.concat(chunks));
    });
    stream.on("error", (error) => {
      if (!stopped) reject(error);
    });
  });
}

function requestOnce(
  url: URL,
  deadline: number,
  extraHeaders: Record<string, string> = {},
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      reject(new JobFailure("source_unavailable", "Die Seite hat nicht rechtzeitig geantwortet.", true));
      return;
    }
    const isHttps = url.protocol === "https:";
    const request = isHttps ? httpsRequest : httpRequest;
    const req = request(
      url,
      {
        method: "GET",
        lookup: guardedLookup as never,
        timeout: remaining,
        headers: {
          // Recipe sites answer a bot user agent with 403. A normal browser
          // string is the only way to read the page the member can see.
          "user-agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "accept-language": "de-DE,de;q=0.9,en;q=0.6",
          "accept-encoding": "gzip, deflate, br",
          "cache-control": "no-cache",
          ...extraHeaders,
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const contentType = String(response.headers["content-type"] ?? "");
        const location = response.headers.location ?? null;
        if (status >= 300 && status < 400) {
          response.resume();
          resolve({ status, location, contentType, body: Buffer.alloc(0) });
          return;
        }
        readCapped(response)
          .then((raw) => {
            const encoding = String(response.headers["content-encoding"] ?? "").toLowerCase();
            const body = decodeBody(raw, encoding);
            if (body.byteLength > MAX_BYTES) {
              reject(
                new JobFailure("limit_exceeded", "Die Seite ist größer als 5 MB und kann nicht gelesen werden."),
              );
              return;
            }
            resolve({ status, location, contentType, body });
          })
          .catch(reject);
      },
    );
    req.on("timeout", () => {
      req.destroy(new JobFailure("source_unavailable", "Die Seite hat nicht rechtzeitig geantwortet.", true));
    });
    req.on("error", (error) => {
      if (error instanceof JobFailure) {
        reject(error);
        return;
      }
      const message = error.message.includes("ssrf")
        ? "Die Adresse verweist auf ein internes Netzwerk und wird nicht geladen."
        : "Die Seite konnte nicht geladen werden.";
      reject(new JobFailure("source_unavailable", message, true));
    });
    req.end();
  });
}

function asWebUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new JobFailure("invalid_source", "Die Adresse ist ungültig.");
  }
  assertScheme(url);
  if (url.username || url.password) {
    throw new JobFailure("invalid_source", "Adressen mit Zugangsdaten werden nicht geladen.");
  }
  return url;
}

function assertScheme(url: URL): void {
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new JobFailure("invalid_source", "Es werden nur http- und https-Adressen geladen.");
  }
}

function decodeBodyText(body: Buffer, contentType: string): string {
  const match = /charset=([^;]+)/i.exec(contentType);
  const charset = (match?.[1] ?? "utf-8").trim().replace(/^["']|["']$/g, "") || "utf-8";
  try {
    return new TextDecoder(charset, { fatal: false }).decode(body);
  } catch {
    return body.toString("utf8");
  }
}

function isTextContentType(contentType: string): boolean {
  const type = contentType.toLowerCase();
  return (
    type.includes("text/html") ||
    type.includes("application/xhtml+xml") ||
    type.includes("text/plain") ||
    type.includes("application/xml") ||
    type.includes("text/xml")
  );
}

/** Scheme + DNS check for non-HTTP validated sources such as yt-dlp video URLs. */
export async function assertPublicUrl(raw: string): Promise<URL> {
  const url = asWebUrl(raw);
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const blocked = new JobFailure(
    "invalid_source",
    "Die Adresse verweist auf ein internes Netzwerk und wird nicht geladen.",
  );
  if (isIP(hostname)) {
    if (isPrivateAddress(hostname)) throw blocked;
    return url;
  }
  let addresses: LookupAddress[];
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new JobFailure("source_unavailable", "Die Adresse konnte nicht aufgelöst werden.", true);
  }
  if (addresses.length === 0 || addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw blocked;
  }
  return url;
}

/**
 * One German sentence per refusal. A site that blocks the reader cannot be
 * fetched, but a screenshot of the same page still works, so the text says so
 * and the review offers the screenshot panel.
 */
function statusFailure(status: number): JobFailure {
  if (status === 401 || status === 403) {
    return new JobFailure(
      "source_blocked",
      `Die Seite lässt den Import nicht zu (HTTP ${status}). Bitte lade einen Screenshot des Rezepts hoch.`,
      false,
      { status },
    );
  }
  if (status === 429) {
    return new JobFailure(
      "source_blocked",
      "Die Seite begrenzt gerade die Anfragen (HTTP 429). Bitte warte einen Moment oder lade einen Screenshot hoch.",
      false,
      { status },
    );
  }
  if (status === 404 || status === 410) {
    return new JobFailure("invalid_source", `Die Seite wurde nicht gefunden (HTTP ${status}).`, false, {
      status,
    });
  }
  if (status >= 500) {
    return new JobFailure(
      "source_unavailable",
      `Die Seite ist gerade nicht erreichbar (HTTP ${status}).`,
      true,
      { status },
    );
  }
  return new JobFailure("invalid_source", `Die Seite hat die Anfrage abgelehnt (HTTP ${status}).`, false, {
    status,
  });
}

/** Fetch one recipe page with scheme, DNS, redirect, timeout and size guards. */
async function fetchDirect(rawUrl: string): Promise<FetchedPage> {
  let current = asWebUrl(rawUrl);
  const deadline = Date.now() + TIMEOUT_MS;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await requestOnce(current, deadline);
    if (response.status >= 300 && response.status < 400) {
      if (!response.location) {
        throw new JobFailure("invalid_source", "Die Seite leitet ohne Ziel weiter.");
      }
      if (hop === MAX_REDIRECTS) {
        throw new JobFailure("invalid_source", "Die Seite leitet zu oft weiter.");
      }
      current = asWebUrl(new URL(response.location, current).toString());
      continue;
    }
    if (response.status < 200 || response.status >= 300) {
      throw statusFailure(response.status);
    }
    if (!isTextContentType(response.contentType)) {
      throw new JobFailure("invalid_source", "Die Adresse ist keine lesbare Webseite.");
    }
    return {
      finalUrl: current.toString(),
      html: decodeBodyText(response.body, response.contentType),
      via: "direct",
    };
  }
  throw new JobFailure("invalid_source", "Die Seite leitet zu oft weiter.");
}

const BOT_WALL_TITLE =
  /just a moment|nur einen moment|attention required|access to this page has been denied|access denied|checking your browser|one more step/i;

/**
 * A bot wall can answer 200 with a challenge page. It carries no recipe, so
 * the parsers would fail later with a misleading message. The markers are the
 * ones Cloudflare and PerimeterX put in their challenge pages, not the scripts
 * that ordinary protected pages load.
 */
export function looksBlocked(html: string): boolean {
  const head = html.slice(0, 200_000);
  const title = /<title[^>]*>([\s\S]{0,200}?)<\/title>/i.exec(head)?.[1] ?? "";
  if (BOT_WALL_TITLE.test(title)) return true;
  return /_cf_chl_opt|cf-browser-verification|id="px-captcha"|id='px-captcha'/i.test(head);
}

/**
 * Read the page with the Chromium the image already ships. A few sites accept
 * a real browser where they refuse a plain HTTP client.
 */
function errorLabel(error: unknown): string {
  if (error instanceof JobFailure) return `error:${error.code}`;
  if (error instanceof Error) return `error:${error.name}`;
  return "error";
}

async function fetchWithBrowser(rawUrl: string, trace: FetchTrace): Promise<FetchedPage | null> {
  try {
    const url = await assertPublicUrl(rawUrl);
    const html = await renderHtml(url.toString(), BROWSER_BUDGET_MS);
    if (!html) {
      trace.browser = "empty";
      return null;
    }
    if (html.length < 500) {
      trace.browser = "short";
      return null;
    }
    if (looksBlocked(html)) {
      trace.browser = "blocked";
      return null;
    }
    // Some pages render a shell without the recipe. The archive keeps the
    // full page, so a thin render does not end the attempt.
    const hasRecipe =
      Boolean(parseRecipeJsonLd(html, url.toString())) ||
      Boolean(parseRecipeMicrodata(html, url.toString())) ||
      readableText(html, url.toString()).length >= 2_000;
    if (!hasRecipe) {
      trace.browser = "no_recipe";
      return null;
    }
    trace.browser = "ok";
    return { finalUrl: url.toString(), html, via: "browser" };
  } catch (error) {
    trace.browser = errorLabel(error);
    return null;
  }
}

/** The Wayback snapshot under the plain URL, without the archive's toolbar rewriting. */
export function archiveSnapshotUrl(snapshotUrl: string): string | null {
  const match = /^https?:\/\/web\.archive\.org\/web\/(\d{8,14})(?:[a-z_]+)?\/(.+)$/i.exec(
    snapshotUrl,
  );
  if (!match?.[1] || !match[2]) return null;
  return `https://web.archive.org/web/${match[1]}id_/${match[2]}`;
}

/** The archive answers a burst of imports with 429; short retries clear it. */
const ARCHIVE_RETRY_DELAYS_MS = [1_200, 4_000, 8_000];

async function requestWithRetry(
  url: URL,
  deadline: number,
  extraHeaders: Record<string, string> = {},
): Promise<RawResponse> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= ARCHIVE_RETRY_DELAYS_MS.length; attempt += 1) {
    let response: RawResponse | null = null;
    try {
      response = await requestOnce(url, deadline, extraHeaders);
      lastError = null;
    } catch (error) {
      lastError = error;
      // A timeout or a network fault is transient. Other failures stop here.
      if (!(error instanceof JobFailure) || error.code !== "source_unavailable") throw error;
    }
    if (response && response.status !== 429 && response.status < 500) return response;
    if (attempt === ARCHIVE_RETRY_DELAYS_MS.length) {
      if (response) return response;
      throw lastError ?? new JobFailure("source_unavailable", "Die Seite hat nicht rechtzeitig geantwortet.", true);
    }
    const delay = ARCHIVE_RETRY_DELAYS_MS[attempt] as number;
    if (Date.now() + delay >= deadline) {
      if (response) return response;
      throw lastError ?? new JobFailure("source_unavailable", "Die Seite hat nicht rechtzeitig geantwortet.", true);
    }
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw lastError ?? new JobFailure("source_unavailable", "Die Seite hat nicht rechtzeitig geantwortet.", true);
}

/**
 * Read a recent archived copy. A recipe that blocks every direct reader is
 * still a public page, and popular recipes have a snapshot. The member sees a
 * warning, so an old copy is never passed off as the live page.
 */
async function fetchFromArchive(
  rawUrl: string,
  trace: FetchTrace,
): Promise<{ html: string; archivedAt: string } | null> {
  try {
    const deadline = Date.now() + ARCHIVE_BUDGET_MS;
    // No timestamp: with one, the API answers an empty snapshot list.
    const api = `${ARCHIVE_API}?url=${encodeURIComponent(rawUrl)}`;
    const listing = await requestWithRetry(new URL(api), deadline);
    if (listing.status !== 200) {
      trace.archive = `listing_http_${listing.status}`;
      return null;
    }
    const body = JSON.parse(decodeBodyText(listing.body, listing.contentType)) as {
      archived_snapshots?: { closest?: { available?: boolean; status?: string; timestamp?: string; url?: string } };
    };
    const closest = body.archived_snapshots?.closest;
    if (!closest?.available || closest.status !== "200" || !closest.url || !closest.timestamp) {
      trace.archive = "no_snapshot";
      return null;
    }
    const snapshot = archiveSnapshotUrl(closest.url);
    if (!snapshot) {
      trace.archive = "bad_snapshot_url";
      return null;
    }
    const response = await requestWithRetry(new URL(snapshot), deadline);
    if (response.status !== 200) {
      trace.archive = `snapshot_http_${response.status}`;
      return null;
    }
    if (!isTextContentType(response.contentType)) {
      trace.archive = "snapshot_not_text";
      return null;
    }
    const html = decodeBodyText(response.body, response.contentType);
    if (html.length < 500) {
      trace.archive = "snapshot_short";
      return null;
    }
    if (looksBlocked(html)) {
      trace.archive = "snapshot_blocked";
      return null;
    }
    trace.archive = "ok";
    return { html, archivedAt: closest.timestamp };
  } catch (error) {
    trace.archive = errorLabel(error);
    return null;
  }
}

/**
 * Read a blocked live page through the public reader proxy. Some sites (REWE
 * among them) challenge every datacenter IP at Cloudflare. The reader fetches
 * the page from its own browser and returns the original HTML, so JSON-LD and
 * microdata parse as usual. The recipe keeps the address the member gave.
 */
async function fetchFromReader(
  rawUrl: string,
  trace: FetchTrace,
): Promise<{ html: string } | null> {
  try {
    const url = await assertPublicUrl(rawUrl);
    const deadline = Date.now() + READER_BUDGET_MS;
    const readerUrl = new URL(`${READER_API}${url.toString()}`);
    const response = await requestWithRetry(readerUrl, deadline, {
      "x-respond-with": "html",
      accept: "text/html,application/xhtml+xml,*/*;q=0.8",
    });
    if (response.status !== 200) {
      trace.reader = `http_${response.status}`;
      return null;
    }
    const html = decodeBodyText(response.body, response.contentType);
    if (html.length < 500 || !html.includes("<")) {
      trace.reader = "short";
      return null;
    }
    if (looksBlocked(html)) {
      trace.reader = "blocked";
      return null;
    }
    trace.reader = "ok";
    return { html };
  } catch (error) {
    trace.reader = errorLabel(error);
    return null;
  }
}

const FALLBACK_CODES = new Set(["source_blocked", "source_unavailable"]);

/**
 * Fetch one recipe page with scheme, DNS, redirect, timeout and size guards.
 *
 * With `fallback`, a blocked or unreachable page is read a second time by a
 * real browser, then from a web archive, then through a public reader proxy.
 * The archive copy keeps the original address as `finalUrl`, so the recipe
 * points at the page the member gave.
 */
export async function fetchPage(
  rawUrl: string,
  options: FetchOptions = {},
): Promise<FetchedPage> {
  const trace: FetchTrace = {};
  let blocker: JobFailure | null = null;
  try {
    const page = await fetchDirect(rawUrl);
    if (!looksBlocked(page.html)) return page;
    trace.direct = "challenge";
    blocker = new JobFailure(
      "source_blocked",
      "Die Seite verlangt eine Browser-Prüfung. Bitte lade einen Screenshot des Rezepts hoch.",
      false,
      { status: 200, reason: "challenge" },
    );
    if (!options.fallback) throw blocker;
  } catch (error) {
    if (!(error instanceof JobFailure)) throw error;
    if (!options.fallback || !FALLBACK_CODES.has(error.code)) throw error;
    const status = error.detail?.status;
    trace.direct = typeof status === "number" ? `http_${status}` : error.code;
    blocker = error;
  }

  const rendered = await fetchWithBrowser(rawUrl, trace);
  if (rendered) return rendered;

  const archived = await fetchFromArchive(rawUrl, trace);
  if (archived) {
    return { finalUrl: rawUrl, html: archived.html, via: "archive", archivedAt: archived.archivedAt };
  }

  const read = await fetchFromReader(rawUrl, trace);
  if (read) {
    return { finalUrl: rawUrl, html: read.html, via: "reader" };
  }

  throw new JobFailure(
    blocker?.code ?? "source_blocked",
    blocker?.message ?? "Die Seite ließ sich nicht laden.",
    blocker?.retryable ?? false,
    { ...(blocker?.detail ?? {}), fetch: trace },
  );
}

/* ------------------------------------------------------------ JSON-LD parse */

function collectJsonLd(value: unknown, out: Record<string, unknown>[]): void {
  if (Array.isArray(value)) {
    for (const entry of value) collectJsonLd(entry, out);
    return;
  }
  if (!value || typeof value !== "object") return;
  const node = value as Record<string, unknown>;
  out.push(node);
  const graph = node["@graph"];
  if (graph) collectJsonLd(graph, out);
  const main = node.mainEntity;
  if (main) collectJsonLd(main, out);
}

function isRecipeNode(node: Record<string, unknown>): boolean {
  const type = node["@type"];
  if (typeof type === "string") return type.toLowerCase() === "recipe";
  if (Array.isArray(type)) {
    return type.some((entry) => typeof entry === "string" && entry.toLowerCase() === "recipe");
  }
  return false;
}

function instructionSteps(value: unknown): string[] {
  if (typeof value === "string") {
    return value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }
  if (Array.isArray(value)) return value.flatMap((entry) => instructionSteps(entry));
  if (value && typeof value === "object") {
    const item = value as Record<string, unknown>;
    if (item.itemListElement) return instructionSteps(item.itemListElement);
    if (typeof item.text === "string" && item.text.trim()) return [item.text.trim()];
    if (typeof item.name === "string" && item.name.trim()) return [item.name.trim()];
  }
  return [];
}

function stringList(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap((entry) => stringList(entry));
  return [];
}

function firstImage(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = firstImage(entry);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === "object") {
    const url = (value as Record<string, unknown>).url;
    if (typeof url === "string") return url;
  }
  return null;
}

export type JsonLdRecipe = {
  draft: Record<string, unknown>;
  rawText: string;
  sourceLang: string | null;
};

/**
 * Read the first schema.org Recipe node. Most recipe sites carry the full
 * recipe here, which is exact and free (no extraction call).
 *
 * The node names no tag: keywords, category and cuisine describe the page, not
 * the dish. The job names the tags with the model, as it does for a video.
 */
export function parseRecipeJsonLd(html: string, pageUrl: string): JsonLdRecipe | null {
  let dom: JSDOM;
  try {
    dom = new JSDOM(html, { url: pageUrl });
  } catch {
    return null;
  }
  const document = dom.window.document;
  const nodes: Record<string, unknown>[] = [];
  for (const script of Array.from(document.querySelectorAll('script[type="application/ld+json"]'))) {
    const raw = script.textContent?.trim();
    if (!raw) continue;
    try {
      collectJsonLd(JSON.parse(raw) as unknown, nodes);
    } catch {
      // Broken JSON-LD on one script must not lose the page.
    }
  }
  const recipe = nodes.find(isRecipeNode);
  if (!recipe) return null;

  const title = typeof recipe.name === "string" ? recipe.name : "";
  const description = typeof recipe.description === "string" ? recipe.description : null;
  const yields = recipe.recipeYield;
  const yieldReading = parseServings(yields);
  const sourceLang =
    typeof recipe.inLanguage === "string"
      ? recipe.inLanguage.slice(0, 16)
      : Array.isArray(recipe.inLanguage) && typeof recipe.inLanguage[0] === "string"
        ? (recipe.inLanguage[0] as string).slice(0, 16)
        : null;

  const bodyText = (document.body?.textContent ?? "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 200_000);

  const stepTexts = instructionSteps(recipe.recipeInstructions);
  // A listing page can carry a Recipe node with ingredients but no instructions
  // and no yield ("…: 1482 recipes"). That is no recipe.
  if (stepTexts.length === 0 && !yieldReading) return null;
  // Baking data only when the source itself states it; detection is conservative.
  const baking = detectBaking(...stepTexts, description ?? "");

  return {
    draft: {
      title,
      description,
      servings: yieldReading?.servings ?? null,
      servingsNote: yieldReading?.range ? `${yieldReading.range[0]}–${yieldReading.range[1]}` : null,
      bakingTemperature: baking.bakingTemperature,
      bakingTime: baking.bakingTime,
      ingredients: stringList(recipe.recipeIngredient),
      steps: stepTexts,
      sourceLang,
      sourceUrl: pageUrl,
      rawText: bodyText,
      image: firstImage(recipe.image),
      totalTime: typeof recipe.totalTime === "string" ? recipe.totalTime : null,
    },
    rawText: bodyText,
    sourceLang,
  };
}

/* ------------------------------------------------------------- Microdata */

/** The text of each line of a wrapper, whether it breaks on `<li>` or `<br>`. */
function elementLines(element: Element): string[] {
  if (element.querySelector("br")) {
    const clone = element.cloneNode(true) as Element;
    for (const br of Array.from(clone.querySelectorAll("br"))) br.replaceWith("\n");
    return (clone.textContent ?? "")
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean);
  }
  return [];
}

function microdataValues(scope: Element, property: string): string[] {
  const values: string[] = [];
  for (const element of Array.from(scope.querySelectorAll(`[itemprop="${property}"]`))) {
    // A page may put the whole list in one wrapper. One `<li>` or one `<br>`-line
    // is one value; the attribute content wins when the element has one.
    const content = element.getAttribute("content");
    if (content) {
      values.push(content.replace(/\s+/g, " ").trim());
      continue;
    }
    const items = Array.from(element.querySelectorAll("li")).filter(
      (item) => !item.querySelector("li"),
    );
    if (items.length >= 2) {
      for (const item of items) {
        const text = (item.textContent ?? "").replace(/\s+/g, " ").trim();
        if (text) values.push(text);
      }
      continue;
    }
    const lines = elementLines(element);
    if (lines.length >= 2) {
      values.push(...lines);
      continue;
    }
    const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text) values.push(text);
  }
  return [...new Set(values)];
}

function microdataSteps(scope: Element): string[] {
  const steps: string[] = [];
  for (const node of Array.from(scope.querySelectorAll('[itemprop="recipeInstructions"]'))) {
    // One list item is one step. A wrapper that carries the property itself
    // (`<ol itemprop="step">`) would otherwise repeat the whole list as a step.
    let items: Element[] = Array.from(node.querySelectorAll("li")).filter(
      (item) => !item.querySelector("li"),
    );
    if (items.length === 0) {
      items = Array.from(node.querySelectorAll('[itemprop="text"], [itemprop="step"]'));
    }
    if (items.length === 0) {
      // A paragraph per step is common when the page marks no list.
      const paragraphs = Array.from(node.querySelectorAll("p")).filter(
        (item) => !item.querySelector("p"),
      );
      items = paragraphs.length >= 2 ? paragraphs : [node];
    }
    for (const item of items) {
      const text = (item.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text) steps.push(text);
    }
  }
  return [...new Set(steps)];
}

/**
 * Read a schema.org Recipe marked up as microdata. Older recipe pages carry
 * no ld+json and Readability drops their ingredient list; the markup is exact
 * and needs no model call. Returns the same shape as the JSON-LD parser.
 */
export function parseRecipeMicrodata(html: string, pageUrl: string): JsonLdRecipe | null {
  let dom: JSDOM;
  try {
    dom = new JSDOM(html, { url: pageUrl });
  } catch {
    return null;
  }
  const document = dom.window.document;
  let scope: Element | null =
    Array.from(document.querySelectorAll("[itemscope][itemtype]")).find((element) =>
      /(^|[/:])recipe$/i.test((element.getAttribute("itemtype") ?? "").trim()),
    ) ?? null;
  // Some pages mark the properties without the itemscope wrapper. Two
  // `recipeIngredient` nodes name the page as a recipe on their own.
  if (!scope && document.querySelectorAll('[itemprop="recipeIngredient"]').length >= 2) {
    scope = document.documentElement;
  }
  if (!scope) return null;

  const ingredients = [
    ...microdataValues(scope, "recipeIngredient"),
    ...microdataValues(scope, "ingredients"),
  ];
  const steps = microdataSteps(scope);
  if (ingredients.length === 0 && steps.length === 0) return null;
  // The same listing guard as on the JSON-LD path.
  if (steps.length === 0 && !parseServings(microdataValues(scope, "recipeYield")[0] ?? null)) return null;

  const heading = (document.querySelector("h1")?.textContent ?? "").replace(/\s+/g, " ").trim();
  const title =
    scope === document.documentElement
      ? heading || (microdataValues(scope, "name")[0] ?? "")
      : (microdataValues(scope, "name")[0] ?? heading);
  const description = microdataValues(scope, "description")[0] ?? null;
  const yieldValue = microdataValues(scope, "recipeYield")[0] ?? null;
  const yieldReading = parseServings(yieldValue);
  const sourceLang = (document.documentElement.lang || "").trim().slice(0, 16) || null;
  const stepTexts = steps;
  const baking = detectBaking(...stepTexts, description ?? "");
  const imageElement = scope.querySelector('[itemprop="image"]');

  const bodyText = (document.body?.textContent ?? "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 200_000);

  return {
    draft: {
      title,
      description,
      servings: yieldReading?.servings ?? null,
      servingsNote: yieldReading?.range ? `${yieldReading.range[0]}–${yieldReading.range[1]}` : null,
      bakingTemperature: baking.bakingTemperature,
      bakingTime: baking.bakingTime,
      ingredients,
      steps: stepTexts,
      sourceLang,
      sourceUrl: pageUrl,
      rawText: bodyText,
      image: imageElement
        ? (imageElement.getAttribute("content") ?? imageElement.getAttribute("src") ?? null)
        : null,
      totalTime:
        scope.querySelector('[itemprop="totalTime"]')?.getAttribute("content") ??
        microdataValues(scope, "totalTime")[0] ??
        null,
    },
    rawText: bodyText,
    sourceLang,
  };
}

/* ------------------------------------------------------------- Readability */

/** Readable article text for the model fallback path. */
export function readableText(html: string, pageUrl: string): string {
  let dom: JSDOM;
  try {
    dom = new JSDOM(html, { url: pageUrl });
  } catch {
    return "";
  }
  const document = dom.window.document;
  try {
    const article = new Readability(document.cloneNode(true) as Document).parse();
    const text = (article?.textContent ?? "").replace(/[ \t]+/g, " ").trim();
    if (text.length >= 40) return text.slice(0, 200_000);
  } catch {
    // Fall through to the body text.
  }
  return (document.body?.textContent ?? "").replace(/[ \t]+/g, " ").trim().slice(0, 200_000);
}

/* -------------------------------------------------- recipe-specific text */

/**
 * Plugin classes that carry an ingredient list outside the article body.
 * Readability is article-oriented and drops a sidebar ingredient list, which
 * leaves the model with names and no amounts.
 */
const RECIPE_INGREDIENT_SELECTORS = [
  ".wprm-recipe-ingredient",
  ".tasty-recipes-ingredients li",
  ".recipe-ingredients li",
  "#ingredients li",
];

const COMMENT_SELECTORS = ["#comments", ".comments", '[id*="comment" i]', ".comment-list", ".commentlist"];

function stripComments(document: Document): void {
  for (const selector of COMMENT_SELECTORS) {
    for (const node of Array.from(document.querySelectorAll(selector))) node.remove();
  }
}

function pluginIngredientLines(document: Document): string[] {
  const lines: string[] = [];
  for (const selector of RECIPE_INGREDIENT_SELECTORS) {
    for (const node of Array.from(document.querySelectorAll(selector))) {
      const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text && text.length <= 200) lines.push(text);
    }
    if (lines.length >= 3) break;
  }
  return [...new Set(lines)].slice(0, 120);
}

/**
 * Text for the model when the page has no structured recipe.
 *
 * The comment thread is removed first: a reader that picks "Kommentarer …"
 * gives the model a discussion, not a recipe. A plugin ingredient list that
 * Readability drops is merged back in front of the article text, so the model
 * sees the amounts the page states. The result is capped like every source.
 */
export function recipeText(html: string, pageUrl: string): string {
  let dom: JSDOM;
  try {
    dom = new JSDOM(html, { url: pageUrl });
  } catch {
    return "";
  }
  const document = dom.window.document;
  stripComments(document);
  const ingredients = pluginIngredientLines(document);

  let text = "";
  try {
    const article = new Readability(document.cloneNode(true) as Document).parse();
    text = (article?.textContent ?? "").replace(/[ \t]+/g, " ").trim();
  } catch {
    // Fall through to the body text.
  }
  if (text.length < 40) {
    text = (document.body?.textContent ?? "").replace(/[ \t]+/g, " ").trim();
  }

  if (ingredients.length > 0) {
    const lower = text.toLowerCase();
    // A line is present when its first 40 characters appear: an amount that
    // the article rewrote would otherwise duplicate the whole list.
    const missing = ingredients.filter((line) => !lower.includes(line.toLowerCase().slice(0, 40)));
    if (missing.length > 0) text = `${missing.join("\n")}\n\n${text}`;
  }
  return text.slice(0, 200_000);
}
