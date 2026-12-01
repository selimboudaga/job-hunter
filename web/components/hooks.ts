"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "@/lib/api";

export interface Loadable<T> {
  data: T | null;
  /** Error of the last request for the current key (null if it succeeded). */
  error: string | null;
  loading: boolean;
  /** When the request that produced `data` was started (ms). */
  fetchedAt: number;
  /** `data` belongs to a previous `key` (a new request is in flight). */
  stale: boolean;
  reload: () => Promise<void>;
  setData: (d: T) => void;
}

/**
 * Loads data on mount and whenever `key` changes. Keeps the previous data while reloading (no flicker).
 * Next keeps visited pages mounted but hidden (Activity); effects re-run when a page is shown again,
 * so lists refresh silently when Selim comes back to them.
 */
export function useLoad<T>(loader: () => Promise<T>, key: string): Loadable<T> {
  const [state, setState] = useState<{ data: T | null; dataKey: string | null; fetchedAt: number }>({
    data: null,
    dataKey: null,
    fetchedAt: 0,
  });
  const [err, setErr] = useState<{ key: string; message: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const loaderRef = useRef(loader);
  const keyRef = useRef(key);
  const seq = useRef(0);

  useEffect(() => {
    loaderRef.current = loader;
    keyRef.current = key;
  });

  // No synchronous setState here: state only changes when the request settles.
  const run = useCallback((forKey: string) => {
    const mine = ++seq.current;
    const started = Date.now();
    return loaderRef.current().then(
      (data) => {
        if (mine !== seq.current) return;
        setState({ data, dataKey: forKey, fetchedAt: started });
        setErr(null);
      },
      (e: unknown) => {
        if (mine !== seq.current) return;
        setErr({ key: forKey, message: errorMessage(e) });
      },
    );
  }, []);

  useEffect(() => {
    run(key);
  }, [key, run]);

  const reload = useCallback(async () => {
    setRefreshing(true);
    try {
      await run(keyRef.current);
    } finally {
      setRefreshing(false);
    }
  }, [run]);

  const setData = useCallback((data: T) => setState((s) => ({ ...s, data, fetchedAt: Date.now() })), []);

  const error = err && err.key === key ? err.message : null;
  const fresh = state.dataKey === key;
  return {
    data: state.data,
    error,
    loading: refreshing || (!fresh && !error),
    fetchedAt: state.fetchedAt,
    stale: state.data !== null && !fresh,
    reload,
    setData,
  };
}

/**
 * Current time, re-rendered every `ms` (for countdowns and "x min ago"). 0 until mounted: the clock is never read
 * during prerendering (Cache Components forbids it), and data is fetched in the browser anyway.
 */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, ms);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [ms]);
  return now;
}
