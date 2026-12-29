# Rezeptor — Technology Decisions

Deep dive per concern. Each section gives the choice, the reason, the rejected
alternatives and the risk.

Version 1. German UI only.

## 0. Ground truth

These facts are verified against the live platform and the `portfolio` source.

- `ennio.vip` runs a shared account service at `https://api.ennio.vip/v1`.
- Session cookie: `ennio_session`, `HttpOnly`, `Secure`, `SameSite=Lax`,
  `Domain=.ennio.vip`. Every `*.ennio.vip` host sends it.
- The drop-in client is `https://api.ennio.vip/v1/auth.js`
  (`window.EnnioAuth`). It draws the login sheet, the access-request sheet and
  fills `[data-ennio-*]` nodes.
- A subpage asks for a short JWT: `EnnioAuth.token("kochen")`.
  Claims: `sub`, `email`, `name`, `role`, `projects`, `iss`, `aud`, `exp`.
  Lifetime 5 minutes. Ed25519. `aud` is the project slug.
- The token `name` is not a display name. On first open the app asks for a
  first and last name (`users.first_name`, `users.last_name`) and derives
  `users.name` from them. The name is not public.
- Signup sends only the first name to the platform. The last name stays in
  this browser until the account can save its name in rezeptor.
- The backend verifies the token with the public key from
  `https://api.ennio.vip/v1/.well-known/jwks.json` (kid `ennio-1`). No round
  trip per request.
- Access is a platform grant. The operator answers requests in the
  `ennio.vip` admin. `projects` in the token lists the granted slugs.
- `kochen` is not yet a registered project. `GET /v1/projects/kochen` answers
  404. Registration is a setup task: slug `kochen`, `requires_auth = true`,
  `gated = true`, subdomain `rezeptor.ennio.vip`.
- The API allows the origin `https://rezeptor.ennio.vip` with credentials.
- Wildcard `*.ennio.vip` still points to the old server. A new subdomain
  needs an explicit proxied A record to `84.247.128.111`.

Hosts:

- `rezeptor.ennio.vip` is the canonical host. All links, QR codes, private
  links and tokens use it.
- `rezepte.ennio.vip` and `kochen.ennio.vip` stay available and answer a 301
  redirect to the canonical host. The old addresses keep working. The redirect
  runs in the app (host check), so all hosts share one deployment and one
  cookie.

Consequence: Rezeptor builds no login, no signup and no access-request list.
The platform owns them.

## 1. Shape

```
phone / tablet / laptop
  React PWA  ──Bearer JWT──►  rezeptor.ennio.vip  (Bun + Hono)
      │                          │        │
      │                          │        └── Postgres (Dokploy service)
      │                          └──────────► R2 (media)
      │
      └── auth.js overlay ──► api.ennio.vip (session, token, grants)

  worker (Node 22)  ──►  Postgres jobs  ──►  AI, ffmpeg, yt-dlp, sharp, web-push, Chromium
```

Two images from one repository: `web` (static files + API) and `worker`
(media and AI jobs). One database. No Redis. No second service to operate.

## 2. Runtime and language

**Decision:** TypeScript everywhere. Bun for `web`, Node 22 for `worker`.

- One language removes duplicate models and contracts. The platform already
  uses Bun + Hono + Drizzle + Postgres, so the team pattern carries over.
- Bun serves the built SPA and the API from one process. Static files, HTTP
  and Postgres are its strong path.
- The worker runs on Node 22. `sharp`, Playwright and `yt-dlp` are Node-first.
  Playwright under Bun is not a supported target. Reliability wins over one
  runtime.
- Shared packages: `db` (schema and queries), `contracts` (Zod), `core`
  (units, ratings, diff, filter compiler), `ai` (prompts and providers).

**Rejected:** Next.js (no SEO, no SSR need, extra server runtime); Python
service (a second language for one AI path, when hosted models do the work);
Go (no gain at this size).

**Risk:** Two runtimes. Mitigation: one shared `core` package, the same
Vitest suite, and one `docker build` target per runtime.

## 3. Frontend

**Decision:** React 19 + TypeScript + Vite + React Router + TanStack Query +
Tailwind CSS v4 + Radix primitives (shadcn style) + `lucide-react` icons.

- SPA. The app is behind a login, has no public page and no SEO. Server
  rendering adds a second render path for zero benefit.
- TanStack Query owns server state: caching, retries, invalidation, polling
  for import jobs. No global store for server data.
- Local cooking state (checked steps, active timers, chosen view) lives in a
  small `useReducer` context, saved to `sessionStorage` so a reload does not
  lose the session.
- Forms: React Hook Form + Zod. One schema, shared with the API.
- German only: no i18n framework. One `de.ts` dictionary, `Intl` for numbers,
  dates and plurals (`de-DE`, `Europe/Berlin`). A string table keeps the
  `localize` path open.
- Styling: Tailwind tokens in CSS variables. Print styles live in the same
  stylesheet (see §13).
- Updates: client files carry a content hash in the file name. The session
  answer (`/api/me`) carries the live names, so the first check costs no
  request. A second check reads `/api/version` every 5 minutes and when the app
  returns to the foreground. The page compares its own script and style names
  with that answer. A reload strip shows only when the client bundle is older.
  A change to the server, the worker, the docs or the manifest does not raise
  it.

**Rejected:** Next.js; Redux (no need); component libraries with their own
design language (the app must look like one product); runtime i18n.

**Risk:** iOS Safari is the strictest target. Test on a real iPhone, not only
in an emulator.

## 4. API layer

**Decision:** Hono on Bun. Zod validators. Hono RPC client (`hc`) for typed
calls. Plain routes for upload, print, push and webhooks.

- Hono is the platform stack. It is small, fast and runs on Bun.
- Hono RPC gives end-to-end types without a second protocol. Plain `fetch`
  routes stay for binary and streaming responses.
- Every route returns one envelope: `{ ok, data }` or `{ ok, error, code }`,
  same as the platform.
- Errors carry a stable `code` (for example `ai_unavailable`,
  `limit_exceeded`, `not_member`). The UI maps codes to German text.
- Auth middleware runs on every `/api/*` route:
  1. Read `Authorization: Bearer`.
  2. Verify Ed25519 with cached JWKS (`jose`), check `aud === "kochen"`,
     `exp`, `iss`.
  3. Accept `projects.includes("kochen")` or `role` owner/admin.
  4. Upsert the local `users` row by `sub`.
  Reject with 401 (no or bad token) or 403 (no grant).
- A second policy module `canView(user, recipe)` decides visibility. No route
  builds its own visibility query.

**Rejected:** tRPC (another layer when Hono already types the client); GraphQL
(one client, no need); cookie auth for the API (the platform cookie is
`SameSite=Lax` and shared; a bearer JWT is explicit and aud-scoped).

**Risk:** A 5-minute token expires mid-action. The client refreshes at 4
minutes and retries one 401 once.

## 5. Data layer

**Decision:** PostgreSQL 17 (Dokploy service) + Drizzle for queries + plain SQL
migrations.

- Relational data with chains, ratings and grants. Postgres handles the
  recursive rating rule in one query.
- Drizzle matches the platform. Hand-written SQL for constraints, triggers and
  recursive CTEs; Drizzle for ordinary reads and writes.
- `pg_trgm` for tag similarity ("no old tag fits") and typo tolerance.
- No vector database. The AI filter compiles to SQL over tags and ratings.
  Embeddings add cost and a second index for no V1 requirement.
