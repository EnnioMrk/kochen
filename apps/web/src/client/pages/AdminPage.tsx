import { useDeferredValue, useEffect, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AdminPeoplePage,
  LogPage,
  PlatformCredential,
  PlatformName,
  PlatformTestStatus,
  Role,
} from "@rezeptor/contracts";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronRight, KeyRound, RefreshCw, ScrollText, Search, UserPlus, Users } from "lucide-react";
import { api, qk } from "../lib/api";
import { useMe } from "../lib/session";
import { cn, errorText, formatDate, formatDateTime } from "../lib/utils";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Segmented,
  Skeleton,
  Textarea,
  useToast,
} from "../components/ui";

const PLATFORMS: Array<{ id: PlatformName; name: string; hint: string }> = [
  {
    id: "youtube",
    name: "YouTube",
    hint: "Für Videos, die der Server ohne Anmeldung nicht laden kann.",
  },
  {
    id: "instagram",
    name: "Instagram",
    hint: "Für Reels und Beiträge, die nur mit Konto sichtbar sind.",
  },
  {
    id: "tiktok",
    name: "TikTok",
    hint: "Für Videos, die der Server ohne Anmeldung nicht laden kann.",
  },
];

function PlatformCard({
  platform,
  name,
  hint,
  credential,
}: {
  platform: PlatformName;
  name: string;
  hint: string;
  credential: PlatformCredential;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [username, setUsername] = useState(credential.username ?? "");
  const [password, setPassword] = useState("");
  const [cookies, setCookies] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [testJobId, setTestJobId] = useState<string | null>(null);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: qk.platformCredentials });

  const save = useMutation({
    mutationFn: () =>
      api<PlatformCredential>(`/api/admin/platforms/${platform}`, {
        method: "PUT",
        body: {
          username,
          ...(password ? { password } : {}),
          ...(cookies ? { cookies } : {}),
        },
      }),
    onSuccess: () => {
      setPassword("");
      setCookies("");
      setTestJobId(null);
      toast.push(`Zugang für ${name} gespeichert.`, "success");
      void invalidate();
    },
    onError: (error) => toast.push(errorText(error), "error"),
  });

  const remove = useMutation({
    mutationFn: () => api(`/api/admin/platforms/${platform}`, { method: "DELETE" }),
    onSuccess: () => {
      setConfirmDelete(false);
      setUsername("");
      setPassword("");
      setCookies("");
      setTestJobId(null);
      toast.push(`Zugang für ${name} entfernt.`, "info");
      void invalidate();
    },
    onError: (error) => toast.push(errorText(error), "error"),
  });

  const startTest = useMutation({
    mutationFn: () =>
      api<{ jobId: string }>(`/api/admin/platforms/${platform}/test`, { method: "POST" }),
    onSuccess: (data) => setTestJobId(data.jobId),
    onError: (error) => toast.push(errorText(error), "error"),
  });

  const test = useQuery({
    queryKey: ["admin", "platform-test", testJobId],
    queryFn: () => api<PlatformTestStatus>(`/api/admin/tests/${testJobId}`),
    enabled: Boolean(testJobId),
    refetchInterval: (query) => (query.state.data?.running ? 1500 : false),
  });

  const stored = credential.hasPassword || credential.hasCookies;
  const testing = startTest.isPending || Boolean(test.data?.running) || test.isFetching;
  const result = test.data?.running ? null : test.data?.result ?? null;

  return (
    <Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xl">
          <KeyRound className="size-5 text-ink-soft" />
          {name}
        </h2>
        <Badge tone={stored ? "sage" : "neutral"}>
          {stored ? "Zugang hinterlegt" : "Nicht hinterlegt"}
        </Badge>
      </div>
      <p className="text-sm leading-relaxed text-ink-soft">{hint}</p>

      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Benutzername oder E-Mail">
          <Input
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="off"
            placeholder="name@example.com"
          />
        </Field>

        <Field
          label="Passwort"
          hint={
            credential.hasPassword
              ? "Ein Passwort ist gespeichert. Leer lassen, um es zu behalten."
              : "Optional. Wird verschlüsselt gespeichert."
          }
        >
          <Input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="new-password"
            placeholder="••••••••"
          />
        </Field>

        <Field
          label="Cookies (cookies.txt)"
          hint={
            credential.hasCookies
              ? "Cookies sind gespeichert. Leer lassen, um sie zu behalten."
              : "Netscape-Format. Aus dem Browser exportieren und hier einfügen. Die Datei muss die Anmeldung enthalten, bei Instagram die Zeile sessionid."
          }
        >
          <Textarea
            value={cookies}
            onChange={(event) => setCookies(event.target.value)}
            className="min-h-28 font-mono text-xs"
            placeholder="# Netscape HTTP Cookie File"
          />
        </Field>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" loading={save.isPending}>
            Speichern
          </Button>
          <Button
            type="button"
            variant="secondary"
            loading={testing}
            disabled={!stored}
            onClick={() => startTest.mutate()}
          >
            Verbindung testen
          </Button>
          {stored &&
            (confirmDelete ? (
              <>
                <Button
                  // Inside the form, so the type must be explicit.
                  type="button"
                  variant="danger"
                  loading={remove.isPending}
                  onClick={() => remove.mutate()}
                >
                  Wirklich entfernen
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setConfirmDelete(false)}
                >
                  Abbrechen
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="ghost"
                onClick={() => setConfirmDelete(true)}
              >
                Zugang entfernen
              </Button>
            ))}
        </div>
      </form>

      {testing && (
        <p className="flex items-center gap-2 text-sm text-ink-soft" role="status">
          Der Test liest ein öffentliches Beispiel. Das dauert ein paar Sekunden.
        </p>
      )}

      {result && (
        <div
          role="status"
          className={cn(
            "rounded-xl px-3 py-2 text-sm",
            result.ok ? "bg-sage-soft text-sage-text" : "bg-danger/[0.07] text-ink",
          )}
        >
          <p className="font-medium">
            {result.ok ? "Der Zugang funktioniert." : "Der Test ist fehlgeschlagen."}
          </p>
          <p className="mt-0.5">{result.message}</p>
          {result.title && (
            <p className="mt-0.5 text-xs opacity-80">Gelesen: „{result.title}“</p>
          )}
        </div>
      )}

      {test.isError && (
        <p className="text-sm text-danger" role="alert">
          {errorText(test.error)}
        </p>
      )}

      {stored && (
        <p className="text-xs text-ink-soft">
          Passwort: {credential.hasPassword ? "gesetzt" : "fehlt"} · Cookies:{" "}
          {credential.hasCookies ? "gesetzt" : "fehlen"}
          {credential.updatedByName
            ? ` · zuletzt von ${credential.updatedByName} am ${formatDateTime(credential.updatedAt)}`
            : ""}
        </p>
      )}
    </Card>
  );
}

