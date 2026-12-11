/**
 * The routes people reach from the first screen. Their chunks load while the
 * browser is idle, so the next tap does not wait for a module fetch.
 */
const mainRoutes: Array<() => Promise<unknown>> = [
  () => import("../pages/RecipeDetailPage"),
  () => import("../pages/SearchPage"),
  () => import("../pages/CapturePage"),
  () => import("../pages/ShoppingPage"),
  () => import("../pages/FriendsPage"),
  () => import("../pages/ProfilePage"),
  () => import("../pages/NotificationsPage"),
  () => import("../pages/SettingsPage"),
];

export function preloadMainRoutes(): void {
  for (const load of mainRoutes) {
    void load().catch(() => undefined);
  }
}

/** The edit form is only opened on purpose. A hover or touch starts it early. */
export function preloadEditor(): void {
  void import("../pages/RecipeEditorPage").catch(() => undefined);
}