- One database, one backup job.

### Core tables (sketch)

```
users(id, platform_sub unique, email, name, first_name, last_name,
      role, deleted_at)
recipes(id, owner_id, title, description, servings, servings_max, source_type, source_url,
        raw_text, transcript, original_lang, visibility,
        baking_temperature, baking_time,
        parent_id, root_id, depth, forked_at,
        archived_at, deleted_at, created_at, updated_at)
recipe_ingredients(id, recipe_id, position, amount numeric, unit_id,
                   name, note, lineage_key)
recipe_steps(id, recipe_id, position, text, duration_s, lineage_key)
units(id, key, label, dimension, factor, round_step, merge_group)
tags(id, slug, label, genus)
recipe_tags(recipe_id, tag_id, confirmed_by, weight)
images(id, recipe_id, r2_key, width, height, kind, position)
cook_events(id, user_id, recipe_id, cooked_at)
ratings(user_id, recipe_id, stars numeric(2,1), updated_at,
        unique(user_id, recipe_id))
comments(id, recipe_id, author_id, parent_id, body, created_at, deleted_at)
private_links(id, recipe_id, token_hash unique, token_enc, created_by, revoked_at)
friendships(user_low, user_high, status, requested_by, created_at)
friend_invites(id, owner_id, token_hash, expires_at, used_at)
notifications(id, user_id, kind, payload jsonb, read_at, created_at, dedupe_key)
push_subscriptions(id, user_id, endpoint, keys jsonb, ua, failed_at)
jobs(id, kind, payload jsonb, state, run_at, attempts, locked_at, last_error)
app_settings(key, value)
```

Rules that live in the database, not only in code:

- `ratings.stars` in `(0.5, 1, ..., 5)`; one row per user and recipe.
- A rating needs a cook. Enforce in the same transaction, and by a trigger
  that rejects a rating without `cook_events`.
- Delete is `archived_at` or `deleted_at`. A deleted recipe stays in the trash
  for 7 days. Then a purge hard-deletes it with its rows.
- `cook_events` is append-only for updates. `count` and `last_cooked` are a
  view or a maintained summary. A recipe purge may delete its events. A member
  may delete all own events for a recipe to take the mark back; the own rating
  goes in the same transaction.
- `recipes.root_id` and `depth` are set at fork; the chain is a recursive CTE
  on `parent_id`.
- Delete is `archived_at` or `deleted_at`. A deleted recipe stays in the trash
  for 7 days. Then a purge hard-deletes it with its rows.

### Snapshots and diff

At fork, copy the recipe, its ingredients and its steps. Every copied line
keeps `lineage_key` of the source line. New lines get a new key.

- Diff = join on `lineage_key`, then compare amount, unit, name and note per
  ingredient; text and duration per step. Lines missing on one side are added
  or removed. Order change is a move, not a change.
- The variation is independent by construction: it owns its rows.
- The diff view compares the variation with the current predecessor. A banner
  shows "predecessor changed since this fork" when the predecessor's
  `updated_at` is newer than `forked_at`.

### Rating chain rule

One recursive CTE walks `parent_id` from the recipe up. It takes the first
rating of the chosen person it finds. No person outside the chain is read.

```
WITH RECURSIVE chain(id, parent_id, depth) AS (
  SELECT id, parent_id, 0 FROM recipes WHERE id = $recipe
  UNION ALL
  SELECT r.id, r.parent_id, c.depth + 1
  FROM recipes r JOIN chain c ON r.id = c.parent_id
)
SELECT ra.stars
FROM chain c JOIN ratings ra ON ra.recipe_id = c.id AND ra.user_id = $person
ORDER BY c.depth
LIMIT 1;
```

The filter uses the same function. The AI never computes this rule.

### Visibility

| Viewer | Private recipe | Non-private recipe |
| --- | --- | --- |
| Owner | read, write | read, write |
| Friend | no | read, comment |
| Member | no | read |
| Member with a private link | no (link cannot open it) | read, comment |

Every non-private recipe is visible to every member. Rezeptor never returns a
private recipe to a non-owner. Not by link, not by search, not by count.

## 6. Auth and access

**Decision:** platform session + 5-minute project JWT. No local passwords.

Client:

```html
<script src="https://api.ennio.vip/v1/auth.js"
        data-project="kochen"
        data-guard="required"
        data-access="required"
        data-mode="overlay"></script>
```

- `data-access="required"` shows the access-request sheet to a signed-in
  person without a grant. The request lands in the operator's queue on
  `ennio.vip`. This is requirement §2 with no new code.
- `EnnioAuth.token("kochen")` is fetched before the app loads and refreshed
  every 4 minutes. A wrapper adds `Authorization` to every call.
- `EnnioAuth.user` is for display only. The server trusts the token.
- Sign-out calls `EnnioAuth.logout()`. The app clears its cache.

Server: verify the JWT offline. Check `aud`, `exp`, `iss`, and the grant.
Cache JWKS for one hour; refetch on an unknown `kid`.

**Rejected:** own auth (duplicate accounts, duplicate password rules); trusting
`auth.hasAccess` in the client (it hides UI, it protects nothing).

### Password rules

The gate asks for one thing: medium strength. It does not set a length of its
own.

- `apps/web/src/client/lib/password.ts` holds the rule. zxcvbn
  (`@zxcvbn-ts/core`, German dictionaries) scores the password from 0 to 4,
  120 ms after the last keystroke. Score 2 is the lowest accepted.
- The address and the name of the person count against the password.
- The platform keeps its own length rule. When it refuses a password, its
  German answer lands on the password field.
- The dictionaries weigh about 400 kB gzip. They load only after the signup
  field appears. The Wikipedia list stays out of the bundle.
- A field error sits under its field, in German. A refusal from the platform
  lands on the field it names: `conflict` on the address, `400` at signup on
  the password. Every other refusal shows in one alert above the submit button.

**Setup task:** register the project with slug `kochen`,
`requires_auth = true`, `gated = true`. Without this, `token("kochen")` has no
`kochen` in `projects` and every request is 403.

**Risk:** the platform token carries `sub`, `email`, `name` and `role`. It does
not carry an avatar. Avatar comes from `/v1/auth/session` on the client, or is
omitted.

### Invite access

A member can open the door without the platform admin. `/einladen` makes one
eight-character code (`ABCD-2345`, no look-alike letters) and a link
(`/e/<code>`). The code is single use, expires after seven days, and is stored
as a SHA-256 hash; a sealed copy lets the member read it again. Redeem needs a
platform session but no `kochen` grant: the server writes the platform subject
into `access_grants` and the next request passes `requireUser`. The client gate
sees `/e/<code>`, redeems, and reloads into the app. An account that already
has the platform grant does not spend a code. The platform admin does not see
this grant, so the app admin lists and revokes it at `/admin`. A member can
make and read their own code and cannot revoke an invite or a grant.

**Risk:** a code is a bearer capability. Treat it like a password: hash at
rest, never log it, rate limit redeem. A revoked local grant disappears from
the middleware cache within one minute.

## 7. Media and capture

**Decision:** direct upload to Cloudflare R2 with presigned PUT; processing in
the worker; `sharp` + `ffmpeg` + `yt-dlp`.

- R2: S3 API, no egress fee, EU jurisdiction option, private bucket. Signed
  GET URLs, 1 hour. No media on the app server.
