import { Suspense, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  BookOpen,
  Camera,
  Compass,
  Heart,
  LogOut,
  Settings,
  ShieldCheck,
  ShoppingBasket,
  UserRound,
  Users,
} from "lucide-react";
import { cn } from "../lib/utils";
import { badgeText } from "../lib/badge";
import { useMe } from "../lib/session";
import { preloadMainRoutes } from "../lib/preload";
import { logout } from "../lib/api";
import { Avatar, Button, Skeleton } from "./ui";
import { AuthGate, LoadingScreen } from "./AuthGate";
import { BrandMark, BrandWordmark } from "./Brand";
import { TutorialProvider } from "./tutorial/TutorialProvider";
import { UpdateBanner } from "./UpdateBanner";
import { OfflineBanner } from "./OfflineBanner";
import { NameOnboarding } from "./NameOnboarding";
import { InstallPrompt } from "./InstallPrompt";
import { AgentButton } from "./AgentButton";

type NavItem = {
  to: string;
  label: string;
  icon: typeof BookOpen;
  end?: boolean;
  tour?: string;
};

/** Warm the main route chunks after the first authenticated paint. */
function WarmRoutes() {
  useEffect(() => {
    const idle = (
      window as Window & {
        requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
      }
    ).requestIdleCallback;
    if (idle) idle(() => preloadMainRoutes(), { timeout: 4000 });
    else window.setTimeout(preloadMainRoutes, 2000);
  }, []);
  return null;
}

const NAV: NavItem[] = [
  { to: "/", label: "Rezepte", icon: BookOpen, end: true, tour: "recipes" },
  { to: "/entdecken", label: "Entdecken", icon: Compass, tour: "discover" },
  { to: "/einkauf", label: "Einkauf", icon: ShoppingBasket, tour: "shopping" },
  { to: "/freunde", label: "Freunde", icon: Users, tour: "friends" },
];

const BOTTOM: NavItem[] = [
  { to: "/", label: "Rezepte", icon: BookOpen, end: true, tour: "recipes" },
  { to: "/entdecken", label: "Entdecken", icon: Compass, tour: "discover" },
  { to: "/erfassen", label: "Erfassen", icon: Camera, tour: "capture" },
  { to: "/einkauf", label: "Einkauf", icon: ShoppingBasket, tour: "shopping" },
  { to: "/freunde", label: "Freunde", icon: Users, tour: "friends" },
];

/** The same small count pill the notification bell uses. */
function CountBadge({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span
      className={cn(
        "flex min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-semibold text-on-brand",
        className,
      )}
    >
      {badgeText(count)}
    </span>
  );
}

