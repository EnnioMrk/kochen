import { useQuery } from "@tanstack/react-query";
import type { Limits } from "@rezeptor/contracts";
import { api, qk } from "./api";
import type { ThemeChoice } from "./theme";

export type SessionUser = {
  id: string;
  platformSub: string;
  email: string | null;
  name: string;
  firstName: string;
  lastName: string;
  role: "member" | "admin" | "owner";
  avatarUrl: string | null;
  friendListVisible: boolean;
  cookingView: "steps" | "overview";
  tutorialDone: boolean;
  /** null or missing means the member still uses the default palette. */
  theme?: ThemeChoice | null;
  unreadNotifications?: number;
  friendRequests?: number;
  /** Admin limits, read once per session. */
  limits: Limits;
  /** The VAPID key, when this server can send push. */
  push: { publicKey: string; enabled: boolean };
  /** The client file names of the live build. */
  assets: string[];
  deletedAt: string | null;
};

export function useMe() {
  return useQuery({
    queryKey: qk.me,
    queryFn: () => api<SessionUser>("/api/me"),
    staleTime: 60_000,
    retry: false,
  });
}

export function useOnline(): boolean {
  return navigator.onLine;
}