type LevelFilter = "all" | "error" | "warn";
type SourceFilter = "all" | "web" | "worker";

const LEVEL_OPTIONS: Array<{ value: LevelFilter; label: string }> = [
  { value: "all", label: "Alle" },
  { value: "error", label: "Fehler" },
  { value: "warn", label: "Warnung" },
];

const SOURCE_OPTIONS: Array<{ value: SourceFilter; label: string }> = [
  { value: "all", label: "Alle" },
  { value: "web", label: "Server" },
  { value: "worker", label: "Worker" },
];

const logTime = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "short",
  timeStyle: "medium",
  timeZone: "Europe/Berlin",
});

function formatLogTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : logTime.format(date);
}

function levelBadge(level: string): { text: string; tone: "danger" | "gold" | "neutral" } {
  if (level === "warn") return { text: "Warnung", tone: "gold" };
  if (level === "fatal") return { text: "Ausfall", tone: "danger" };
  if (level === "info") return { text: "Info", tone: "neutral" };
  return { text: "Fehler", tone: "danger" };
}

function jobStateText(state: string): string {
  if (state === "done") return "abgeschlossen";
  if (state === "needs_review") return "Entwurf bereit";
  if (state === "failed") return "fehlgeschlagen";
  if (state === "queued") return "wartet";
  return "läuft";
}

function detailText(detail: unknown): string {
  if (typeof detail === "string") return detail;
  try {
    return JSON.stringify(detail, null, 2) ?? String(detail);
  } catch {
    return String(detail);
  }
}

