"use client";

import type { FunctionReturnType } from "convex/server";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "../../convex/_generated/api";

type CurrentUser = {
  isLoading: boolean;
  isAuthenticated: boolean;
  user: FunctionReturnType<typeof api.users.me>;
  /** Set when creating the user row failed; `retry` tries again. */
  error: string | null;
  retry: () => void;
};

const CurrentUserContext = createContext<CurrentUser | null>(null);

/**
 * Makes sure the signed-in Clerk user has a row in Convex (users.store) once
 * per session, then exposes it to the whole tree. User-scoped queries wait for
 * `user`, so they never run before the row exists.
 */
export function CurrentUserProvider({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const store = useMutation(api.users.store);
  const [stored, setStored] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const me = useQuery(api.users.me, isAuthenticated && stored ? {} : "skip");

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    store({})
      .then(() => {
        if (cancelled) return;
        setStored(true);
        setError(null); // a later sign-in can succeed after an earlier failure
      })
      .catch(() => !cancelled && setError("We couldn't load your account."));
    return () => {
      cancelled = true;
      setStored(false);
    };
  }, [isAuthenticated, store, attempt]);

  const retry = useCallback(() => {
    setError(null);
    setAttempt((n) => n + 1);
  }, []);

  const value: CurrentUser = {
    isLoading: isLoading || (isAuthenticated && !error && (!stored || me === undefined)),
    isAuthenticated,
    user: me ?? null,
    error,
    retry,
  };
  return <CurrentUserContext.Provider value={value}>{children}</CurrentUserContext.Provider>;
}

export function useCurrentUser(): CurrentUser {
  const value = useContext(CurrentUserContext);
  if (!value) throw new Error("useCurrentUser must be used inside <CurrentUserProvider>");
  return value;
}
