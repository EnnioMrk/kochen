import { useState } from "react";
import type { RecipeImage } from "@rezeptor/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { Crop, Loader2 } from "lucide-react";
import { api, qk } from "../../lib/api";
import { cn } from "../../lib/utils";
import { Button, useToast } from "../ui";
import { uploadErrorMessage, uploadFiles } from "../capture/upload";
import { PhotoEditorDialog } from "../capture/PhotoEditor";

/** The stored photo comes from the app, so the editor never needs R2 CORS. */
async function photoFileFromRecipe(recipeId: string, imageId: string): Promise<File> {
  const response = await api<Response>(`/api/recipes/${recipeId}/images/${imageId}/source`, {
    raw: true,
  });
  const blob = await response.blob();
  const type =
    (response.headers.get("content-type")?.split(";")[0]?.trim() || blob.type || "image/webp").toLowerCase();
  const extension =
    type === "image/png"
      ? "png"
      : type === "image/webp"
        ? "webp"
        : type === "image/gif"
          ? "gif"
          : type === "image/heic" || type === "image/heif"
            ? "heic"
            : "jpg";
  return new File([blob], `foto.${extension}`, { type, lastModified: Date.now() });
}

function invalidateRecipeImages(queryClient: ReturnType<typeof useQueryClient>, recipeId: string): void {
  void queryClient.invalidateQueries({ queryKey: qk.recipe(recipeId) });
  void queryClient.invalidateQueries({ queryKey: ["recipes"] });
  void queryClient.invalidateQueries({ queryKey: ["profile"] });
  void queryClient.invalidateQueries({ queryKey: ["search"] });
  void queryClient.invalidateQueries({ queryKey: qk.trash });
}

/**
 * Open the crop editor for a photo that is already stored and replace its
 * file on save. The row keeps its id and place in the recipe.
 */
export function CropPhotoButton({
  recipeId,
  imageId,
  onReplaced,
  label = "Zuschneiden",
  variant = "secondary",
  size = "sm",
  iconOnly = false,
  className,
  ariaLabel,
}: {
  recipeId: string;
  imageId: string;
  onReplaced?: (image: RecipeImage) => void;
  label?: string;
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md" | "lg";
  iconOnly?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [loading, setLoading] = useState(false);
  const [file, setFile] = useState<File | null>(null);

  const open = async () => {
    if (loading) return;
    setLoading(true);
    try {
      setFile(await photoFileFromRecipe(recipeId, imageId));
    } catch {
      toast.push("Das Foto konnte nicht geladen werden. Versuche es erneut.", "error");
    } finally {
      setLoading(false);
    }
  };

  const save = async (edited: File) => {
    const original = file;
    setFile(null);
    // Nothing changed: do not upload the same photo again.
    if (!original || edited === original) return;
    setLoading(true);
    try {
      const [key] = await uploadFiles([edited], "photo");
      if (!key) throw new Error("upload_failed");
      const answer = await api<{ image: RecipeImage }>(
        `/api/recipes/${recipeId}/images/${imageId}`,
        { method: "PUT", body: { key } },
      );
      invalidateRecipeImages(queryClient, recipeId);
      onReplaced?.(answer.image);
      toast.push("Foto gespeichert.", "success");
    } catch (error) {
      toast.push(uploadErrorMessage(error, "upload"), "error");
    } finally {
      setLoading(false);
    }
  };

  const name = ariaLabel ?? label;

  return (
    <>
      {iconOnly ? (
        <button
          type="button"
          aria-label={name}
          title={name}
          disabled={loading}
          onClick={() => void open()}
          className={cn(
            "tap tap-target inline-flex size-9 items-center justify-center rounded-full border border-line bg-surface/95 text-ink shadow-sm backdrop-blur-sm transition hover:border-ink/30 active:scale-95 disabled:opacity-60",
            className,
          )}
        >
          {loading ? <Loader2 className="size-4 animate-spin" /> : <Crop className="size-4" />}
        </button>
      ) : (
        <Button
          type="button"
          variant={variant}
          size={size}
          loading={loading}
          aria-label={ariaLabel}
          className={className}
          onClick={() => void open()}
        >
          <Crop className="size-4" />
          {label}
        </Button>
      )}
      {file && (
        <PhotoEditorDialog
          file={file}
          onCancel={() => setFile(null)}
          onSave={(edited) => void save(edited)}
        />
      )}
    </>
  );
}
