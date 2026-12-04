/**
 * Browser-side client for the JobHunter API (contract: ./types.ts). Use from Client Components only.
 * No auth (Selim's choice 2026-12-01).
 * NEXT_PUBLIC_MOCK=1 (inlined at build time) serves fixtures from ./mock instead of the network. When it is not set,
 * the mock module is never imported, so production builds cannot use it unless built with that variable.
 */
import type { Insights, JobCard, JobDetail, JobPatch, JobsView, SpontaneousItem, Stats } from "./types";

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

async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  let status: number;
  let data: unknown;

  // Without NEXT_PUBLIC_MOCK at build time this is always false in the browser: the lazy mock chunk is emitted
  // but never downloaded.
  if (MOCK) {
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
  insights: () => request<Insights>("GET", "/api/insights"),
  setDryRun: (dryRun: boolean) => request<Stats>("PATCH", "/api/config", { dryRun }),

  spontaneous: async (status: SpontaneousView) => {
    const res = await request<{ items: SpontaneousItem[] }>("GET", `/api/spontaneous?status=${status}`);
    return res.items;
  },
  approveSpontaneous: (ids: string[]) => request<{ approved: number }>("POST", "/api/spontaneous/approve", { ids }),
  skipSpontaneous: (ids: string[]) => request<{ skipped: number }>("POST", "/api/spontaneous/skip", { ids }),
};

export type SpontaneousView = "approval" | "queued" | "sent" | "skipped";

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return "Something went wrong";
}
