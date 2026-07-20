// Request/response types for the Harness Arena API endpoints the CLI calls.
// Shapes mirror the ACTUAL routes in api/src/routes/*.ts (post PR #71), not design prose.

// POST /benchmark
export interface SubmitRequest {
  benchmark: string;
  model: string;
  harness: string;
  harness_version?: string;
  variant: string;
  instruction: string;
  skills: Record<string, string>;
  agents?: Record<string, string>;
}
export interface SubmitResponse {
  id: string;
}

// GET /benchmark/:id
export type RunState = "queued" | "running" | "completed" | "failed";
export interface BenchmarkResult {
  score: number | null;
  durationMs: number | null;
  costUsd: number | null;
  error: string | null;
}
export interface BenchmarkDetail {
  id: string;
  state: RunState;
  tasksDone: number;
  tasksTotal: number;
  result: BenchmarkResult | null;
}

// GET /benchmark (leaderboard) — returns an envelope, not a bare array.
export interface LeaderboardRow {
  submissionId: string;
  username: string;
  model: string;
  harness: string;
  harnessVersion: string;
  variant: string;
  score: number | null;
  durationMs: number | null;
  costUsd: number | null;
}
export interface LeaderboardResponse {
  rows: LeaderboardRow[];
  limit: number;
  offset: number;
}
// Query params supported by the actual route (NO `skills` filter).
export interface LeaderboardQuery {
  username?: string;
  model?: string;
  uses_model?: string;
  harness?: string;
  harness_version?: string;
  variant?: string;
  instruction?: string;
  agents?: string;
  order_by?: "score" | "time" | "cost";
  asc?: boolean;
  limit?: number;
  offset?: number;
}

// POST /auth/device
export interface DeviceStart {
  device_code: string;
  user_code: string;
  verification_uri: string;
  interval: number;
  expires_in: number;
}
// POST /auth/device/token — success mints an ApiKey ({ token, id, prefix }).
export type DeviceToken = { token: string; id: string; prefix: string } | { pending: true };

// GET /benchmark/catalog (no template_revision in the actual route)
export interface CatalogResponse {
  benchmarks: string[];
  variants: Record<string, string[]>;
  models: string[];
  harnesses: string[];
  latest_harness_version: Record<string, string>;
}

// GET /benchmark/:id/config
export interface ConfigFetchResponse {
  instruction: string;
  skills: Record<string, string>;
  agents: Record<string, string>;
  harness_version: string;
}

// POST /traces
export interface TraceUploadRequest {
  content_hash: string;
  benchmark: string;
  variant: string;
  files: { name: string; content_base64: string }[];
}
export interface TraceUploadResponse {
  accepted: number;
}

// PATCH /auth/consent
export interface ConsentResponse {
  share: boolean;
  consentVersion: string | null;
  consentAt: string | null;
}
