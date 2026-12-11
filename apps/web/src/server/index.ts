import { app } from "./app";
import { startImageBackfill } from "./card-backfill";
import { env } from "./env";

// Bun picks up the default export and serves it.
export default {
  port: env.port,
  fetch: app.fetch,
  idleTimeout: 60,
};

console.log(
  JSON.stringify({
    level: "info",
    message: "rezeptor_started",
    port: env.port,
    production: env.production,
    devAuth: env.devAuth,
  }),
);

startImageBackfill();
