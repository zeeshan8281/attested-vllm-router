// Server-side API client. The UI reads ALL data from the arena API (no DB).
// Base URL from NEXT_PUBLIC_ARENA_API_URL; unset -> null (callers fall back to demo).

export function apiBase(): string | null {
  return process.env.NEXT_PUBLIC_ARENA_API_URL || null;
}
export function apiConfigured(): boolean {
  return Boolean(apiBase());
}

export interface ApiLeaderRow {
  submissionId: string;
  username: string;
  model: string;
  harness: string;
  harnessVersion: string;
  variant: string;
  score: number;
  durationMs: number | null;
  costUsd: string | null;
  rank?: number;
}
export interface ApiLeaderboard {
  rows: ApiLeaderRow[];
  ranked: ApiLeaderRow[];
  belowBar: ApiLeaderRow[];
  baselinePass: number;
  limit: number;
  offset: number;
}
export interface ApiTaskResult {
  taskId: string;
  score: string | null;
  costUsd?: string | null;
  error?: string | null;
}
export interface ApiSubmissionDetail {
  id: string;
  state: string;
  tasksDone: number;
  tasksTotal: number;
  primaryModelName?: string;
  tasks?: { id: string; name: string }[];
  contentHash?: string;
  benchmark?: string;
  models?: { role: string; providerModelId: string; name: string }[];
  result: { score: number | string | null; durationMs: number | null; costUsd: string | null; error: string | null } | null;
  modelCosts: unknown[];
  taskResults: ApiTaskResult[];
  artifacts: { aggregate: string | null };
}

async function get<T>(path: string, fetchImpl: typeof fetch = fetch): Promise<T> {
  const base = apiBase();
  if (!base) throw new Error("NEXT_PUBLIC_ARENA_API_URL not set");
  const res = await fetchImpl(`${base}${path}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`API ${path} -> ${res.status}`);
  return (await res.json()) as T;
}

export function getLeaderboard(
  params: Record<string, string> = {},
  fetchImpl: typeof fetch = fetch,
): Promise<ApiLeaderboard> {
  const qs = new URLSearchParams(params).toString();
  return get<ApiLeaderboard>(`/benchmark${qs ? `?${qs}` : ""}`, fetchImpl);
}

export function getSubmission(id: string, fetchImpl: typeof fetch = fetch): Promise<ApiSubmissionDetail> {
  return get<ApiSubmissionDetail>(`/benchmark/${encodeURIComponent(id)}`, fetchImpl);
}