function LogRow({
  entry,
}: {
  entry: LogPage["items"][number];
}) {
  const badge = levelBadge(entry.level);
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={badge.tone}>{badge.text}</Badge>
        <Badge>{entry.source === "worker" ? "Worker" : "Server"}</Badge>
        <span className="text-xs text-ink-soft">{formatLogTime(entry.createdAt)}</span>
        {entry.ref && (
          <span className="ml-auto font-mono text-xs text-ink-soft">{entry.ref}</span>
        )}
      </div>

      <p className="mt-2 text-sm leading-relaxed break-words text-ink">{entry.message}</p>

      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-soft">
        {entry.code && (
          <span>
            Code: <code className="font-mono">{entry.code}</code>
          </span>
        )}
        {entry.method && entry.path && (
          <span className="break-all">
            {entry.method} {entry.path}
          </span>
        )}
        {entry.jobId && <span className="break-all">Auftrag: {entry.jobId}</span>}
        {entry.jobState && <span>Auftragsstatus: {jobStateText(entry.jobState)}</span>}
        {entry.userName && <span>Von: {entry.userName}</span>}
      </div>

      {entry.detail != null && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs font-medium text-ink-soft">
            Details
          </summary>
          <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-paper-2 p-2 text-[11px] leading-relaxed">
            {detailText(entry.detail)}
          </pre>
        </details>
      )}
    </Card>
  );
}

function LogsPanel() {
  const [search, setSearch] = useState("");
  const [level, setLevel] = useState<LevelFilter>("all");
  const [source, setSource] = useState<SourceFilter>("all");
  // The field updates at once; the request waits until typing pauses.
  const query = useDeferredValue(search.trim());

  const logs = useInfiniteQuery({
    queryKey: ["admin", "logs", query, level, source],
    initialPageParam: null as number | null,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (query) params.set("q", query);
      if (level !== "all") params.set("level", level);
      if (source !== "all") params.set("source", source);
      if (pageParam !== null) params.set("before", String(pageParam));
      const suffix = params.toString();
      return api<LogPage>(`/api/admin/logs${suffix ? `?${suffix}` : ""}`);
    },
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: 20_000,
  });

  const items = logs.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = query !== "" || level !== "all" || source !== "all";

  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <label className="relative block">
          <span className="sr-only">Suche in den Logs</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-soft" />
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Suche in Meldung, Code, Referenz oder Pfad"
            className="pl-9"
          />
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            value={level}
            options={LEVEL_OPTIONS}
            onChange={setLevel}
            ariaLabel="Stufe"
          />
          <Segmented
            value={source}
            options={SOURCE_OPTIONS}
            onChange={setSource}
            ariaLabel="Quelle"
          />
          <Button
            variant="secondary"
            size="sm"
            loading={logs.isFetching}
            onClick={() => void logs.refetch()}
            className="ml-auto"
          >
            <RefreshCw className="size-4" />
            Aktualisieren
          </Button>
        </div>

        <p className="text-xs text-ink-soft">
          Jeder Eintrag bleibt 90 Tage. Ein Fehler des Servers trägt dieselbe
          Referenz wie die Meldung für die betroffene Person.
        </p>
      </Card>

      {logs.isPending && (
        <div className="space-y-3">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-24 w-full rounded-[var(--radius-card)]" />
          ))}
        </div>
      )}

      {logs.isError && (
        <Card className="p-4">
          <p className="text-sm text-ink">Die Logs konnten nicht geladen werden.</p>
          <p className="mt-1 text-sm text-ink-soft">{errorText(logs.error)}</p>
          <Button
            variant="secondary"
            className="mt-3"
            onClick={() => void logs.refetch()}
          >
            Erneut versuchen
          </Button>
        </Card>
      )}

      {!logs.isPending && !logs.isError && items.length === 0 && (
        <EmptyState
          title="Keine Einträge"
          body={
            filtered
              ? "Kein Eintrag passt zu Suche und Filter."
              : "Der Server hat noch keine Fehler oder Warnungen gemeldet."
          }
          icon={<ScrollText className="size-8" />}
        />
      )}

      {items.map((entry) => (
        <LogRow key={entry.id} entry={entry} />
      ))}

      {logs.hasNextPage && (
        <Button
          variant="secondary"
          className="w-full"
          loading={logs.isFetchingNextPage}
          onClick={() => void logs.fetchNextPage()}
        >
          Ältere Einträge laden
        </Button>
      )}
    </div>
  );
}