- Upload path: browser asks `POST /api/imports/uploads/presign`, sends the file
  to R2, then `POST /api/imports` with the keys. The API checks size, count and
  type before it creates a job.
- The bucket needs a CORS policy for the browser `PUT`. Without it the presign
  answers 200, the browser blocks the request and the file never arrives. The
  policy is code: `scripts/r2-cors.ts` (`bun run r2:cors`) writes the origins,
  methods and headers through the Cloudflare API. The runtime R2 keys cannot
  change a bucket policy (`AccessDenied`), so the script needs a Cloudflare API
  token with R2 edit rights. The operator runs it once per bucket and after a
  new host.
- The signed content type and the sent `content-type` header are the same
  string. `image/jpg` becomes `image/jpeg`. An empty or generic browser type is
  resolved from the file extension before the allowlist check.
- One error map covers photo and screenshot uploads. It blames the connection
  only when the browser is offline, a timeout fired, or the API never answered.
  A blocked cross-origin `PUT` (status 0, browser online) reads as "the storage
  refused the upload". Every message shows the HTTP status when one exists and
  never shows raw English server text.
- A photo can be edited in the browser before the upload: rotate, mirror and
  crop on a canvas. The edited result replaces the selected file, so the upload
  path and the server limits stay the same. The editor caps its working canvas
  at 2560 px, sends the original bytes when nothing changed, and leaves a file
  the browser cannot decode untouched. An edit is written as JPEG, PNG or WebP
  to match the input; a JPEG source is re-encoded once.
- A stored recipe photo can be cropped again from the editor and the recipe
  view. The browser reads the full photo from `GET
  /api/recipes/:id/images/:imageId/source` on the app origin, so the editor
  never depends on R2 CORS. It uploads the result through the normal presign
  path, and `PUT /api/recipes/:id/images/:imageId` swaps the row to the new key
  in place. The row keeps its id, kind and position. The route writes the new
  card and display copies, then removes the old source and both old copies. A
  failed variant write still keeps the new full photo; the backfill builds the
  copies later. The service worker stores R2 image loads from `img` tags only;
  a CORS fetch passes through to the network, because an opaque cache entry
  would fail the fetch. The photo editor opens as a viewport-filling modal:
  the page scroll is locked with a fixed body (also on iOS Safari), the canvas
  stage flexes into the remaining height, and neither the page nor the dialog
  content scrolls while the crop is open. Every modal mounts on `document.body`
  through a portal, because a Card's `backdrop-filter` traps a fixed child in
  its own box. The stage keeps `touch-none`, so dragging the crop frame does
  not move the page. Each crop corner keeps its 16 px dot, with a 48 px
  transparent hit target centered on it; stage padding keeps the targets
  unclipped at the image edges.
- Worker steps: `queued → fetching → normalizing → understanding →
  needs_review → done | failed`. Each step writes state, so the UI can show
  progress.
- Share target: the manifest points `/teilen` at the app. A link shared from
  another app opens the app, which queues the link at once and goes to the
  review page. The share may arrive as `url`, `text` or `title`, so
  `client/lib/share.ts` finds the one http(s) link.
- Install page: `/installieren` needs no account. iOS never fires an install
  prompt, so the page shows steps. Safari 26 moved the Share button into the
  page menu and hid "Zum Home-Bildschirm" behind "Mehr anzeigen", so
  `iosMajorVersion` picks the first tap from the user agent and every version
  then reads the same short steps. Only Safari adds a page to the home screen
  on iOS, so `otherIosBrowser` names Chrome, Edge and Firefox and sends them
  there. A shared link often opens in the browser of a chat app, which has no
  install at all, so `inAppBrowser` names the app and the page offers the link
  to copy.
- Install question: the shell asks once per visit, four seconds after it
  opens. The card shows only where an answer leads somewhere: Chromium holds
  its install window, Safari on iOS leads to the steps, and every other browser
  stays quiet. "Später" hides the card for the visit (session storage);
  "Nicht mehr anzeigen" hides it for good (local storage). The card waits until
  the tour is done, and it stays off the install page, cooking, print, the share
  target and a redeem link. See `client/components/InstallPrompt.tsx` and
  `client/lib/install-prompt.ts`.
- The worker owns the queue, so a capture continues after the app closes. On
  `needs_review` the worker writes an `import_ready` notification and a push
  job. The push opens `/import/<id>`.
- Images: HEIC/HEIF from iPhone is converted to JPEG. Use `sharp` with a
  libheif build; fall back to `heic-convert` when the build cannot read HEIC.
  EXIF is stripped. A photo can arrive up to 50 MB. The server downscales the
  long edge to 1920 px and stores one lossless WebP variant; the model reads a
  1920 px JPEG copy, so the AI payload stays small. A background loop writes
  a 640x480 lossy WebP card copy into `images.card_key` and a 1280 px screen
  copy into `images.display_key`. List summaries sign the card copy, the
  detail hero signs the screen copy, and the lightbox keeps the full image.
  The backfill is additive: the source object is never removed. The sharp
  pixel guard is 250 MP, far above any phone sensor, and a limit hit reads as
  a user limit, not as an internal error. A cover uploaded from the editor
  takes the same path in the web server; the raw upload is removed after the
  WebP exists.
- A browser that cannot decode HEIC (Chrome) shows a file tile with the name
  in the photo list, not a broken image. The conversion happens on the worker,
  so the import is unaffected.
- A failed object read is a storage failure (`media_unavailable`), not an
  unreadable photo. The two messages stay apart, so the member knows what to
  do.
- Audio: the capture page records a voice note with `MediaRecorder` or takes an
  audio file (MP3, M4A, WAV, OGG, WebM). A recording picks `audio/webm`,
  `audio/mp4` or `audio/ogg`, becomes a file named
  `sprachnotiz-<timestamp>.<ext>`, and both paths use the `audio` import kind.
  The recorder stops at `maxAudioMinutes`, and an uploaded file over the limit
  is rejected before upload and in the worker. The page plays the audio locally.
  Codec parameters stay off the signed content type, so `audio/webm;codecs=opus`
  signs as `audio/webm`. The server allows `audio/ogg` for Firefox. CSP
  `media-src` allows `blob:` and `Permissions-Policy` allows the microphone for
  self.
- PDF: pages rendered at 200 DPI (`pdftoppm` from poppler-utils), max 10
  pages.
- Video: `yt-dlp` for metadata and audio. Duration is checked from metadata
  before download. `ffmpeg` extracts 16 kHz mono audio and 1 frame per 5 s for
  the visual pass. Captions and author comment are fetched when available.
- Queue position: count jobs of the same user with an earlier `created_at` and
  state in (`queued`, `running`). The UI polls every 2 s.
- Import timings: the worker measures the queue wait, the source work, the
  handover to the model and the extraction itself, plus the model call and the
  cache write, and writes them into the job payload.
