import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";
import { db } from "@rezeptor/db";
import { env } from "./env";
import { buildAssets } from "./build-info";
import { errorResponse, notFound } from "./errors";
import { recipes } from "./routes/recipes";
import { imports, jobs } from "./routes/imports";
import { ai } from "./routes/ai";
import { search } from "./routes/search";
import { tags } from "./routes/tags";
import { social } from "./routes/social";
import { shopping } from "./routes/shopping";
import { notifications } from "./routes/notifications";
import { accessInviteOpen, accessInvites } from "./routes/access-invites";
import { settings } from "./routes/settings";
import { admin } from "./routes/admin";
import { mediaRoutes } from "./routes/media";
import { preview } from "./preview";
import { serveStatic } from "hono/bun";

export const app = new Hono();

app.use("*", logger((message) => {
  console.log(JSON.stringify({ level: "info", message }));
}));

app.use("*", secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", "https://api.ennio.vip"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", "data:", "blob:", "https:"],
    mediaSrc: ["'self'", "blob:"],
    connectSrc: ["'self'", "https://api.ennio.vip", "https://rezeptor.ennio.vip", env.r2.endpoint || "https://*.r2.cloudflarestorage.com"],
    fontSrc: ["'self'", "data:"],
    frameSrc: ["https://api.ennio.vip"],
    workerSrc: ["'self'", "blob:"],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'", "https://api.ennio.vip"],
  },
  xFrameOptions: "DENY",
  referrerPolicy: "no-referrer",
  permissionsPolicy: { camera: ["self"], microphone: ["self"], geolocation: [] },
}));

app.use("*", async (c, next) => {
  await next();
  c.header("x-robots-tag", "noindex, nofollow, noarchive");
  const path = c.req.path;
  const type = c.res.headers.get("content-type") ?? "";
  const delivered = c.res.status === 200;
  // A hashed client file never changes under its name. Keep it out of every
  // later request. A missing file must not get a year-long cache.
  if (delivered && path.startsWith("/assets/") && (type.includes("javascript") || type.includes("text/css"))) {
    c.header("cache-control", "public, max-age=31536000, immutable");
    return;
  }
  // Icons carry a version query, so a bump is a new cache key.
  if (
    delivered &&
    type.startsWith("image/") &&
    (path === "/icon.svg" ||
      path === "/icon-192.png" ||
      path === "/icon-512.png" ||
      path === "/icon-maskable.svg" ||
      path === "/icon-maskable-512.png" ||
      path === "/apple-touch-icon.png" ||
      path === "/badge-96.png")
  ) {
    c.header("cache-control", "public, max-age=31536000, immutable");
    return;
  }
  // The worker script must be checked on every load. A four-hour cache would
  // keep a new worker away for hours. This runs after the static handler, so
  // the file's default max-age does not win.
  if (path === "/sw.js") {
    c.header("cache-control", "no-cache");
    return;
  }
  // A route that chose its own caching keeps it: the share card is public and
  // a chat app may fetch it long after the message.
  if (c.res.headers.has("cache-control")) return;
  const cache = path.startsWith("/api/")
    ? "private, no-store"
    : path.startsWith("/og/")
      ? "public, max-age=86400"
      : "no-cache";
  c.header("cache-control", cache);
});

app.use("/api/*", cors({
  origin: (origin) => (env.allowedOrigins.includes(origin) ? origin : ""),
  credentials: true,
  allowHeaders: ["authorization", "content-type", "x-link-token"],
  allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  maxAge: 600,
}));

/** Canonical host: any other host answers a 301 for every route except health. */
app.use("*", async (c, next) => {
  const host = (c.req.header("host") ?? "").split(":")[0] ?? "";
  const canonical = env.canonicalHost;
  if (canonical && host && host !== canonical && host !== "localhost" && !host.startsWith("127.") && !host.endsWith(".internal") && !host.startsWith("0.0.0.0")) {
    if (c.req.path === "/healthz") return next();
    const url = new URL(c.req.url);
    url.host = canonical;
    url.protocol = "https:";
    return c.redirect(url.toString(), 301);
  }
  return next();
});

app.get("/healthz", async (c) => {
  try {
    await db()`select 1`;
    return c.json({ ok: true, data: { status: "ok", time: new Date().toISOString() } });
  } catch {
    return c.json({ ok: false, error: "database unavailable", code: "internal" }, 503);
  }
});

/** The client file names of the live build. The update strip reads this. */
app.get("/api/version", async (c) => {
  return c.json({ ok: true, data: { assets: await buildAssets() } });
});

app.get("/robots.txt", (c) => c.text("User-agent: *\nDisallow: /\n"));

app.route("/api/recipes", recipes);
app.route("/api/imports", imports);
app.route("/api/jobs", jobs);
app.route("/api/ai", ai);
app.route("/api/search", search);
app.route("/api", mediaRoutes);
app.route("/api", tags);
/* Redeem answers for an account without a grant. The member routes carry
   their own guard, so this pair can sit next to the other `/api` routers. */
app.route("/api/access-invites", accessInviteOpen);
app.route("/api/access-invites", accessInvites);
app.route("/api", social);
app.route("/api/shopping", shopping);
app.route("/api", notifications);
app.route("/api/settings", settings);
app.route("/api/admin", admin);

app.all("/api/*", () => {
  throw notFound();
});

// Chat crawlers take the metatags from the first HTML answer. These routes
// must come before the static SPA fallback.
app.route("/", preview);

// One process serves the API and the built SPA.
if (env.production) {
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));
}

app.onError(errorResponse);

export default app;
