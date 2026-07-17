// Auth stub — not wired to a real GitHub OAuth flow yet. The UI is built so that
// swapping this hook's implementation (e.g. for a real session fetch) lights up the
// signed-in nav (My Submissions) without touching the components.
import { useState } from "react";

export interface AuthUser {
  login: string;
  name?: string;
}

export interface AuthState {
  user: AuthUser | null;
  signIn: () => void;
  signOut: () => void;
}

// A ?auth=ok query param fakes a signed-in session so the signed-in nav can be previewed.
function initialUser(): AuthUser | null {
  if (new URLSearchParams(location.search).get("auth") === "ok") {
    return { login: "octocat", name: "The Octocat" };
  }
  return null;
}

export function useAuth(): AuthState {
  const [user, setUser] = useState<AuthUser | null>(initialUser);
  return {
    user,
    signIn: () => setUser({ login: "octocat", name: "The Octocat" }),
    signOut: () => setUser(null),
  };
}