- Import steps: the worker reports named steps while it runs (`fetch`, `read`,
  `meta`, `audio`, `sound`, `frames`, `speech`, `extract`, `save` and others).
  `packages/core/src/source.ts` classifies the source: Instagram, TikTok and
  YouTube links run the video steps, every other link the page steps, an
  uploaded video the file steps. The plan is fixed per source, and a step that
  cannot run is marked skipped. `GET /api/imports/:id` returns every step with
  its status, the time this run measured and the average of that step in the
  member's earlier imports of the same source. Averages fall back to the same
  kind, then to every finished import. First-run guesses differ by source too,
  so an Instagram import starts with a longer bar than a recipe page.
  The review page computes the expected time left: the running step counts
  down to its expected end, an overrun counts up again (bounded to one more
  expected duration), and the later steps keep their expected time. The bar
  moves toward 96 % at a rate that uses that time up, plus a quarter of the
  running step's expected time as slack. A step change only changes the rate,
  never the position: an early step makes the bar speed up smoothly, a late
  step makes it slow down but keep moving. It may cross at most three step
  widths per second. It states the source and the expected total, and runs on
  `requestAnimationFrame` between polls; reduced motion follows the time
  position directly. When the draft is ready, the bar fills to 100 % in
  100 ms, the card fades into the page colour, and the draft fades in. The
  card says that the app may be closed: with push it promises a notification,
  without it offers the enable button, and a blocked or unsupported browser
  asks the member to keep the app open.
- Limits: values in `app_settings`, read before the job starts. A rejection
  deletes the upload and returns the limit that failed. The UI states the
  limit and the actual value.

**Rejected:** server-proxied uploads (memory, double traffic); local disk
(backup and restore pain); client-side OCR (bad handwriting, slow phones).

**Risk:** Instagram and TikTok block unauthenticated downloads. `yt-dlp`
breaks when a platform changes. Mitigation: a per-source adapter, a clear
error, and the screenshot fallback from the spec. Never cut the video.

**Risk:** 25 MB per recipe and retained originals grow storage. Mitigation:
R2 lifecycle rule for originals older than 12 months is a decision for the
operator, not an automatic delete (the spec keeps originals).

## 8. AI

**Decision:** hosted multimodal models. Provider adapter with two providers.

| Task | Model class | Why |
| --- | --- | --- |
| Photo/PDF to recipe | Gemini Flash class, vision | Handwriting, layout, long context |
| Video to recipe | Gemini Flash class, audio + frames | One call sees speech and picture |
| Verbatim transcript | dedicated ASR (Whisper class) | A chat model paraphrases; the transcript must be verbatim |
| Translation to German | same extraction call | One pass, one schema, less cost |
| Recipe Q&A | Gemini Flash, or Pro for hard cases | Recipe context fits easily |
| Tag suggestion | Flash, small prompt | Cheap, fast, easy to validate |
| NL filter | small fast model, JSON only | It emits a filter, not SQL |

- One interface `AiProvider` with `extractRecipe`, `transcribe`,
  `answer`, `suggestTags`, `translateRecipe`, `parseFilter`. Two providers
  behind it, so a provider outage is a config change, not a rewrite.
- Structured output: JSON Schema, temperature 0.2, Zod validation, one repair
  retry. On the second failure the job fails with `extraction_failed`.
  Both adapters read the JSON object even when prose or a fence surrounds it,
  retry an empty answer once, and report `invalid_json`, never a raw
  `SyntaxError`. The OpenAI-compatible adapter allows 262,144 output tokens
  (`OPENAI_MAX_TOKENS`, 256k) and a 180 s extraction timeout
  (`OPENAI_EXTRACTION_TIMEOUT_MS`); the budget covers reasoning plus JSON.
  The adapter reads `finish_reason` and the token counts. A timeout throws
  `AiTimeoutError` and is not retried as bad JSON inside the same attempt.
  The operator log stores `error`, `finish_reason`, `completion_tokens` and
  `reasoning_tokens` in its detail object.
- Prompts live in one file per task, versioned. A prompt change is a code
  change with an eval run.
- The extraction result is a **draft**. The user confirms it. New recipes start
  untested. This is requirement §3, and it also hides model errors.

### Import quality

The model output is untrusted. `@rezeptor/core` repairs it with rules that have
unit tests, before any draft reaches the review:

- **Units.** A unit stays only when the source states it. A bare count becomes
  `stueck` (`2 Äpfel` → `2 Stück Äpfel`). An unknown unit word stays in the
  name, so no information is lost. A unit without an amount is dropped.
  Imperial and local measures are converted, never saved as a Stück: `oz` and
  `lb` to g, `cup` to ml (240), `fl oz` to ml, `dl` to ml, `cl` to ml, `mg` to
  g. `Tasse` stays a German Tasse; a US cup is 240 ml, a Japanese cup and a
  Turkish glass 200 ml, a Polish glass and a Vietnamese bowl 250 ml. The note keeps the
  original ("aus 1-1/4 pounds"). A pack size becomes the amount when it names a
  weight: `(12 ounces)` → 340 g, `1 (8-oz) block` → 225 g. A count of packs
  keeps the count and puts the pack weight in the note (`2 (28-oz) can` → 2
  Dosen, note 795 g).
- **String lines.** The parser reads the amount in front (`200 g Mehl`), at the
  end (`Spaghetti 320 g`, `じゃがいも 2～3コ`), as a range (`2 to 3 EL`), as a
  mixed fraction (`1-1/4 pounds`), with a pack size (`1 (28-oz) can`), with a
  conversion note (`175g/6oz`), and with a repeated measure (`2 x 400 g`).
  Units are read in German, English, French, Spanish, Portuguese, Italian,
  Greek, Turkish, Vietnamese, the Nordic languages, Polish and Japanese. Link
  and JSON-LD imports use the same parser. A measure with no exact size stays
  open: `1 Handvoll Basilikum` keeps amount 1, no unit, and the word in the
  note, so it never reads `1 Stück`. A container without its own unit is a
  pack: `1 Glas Pesto`, `1 Flasche Wein`, `1 Beutel Backpulver`. A unit inside
  a German compound splits off: `1 Knoblauchzehe` → 1 Zehe Knoblauch. A line with a group name in front
  (`Gin: 30 ml`) keeps the group as the name; a second quantity in a compound
  line (`150 g sucre + 4 cuillères`) goes to the note.
- **Section headings.** `FOR THE MARINADE`, `Pour la pâte :`, `TO SERVE`,
  `Pad Thai sauce:` and `Garnering` are group names, not ingredients. The
  heading leaves the list. A single capitalised group noun (`TEIG`, `SALSA`) is
  ambiguous: a bought item may carry that name, so the content check decides
  (see below).
- **Servings.** A stated yield wins in any wording: `Serves 4`, `Makes 7 little
  puddings`, `6–8 porsjoner`, `6 à 8 personnes`, `4 kişilik`, `8 Personen`,
  `ca 60 st`, `12 servings`. A weight, a time, a size or a container is no
  yield: `250 g`, `2 Stunden`, `250–300 g` and `1 Springform (26 cm)` leave the
  yield open. A single number is the default. A range keeps the
  lower bound in `servings` and the upper bound in `servingsMax`; a null
  `servingsMax` means one number. A missing source value takes the content
  check's reading of the dish; without that answer it is an estimate from the
  ingredient and step counts:
  `clamp(round((ingredients + 2 * steps) / 4), 1, 12)`. The draft carries
  `servingsEstimated`, the review shows `geschätzt`, and the first edit clears
  the mark. There is no silent 4.