function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

const ROLE_LABELS: Record<Role, string> = {
  owner: "Betreiber",
  admin: "Admin",
  member: "Mitglied",
};

function roleTone(role: Role): "gold" | "sage" | "neutral" {
  if (role === "owner") return "gold";
  if (role === "admin") return "sage";
  return "neutral";
}

function PeoplePanel({
  meId,
  search,
  onSearchChange,
  peopleHref,
}: {
  meId: string | undefined;
  search: string;
  onSearchChange: (value: string) => void;
  peopleHref: string;
}) {
  const query = useDebouncedValue(search.trim(), 250);

  const people = useInfiniteQuery({
    queryKey: qk.adminPeople(query),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (query) params.set("q", query);
      params.set("limit", "100");
      if (pageParam > 0) params.set("offset", String(pageParam));
      const suffix = params.toString();
      return api<AdminPeoplePage>(`/api/admin/people${suffix ? `?${suffix}` : ""}`);
    },
    getNextPageParam: (last) => last.nextOffset,
  });

  const items = people.data?.pages.flatMap((page) => page.items) ?? [];
  const total = people.data?.pages[0]?.total ?? 0;

  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <label className="relative block">
          <span className="sr-only">Personen suchen</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-soft" />
          <Input
            type="search"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Suche nach Name oder E-Mail"
            className="pl-9"
          />
        </label>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-ink-soft" role="status">
            {people.isPending
              ? "Personen werden geladen …"
              : query
                ? `${total} ${total === 1 ? "Treffer" : "Treffer"} für „${query}“`
                : `${total} ${total === 1 ? "Konto" : "Konten"}`}
          </p>
          <Button
            variant="secondary"
            size="sm"
            loading={people.isFetching}
            onClick={() => void people.refetch()}
          >
            <RefreshCw className="size-4" />
            Aktualisieren
          </Button>
        </div>
      </Card>

      {people.isPending && (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-16 w-full rounded-[var(--radius-card)]" />
          ))}
        </div>
      )}

      {people.isError && (
        <Card className="p-4">
          <p className="text-sm text-ink">Die Personen konnten nicht geladen werden.</p>
          <p className="mt-1 text-sm text-ink-soft">{errorText(people.error)}</p>
          <Button
            variant="secondary"
            className="mt-3"
            onClick={() => void people.refetch()}
          >
            Erneut versuchen
          </Button>
        </Card>
      )}

      {!people.isPending && !people.isError && items.length === 0 && (
        <EmptyState
          title={query ? "Keine Treffer" : "Noch keine Konten"}
          body={
            query
              ? "Keine Person passt zu Name oder E-Mail."
              : "Sobald sich jemand anmeldet, erscheint das Konto hier."
          }
          icon={<Users className="size-8" />}
        />
      )}

      {!people.isError && items.length > 0 && (
        <Card className="p-4">
          <ul className="divide-y divide-line/60">
            {items.map((person) => (
              <li key={person.id} className="first:pt-0 last:pb-0">
                <Link
                  to={`/admin/personen/${person.id}`}
                  state={{ from: peopleHref }}
                  className="tap -mx-2 flex min-w-0 items-start gap-3 rounded-xl px-2 py-3 transition hover:bg-paper-2/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink/40"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 break-words text-sm font-medium text-ink">
                        {person.name.trim() || "Ohne Namen"}
                      </span>
                      <Badge tone={roleTone(person.role)}>{ROLE_LABELS[person.role]}</Badge>
                      {person.id === meId && <Badge tone="sage">Du</Badge>}
                    </span>
                    <span className="mt-0.5 block break-all text-xs text-ink-soft">
                      {person.email ?? "ohne E-Mail"}
                    </span>
                    <span className="mt-0.5 block text-xs text-ink-soft">
                      Beigetreten am {formatDate(person.createdAt)}
                    </span>
                  </span>
                  <ChevronRight className="mt-1 size-4 shrink-0 text-ink-soft" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {people.hasNextPage && (
        <Button
          variant="secondary"
          className="w-full"
          loading={people.isFetchingNextPage}
          onClick={() => void people.fetchNextPage()}
        >
          Weitere Personen laden
        </Button>
      )}
    </div>
  );
}

type InvitedAccess = {
  platformSub: string;
  email: string | null;
  name: string | null;
  grantedByName: string | null;
  createdAt: string;
};

export function AdminPage() {
  const me = useMe();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const rawTab = params.get("tab");
  const tab: "zugaenge" | "personen" | "logs" =
    rawTab === "personen" || rawTab === "logs" ? rawTab : "zugaenge";
  const peopleSearch = params.get("q") ?? "";
  const peopleHref = `/admin?tab=personen${peopleSearch ? `&q=${encodeURIComponent(peopleSearch)}` : ""}`;

  function setTab(next: "zugaenge" | "personen" | "logs") {
    const updated = new URLSearchParams(params);
    if (next === "zugaenge") updated.delete("tab");
    else updated.set("tab", next);
    if (next !== "personen") updated.delete("q");
    setParams(updated, { replace: true });
  }

  function setPeopleSearch(value: string) {
    const updated = new URLSearchParams(params);
    if (value) updated.set("q", value);
    else updated.delete("q");
    setParams(updated, { replace: true });
  }

  const admin = me.data?.role === "admin" || me.data?.role === "owner";
  const credentials = useQuery({
    queryKey: qk.platformCredentials,
    queryFn: () => api<PlatformCredential[]>("/api/admin/platforms"),
    enabled: admin,
  });
  const invited = useQuery({
    queryKey: qk.invitedAccess,
    queryFn: () => api<InvitedAccess[]>("/api/admin/invited-access"),
    enabled: admin,
  });
  const revokeInvited = useMutation({
    mutationFn: (sub: string) =>
      api(`/api/admin/invited-access/${encodeURIComponent(sub)}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.push("Zugang zurückgezogen.", "info");
      void queryClient.invalidateQueries({ queryKey: qk.invitedAccess });
    },
    onError: (error) => toast.push(errorText(error), "error"),
  });
  if (me.isPending) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full rounded-[var(--radius-card)]" />
      </div>
    );
  }

  if (!admin) {
    return (
      <EmptyState
        title="Kein Zugang"
        body="Diese Seite gehört dem Betreiber."
        icon={<KeyRound className="size-8" />}
      />
    );
  }

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Admin"
        subtitle="Zugänge für Plattformen, Personen und die neuesten Meldungen des Servers."
      />

      <div className="mb-4">
        <Segmented
          value={tab}
          options={[
            { value: "zugaenge", label: "Zugänge" },
            { value: "personen", label: "Personen" },
            { value: "logs", label: "Logs" },
          ]}
          onChange={setTab}
          ariaLabel="Bereich"
        />
      </div>

      {tab === "logs" ? (
        <LogsPanel />
      ) : tab === "personen" ? (
        <PeoplePanel
          meId={me.data?.id}
          search={peopleSearch}
          onSearchChange={setPeopleSearch}
          peopleHref={peopleHref}
        />
      ) : (
      <div className="space-y-4">
        <Card className="border-gold/40 bg-gold/5 p-4">
          <p className="text-sm leading-relaxed text-ink-soft">
            Der Video-Import versucht es zuerst ohne Anmeldung. Instagram und
            TikTok liest er über die öffentliche Einbettseite, also den Text
            unter dem Beitrag. Cookies sind nur der Zusatz, wenn eine Plattform
            den Server blockt. Die Daten bleiben auf dem Server: Passwort und
            Cookies werden verschlüsselt gespeichert und nie wieder angezeigt.
          </p>

          <details className="mt-3 rounded-xl border border-line bg-surface/70 px-3 py-2">
            <summary className="cursor-pointer text-sm font-medium text-ink">
              Anleitung: Cookies exportieren
            </summary>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-ink-soft">
              <li>
                Installiere im Browser die Erweiterung <strong>„Get cookies.txt
                LOCALLY“</strong>. Sie gibt es für Chrome, Edge und Firefox.
                Safari hat keine passende Erweiterung; nimm Chrome oder Firefox.
              </li>
              <li>
                Melde dich auf der Plattform an, zum Beispiel auf youtube.com.
                Nutze dafür ein eigenes Konto, nicht dein Hauptkonto.
              </li>
              <li>
                Öffne die Erweiterung auf genau dieser Seite und exportiere die
                Cookies. Die Datei heißt meist <code>cookies.txt</code>.
              </li>
              <li>
                Öffne die Datei in einem Texteditor. Kopiere den ganzen Inhalt
                und füge ihn oben in das Feld <strong>Cookies</strong> ein.
                Speichere danach.
              </li>
              <li>
                Tippe auf <strong>Verbindung testen</strong>. Der Test liest ein
                öffentliches Beispiel. Erst wenn er grün ist, greift der Import.
              </li>
            </ol>
            <p className="mt-2 text-xs leading-relaxed text-ink-soft">
              Die Datei beginnt mit <code># Netscape HTTP Cookie File</code>.
              Behandle sie wie ein Passwort: nicht teilen und nicht in ein
              Repository legen. Cookies laufen ab. Ist der Test rot, exportiere
              neu. Ein Passwort allein genügt bei YouTube und TikTok selten; die
              Cookies sind der Teil, der wirklich zählt.
            </p>
          </details>
        </Card>

        <Card className="p-4">
          <h2 className="flex items-center gap-2 text-lg">
            <UserPlus className="size-5 text-sage" />
            Zugänge über Einladung
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            Diese Konten sind über einen Einladungscode hereingekommen. Die Plattform zeigt sie nicht als Freigabe.
            Hier kannst du den Zugang wieder schließen.
          </p>

          {invited.isPending && (
            <div className="mt-3 space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-2/3" />
            </div>
          )}

          {invited.isError && (
            <div className="mt-3">
              <p className="text-sm text-danger">Die Liste konnte nicht geladen werden.</p>
              <Button variant="secondary" size="sm" className="mt-2" onClick={() => void invited.refetch()}>
                Erneut versuchen
              </Button>
            </div>
          )}

          {invited.data && invited.data.length === 0 && (
            <p className="mt-3 text-sm text-ink-soft">Noch niemand ist über eine Einladung hereingekommen.</p>
          )}

          {invited.data && invited.data.length > 0 && (
            <ul className="mt-3 divide-y divide-line/60">
              {invited.data.map((entry) => (
                <li key={entry.platformSub} className="flex flex-wrap items-center gap-3 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-ink">
                      {entry.name?.trim() || entry.email || entry.platformSub}
                    </span>
                    <span className="block truncate text-xs text-ink-soft">
                      {entry.email ?? "ohne E-Mail"} · seit {formatDateTime(entry.createdAt)}
                      {entry.grantedByName ? ` · eingeladen von ${entry.grantedByName}` : ""}
                    </span>
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={revokeInvited.isPending && revokeInvited.variables === entry.platformSub}
                    onClick={() => revokeInvited.mutate(entry.platformSub)}
                  >
                    Zugang schließen
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {credentials.isPending && (
          <div className="space-y-4">
            {PLATFORMS.map((platform) => (
              <Skeleton key={platform.id} className="h-72 w-full rounded-[var(--radius-card)]" />
            ))}
          </div>
        )}

        {credentials.isError && (
          <Card className="p-4">
            <p className="text-sm text-ink">Die Zugänge konnten nicht geladen werden.</p>
            <p className="mt-1 text-sm text-ink-soft">{errorText(credentials.error)}</p>
            <Button
              variant="secondary"
              className="mt-3"
              onClick={() => void credentials.refetch()}
            >
              Erneut versuchen
            </Button>
          </Card>
        )}

        {credentials.data?.map((credential) => {
          const info = PLATFORMS.find((entry) => entry.id === credential.platform);
          if (!info) return null;
          return (
            <PlatformCard
              key={credential.platform}
              platform={credential.platform}
              name={info.name}
              hint={info.hint}
              credential={credential}
            />
          );
        })}
      </div>
      )}
    </div>
  );
}