export function AppShell() {
  const { data: me, isError, error, refetch, isLoading } = useMe();
  const location = useLocation();
  const queryClient = useQueryClient();
  const bottomNavRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const [bottomNavHeight, setBottomNavHeight] = useState(0);
  const [headerHeight, setHeaderHeight] = useState(0);

  useEffect(() => {
    const nav = bottomNavRef.current;
    const header = headerRef.current;
    if (!nav || !header) return;
    const measure = () => {
      setBottomNavHeight(nav.getBoundingClientRect().height);
      setHeaderHeight(header.getBoundingClientRect().height);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    observer.observe(header);
    return () => observer.disconnect();
  }, [me, location.pathname]);

  /* A sign-out must leave the shell at once. The cached session answered the
     next render without a request, so the page looked signed in until a
     reload. Clear the cache and open the gate. */
  async function signOut() {
    await logout();
    queryClient.clear();
    window.location.assign("/");
  }

  if (isLoading) return <LoadingScreen />;

  if (isError || !me) {
    const code = (error as { code?: string } | null)?.code;
    if (code === "unauthenticated" || code === "not_member") {
      return <AuthGate code={code} onRetry={() => void refetch()} />;
    }
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
        <h1 className="text-2xl">Das hat nicht geklappt</h1>
        <p className="text-sm text-ink-soft">{(error as Error | null)?.message ?? "Bitte später erneut versuchen."}</p>
        <Button variant="secondary" onClick={() => void refetch()}>
          Erneut versuchen
        </Button>
      </div>
    );
  }

  /* The name is the identity everywhere: recipes, comments and friends. No
     other screen opens before the account has one. */
  if (!me.firstName?.trim() || !me.lastName?.trim()) return <NameOnboarding email={me.email} />;

  const onCooking = /^\/rezept\/[^/]+\/kochen/.test(location.pathname);
  const onPrint = /\/drucken$/.test(location.pathname);
  // The share target starts the capture at once; the app chrome would only delay it.
  const onShare = /^\/teilen\/?$/.test(location.pathname);
  if (onCooking || onPrint || onShare) return <Outlet />;

  const isAdmin = me.role === "admin" || me.role === "owner";
  const nav = isAdmin ? [...NAV, { to: "/admin", label: "Admin", icon: ShieldCheck }] : NAV;
  const friendRequestCount = me.friendRequests ?? 0;

  return (
    <TutorialProvider autoStart={!me.tutorialDone}>
      <WarmRoutes />
      <div
        className="min-h-dvh pb-24 md:pb-10"
        style={
          bottomNavHeight || headerHeight
            ? ({
                "--bottom-nav-height": `${bottomNavHeight}px`,
                "--top-nav-height": `${headerHeight}px`,
              } as CSSProperties)
            : undefined
        }
      >
        <header
          ref={headerRef}
          className="sticky top-0 z-40 border-b border-line/70 bg-paper/85 backdrop-blur-md"
          style={{ paddingTop: "var(--safe-top)" }}
        >
          <div className="mx-auto flex min-h-14 max-w-6xl items-center gap-3 px-4 sm:px-6">
            <Link to="/" className="mr-2 flex items-center gap-2" aria-label="Zur Rezeptliste">
              <BrandMark className="h-9 w-auto" />
              <BrandWordmark className="hidden h-6 w-auto text-ink lg:block" />
            </Link>
            <nav className="hidden items-center gap-1 md:flex">
              {nav.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  data-tour={item.tour}
                  className={({ isActive }) =>
                    cn(
                      "rounded-lg px-3 py-2 text-sm font-medium transition",
                      isActive ? "bg-surface text-ink shadow-sm" : "text-ink-soft hover:bg-surface/70 hover:text-ink",
                    )
                  }
                >
                  <span className="inline-flex items-center">
                    {item.label}
                    {item.to === "/freunde" && (
                      <CountBadge count={friendRequestCount} className="ml-1.5" />
                    )}
                  </span>
                </NavLink>
              ))}
            </nav>
            <div className="ml-auto flex items-center gap-1">
              {/* The bottom bar holds this button on a phone. A wide screen has
                  the bar hidden, so the header carries the same way in. */}
              <Link
                to="/erfassen"
                data-tour="capture"
                aria-label="Erfassen"
                className="tap mr-1 inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-brand px-3 text-sm font-medium text-on-brand shadow-sm transition hover:bg-brand-dark max-md:hidden"
              >
                <Camera className="size-4" />
                <span className="hidden lg:inline">Erfassen</span>
              </Link>
              {isAdmin && (
                <Link
                  to="/admin"
                  className="tap tap-target inline-flex size-10 items-center justify-center rounded-full text-ink-soft transition hover:bg-ink/5 hover:text-ink md:hidden"
                  aria-label="Admin"
                  title="Admin"
                >
                  <ShieldCheck className="size-5" />
                </Link>
              )}
              <Link
                to="/benachrichtigungen"
                className="tap tap-target relative inline-flex size-10 items-center justify-center rounded-full text-ink-soft transition hover:bg-ink/5 hover:text-ink"
                aria-label="Benachrichtigungen"
              >
                <Bell className="size-5" />
                <CountBadge
                  count={me.unreadNotifications ?? 0}
                  className="absolute right-1.5 top-1.5"
                />
              </Link>
              <Link
                to="/favoriten"
                className="tap tap-target inline-flex size-10 items-center justify-center rounded-full text-ink-soft transition hover:bg-ink/5 hover:text-ink"
                aria-label="Favoriten"
                title="Favoriten"
              >
                <Heart className="size-5" />
              </Link>
              <Link
                to={`/profil/${me.id}`}
                data-tour="profile"
                className="tap tap-target ml-1 inline-flex items-center justify-center"
                aria-label="Mein Profil"
              >
                <Avatar name={me.name} url={me.avatarUrl} size={34} />
              </Link>
              <button
                onClick={() => void signOut()}
                aria-label="Abmelden"
                title="Abmelden"
                className="hidden size-9 items-center justify-center rounded-full text-ink-soft transition hover:bg-ink/5 sm:inline-flex"
              >
                <LogOut className="size-4" />
              </button>
            </div>
          </div>
        </header>

        <UpdateBanner />
        <OfflineBanner />

        <main className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6 sm:py-8">
          <Suspense fallback={<PageSkeleton />}>
            <Outlet context={{ me }} />
          </Suspense>
        </main>

        <nav
          ref={bottomNavRef}
          className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-paper/95 backdrop-blur-md md:hidden"
          style={{
            paddingBottom: "var(--safe-bottom)",
            paddingLeft: "var(--safe-left)",
            paddingRight: "var(--safe-right)",
          }}
        >
          <div className="mx-auto flex max-w-lg items-stretch justify-between px-2">
            {BOTTOM.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                data-tour={item.tour}
                className={({ isActive }) =>
                  cn(
                    "tap flex min-w-0 flex-1 flex-col items-center gap-0.5 px-0.5 py-2.5 text-[10px] font-medium",
                    isActive ? "text-brand" : "text-ink-soft",
                    item.to === "/erfassen" && "relative",
                  )
                }
              >
                {item.to === "/erfassen" ? (
                  <span className="-mt-5 mb-0.5 flex size-11 items-center justify-center rounded-2xl bg-brand text-on-brand shadow-lg shadow-brand/25">
                    <item.icon className="size-5" />
                  </span>
                ) : (
                  <span className="relative inline-flex">
                    <item.icon className="size-5" />
                    {item.to === "/freunde" && (
                      <CountBadge
                        count={friendRequestCount}
                        className="absolute -right-2.5 -top-1.5"
                      />
                    )}
                  </span>
                )}
                <span className="truncate">{item.label}</span>
              </NavLink>
            ))}
          </div>
        </nav>

        <Link
          to="/einstellungen"
          data-tour="settings"
          className="fixed right-[calc(1rem+var(--safe-right))] z-30 hidden size-11 items-center justify-center rounded-full border border-line bg-surface text-ink-soft shadow-md transition hover:text-ink md:flex"
          style={{ bottom: "calc(1.25rem + var(--safe-bottom))" }}
          aria-label="Einstellungen"
        >
          <Settings className="size-5" />
        </Link>

        <AgentButton
          pathname={location.pathname}
          topInset={headerHeight}
          bottomInset={bottomNavHeight}
        />

        {/* The tour owns the screen while it runs, so the install question
            waits until the account has seen it. */}
        {me.tutorialDone ? <InstallPrompt /> : null}
      </div>
    </TutorialProvider>
  );
}

/** A quiet page body while a route chunk arrives. The shell stays in place. */
function PageSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-4 w-80 max-w-full" />
      <Skeleton className="h-64 w-full rounded-[var(--radius-card)]" />
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-40 w-full rounded-[var(--radius-card)]" />
        <Skeleton className="h-40 w-full rounded-[var(--radius-card)]" />
      </div>
    </div>
  );
}

export function ProfileLink({ id, children }: { id: string; children: ReactNode }) {
  return (
    <Link to={`/profil/${id}`} className="inline-flex items-center gap-2 text-ink-soft underline-offset-4 hover:text-ink hover:underline">
      <UserRound className="size-4" />
      {children}
    </Link>
  );
}