- **One step, one action.** A step splits only when two of its actions each
  carry their own time or their own temperature: "5 Minuten anbraten, dann 20
  Minuten backen" and "bei 50 °C schmelzen, den Ofen auf 180 °C vorheizen"
  split, while "Fisch waschen, tupfen, salzen und 20 Minuten backen" stays one
  step, because preparation names no setting of its own and belongs to the
  action it serves. Each part then carries its own duration and oven setting.
  The content check reads the actions of every step and returns them word for
  word; a part that does not stand in the step, or comes out of order, is
  dropped. A step that states its own duration keeps its words. Without an
  answer the rule is the floor: a sentence end and a strong join (`…, dann …`,
  `… und 20 Minuten …`) cut; a comma alone, an abbreviation dot (`35 Min.`) and
  a part shorter than eight characters never do.
- **Order.** Ingredients keep the source order. The source order is the
  author's order, and a preparation block stays together. The review keeps a
  manual order after save.
- **Baking data.** Only a step states it. The oven word must stand in the same
  sentence ("5 minutes in the pan" is no bake time), a heat mode the text
  advises against is ignored ("Umluft nicht empfehlenswert"), and `180C` reads
  like `180 °C`. A time or a temperature closest to the oven word wins, so a
  sear or a melting step beside the bake does not take its place.
- **Timers.** A step duration is read in German, English, French, Spanish,
  Italian, Greek, Vietnamese, Polish and Scandinavian, including `1:30 Std.`.
  A number word, a mixed fraction and an hour-plus-minutes pair read too
  (`three minutes`, `1 1/2 to 2 minutes` → lower bound, `1 hr 30 mins`). A dish
  name is not a timer (`gigot de 7 heures`). A step with several
  durations keeps the one attached to the main cooking verb (simmer, bake,
  proof, rest), not a quick sear. A reminder ("1 Std. vor dem Braten") and a
  clock time are no timer.
- **Content check.** One model call per import answers what a rule cannot:
  the yield of a dish that states none, the role of an ambiguous all-caps row,
  the scale of a bare `degrees` (a UK pizza page at `400` means Celsius, a
  US cake at `350` means Fahrenheit), and the actions inside a step. The answer
  only fills a gap or keeps a row: a row the draft does not hold, a yield
  outside 1–100, an unknown scale and a step part that is not in its step are
  dropped, and a plain-words heading (`FOR THE SALAD`) can never become an
  ingredient. A failed call changes nothing and costs no warning.
  Its time lands in `reviewMs`.
- **Text cleanup.** Entities and tags are decoded before the split:
  `&nbsp;`, `&amp;`, `&#039;`, `&#x27;` and `<span>` never reach a title, an
  ingredient or a step.
- **Warnings.** The review names what is thin instead of showing a draft that
  looks complete: `zutaten_ohne_menge` when the page states amounts and the
  draft lost them, `uebersetzung_fehlt` when the draft is not German or the
  source says so — a German ingredient list without a function word raises no
  warning,
  `quelle_schwach` when the page text was under 1,500 characters, and
  `tags_failed` when the tag call failed twice.

### Social sources

`apps/worker/src/imports/social.ts` is the source adapter for Instagram, TikTok
and YouTube. The Link and Video tabs both use it.

1. `prepareVideo` reads the public caption, then media: audio, frames, and
   carousel slides. A refused audio stream keeps the caption; it does not fail
   the job.
2. `captionShape` checks for ingredients, quantities and steps. A caption with
   no quantities is weak, even when it is long.
3. A weak caption with no audio or frames and a recipe URL goes to
   `prepareLink`, which prefers schema.org Recipe. The review shows
   `captionWeak`.
4. `signals` records what was read. The review shows one badge per signal.

One post address has several shapes: `/p/`, `/reel/`, `/reels/` and `/tv/`,
with an optional user name before the type. The adapter accepts all of them,
rewrites the address to one canonical `/reel/<code>/` URL and drops the
tracking parameters. When `yt-dlp` refuses the media, `publicVideoInfo` reads
the post page as a crawler: Instagram puts the caption of the requested
shortcode in the page JSON, so no browser is needed. The captioned embed in
Chromium is the second fallback. An age-restricted or private post reaches the
review as `source_blocked` with the reason. It needs cookies that hold a real
`sessionid`.

When the stored Instagram cookies have no `sessionid`, the worker signs in with
the stored user name and password and keeps the session in memory for 30 days.
Instagram often answers a server sign-in with `checkpoint_required`. The import
then shows that reason. The member confirms the login in the Instagram app or
browser, and the next import signs in. A cookie export from a signed-in browser
stays the direct route. The worker never logs the password or a cookie value.

The public caption is not a comment. `ExtractionInput.caption` and
`authorComment` are separate fields; the prompt labels them separately. A
carousel is a yt-dlp playlist; `carouselThumbnails` picks the largest image of
each slide. The model reads the slide text, so there is no second OCR service.
A photo, screenshot or PDF answer also carries `rawText`: the verbatim text the
model read. It is stored on the recipe and sent only when the reader opens the
closed disclosure. The detail carries `hasRawText` and `hasTranscript` so the
card can render before the long text arrives.
- **Durations.** A duration in the step text (`20 Minuten kühlen`,
  `1 Stunde`, `2-3 Minuten`) fills `duration_s` when the model gave none. A
  model duration wins.
- **Baking.** A conservative scan finds `180 °C Ober-/Unterhitze` and
  `35 Min.` only next to a baking word. It reads step texts, raw text and the
  transcript, so a temperature that is only spoken still reaches the recipe.
  A Fahrenheit value becomes Celsius, rounded to 5 °C (`350 °F` → `175 °C`).
  A bare `350 Grad`/`350 degrees` counts as Fahrenheit when the number is too
  high for a Celsius oven. `350 degrees F`, `425ºF` and a dual reading
  (`110°C/225°F` → `110 °C`) are read too. A `baking tray` is not an oven, so
  it never becomes a bake time. Steps and description carry the converted value.
  Both fields stay null when the source is silent.

The prompt states the same rules, but the code enforces them. A prompt change
alone cannot break the shape.
- Models are pinned by name in config, not by "latest". A model upgrade runs
  the eval set first.

### Web pages

1. Fetch the URL with an SSRF guard: http/https only, DNS check against
   private ranges, max 3 redirects, 10 s timeout, 5 MB cap.
2. A bot wall (401, 403, 429, a challenge page, a timeout) is not the end.
   Read the page again with the Chromium the image ships. If the page still
   gives no recipe, read the newest Wayback snapshot and warn the member that
   the copy is archived. If there is no snapshot (REWE), read the live page
   through the public `r.jina.ai` reader, which returns the original HTML.
   Only then ask for a screenshot. The operator log detail records what each
   path did (`direct`, `browser`, `archive`, `reader`).
3. Parse `application/ld+json` with `@type: Recipe` first, then schema.org
   microdata. Many recipe sites carry the full recipe. This path is free and
   exact.
4. Fallback: drop the comment thread, keep a plugin ingredient list that the
   reader would drop, then Readability (`@mozilla/readability`) → text → LLM.
5. Keep the raw text and the source URL.
6. A structured draft that is not German goes through `translateRecipe`
   before the tags: title, description, ingredient lines and steps. The call
   must keep every amount and both list lengths; otherwise the source list
   wins. A failed call keeps the source draft, which then carries
   `uebersetzung_fehlt`. A German page costs no call. The step is `translate`,
   and the analysis cache version is 5.

### Prompt injection

Imported pages, comments and captions are untrusted input.

- They go into a `user` message inside a clear data fence.
- No tools are exposed to the extraction call. The model cannot fetch, write
  or call a second model.
