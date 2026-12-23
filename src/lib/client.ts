"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public details?: unknown) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/${path}`, {
      credentials: "same-origin",
      ...init,
      headers: init?.json !== undefined ? { "content-type": "application/json" } : undefined,
      body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
    });
  } catch {
    throw new ApiError(0, "Network error — the server could not be reached.", "network");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string } | null)?.error ?? `Request failed (${res.status})`, (data as { code?: string } | null)?.code, (data as { details?: unknown } | null)?.details);
  return data as T;
}

/* ───────── demo / live mode (persisted, shared across components) ───────── */
export type Mode = "live" | "demo";
const KEY = "nx_mode";
const listeners = new Set<() => void>();
let current: Mode | null = null;
const read = (): Mode => {
  if (current) return current;
  try { current = localStorage.getItem(KEY) === "demo" ? "demo" : "live"; } catch { current = "live"; }
  return current;
};
export const hasStoredMode = () => { try { return localStorage.getItem(KEY) !== null; } catch { return true; } };
export function setMode(m: Mode) {
  current = m;
  try { localStorage.setItem(KEY, m); } catch { /* storage unavailable */ }
  listeners.forEach((l) => l());
}
export function useMode(): Mode {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, read, () => "live");
}

let bootstrap: Promise<{ seeded: boolean }> | null = null;
/** Ensures the browser has a workspace and (first visit only) sample data. Runs once per page load. */
export function ensureBootstrapped(force = false) {
  if (!bootstrap || force) {
    bootstrap = api<{ seeded: boolean }>("bootstrap", { method: "POST" }).catch((e) => {
      bootstrap = null;
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return { seeded: false }; // not allowed to seed: not an error for the page
      throw e;
    });
  }
  return bootstrap;
}

export interface ApiState<T> { data: T | null; error: ApiError | null; loading: boolean; reload: () => void }

/** GET helper. Adds ?mode=, supports polling and ignores stale responses. `path = null` disables the request. */
export function useApi<T>(path: string | null, opts: { poll?: number; scoped?: boolean } = {}): ApiState<T> {
  const mode = useMode();
  const [state, setState] = useState<{ data: T | null; error: ApiError | null; loading: boolean }>({ data: null, error: null, loading: !!path });
  const [tick, setTick] = useState(0);
  const first = useRef(true);
  const full = path ? `${path}${path.includes("?") ? "&" : "?"}mode=${mode}` : null;

  useEffect(() => {
    if (!full) return;
    let cancelled = false;
    const silent = !first.current && opts.poll && tick > 0;
    if (!silent) setState((s) => ({ ...s, loading: true, error: null }));
    api<T>(full)
      .then((data) => { if (!cancelled) { first.current = false; setState({ data, error: null, loading: false }); } })
      .catch((e: ApiError) => { if (!cancelled) setState((s) => ({ data: silent ? s.data : null, error: e, loading: false })); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full, tick]);

  useEffect(() => {
    if (!opts.poll || !full) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") setTick((x) => x + 1); }, opts.poll);
    return () => clearInterval(t);
  }, [opts.poll, full]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

export interface Profile { id: string; name: string; role: string; headline: string; bio: string; vision: string; updatedAt: string | null }
