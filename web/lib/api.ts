/**
 * Browser-side client for the JobHunter API (contract: ./types.ts). Use from Client Components only.
 * - Any 401 outside /api/auth/* sends the browser to /login?next=<current path>.
 * - NEXT_PUBLIC_MOCK=1 (inlined at build time) serves fixtures from ./mock instead of the network for every route
 *   except /api/auth/* (login still needs APP_SECRET + APP_PASSCODE, because proxy.ts guards the pages). When it is
 *   not set, the mock module is never imported, so production builds cannot use it unless built with that variable.
 */
import type { JobCard, JobDetail, JobPatch, JobsView, Stats } from "./types";

export const MOCK = process.env.NEXT_PUBLIC_MOCK === "1";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type Method = "GET" | "POST" | "PATCH";

let redirecting = false;

function goToLogin(): Promise<never> {
  if (typeof window !== "undefined" && !redirecting && window.location.pathname !== "/login") {
    redirecting = true;
    const next = window.location.pathname + window.location.search;
    // Full page load (not router.push): drops every cached screen of the expired session.
    window.location.assign(new URL("/login?next=" + encodeURIComponent(next), window.location.origin).href);
  }
  // Never settles: the page is being replaced, so no error UI should flash meanwhile.
  return new Promise<never>(() => {});
}

async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  let status: number;
  let data: unknown;

  // Auth always uses the real routes: page access is guarded by proxy.ts with the real session cookie.
  // Without NEXT_PUBLIC_MOCK at build time this is always false in the browser: the lazy mock chunk is emitted
  // but never downloaded.
  if (MOCK && !path.startsWith("/api/auth/")) {
    const { mockFetch } = await import("./mock");
    ({ status, data } = await mockFetch(method, path, body));
  } else {
    let res: Response;
    try {
      res = await fetch(path, {
        method,
        credentials: "same-origin",
        cache: "no-store",
        headers: body === undefined ? undefined : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, "No connection. Check your network and try again.");
    }
    status = res.status;
    const text = status === 204 ? "" : await res.text();
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
  }

  if (status === 401 && !path.startsWith("/api/auth/")) return goToLogin();
  if (status < 200 || status >= 300) {
    const msg =
      data && typeof data === "object" && "error" in data && typeof (data as { error: unknown }).error === "string"
        ? (data as { error: string }).error
        : `Request failed (${status})`;
    throw new ApiError(status, msg);
  }
  return data as T;
}

export interface JobsQuery {
  q?: string;
  minScore?: number;
  limit?: number;
}

export const api = {
  login: (passcode: string) => request<null>("POST", "/api/auth/login", { passcode }),
  logout: () => request<null>("POST", "/api/auth/logout"),

  jobs: async (view: JobsView, query: JobsQuery = {}) => {
    const p = new URLSearchParams({ view });
    if (query.q) p.set("q", query.q);
    if (query.minScore) p.set("minScore", String(query.minScore));
    if (query.limit) p.set("limit", String(query.limit));
    const res = await request<{ jobs: JobCard[] }>("GET", `/api/jobs?${p}`);
    return res.jobs;
  },
  job: (id: string) => request<JobDetail>("GET", `/api/jobs/${encodeURIComponent(id)}`),
  patchJob: (id: string, patch: JobPatch) => request<JobDetail>("PATCH", `/api/jobs/${encodeURIComponent(id)}`, patch),
  cancel: (id: string) => request<JobDetail>("POST", `/api/jobs/${encodeURIComponent(id)}/cancel`),

  stats: () => request<Stats>("GET", "/api/stats"),
  setDryRun: (dryRun: boolean) => request<Stats>("PATCH", "/api/config", { dryRun }),
};

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return "Something went wrong";
}