- The output is limited to the recipe schema. Unknown fields are dropped.
- The filter model emits only the filter DSL. The compiler accepts known keys
  and rejects the rest.
- No AI action changes data without an explicit user confirmation.

### Failure isolation

- The AI module is imported only by `worker` and by two API routes
  (`/api/ai/answer`, `/api/search`).
- Everything else never touches it. Comments, recipes, cooking, shopping list
  and ratings work when the provider is down.
- Timeout 45 s per call (extraction), 15 s (answer/filter). Circuit breaker
  opens for 60 s after 3 failures.
- AI routes are rate limited per user (20 questions/hour, 30 searches/hour)
  and per IP.

### Cost

Family scale: about 50 imports and a few hundred AI calls per month.
Extraction is 1–3 calls per recipe. Estimate under €15/month at Flash prices.
A single self-hosted Whisper on the VPS would cost more in CPU time and
latency than it saves.

**Rejected:** self-hosted Whisper/PaddleOCR (no GPU, slow, worse handwriting);
LLM-generated SQL (unsafe, untestable); embedding search (no V1 need); one
provider with no fallback.

## 9. Cooking mode

**Decision:** browser APIs, server-scheduled timers.

- Screen stays on: `navigator.wakeLock.request("screen")`. Re-acquire on
  `visibilitychange`. Fallback for browsers without it: a muted, looping
  1-pixel video (the NoSleep method).
- Two views: `Schritt für Schritt` and `Alles auf einer Seite`. One toggle,
  stored per user.
- On a phone the step view advances on a check-off: the next step replaces the
  current one. Unchecking never moves, the last step stays, and desktop keeps
  the manual `Weiter` button. The rule uses `matchMedia("(max-width: 767px)")`,
  the same breakpoint as the layout, not a user agent.
- Check-off lives in component state and `sessionStorage`, keyed by recipe and
  cooking session. It is not a server fact.
- Timers: each step has at most one. A step with a duration shows a button that
  starts at that duration. A step without a duration shows `Timer hinzufügen`
  with an empty minutes field; there is no 5-minute default. The one-page view
  keeps its 5-minute default, because it is a manual action there.
- Starting a timer writes a row and a delayed job at
  `ends_at`. The worker sends a push at that time. The client also runs a
  local interval for the visible countdown.
  - Reload or second device: the countdown is recomputed from `ends_at`.
  - A timer fires once. The job sets `notified_at` in the same transaction.
- Servings: `fraction.js` for rational arithmetic, never floats. A unit table
  holds `round_step` and a rule per unit:
  - eggs and countable pieces: 0.5
  - grams: 5
  - millilitres: 10
  - teaspoons: 0.25
  - tablespoons: 0.5
  A factor of 1.5 on 3 eggs gives 4.5 → 4 or 5 by `round_step` 0.5, shown as
  `4 ½`. Never `1 ⅓` of an egg.
- The conversion is display-only. "Übernehmen" copies the recipe into a
  variation with the scaled amounts (see §5).
- Layout: CSS grid, portrait and landscape, 320 px to 1440 px. No orientation
  lock.

**Rejected:** a native app (the web APIs cover the needs; distribution is
worse); server-driven countdown UI (network hiccups); background audio tricks.

**Risk:** iOS Safari suspends background pages. The server push is the
reliable end signal; the local timer is only for the visible case.

## 10. Search and the AI filter

**Decision:** one natural-language field. The model emits a typed filter DSL.
Code compiles it to SQL.

```json
{
  "tagsAll": ["vegetarisch"],
  "tagsAny": [],
  "ratings": [{ "person": "me", "min": 4 }],
  "cookedBy": ["me"],
  "owner": "friends",
  "sort": "rating_desc"
}
```

- Zod schema, strict. Unknown keys and unknown persons are rejected.
- The compiler maps each key to a parameterized SQL fragment. No string SQL
  from the model.
- The rating rule (own rating first, then the chain, never a foreign rating)
  is a SQL function from §5. The model only says *whose* rating and *which*
  minimum. The rating sort uses the same function, so filter and order agree.

**Ranking.** Every result meets the filter, so the filter alone does not say
which result fits best. Each positive condition earns a share of a perfect
match: a word in the title 4, the same word only in the description 2, an
ingredient line that is the food itself 3, a line that only holds it in a
compound 2, a tag 1, and a named similar recipe up to 3. An `and` adds its
children. An `or` earns what its branches earn, but only its best branch counts
as a full hit, so a title match beats a tag match. A `not` earns nothing. The
share is clamped to 1 and sorts first, so the top result is the most matching
one. The chosen sort and the rating chain follow as tie-breaks, and they are
the only order when the wish has nothing to match, such as "meine Rezepte".
The route returns the share as `confidence`, keyed by recipe id, and a result
card shows it when the match is below 100 percent.
- `person` resolves to the viewer or a friend. A person outside that set is a
  validation error, not a silent empty list. Two friends with one name get a
  numbered label, and the viewer keeps their own name.
- One visibility predicate, `visibleRecipeSql`, serves the compiler, the
  "similar to" lookup and every count. Another owner's private recipe never
  resolves, not even by title.
- No keyword field. No fallback list. On failure: `503 ai_unavailable` and the
  German message. An empty valid result is a result, not an error.
- The last filter is kept in the URL (`f`), so a reload and a shared tab show
  the same result and cost no model call.

**Cost and editing.** Two caches live in the web process, both with a one-hour
TTL: wish → filter, and filter → page. A recipe write clears both. A chip edit
calls `/api/search/refine` with the filter and skips the model. The page asks
for 24 rows and reads the total from `count(*) over()`, so "48 Treffer" and
"Mehr laden" agree.

**When nothing matches.** `relaxVariants` removes one condition at a time and
the route counts each variant. The page shows the removals that would help, so
a user sees which condition blocks the result instead of guessing.

**Ingredients.** `ingredient_key` (migration 0012) folds a name once: umlauts
lose their marks, a short plural ending goes. A word of five letters or more
matches inside a compound, so "Zwiebel" finds "Frühlingszwiebel". An avoidance
matches from four letters, so "ohne Nüsse" also drops Nussbutter. A short word
stays exact, so "Ei" never finds "Eis". Title and description have trigram
indexes on the raw column, because ILIKE cannot use an index on `lower(title)`.

**Title words.** The `text` leaf follows the same five-letter rule: "Plätzchen"
finds "Schokoplätzchen" and "Plätzchenkugeln", while a shorter word stays whole,
so "Ei" never finds "Eis". The pattern accepts both spellings of an umlaut, so
"Plaetzchen" finds "Plätzchen", and one plural ending may be missing, so
"Torten" also finds "Torte" and "Nüsse" finds "Nuss". A curated `LOOKALIKE`
table drops the word that only starts alike ("Tortellini" for "Torte",
"Apfelsine" for "Apfel"), so the compound rule does not show a different dish.
A single word the user typed is not a tag lookup: the model puts it in an `or`
of tag, text and ingredient, so a tagged recipe and a title-only recipe both
come back. When the model still answers a one-word wish with only the tag of
that name, `widenWordTag` adds the word as the second branch, so the two kinds
of recipe cannot drift apart.

**Repairs.** The model gets the viewer's tags, persons and 150
ingredient words from the library. When validation fails, the problem list
travels as its own block, not inside the 500-character wish. Two repairs, then
`pruneUnknown` drops what the viewer's world does not know and reports it in
`notes`.

