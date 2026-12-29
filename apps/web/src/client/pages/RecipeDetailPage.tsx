import { useEffect, useRef, useState, type ReactNode } from "react";
import type { RecipeDetail, RecipeDiff, RecipeSourceText } from "@rezeptor/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Camera,
  ChefHat,
  Clock,
  ExternalLink,
  Heart,
  Pencil,
  Play,
  Printer,
  RotateCcw,
  Share2,
  Trash2,
  UtensilsCrossed,
} from "lucide-react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ApiError, api, qk } from "../lib/api";
import { preloadEditor } from "../lib/preload";
import { useMe } from "../lib/session";
import { cn, errorText, formatDate, relativeTime } from "../lib/utils";
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  IconButton,
  ImageLightbox,
  Modal,
  Skeleton,
  Stars,
  useToast,
} from "../components/ui";
import { CommentsSection } from "../components/recipes/CommentsSection";
import { CoverUpload } from "../components/recipes/CoverUpload";
import { CropPhotoButton } from "../components/recipes/CropPhotoButton";
import { DiffView } from "../components/recipes/DiffView";
import { ExportControls } from "../components/recipes/ExportControls";
import { RecipeCarousel, recipePhotos } from "../components/recipes/ImageGallery";
import { IngredientRows, ServingsStepper } from "../components/recipes/IngredientList";
import { ShareModal } from "../components/recipes/ShareModal";
import {
  SOURCE_LABEL,
  VISIBILITY_LABEL,
  decimal,
  durationLabel,
  ratingLabel,
  servingsLabel,
} from "../components/recipes/format";

type ConfirmAction = "archive" | "delete" | "uncook";

/** One long source text inside a disclosure. It loads only when opened. */
function SourceText({
  text,
  state,
  onRetry,
}: {
  text: string | null | undefined;
  state: "loading" | "error" | "ready";
  onRetry: () => void;
}) {
  if (state === "loading") {
    return <p className="mt-2 text-xs leading-relaxed text-ink-soft">Text wird geladen …</p>;
  }
  if (state === "error") {
    return (
      <p className="mt-2 text-xs leading-relaxed text-ink-soft">
        Der Text konnte nicht geladen werden.{" "}
        <button type="button" className="underline underline-offset-4 hover:text-ink" onClick={onRetry}>
          Erneut versuchen
        </button>
      </p>
    );
  }
  if (!text) {
    return <p className="mt-2 text-xs leading-relaxed text-ink-soft">Kein Text gespeichert.</p>;
  }
  return (
    <p className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-ink-soft">
      {text}
    </p>
  );
}

/** One gallery tile. A broken file keeps a quiet placeholder instead of a dead link. */
function GalleryTile({
  url,
  thumb,
  index,
  onOpen,
  action,
}: {
  url: string;
  thumb?: string;
  index: number;
  onOpen: () => void;
  action?: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="relative">
      {failed ? (
        <span className="flex aspect-square w-full items-center justify-center rounded-xl border border-line bg-paper-2 text-ink-soft/70">
          <Camera className="size-6" strokeWidth={1.4} aria-hidden />
          <span className="sr-only">Bild {index + 1} ist nicht verfügbar.</span>
        </span>
      ) : (
        <button
          type="button"
          onClick={onOpen}
          aria-label={`Bild ${index + 1} in voller Größe öffnen`}
          className="block w-full overflow-hidden rounded-xl border border-line transition hover:border-ink/25"
        >
          <img
            src={thumb ?? url}
            alt={`Bild ${index + 1}`}
            loading="lazy"
            onError={() => setFailed(true)}
            className="aspect-square w-full object-cover"
          />
        </button>
      )}
      {action && <div className="absolute top-2 right-2 z-10">{action}</div>}
    </div>
  );
}

