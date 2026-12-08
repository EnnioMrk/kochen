import { execFile } from "node:child_process";
import { env } from "../config";

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MAX_BYTES = 12 * 1024 * 1024;

/**
 * Chromium takes a few hundred megabytes per page. The worker imports several
 * sources at once, so no more than two pages render at the same time.
 */
const MAX_CONCURRENT = 2;
let active = 0;
const waiting: Array<() => void> = [];

async function acquire(): Promise<void> {
  if (active < MAX_CONCURRENT) {
    active += 1;
    return;
  }
  // `release` hands its slot over: the waiter does not raise the count again.
  await new Promise<void>((resolve) => waiting.push(resolve));
}

function release(): void {
  const next = waiting.shift();
  if (next) next();
  else active -= 1;
}

/**
 * A page after its JavaScript ran, read with the Chromium the image already
 * ships for PDF export. Instagram and TikTok answer a plain HTTP client with a
 * login wall or an empty shell; their public embed pages do render. The same
 * browser reads recipe pages that answer a plain client with a bot wall.
 */
export async function renderHtml(url: string, budgetMs = 9000): Promise<string | null> {
  const args = [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--hide-scrollbars",
    "--mute-audio",
    // A page that checks for automation rejects the flag and the default
    // Client Hints of a headless browser; the strings below are a normal
    // desktop Chrome.
    "--disable-blink-features=AutomationControlled",
    "--lang=de-DE",
    "--accept-lang=de-DE,de;q=0.9,en;q=0.8",
    "--window-size=1440,900",
    "--dump-dom",
    `--virtual-time-budget=${budgetMs}`,
    `--user-agent=${UA}`,
    url,
  ];
  await acquire();
  try {
    return await new Promise((resolve) => {
      execFile(
        env.chromiumPath,
        args,
        { timeout: budgetMs + 8_000, maxBuffer: MAX_BYTES, encoding: "utf8" },
        (error, stdout) => {
          if (error || !stdout) {
            resolve(null);
            return;
          }
          resolve(stdout);
        },
      );
    });
  } finally {
    release();
  }
}