**Record.** Every search writes one `search_events` row: wish, filter, result
count, repairs, latency. A week of these is the regression set.

**Rejected:** SQL generation by the model; full-text fallback (the spec forbids
it); a keyword box next to the AI field (the spec forbids it); a second model
call for a chip edit.

## 11. Friends, profiles, links, comments

- Friend invite: 32 random bytes, stored as SHA-256, 7-day expiry, one use.
  QR encodes `https://rezeptor.ennio.vip/f/<token>`. Both sides confirm: scan
  creates `pending`, the target confirms in the app.
- Direct friend request: the profile page sends `POST /api/friends/requests`
  with the target id. It creates `pending` with the sender as `requested_by`
  and notifies the target. The target accepts or denies it in the profile page
  or on the friends page. An accepted friendship stays accepted.
- Access invite: a short code and `/e/<code>`, one use, seven days. It needs no
  existing member and grants access at once. It is separate from a friend
  invite: see §6.
- QR render: `qrcode`. QR scan: `BarcodeDetector` where present, `zxing-wasm`
  fallback for iOS Safari.
- Friendship row: canonical pair (`user_low < user_high`) with a unique index.
  No duplicate requests.
- Friend list can be hidden: `users.friend_list_visible`. The API omits the
  list, but the friend relation still grants recipe access.
- Share link: 32 random bytes in the URL, hash for lookup plus an
  AES-256-GCM sealed copy in the database, no expiry, revocable. Scope is one
  recipe. Creating a link reuses the active one and retires duplicates, and
  `GET /api/recipes/:id/links` returns its URL to the owner. `/r/:id?link=<token>`
  opens a read-only page without a member session; `GET /api/recipes/:id` with
  `x-link-token` (or `?link=`) answers only that active shared recipe, never
  write, comments, source text or another recipe. A signed-in member with the
  same token still gets the normal detail and may comment. `Cache-Control:
  private, no-store` on every response that depends on the token.
- Comments: plain text, no HTML, line breaks kept. One reply level in V1
  (`parent_id`). Delete is a tombstone, so replies stay readable.
- Deleted account: `users.deleted_at`; the API renders `deleted account` and
  keeps the row, so comments and variations keep their author. Variations
  survive deletion of the original; `recipes.deleted_at` on the original adds
  the marker.
- No indexing: `X-Robots-Tag: noindex, nofollow` on every response,
  `robots.txt` with `Disallow: /`, no sitemap. The auth guard is the real
  protection; the headers are the second layer.

**Risk:** a share link is a bearer capability. Treat it like a password:
hash at rest, no logging of the token, rate limit lookups. Revoke it when a
recipient should lose access.

### Link previews

A chat app reads the first HTML answer. `apps/web/src/server/preview.ts` serves
`/r/:id?link=` and `/f/:token` with the marked og block replaced from the row
the link points at, then `/r/:id/preview.jpg?link=` returns the cover cropped
to 1200x630. The token is checked again for the image, and the same private
cache rules apply. Without a valid token, or without a cover, the answer is
the static card in `apps/web/public/og/`. The site link uses that card from the
static `index.html`. An invite shows the inviter's name.

**Risk:** the crawler of a chat app is an unauthenticated client. The preview
must never show a title the token does not already open, so the fallback is the
site card and not a teaser.

## 12. Notifications

**Decision:** Web Push with VAPID (`web-push`), plus a notifications table.

- Push works on Android Chrome and on iOS 16.4+ **only when the PWA is
  installed on the home screen**. The UI asks for installation before it asks
  for notification permission.
- One service worker handles `push` and `notificationclick`, and keeps the
  installed app usable offline. `scripts/sw-precache.ts` lists every file of
  the finished `dist/`, hashes the list, and writes both into `dist/sw.js`.
  The cache name carries that hash, so a new build gets a new shell.
- A navigation takes the network answer. After 2.5 s without one, or without
  a network, it opens the stored `index.html`. The router then shows the
  stored route. Hashed assets, fonts and icons come from the same shell cache.
- Every GET answer of `/api` is stored under the URL and the `sub` of the
  bearer token, so two accounts on one device stay apart. The worker serves
  the stored answer when the network is away or the server answers 5xx. A
  failed answer is never stored. A write needs the network and shows the
  connection message.
- The project token also lives in local storage. An installed app that starts
  without a network has no session storage, so this copy keeps the identity
  for the stored answers. Sign-out drops the token, the API cache and the
  photo cache.
- A new worker waits instead of taking over. The update strip asks it to
  `skip-waiting` right before the reload, so an open page never loses the
  files it still needs.
- Photos keep `rezeptor-images-v1`: a signed R2 URL changes every hour, the
  object path does not.
- Bell list reads the same `notifications` rows. Push is a hint; the list is
  the record. A missed push loses nothing.
- Events: comment, reply, friend request, new variation, timer end, finished
  import.
- Dedupe with `dedupe_key` (for example `timer:<id>`), unique per user.
- No email. No SMTP code in Rezeptor.
- Permission is requested after the first useful action (first comment or
  first timer), not on load.

**Rejected:** OneSignal/Firebase (a third party and an SDK for five events);
polling only (no timer alert when the screen is off).

## 13. Print and export

**Decision:** one print route, Chromium PDF in the worker, cache in R2.

- `/rezepte/:id/drucken` is a normal route with a print stylesheet:
  A4, 18 mm margin, black text, no navigation, `break-inside: avoid` on steps,
  images optional.
- Export calls `POST /api/recipes/:id/export`. The worker renders the same
  route with Playwright (Chromium) and stores the PDF in R2 at
  `exports/<recipe>/<updated_at>.pdf`. The response is a signed URL.
- One layout, two outputs. No second PDF template to keep in sync.
- Browser print from the same route gives the user a preview.
- Baking temperature and baking time are recipe fields, not ingredients. A
  surface shows each one only when it has a value: the recipe view, the print
  route and the PDF. A variation copies both fields. An old
  recipe has null and shows nothing.

**Rejected:** `@react-pdf/renderer` (a second layout, font work, drift);
client-side "Save as PDF" (not a file the app produces); WeasyPrint (a Python
runtime for one feature).

**Risk:** Chromium adds about 400 MB to the worker image. Cache and a
concurrency of 1 keep memory flat. The worker image is built once per release.

## 14. Deploy and operations

- Dokploy on Ennio (`84.247.128.111`), project `Rezeptor`:
  - application `web` (Swarm service), port 3000, domains
    `rezeptor.ennio.vip`, `rezepte.ennio.vip` and `kochen.ennio.vip`;
  - application `worker`, no domain;
  - PostgreSQL service with a volume;
  - a daily backup job.
- Canonical host: `rezeptor.ennio.vip`. The app answers a 301 from
  `rezepte.ennio.vip` and `kochen.ennio.vip` to the canonical host on every
  route except `/healthz`. One cookie, one session, one set of links.
- Use Dokploy applications, not compose with Traefik labels. Swarm services
  use the file provider and do not go stale and answer 502 after a redeploy.
  (Known issue: compose routes hold a container address.)
- R2 bucket `kochen` in EU jurisdiction with the CORS policy from
  `bun run r2:cors`. Without it, browser uploads fail on every device.
- DNS: explicit proxied A records for `rezeptor.ennio.vip`,
  `rezepte.ennio.vip` and `kochen.ennio.vip` to `84.247.128.111`. The wildcard
  still points to the old server, so each record is required.
