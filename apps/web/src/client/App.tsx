import { lazy, Suspense, useEffect } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { ToastProvider } from "./components/ui";
import { ThemeProvider } from "./components/ThemeProvider";
import { LoadingScreen } from "./components/AuthGate";
import { RecipeListPage } from "./pages/RecipeListPage";

const RecipeDetailPage = lazy(() =>
  import("./pages/RecipeDetailPage").then((m) => ({ default: m.RecipeDetailPage })),
);
const SharedRecipePage = lazy(() =>
  import("./pages/SharedRecipePage").then((m) => ({ default: m.SharedRecipePage })),
);
const RecipeEditorPage = lazy(() =>
  import("./pages/RecipeEditorPage").then((m) => ({ default: m.RecipeEditorPage })),
);
const CookingPage = lazy(() =>
  import("./pages/CookingPage").then((m) => ({ default: m.CookingPage })),
);
const PrintPage = lazy(() =>
  import("./pages/PrintPage").then((m) => ({ default: m.PrintPage })),
);
const CapturePage = lazy(() =>
  import("./pages/CapturePage").then((m) => ({ default: m.CapturePage })),
);
const ImportReviewPage = lazy(() =>
  import("./pages/ImportReviewPage").then((m) => ({ default: m.ImportReviewPage })),
);
const SearchPage = lazy(() =>
  import("./pages/SearchPage").then((m) => ({ default: m.SearchPage })),
);
const FavoritesPage = lazy(() =>
  import("./pages/FavoritesPage").then((m) => ({ default: m.FavoritesPage })),
);
const ShoppingPage = lazy(() =>
  import("./pages/ShoppingPage").then((m) => ({ default: m.ShoppingPage })),
);
const FriendsPage = lazy(() =>
  import("./pages/FriendsPage").then((m) => ({ default: m.FriendsPage })),
);
const ProfilePage = lazy(() =>
  import("./pages/ProfilePage").then((m) => ({ default: m.ProfilePage })),
);
const NotificationsPage = lazy(() =>
  import("./pages/NotificationsPage").then((m) => ({ default: m.NotificationsPage })),
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);
const AdminPage = lazy(() =>
  import("./pages/AdminPage").then((m) => ({ default: m.AdminPage })),
);
const AdminPersonProfilePage = lazy(() =>
  import("./pages/AdminPersonProfilePage").then((m) => ({ default: m.AdminPersonProfilePage })),
);
const TrashPage = lazy(() =>
  import("./pages/TrashPage").then((m) => ({ default: m.TrashPage })),
);
const InvitePage = lazy(() =>
  import("./pages/InvitePage").then((m) => ({ default: m.InvitePage })),
);
const AccessInvitePage = lazy(() =>
  import("./pages/AccessInvitePage").then((m) => ({ default: m.AccessInvitePage })),
);
const RedeemInvitePage = lazy(() =>
  import("./pages/RedeemInvitePage").then((m) => ({ default: m.RedeemInvitePage })),
);
const InstallPage = lazy(() =>
  import("./pages/InstallPage").then((m) => ({ default: m.InstallPage })),
);
const ShareTargetPage = lazy(() =>
  import("./pages/ShareTargetPage").then((m) => ({ default: m.ShareTargetPage })),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (count, error) => {
        const code = (error as { code?: string } | null)?.code;
        if (code === "unauthenticated" || code === "not_member" || code === "forbidden") return false;
        return count < 2;
      },
    },
  },
});

/**
 * The first visit answers its queries before the worker controls the page, so
 * those answers never reach the offline cache. Once the worker is ready, read
 * the open screens again through it. Every later visit starts controlled.
 */
function WarmOfflineCache() {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!import.meta.env.PROD) return;
    if (!("serviceWorker" in navigator)) return;
    if (navigator.serviceWorker.controller) return;
    let alive = true;
    navigator.serviceWorker.ready
      .then(async () => {
        // `ready` names an active worker. The page is controlled a moment
        // later; a request before that would miss the worker cache.
        const deadline = Date.now() + 5000;
        while (!navigator.serviceWorker.controller && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (alive) await queryClient.refetchQueries({ type: "active" });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [queryClient]);

  return null;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <WarmOfflineCache />
      <ToastProvider>
        <ThemeProvider>
          <BrowserRouter>
            <Suspense fallback={<LoadingScreen />}>
              <Routes>
                <Route element={<AppShell />}>
                  <Route index element={<RecipeListPage scope="mine" />} />
                  <Route path="entdecken" element={<RecipeListPage scope="all" />} />
                  <Route path="favoriten" element={<FavoritesPage />} />
                  <Route path="rezept/:id" element={<RecipeDetailPage />} />
                  <Route path="rezept/:id/bearbeiten" element={<RecipeEditorPage />} />
                  <Route path="neu" element={<RecipeEditorPage />} />
                  <Route path="erfassen" element={<CapturePage />} />
                  <Route path="import/:id" element={<ImportReviewPage />} />
                  <Route path="suche" element={<SearchPage />} />
                  <Route path="papierkorb" element={<TrashPage />} />
                  <Route path="einkauf" element={<ShoppingPage />} />
                  <Route path="freunde" element={<FriendsPage />} />
                  <Route path="einladen" element={<AccessInvitePage />} />
                  <Route path="e/:code" element={<RedeemInvitePage />} />
                  <Route path="profil/:id" element={<ProfilePage />} />
                  <Route path="benachrichtigungen" element={<NotificationsPage />} />
                  <Route path="einstellungen" element={<SettingsPage />} />
                  <Route path="admin" element={<AdminPage />} />
                  <Route path="admin/personen/:id" element={<AdminPersonProfilePage />} />
                  {/* The old name stays reachable, so a saved link still works. */}
                  <Route path="verwaltung" element={<Navigate to="/admin" replace />} />
                  <Route path="teilen" element={<ShareTargetPage />} />
                  <Route path="f/:token" element={<InvitePage />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
                <Route path="/rezept/:id/kochen" element={<CookingPage />} />
                <Route path="/rezept/:id/drucken" element={<PrintPage />} />
                {/* A shared recipe opens without an account. The page holds no
                    app shell, so a visitor without a session never sees the
                    member gate or private navigation. */}
                <Route path="/r/:id" element={<SharedRecipePage />} />
                {/* Outside AppShell on purpose: the install page needs no account,
                    so a visitor without one can add the app first and sign in later. */}
                <Route path="/installieren" element={<InstallPage />} />
                <Route path="/app" element={<Navigate to="/installieren" replace />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </ThemeProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}
