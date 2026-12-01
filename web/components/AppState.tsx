"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import type { Stats } from "@/lib/types";

interface AppState {
  stats: Stats | null;
  statsError: boolean;
  refreshStats: () => Promise<void>;
  setStats: (s: Stats) => void;
  /**
   * Optimistic removals (applied / not interested / cancelled): id -> time it was hidden. A list hides the id only
   * while its data was fetched BEFORE that time; data fetched afterwards is trusted (see `visibleJobs`).
   */
  hidden: ReadonlyMap<string, number>;
  hide: (id: string) => void;
  unhide: (id: string) => void;
}

const Ctx = createContext<AppState | null>(null);

export function useAppState(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAppState must be used inside <AppStateProvider>");
  return v;
}

export function visibleJobs<T extends { id: string }>(list: T[] | null, hidden: ReadonlyMap<string, number>, fetchedAt: number): T[] | null {
  if (!list) return null;
  return list.filter((j) => !((hidden.get(j.id) ?? 0) > fetchedAt));
}

export function AppStateProvider({ children }: { children: React.ReactNode }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [statsError, setStatsError] = useState(false);
  const [hidden, setHidden] = useState<ReadonlyMap<string, number>>(new Map());

  const refreshStats = useCallback(
    () =>
      api.stats().then(
        (s) => {
          setStats(s);
          setStatsError(false);
        },
        () => setStatsError(true),
      ),
    [],
  );

  useEffect(() => {
    refreshStats();
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshStats();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refreshStats]);

  const hide = useCallback((id: string) => setHidden((m) => new Map(m).set(id, Date.now())), []);
  const unhide = useCallback(
    (id: string) =>
      setHidden((m) => {
        const n = new Map(m);
        n.delete(id);
        return n;
      }),
    [],
  );

  const value = useMemo(
    () => ({ stats, statsError, refreshStats, setStats, hidden, hide, unhide }),
    [stats, statsError, refreshStats, hidden, hide, unhide],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