export function RecipeDetailPage() {
  const { id = "" } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const me = useMe();

  const [linkReady, setLinkReady] = useState(() => !searchParams.get("link"));
  const [servings, setServings] = useState<number | null>(null);
  const [forkOpen, setForkOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const [showAllTags, setShowAllTags] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [ratingBlocked, setRatingBlocked] = useState(false);
  const [cookHighlighted, setCookHighlighted] = useState(false);
  const gekochtRef = useRef<HTMLButtonElement | null>(null);
  const cookHighlightTimer = useRef<number | null>(null);

  /* The private link token lives in the URL once, then only in sessionStorage.
     api() reads `rezeptor.link:<id>` and sends it as x-link-token. */
  useEffect(() => {
    if (!id) return;
    const token = searchParams.get("link");
    if (token) {
      try {
        sessionStorage.setItem(`rezeptor.link:${id}`, token);
      } catch {
        // Storage can be blocked; the request then fails with a clear message.
      }
      const next = new URLSearchParams(searchParams);
      next.delete("link");
      setSearchParams(next, { replace: true });
    }
    setLinkReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const detail = useQuery({
    queryKey: qk.recipe(id),
    queryFn: () => api<RecipeDetail>(`/api/recipes/${id}`),
    enabled: Boolean(id) && linkReady,
  });
  const recipe = detail.data;

  // The cook view is the next likely step from this page.
  useEffect(() => {
    void import("./CookingPage").catch(() => undefined);
    void import("./PrintPage").catch(() => undefined);
  }, []);

  /* The comparison sits below the steps. Read it when the reader comes near,
     not right after the recipe. That keeps one request off the first view. */
  const diffRef = useRef<HTMLDivElement | null>(null);
  const [diffNear, setDiffNear] = useState(false);
  useEffect(() => {
    if (!recipe?.parentId || diffNear) return;
    const element = diffRef.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      setDiffNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setDiffNear(true);
        observer.disconnect();
      },
      { rootMargin: "300px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [recipe?.parentId, diffNear]);

  const diff = useQuery({
    queryKey: qk.diff(id),
    queryFn: () => api<RecipeDiff>(`/api/recipes/${id}/diff`),
    enabled: Boolean(recipe?.parentId) && diffNear,
  });

  /* The source text of a page or a photo can be very long. It stays on the
     server until the reader opens the disclosure. */
  const [sourceOpen, setSourceOpen] = useState(false);
  const sourceText = useQuery({
    queryKey: qk.recipeSource(id),
    queryFn: () => api<RecipeSourceText>(`/api/recipes/${id}/source`),
    enabled: Boolean(id) && sourceOpen,
    staleTime: 5 * 60_000,
  });

  useEffect(() => {
    setServings(null);
    setRatingBlocked(false);
    setCookHighlighted(false);
    setLightboxIndex(null);
  }, [id]);

  useEffect(
    () => () => {
      if (cookHighlightTimer.current !== null) window.clearTimeout(cookHighlightTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (recipe && servings === null) setServings(recipe.servings);
  }, [recipe, servings]);

  const invalidateRecipe = () => {
    void queryClient.invalidateQueries({ queryKey: qk.recipe(id) });
    void queryClient.invalidateQueries({ queryKey: ["recipes"] });
    // The tag chips on the list show only tags of live recipes.
    void queryClient.invalidateQueries({ queryKey: ["tags"] });
  };

  const cook = useMutation({
    mutationFn: () =>
      api<{ state: string; count: number; lastCookedAt: string }>(
        `/api/recipes/${id}/cook`,
        { method: "POST" },
      ),
    onSuccess: () => {
      setRatingBlocked(false);
      invalidateRecipe();
      toast.push("Gekocht gespeichert.", "success");
    },
    onError: (error) => toast.push(errorText(error), "error"),
  });

  const uncook = useMutation({
    mutationFn: () =>
      api<{ state: string; count: number; lastCookedAt: string | null }>(
        `/api/recipes/${id}/cook`,
        { method: "DELETE" },
      ),
    onSuccess: () => {
      setConfirm(null);
      invalidateRecipe();
      toast.push("Koch-Markierung entfernt.", "success");
    },
    onError: (error) => {
      setConfirm(null);
      toast.push(errorText(error), "error");
    },
  });

  const rate = useMutation({
    mutationFn: (stars: number) =>
      api<{ myRating: number; avgRating: number | null; ratingCount: number }>(
        `/api/recipes/${id}/rating`,
        { method: "POST", body: { stars } },
      ),
    onSuccess: () => {
      invalidateRecipe();
      toast.push("Bewertung gespeichert.", "success");
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "forbidden") {
        toast.push("Bewerten geht erst nach dem Kochen. Koche das Rezept zuerst.", "error");
        return;
      }
      toast.push(errorText(error), "error");
    },
  });

  const fork = useMutation({
    mutationFn: (target: { servings: number; servingsMax: number | null }) =>
      api<RecipeDetail>(`/api/recipes/${id}/fork`, {
        method: "POST",
        body: target,
      }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ["recipes"] });
      setForkOpen(false);
      toast.push("Variante erstellt.", "success");
      navigate(`/rezept/${created.id}`);
    },
    onError: (error) => toast.push(errorText(error), "error"),
  });

  const archive = useMutation({
    mutationFn: () =>
      api<RecipeDetail>(`/api/recipes/${id}/archive`, { method: "POST" }),
    onSuccess: () => {
      invalidateRecipe();
      setConfirm(null);
      toast.push("Rezept archiviert.", "success");
    },
    onError: (error) => toast.push(errorText(error), "error"),
  });

  const remove = useMutation({
    mutationFn: () =>
      api<{ deleted: boolean }>(`/api/recipes/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["recipes"] });
      void queryClient.invalidateQueries({ queryKey: ["tags"] });
      setConfirm(null);
      toast.push("Rezept gelöscht.", "success");
      navigate("/");
    },
    onError: (error) => toast.push(errorText(error), "error"),
  });

  const favorite = useMutation({
    mutationFn: (next: boolean) =>
      api<{ favorited: boolean }>(`/api/recipes/${id}/favorite`, {
        method: next ? "POST" : "DELETE",
      }),
    onSuccess: (data) => {
      queryClient.setQueryData<RecipeDetail>(qk.recipe(id), (current) =>
        current ? { ...current, favorited: data.favorited } : current,
      );
      void queryClient.invalidateQueries({ queryKey: ["recipes"] });
      void queryClient.invalidateQueries({ queryKey: qk.favorites });
      toast.push(data.favorited ? "Zu Favoriten hinzugefügt." : "Aus Favoriten entfernt.", "success");
    },
    onError: (error) => toast.push(errorText(error), "error"),
  });

  if (!id) {
    return (
      <EmptyState
        title="Rezept nicht gefunden"
        body="Der Link ist unvollständig."
        action={<Button onClick={() => navigate("/")}>Zu meinen Rezepten</Button>}
      />
    );
  }

  if (detail.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-64 w-full rounded-[var(--radius-card)]" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <Skeleton className="h-72 w-full rounded-[var(--radius-card)]" />
          <Skeleton className="h-56 w-full rounded-[var(--radius-card)]" />
        </div>
      </div>
    );
  }

  if (detail.isError || !recipe) {
    const code = detail.error instanceof ApiError ? detail.error.code : undefined;
    const notFound = code === "not_found";
    const forbidden = code === "forbidden";
    return (
      <EmptyState
        title={notFound ? "Rezept nicht gefunden" : forbidden ? "Kein Zugang" : "Rezept konnte nicht geladen werden"}
        body={
          notFound
            ? "Das Rezept gibt es nicht mehr, der Link ist falsch, oder der Link gilt für ein anderes Rezept."
            : forbidden
              ? "Dieses Rezept ist privat. Ein privater Link öffnet nur sein eigenes Rezept."
              : errorText(detail.error)
        }
        icon={<ChefHat className="size-8" />}
        action={
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button onClick={() => navigate("/")}>Zu meinen Rezepten</Button>
            {!notFound && !forbidden && (
              <Button variant="secondary" onClick={() => void detail.refetch()}>
                Erneut versuchen
              </Button>
            )}
          </div>
        }
      />
    );
  }

  const currentServings = servings ?? recipe.servings;
  const factor = recipe.servings > 0 ? currentServings / recipe.servings : 1;
  const cookStatus = recipe.myCookStatus;
  const cookedText =
    cookStatus && cookStatus.state === "cooked"
      ? `${cookStatus.count}-mal gekocht${
          cookStatus.lastCookedAt ? ` · zuletzt ${relativeTime(cookStatus.lastCookedAt)}` : ""
        }`
      : "noch ungetestet";
  const photos = recipePhotos(recipe);
  const gallery = photos.slice(1);
  const friends = recipe.variedByFriends ?? [];
  const isOwner = Boolean(me.data && me.data.id === recipe.owner.id);
  const isAdmin = me.data?.role === "admin" || me.data?.role === "owner";
  const canRate = cookStatus?.state === "cooked";
  const ratingText = recipe.myRating
    ? `${decimal(recipe.myRating)} von 5`
    : canRate
      ? "Noch nicht bewertet."
      : null;

  const attemptRate = (stars: number) => {
    if (!canRate) {
      setRatingBlocked(true);
      const button = gekochtRef.current;
      if (button) {
        const reduce =
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        button.scrollIntoView({
          behavior: reduce ? "auto" : "smooth",
          block: "center",
          inline: "nearest",
        });
      }
      if (cookHighlightTimer.current !== null) {
        window.clearTimeout(cookHighlightTimer.current);
      }
      setCookHighlighted(true);
      cookHighlightTimer.current = window.setTimeout(() => {
        setCookHighlighted(false);
        cookHighlightTimer.current = null;
      }, 1900);
      return;
    }
    setRatingBlocked(false);
    rate.mutate(stars);
  };

  const ownTags = recipe.tags;
  const visibleTags = showAllTags ? ownTags : ownTags.slice(0, 8);
  const hiddenTagCount = ownTags.length - 8;

  const bakingTemperature = recipe.bakingTemperature?.trim();
  const bakingTime = recipe.bakingTime?.trim();
  const bakingRows = [
    bakingTemperature ? { label: "Backtemperatur", value: bakingTemperature } : null,
    bakingTime ? { label: "Backzeit", value: bakingTime } : null,
  ].filter((row): row is { label: string; value: string } => row !== null);

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden">
        <div className="grid grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <div className="relative aspect-[16/10] overflow-hidden bg-paper-2 sm:aspect-[16/9] md:aspect-auto md:min-h-80">
            {photos.length > 0 ? (
              <RecipeCarousel
                key={id}
                photos={photos}
                title={recipe.title}
                loading="eager"
                onOpen={setLightboxIndex}
              />
            ) : (
              <div className="paper-grain flex size-full min-h-48 flex-col items-center justify-center gap-3 bg-[linear-gradient(135deg,var(--color-paper-2),var(--color-sage-soft))]">
                <ChefHat className="size-16 text-brand/30" strokeWidth={1.2} />
                {recipe.canEdit && (
                  <CoverUpload recipeId={id} label="Foto hinzufügen" />
                )}
              </div>
            )}
          </div>

          <div className="min-w-0 p-4 sm:p-7">
            <div className="flex items-start justify-between gap-3">
              <h1 className="min-w-0 text-3xl leading-tight break-words sm:text-4xl">{recipe.title}</h1>
              <IconButton
                label={recipe.favorited ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen"}
                aria-pressed={Boolean(recipe.favorited)}
                disabled={favorite.isPending}
                onClick={() => favorite.mutate(!recipe.favorited)}
                className={cn(
                  "shrink-0 border border-line bg-surface/90 shadow-sm disabled:opacity-60",
                  recipe.favorited ? "text-brand" : "text-ink-soft hover:text-brand",
                )}
              >
                <Heart className={cn("size-5", recipe.favorited && "fill-current")} />
              </IconButton>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-ink-soft">
              <Avatar name={recipe.owner.name} url={recipe.owner.avatarUrl} size={24} />
              {recipe.owner.deletedAt ? (
                <span>gelöschtes Konto</span>
              ) : (
                <Link
                  to={`/profil/${recipe.owner.id}`}
                  className="tap-target inline-flex min-h-11 items-center underline-offset-4 hover:text-ink hover:underline"
                >
                  {recipe.owner.name}
                </Link>
              )}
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
                {visibleTags.map((tag) => (
                  <Badge key={tag}>{tag}</Badge>
                ))}
                {hiddenTagCount > 0 && (
                  <button
                    type="button"
                    aria-expanded={showAllTags}
                    onClick={() => setShowAllTags((current) => !current)}
                    className="inline-flex items-center rounded-full bg-ink/5 px-2.5 py-1 text-xs font-medium text-ink-soft transition hover:bg-ink/10 hover:text-ink"
                  >
                    {showAllTags ? "weniger anzeigen" : `+${hiddenTagCount} weitere`}
                  </button>
                )}
              </div>
            )}

            <div className="mt-4 space-y-2 border-t border-line pt-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="text-sm font-medium text-ink">Deine Bewertung</span>
                <Stars
                  value={recipe.myRating ?? null}
                  size={26}
                  onChange={attemptRate}
                />
                {ratingText && <span className="text-xs text-ink-soft">{ratingText}</span>}
                {rate.isPending && <span className="text-xs text-ink-soft">speichert …</span>}
              </div>
              {recipe.avgRating != null && (
                <div className="flex flex-wrap items-center gap-2 text-sm text-ink-soft">
                  <Stars value={recipe.avgRating} readOnly size={16} />
                  <span>{ratingLabel(recipe.avgRating, recipe.ratingCount)}</span>
                </div>
              )}
              {canRate ? (
                <p className="text-xs text-ink-soft">{cookedText}</p>
              ) : ratingBlocked ? (
                <p role="alert" className="text-xs text-danger">
                  Bewerten ist erst nach dem ersten Kochen möglich.
                </p>
              ) : null}
            </div>

            {friends.length > 0 && (
              <div className="mt-4 flex items-center gap-2 rounded-xl bg-paper-2/60 px-3 py-2">
                <div className="flex -space-x-2">
                  {friends.slice(0, 5).map((friend) => (
                    <Avatar key={friend.id} name={friend.name} url={friend.avatarUrl} size={22} />
                  ))}
                </div>
                <span className="text-xs text-ink-soft">
                  {friends.length === 1
                    ? "1 Freund hat eine Variante erstellt"
                    : `${friends.length} Freunde haben Varianten erstellt`}
                </span>
              </div>
            )}
          </div>
        </div>
      </Card>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch">
          <Button
            className="sm:mr-auto"
            onClick={() => navigate(`/rezept/${id}/kochen`)}
          >
            <Play className="size-4" />
            Kochen
          </Button>
          {recipe.canEdit && (
            <Button
              variant="secondary"
              onClick={() => navigate(`/rezept/${id}/bearbeiten`)}
              onMouseEnter={preloadEditor}
              onFocus={preloadEditor}
              onTouchStart={preloadEditor}
            >
              <Pencil className="size-4" />
              Bearbeiten
            </Button>
          )}
        </div>
        <div className="flex w-full items-center justify-between gap-2 border-t border-line pt-2 max-sm:gap-1 max-sm:[&>button]:px-1.5 max-sm:[&>button]:text-xs">
          {cookStatus?.state === "cooked" ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setConfirm("uncook")}
            >
              <RotateCcw className="size-4" />
              Nicht gekocht
            </Button>
          ) : (
            <Button
              ref={gekochtRef}
              variant="sage"
              size="sm"
              loading={cook.isPending}
              className={cn(cookHighlighted && "cook-highlight")}
              onClick={() => cook.mutate()}
            >
              <UtensilsCrossed className="size-4" />
              Gekocht
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate(`/rezept/${id}/drucken`)}
          >
            <Printer className="size-4" />
            Drucken
          </Button>
          <ExportControls recipeId={id} title={recipe.title} />
          {recipe.canShare && recipe.visibility !== "private" && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShareOpen(true)}
            >
              <Share2 className="size-4" />
              Teilen
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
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
                Mengen für {servingsLabel(currentServings)}. Nur zur Anzeige – das
                Rezept bleibt bei {servingsLabel(recipe.servings, recipe.servingsMax)}.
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
            {recipe.canFork && (
              <div className="mt-4 border-t border-line pt-4">
                <Button variant="secondary" size="sm" onClick={() => setForkOpen(true)}>
                  Als Variante übernehmen
                </Button>
              </div>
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

          {recipe.parentId && (
            <div ref={diffRef}>
              <Card className="p-4">
                <h2 className="text-xl">Vergleich mit dem Original</h2>
              {!diff.data && !diff.isError && (
                <div className="mt-3 space-y-2">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              )}
              {diff.isError && (
                <div className="mt-2 text-sm">
                  <p>Der Vergleich konnte nicht geladen werden.</p>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="mt-1 px-0"
                    onClick={() => void diff.refetch()}
                  >
                    Erneut versuchen
                  </Button>
                </div>
              )}
              {diff.data && (
                <div className="mt-3">
                  <DiffView diff={diff.data} />
                </div>
              )}
              <p className="mt-4 text-xs text-ink-soft">
                <Link
                  to={`/rezept/${recipe.parentId}`}
                  className="underline-offset-4 hover:text-ink hover:underline"
                >
                  Original öffnen
                </Link>
              </p>
            </Card>
            </div>
          )}

          <Card className="p-4">
            <CommentsSection
              recipeId={id}
              canComment={recipe.canComment}
              isOwner={isOwner}
              currentUserId={me.data?.id}
            />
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
              {isOwner && (
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-ink-soft">Sichtbarkeit</dt>
                  <dd>{VISIBILITY_LABEL[recipe.visibility]}</dd>
                </div>
              )}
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

          {(recipe.sourceUrl || recipe.hasRawText || recipe.hasTranscript) && (
            <Card className="p-4">
              <h2 className="text-base">Quelle</h2>
              {recipe.sourceUrl && (
                <a
                  href={recipe.sourceUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="mt-2 inline-flex items-center gap-1.5 break-all text-sm text-brand underline-offset-4 hover:underline"
                >
                  <ExternalLink className="size-4 shrink-0" />
                  {recipe.sourceUrl}
                </a>
              )}
              {recipe.hasRawText && (
                <details
                  className="mt-3 rounded-xl border border-line bg-surface/70 px-3 py-2"
                  onToggle={(event) => {
                    if (event.currentTarget.open) setSourceOpen(true);
                  }}
                >
                  <summary className="cursor-pointer text-sm font-medium text-ink">
                    Originaltext
                  </summary>
                  <SourceText
                    text={sourceText.data?.rawText}
                    state={
                      sourceText.isError ? "error" : sourceText.data ? "ready" : "loading"
                    }
                    onRetry={() => void sourceText.refetch()}
                  />
                </details>
              )}
              {recipe.hasTranscript && (
                <details
                  className="mt-2 rounded-xl border border-line bg-surface/70 px-3 py-2"
                  onToggle={(event) => {
                    if (event.currentTarget.open) setSourceOpen(true);
                  }}
                >
                  <summary className="cursor-pointer text-sm font-medium text-ink">
                    Transkript
                  </summary>
                  <SourceText
                    text={sourceText.data?.transcript}
                    state={
                      sourceText.isError ? "error" : sourceText.data ? "ready" : "loading"
                    }
                    onRetry={() => void sourceText.refetch()}
                  />
                </details>
              )}
            </Card>
          )}

          {gallery.length > 0 && (
            <Card className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-base">
                  <Camera className="size-4 text-ink-soft" />
                  Bilder
                </h2>
                {recipe.canEdit && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => navigate(`/rezept/${id}/bearbeiten`)}
                    onMouseEnter={preloadEditor}
                    onFocus={preloadEditor}
                    onTouchStart={preloadEditor}
                  >
                    <Pencil className="size-3.5" />
                    Verwalten
                  </Button>
                )}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {gallery.map((image, index) => (
                  <GalleryTile
                    key={image.id ?? `image-${index}`}
                    url={image.url}
                    thumb={image.thumbUrl}
                    index={index}
                    onOpen={() => setLightboxIndex(index + 1)}
                    action={
                      recipe.canEdit && image.id ? (
                        <CropPhotoButton
                          recipeId={id}
                          imageId={image.id}
                          iconOnly
                          ariaLabel={`Bild ${index + 1} zuschneiden`}
                        />
                      ) : undefined
                    }
                  />
                ))}
              </div>
            </Card>
          )}

          {(recipe.canEdit || isAdmin) && (
            <Card className="space-y-2 p-4">
              <h2 className="text-base">Verwalten</h2>
              {recipe.canEdit && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  onClick={() => setConfirm("archive")}
                >
                  <Archive className="size-4" />
                  Archivieren
                </Button>
              )}
              <Button
                variant="danger"
                size="sm"
                className="w-full"
                onClick={() => setConfirm("delete")}
              >
                <Trash2 className="size-4" />
                Löschen
              </Button>
            </Card>
          )}
        </aside>
      </div>

      <ImageLightbox
        open={lightboxIndex !== null}
        images={photos.map((photo, position) => ({
          url: photo.fullUrl,
          alt: position === 0 ? `Titelbild von ${recipe.title}` : `Bild ${position + 1} von ${recipe.title}`,
        }))}
        index={lightboxIndex ?? 0}
        onIndexChange={setLightboxIndex}
        onClose={() => setLightboxIndex(null)}
      />

      <Modal
        open={forkOpen}
        onClose={() => setForkOpen(false)}
        title="Als Variante übernehmen"
        footer={
          <>
            <Button variant="secondary" onClick={() => setForkOpen(false)}>
              Abbrechen
            </Button>
            <Button
              loading={fork.isPending}
              onClick={() =>
                fork.mutate({
                  servings: currentServings,
                  servingsMax:
                    currentServings === recipe.servings ? recipe.servingsMax : null,
                })
              }
            >
              Variante erstellen
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-ink-soft">
            Das Rezept wird als neue Variante kopiert. Die Portionszahl wird
            dabei gesetzt. Prüfe die Mengen danach im Editor.
          </p>
          <div className="flex items-center gap-3">
            <span className="text-sm text-ink">Portionen</span>
            <ServingsStepper
              value={currentServings}
              base={recipe.servings}
              baseMax={recipe.servingsMax}
              onChange={setServings}
            />
          </div>
          <p className="text-xs text-ink-soft">
            Du kannst die Variante danach bearbeiten und als eigenes Rezept
            speichern.
          </p>
        </div>
      </Modal>

      <ShareModal
        recipeId={id}
        title={recipe.title}
        visibility={recipe.visibility}
        open={shareOpen}
        onClose={() => setShareOpen(false)}
      />

      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={
          confirm === "delete"
            ? "Rezept löschen"
            : confirm === "uncook"
              ? "Kochen zurücknehmen"
              : "Rezept archivieren"
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>
              Abbrechen
            </Button>
            <Button
              variant={confirm === "archive" ? "primary" : "danger"}
              loading={archive.isPending || remove.isPending || uncook.isPending}
              onClick={() => {
                if (confirm === "delete") remove.mutate();
                else if (confirm === "uncook") uncook.mutate();
                else archive.mutate();
              }}
            >
              {confirm === "delete"
                ? "Löschen"
                : confirm === "uncook"
                  ? "Markierung entfernen"
                  : "Archivieren"}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-ink-soft">
          {confirm === "delete"
            ? "Das Rezept landet für 7 Tage im Papierkorb. Danach wird es endgültig gelöscht. Varianten bleiben sichtbar."
            : confirm === "uncook"
              ? "Die Koch-Markierung wird entfernt. Eine Bewertung von dir wird dabei gelöscht, weil Bewerten ein Kochen voraussetzt."
              : "Das Rezept verschwindet aus der Liste und landet im Archiv. Du kannst es dort wiederherstellen."}
        </p>
      </Modal>
    </div>
  );
}
