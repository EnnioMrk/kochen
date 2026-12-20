import { useEffect, useState } from "react";
import type { RecipeDetail } from "@rezeptor/contracts";
import { useQuery } from "@tanstack/react-query";
import {
  Camera,
  ChefHat,
  Clock,
  ExternalLink,
  LockKeyhole,
} from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ApiError, api, qk } from "../lib/api";
import { errorText, formatDate } from "../lib/utils";
import {
  Avatar,
  Badge,
  Card,
  EmptyState,
  ImageLightbox,
  MediaImage,
  Skeleton,
} from "../components/ui";
import { BrandMark, BrandWordmark } from "../components/Brand";
import { IngredientRows, ServingsStepper } from "../components/recipes/IngredientList";
import {
  SOURCE_LABEL,
  durationLabel,
  ratingLabel,
  servingsLabel,
} from "../components/recipes/format";

function SharedShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header
        className="border-b border-line/70 bg-paper/85 backdrop-blur-md"
        style={{ paddingTop: "var(--safe-top)" }}
      >
        <div className="mx-auto flex min-h-14 max-w-5xl items-center gap-3 px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2" aria-label="Rezeptor">
            <BrandMark className="h-8 w-auto" />
            <BrandWordmark className="h-5 w-auto text-ink" />
          </Link>
          <span className="ml-auto rounded-full bg-ink/5 px-2.5 py-1 text-xs font-medium text-ink-soft">
            Geteiltes Rezept
          </span>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl px-4 py-5 sm:px-6 sm:py-8">{children}</main>
    </div>
  );
}

function PageLoading() {
  return (
    <SharedShell>
      <div className="space-y-4">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-64 w-full rounded-[var(--radius-card)]" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <Skeleton className="h-72 w-full rounded-[var(--radius-card)]" />
          <Skeleton className="h-48 w-full rounded-[var(--radius-card)]" />
        </div>
      </div>
    </SharedShell>
  );
}

/**
 * `/r/:id?link=<token>` — the read-only view for a person without an account.
 * The token moves from the URL into sessionStorage once, and api() sends it
 * as x-link-token without asking the platform for a member session.
 */
