import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, qk } from "../lib/api";
import { clearSignupName, readSignupName } from "../lib/signup-name";
import { Button, Card, Field, Input } from "./ui";
import { BrandMark, BrandWordmark } from "./Brand";

/**
 * Blocks the app until a member states a first and last name. The platform
 * handle is never shown, so the first open of every account lands here.
 */
export function NameOnboarding({ email }: { email: string | null }) {
  const queryClient = useQueryClient();
  const [draft] = useState(() => readSignupName(email));
  const [firstName, setFirstName] = useState(draft?.firstName ?? "");
  const [lastName, setLastName] = useState(draft?.lastName ?? "");
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (body: { firstName: string; lastName: string }) =>
      api<{ updated: boolean }>("/api/me", { method: "PATCH", body }),
    onSuccess: async () => {
      clearSignupName(email);
      await queryClient.invalidateQueries({ queryKey: qk.me });
    },
    onError: (caught) =>
      setError(caught instanceof Error ? caught.message : "Der Name konnte nicht gespeichert werden."),
  });

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const first = firstName.trim();
    const last = lastName.trim();
    if (!first || !last) {
      setError("Bitte trage einen Vor- und einen Nachnamen ein.");
      return;
    }
    setError(null);
    save.mutate({ firstName: first, lastName: last });
  }

  return (
    <div
      className="paper-grain flex min-h-dvh items-center justify-center px-4"
      style={{
        paddingTop: "calc(2rem + var(--safe-top))",
        paddingBottom: "calc(2rem + var(--safe-bottom))",
      }}
    >
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <BrandMark className="mx-auto mb-3 h-16 w-auto" />
          <h1 className="flex justify-center">
            <BrandWordmark className="h-9 w-auto text-ink" label="Rezeptor" />
          </h1>
          <p className="mt-2 text-sm text-ink-soft">Rezepte für Familie und Freunde.</p>
        </div>

        <Card className="p-6">
          <h2 className="text-xl">Wie heißt du?</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">
            Rezeptor ist nicht öffentlich. Deinen Namen sehen nur deine Freunde. Trage deshalb deinen
            Vor- und Nachnamen ein. Dein ennio.vip-Benutzername wird nicht angezeigt.
          </p>
          {draft && (
            <p className="mt-2 rounded-lg bg-sage-soft px-3 py-2 text-sm leading-relaxed text-sage-text">
              Deine Angaben aus der Anmeldung sind schon eingetragen. Prüfe sie bitte.
            </p>
          )}

          <form className="mt-5 space-y-3" onSubmit={submit}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Vorname">
                <Input
                  value={firstName}
                  onChange={(event) => setFirstName(event.target.value)}
                  autoComplete="given-name"
                  maxLength={60}
                  required
                  autoFocus
                />
              </Field>
              <Field label="Nachname">
                <Input
                  value={lastName}
                  onChange={(event) => setLastName(event.target.value)}
                  autoComplete="family-name"
                  maxLength={60}
                  required
                />
              </Field>
            </div>

            {error && (
              <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
                {error}
              </p>
            )}

            <Button type="submit" className="w-full" loading={save.isPending}>
              Namen speichern
            </Button>
          </form>

          <p className="mt-4 text-xs leading-relaxed text-ink-soft">
            Du kannst deinen Namen später in den Einstellungen ändern.
          </p>
        </Card>
      </div>
    </div>
  );
}