- One Dockerfile, two targets: `web` (Bun, small) and `worker` (Node 22 +
  ffmpeg + poppler + Chromium). Build in CI, push to a registry, Dokploy pulls.
- Environment: `DATABASE_URL`, `R2_*`, `AI_*`, `VAPID_*`,
  `APP_ORIGIN=https://rezeptor.ennio.vip`, `CANONICAL_HOST=rezeptor.ennio.vip`,
  `ENNIO_JWKS_URL`, `ENNIO_AUD=kochen`. Secrets stay in Dokploy. Never in the
  client bundle; only `VAPID_PUBLIC_KEY` is public.
- Allowed origins: the API accepts `https://rezeptor.ennio.vip` for CORS, plus
  `APP_ORIGIN`. The CSP `connect-src` names it too, plus `https://api.ennio.vip`
  and the R2 host.
- Health: `/healthz` checks the database and returns 200. Dokploy health check
  and the existing Traefik watchdog cover the rest.
- Backups: nightly `pg_dump` to R2 (30 daily, 12 monthly), encrypted with
  `age`. Media lives in R2 with versioning on. Test a restore before launch.
- Logs: JSON via `pino`, request id, user `sub`, route, duration, error code.
  No recipe text and no private link tokens in logs.
- Errors: Sentry (EU region) or GlitchTip. Optional; logs are enough at family
  scale, but a client-side error with a stack is worth it.
- Limits and feature flags in `app_settings`, editable by the operator, so the
  §3 values change without a deploy.

**Rejected:** Kubernetes (one server); Vercel (the database and workers live on
the VPS, and the domain is already on Ennio); local media volume (backup and
restore cost).

## 15. Testing

- `core` unit tests (Vitest): unit conversion and rounding, rating chain,
  filter compiler, diff, visibility policy. These are the rules that must not
  drift.
- Import fixtures for the rules in §8: `2 Äpfel`, a source without servings,
  ingredients out of step order, `20 Minuten kühlen`, and a link page with
  JSON-LD. Each has a unit test in `packages/core/test`.
- Upload cases: multiple JPG and HEIC from desktop and iPhone, camera capture,
  the screenshot fallback, offline, a rejected type, an oversized file, and a
  bucket without CORS.
- API integration tests against real Postgres (Testcontainers or a template
  database): auth middleware, 401/403, private recipe access, private link,
  comment permissions.
- Playwright end-to-end: on a local environment with a test JWT signer. The
  real SSO is a staging smoke test (sign in, grant, open, import, cook).
- AI eval set: 20 fixtures (German, English, Italian; handwriting; two video
  platforms; one recipe page with JSON-LD, one without). Measure schema
  validity, ingredient recall, step order, German output, cost and latency.
  Run on every prompt or model change.
- Link-import regression set: `bun run eval:import`. It runs the production
  parsers and `normalizeDraft` over 50 saved pages from 50 sites (no network,
  no database) and fails on a lost draft, a lost ingredient or step count, a
  re-estimated yield, a stray timer, wrong baking data, a crossed section or a
  missing warning. The pages, the expectations and the pass baseline live in
  `test/fixtures/import-eval/`. `vitest` runs it as `scripts/eval-import.test.ts`,
  so every change to a parser, the normalizer or a provider is measured.
- Device pass: iPhone Safari (installed PWA), Android Chrome, iPad, desktop.
  Portrait and landscape. Real device for wake lock, push and camera.
- Accessibility: axe on every screen, keyboard path through cooking mode,
  contrast on the paper palette.
- The `web-playtest` and `break-ui` skills drive the manual pass.

## 16. Security and privacy

| Threat | Control |
| --- | --- |
| Stolen or forged token | Ed25519 verify, `aud` check, 5-min life, HTTPS only |
| IDOR on recipes, links, comments | One `canView` policy, tests per route, no client-side filtering |
| Share link leak | 32-byte token, hash plus sealed copy at rest, no logs, revocable, read-only one recipe without a session |
| Preview leak | A recipe card is built only for a live link token; every other crawler gets the site card |
| SSRF on link import | Scheme allowlist, private-IP DNS check, redirect and size caps |
| Malicious upload | Magic-byte check, size cap, `sharp` pixel limit, worker sandbox, no execution |
| XSS in comments or imported text | No HTML render, React escaping, strict CSP |
| CSRF | Bearer token, not cookies, for Rezeptor writes; platform writes stay on the platform |
| Prompt injection | Data fence, no tools, strict output schema, user confirmation |
| AI cost abuse | Per-user and per-IP rate limits, hard monthly cap in the provider |
| Secret leak | Dokploy env, no secrets in the bundle or logs |
| Data loss | Nightly dumps to R2, versioning, restore drill |
| Indexing | `noindex` header, `robots.txt`, auth on every route |

Privacy (DSGVO):

- Data in the EU: Hetzner (Ennio VPS), R2 EU jurisdiction, AI provider with an
  EU region and a data processing agreement.
- Send the minimum to the model: the recipe source, not the user's profile.
- Provider retention off, training off. Confirm in the contract.
- Account deletion: a tombstone keeps authorship ("deleted account") and
  removes personal fields. Export on request as JSON.
- No analytics by default. If needed, self-hosted, cookie-free, EU.

## 17. Decision table

| Concern | Choice | Why |
| --- | --- | --- |
| Language | TypeScript | One set of models, one test suite |
| Web runtime | Bun + Hono | Platform stack, one process for SPA and API |
| Worker runtime | Node 22 | Playwright, sharp, ffmpeg are Node-first |
| UI | React 19 + Vite + TanStack Query + Tailwind | SPA fits an app behind a login |
| Data | Postgres 17 + Drizzle + SQL | Chains, ratings, grants; recursive CTE |
| Media | R2 + sharp/ffmpeg | Direct upload, signed URLs, cheap storage |
| Auth | ennio.vip session + 5-min JWT | Requirement; no second account system |
| AI | Hosted Gemini Flash class + ASR | No GPU, handwriting, video, German |
| Queue | Postgres jobs, `SKIP LOCKED` | No Redis, one backup, good at this size |
| Push | Web Push + VAPID | No third party; works on installed iOS PWA |
| Print/export | Print route + Chromium PDF | One layout, real file |
| Deploy | Dokploy Swarm apps | Avoids stale Traefik routes, known 502 |
| Tests | Vitest + Playwright + AI evals | Rules, flows, model drift |

## 18. Open questions

1. Who registers the project `kochen` on `ennio.vip`, and who is the operator
   for grants?
2. "Only German is stored" vs "raw text and original stay available": keep the
   original language as an artifact and the German as the canonical recipe?
   This document assumes yes.
3. Shopping list: "the user's own variation" — the latest variation by that
   user in the chain, or a chosen one? Assume the latest.
4. Instagram and TikTok may refuse server access. Is the screenshot fallback
   acceptable for those two sources from day one?
5. "Original and variation side by side": against the current predecessor or
   the snapshot? Assume current, with a drift note.
6. Export format: PDF only, or PDF plus JSON?
7. Do we keep original media forever, or add an operator-set retention?
8. Does account deletion start on `ennio.vip` or inside Rezeptor? The tombstone
   works for both; the trigger needs a decision.
9. Can several timers run at once (one per step), or only one at a time?
   Assume several, one per step.
10. Are comments one reply level or unlimited nesting? Assume one in V1.