export function SharedRecipePage() {
  const { id = "" } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tokenReady, setTokenReady] = useState(false);
  const [hasToken, setHasToken] = useState(false);
  const [servings, setServings] = useState<number | null>(null);
  const [coverOpen, setCoverOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);

  useEffect(() => {
    if (!id) return;
    const storeKey = `rezeptor.link:${id}`;
    const fromUrl = searchParams.get("link");
    if (fromUrl) {
      try {
        sessionStorage.setItem(storeKey, fromUrl);
      } catch {
        // Storage can be blocked. The URL token still fails clearly.
      }
      const next = new URLSearchParams(searchParams);
      next.delete("link");
      setSearchParams(next, { replace: true });
      setHasToken(true);
    } else {
      let stored: string | null = null;
      try {
        stored = sessionStorage.getItem(storeKey);
      } catch {
        stored = null;
      }
      setHasToken(Boolean(stored));
    }
    setTokenReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const detail = useQuery({
    queryKey: qk.sharedRecipe(id),
    queryFn: () => api<RecipeDetail>(`/api/recipes/${id}`, { anonymous: true }),
    enabled: Boolean(id) && tokenReady && hasToken,
    retry: false,
  });
  const recipe = detail.data;

  useEffect(() => {
    if (!recipe) return;
    const previous = document.title;
    document.title = `${recipe.title} – Rezeptor`;
    return () => {
      document.title = previous;
    };
  }, [recipe]);

  useEffect(() => {
    if (recipe && servings === null) setServings(recipe.servings);
  }, [recipe, servings]);

  if (!id) {
    return (
      <SharedShell>
        <EmptyState
          title="Link unvollständig"
          body="Der Freigabelink enthält kein Rezept."
          icon={<LockKeyhole className="size-8" />}
        />
      </SharedShell>
    );
  }

  if (!tokenReady || (hasToken && detail.isLoading)) return <PageLoading />;

  if (!hasToken) {
    return (
      <SharedShell>
        <EmptyState
          title="Link unvollständig"
          body="Der Freigabelink enthält keinen gültigen Code. Bitte öffne den vollständigen Link."
          icon={<LockKeyhole className="size-8" />}
        />
      </SharedShell>
    );
  }

  if (detail.isError || !recipe) {
    const code = detail.error instanceof ApiError ? detail.error.code : undefined;
    const expired =
      code === "not_found" || code === "unauthenticated" || code === "forbidden";
    return (
      <SharedShell>
        <EmptyState
          title={expired ? "Dieser Link gilt nicht mehr" : "Rezept konnte nicht geladen werden"}
          body={
            expired
              ? "Der Freigabelink wurde widerrufen, oder das Rezept ist nicht mehr verfügbar."
              : errorText(detail.error)
          }
          icon={<ChefHat className="size-8" />}
          action={
            expired ? undefined : (
              <button
                type="button"
                onClick={() => void detail.refetch()}
                className="rounded-xl border border-line bg-surface px-4 py-2.5 text-sm font-medium text-ink shadow-sm transition hover:border-ink/30"
              >
                Erneut versuchen
              </button>
            )
          }
        />
      </SharedShell>
    );
  }

  const currentServings = servings ?? recipe.servings;
  const factor = recipe.servings > 0 ? currentServings / recipe.servings : 1;
  const coverImage = recipe.images.find((image) => image.kind === "cover") ?? recipe.images[0];
  const coverImageId = coverImage?.id;
  const gallery = coverImageId
    ? recipe.images.filter((image) => image.id !== coverImageId)
    : recipe.images.filter((image) => image.url !== recipe.coverUrl);
  const bakingTemperature = recipe.bakingTemperature?.trim();
  const bakingTime = recipe.bakingTime?.trim();
  const bakingRows = [
    bakingTemperature ? { label: "Backtemperatur", value: bakingTemperature } : null,
    bakingTime ? { label: "Backzeit", value: bakingTime } : null,
  ].filter((row): row is { label: string; value: string } => row !== null);

  return (
    <SharedShell>
      <div className="space-y-4">
        <Card className="overflow-hidden">
          <div className="grid grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            <div className="relative aspect-[16/10] overflow-hidden bg-paper-2 sm:aspect-[16/9] md:aspect-auto md:min-h-80">
              {recipe.coverUrl ? (
                <button
                  type="button"
                  className="group absolute inset-0 size-full cursor-zoom-in"
                  aria-label={`Titelbild von ${recipe.title} in voller Größe öffnen`}
                  onClick={() => setCoverOpen(true)}
                >
                  <MediaImage
                    src={recipe.coverUrl}
                    alt={`Titelbild von ${recipe.title}`}
                    loading="eager"
                    className="absolute inset-0 size-full object-cover"
                    fallback={
                      <div className="paper-grain flex size-full min-h-48 items-center justify-center bg-paper-2">
                        <ChefHat className="size-16 text-brand/30" strokeWidth={1.2} />
                      </div>
                    }
                  />
                </button>
              ) : (
                <div className="paper-grain flex size-full min-h-48 items-center justify-center bg-[linear-gradient(135deg,var(--color-paper-2),var(--color-sage-soft))]">
                  <ChefHat className="size-16 text-brand/30" strokeWidth={1.2} />
                </div>
              )}
            </div>

            <div className="min-w-0 p-4 sm:p-7">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge>{SOURCE_LABEL[recipe.sourceType]}</Badge>
                {recipe.archivedAt && <Badge tone="gold">Archiviert</Badge>}
                {recipe.parentId && <Badge tone="brand">Variante</Badge>}
              </div>

              <h1 className="mt-3 text-3xl leading-tight break-words sm:text-4xl">
                {recipe.title}
              </h1>

              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-ink-soft">
                <Avatar name={recipe.owner.name} url={recipe.owner.avatarUrl} size={24} />
                <span>{recipe.owner.deletedAt ? "gelöschtes Konto" : recipe.owner.name}</span>
                <span aria-hidden>·</span>
                <span>{formatDate(recipe.createdAt)}</span>
              </div>

              {recipe.description && (
                <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-ink-soft">
                  {recipe.description}
                </p>
              )}

              {recipe.tags.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {recipe.tags.map((tag) => (
                    <Badge key={tag}>{tag}</Badge>
                  ))}
                </div>
              )}

              {recipe.avgRating != null && (
                <p className="mt-4 text-sm text-ink-soft">
                  {ratingLabel(recipe.avgRating, recipe.ratingCount)}
                </p>
              )}
            </div>
          </div>
        </Card>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="min-w-0 space-y-4">
            <Card className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl">Zutaten</h2>
                <ServingsStepper
                  value={currentServings}
                  base={recipe.servings}
                  baseMax={recipe.servingsMax}
                  onChange={setServings}
                />
              </div>
              {currentServings !== recipe.servings && (
                <p className="mt-2 text-xs text-ink-soft">
                  Mengen für {servingsLabel(currentServings)}. Nur zur Anzeige – das Rezept bleibt
                  bei {servingsLabel(recipe.servings, recipe.servingsMax)}.
                </p>
              )}
              <IngredientRows
                ingredients={recipe.ingredients}
                factor={factor}
                className="mt-3"
              />
              {bakingRows.length > 0 && (
                <dl className="mt-3 space-y-1 rounded-xl bg-paper-2/60 px-3 py-2 text-sm">
                  {bakingRows.map((row) => (
                    <div key={row.label} className="flex items-baseline justify-between gap-3">
                      <dt className="text-ink-soft">{row.label}</dt>
                      <dd className="min-w-0 break-words text-right text-ink">{row.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </Card>

            <Card className="p-4">
              <h2 className="text-xl">Schritte</h2>
              {recipe.steps.length === 0 ? (
                <p className="mt-2 text-sm text-ink-soft">Keine Schritte eingetragen.</p>
              ) : (
                <ol className="mt-3 space-y-4">
                  {recipe.steps.map((step, index) => (
                    <li key={step.id ?? `step-${index}`} className="flex gap-3">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-sage-soft text-sm font-semibold text-sage-text">
                        {index + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
                          {step.text}
                        </p>
                        {step.durationS ? (
                          <p className="mt-1 inline-flex items-center gap-1 text-xs text-ink-soft">
                            <Clock className="size-3.5" />
                            {durationLabel(step.durationS)}
                          </p>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          </div>

          <aside className="min-w-0 space-y-4">
            <Card className="p-4">
              <h2 className="text-base">Details</h2>
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-ink-soft">Portionen</dt>
                  <dd>{servingsLabel(recipe.servings, recipe.servingsMax)}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-ink-soft">Quelle</dt>
                  <dd>{SOURCE_LABEL[recipe.sourceType]}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-ink-soft">Erstellt</dt>
                  <dd>{formatDate(recipe.createdAt)}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-ink-soft">Geändert</dt>
                  <dd>{formatDate(recipe.updatedAt)}</dd>
                </div>
                {recipe.depth > 0 && (
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-ink-soft">Variante</dt>
                    <dd>Stufe {recipe.depth}</dd>
                  </div>
                )}
                {recipe.originalLang && (
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-ink-soft">Sprache</dt>
                    <dd>{recipe.originalLang}</dd>
                  </div>
                )}
              </dl>
            </Card>

            {recipe.sourceUrl && (
              <Card className="p-4">
                <h2 className="text-base">Quelle</h2>
                <a
                  href={recipe.sourceUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="mt-2 inline-flex items-center gap-1.5 break-all text-sm text-brand underline-offset-4 hover:underline"
                >
                  <ExternalLink className="size-4 shrink-0" />
                  {recipe.sourceUrl}
                </a>
              </Card>
            )}

            {gallery.length > 0 && (
              <Card className="p-4">
                <h2 className="flex items-center gap-2 text-base">
                  <Camera className="size-4 text-ink-soft" />
                  Bilder
                </h2>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {gallery.map((image, index) => (
                    <button
                      key={image.id ?? `image-${index}`}
                      type="button"
                      className="block overflow-hidden rounded-xl border border-line transition hover:border-ink/25"
                      aria-label={`Bild ${index + 1} in voller Größe öffnen`}
                      onClick={() =>
                        setLightbox({ src: image.url, alt: `Bild ${index + 1} von ${recipe.title}` })
                      }
                    >
                      <MediaImage
                        src={image.thumbUrl ?? image.url}
                        alt={`Bild ${index + 1} von ${recipe.title}`}
                        loading="lazy"
                        className="aspect-square w-full object-cover"
                        fallback={
                          <span className="flex aspect-square w-full items-center justify-center bg-paper-2 text-ink-soft/70">
                            <Camera className="size-6" strokeWidth={1.4} aria-hidden />
                          </span>
                        }
                      />
                    </button>
                  ))}
                </div>
              </Card>
            )}

            <Card className="space-y-2 p-4">
              <p className="text-sm leading-relaxed text-ink-soft">
                Dieses Rezept wurde mit Rezeptor geteilt. Der Link gilt nur für dieses Rezept,
                solange er nicht widerrufen wird.
              </p>
              <Link
                to="/installieren"
                className="inline-flex min-h-9 items-center text-sm text-brand underline-offset-4 hover:underline"
              >
                Rezeptor kennenlernen
              </Link>
            </Card>
          </aside>
        </div>
      </div>

      <ImageLightbox
        open={coverOpen}
        src={recipe.coverUrl}
        alt={`Titelbild von ${recipe.title}`}
        onClose={() => setCoverOpen(false)}
      />
      <ImageLightbox
        open={lightbox !== null}
        src={lightbox?.src}
        alt={lightbox?.alt}
        onClose={() => setLightbox(null)}
      />
    </SharedShell>
  );
}

