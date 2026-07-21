import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "./db/schema";
import type { OverlayStore } from "./services/s3";
import type { TraceStore } from "./services/trace";
import type { JobQueue } from "./services/sqs";
import type { Env } from "./env";

export interface Deps {
  db: NodePgDatabase<typeof schema>;
  overlays: OverlayStore;
  traces: TraceStore;
  queue: JobQueue;
  env: Env;
  githubFetch?: typeof fetch;
  judge?: (
    config: { instruction: string; skills: Record<string, string>; agents: Record<string, string> },
    opts: { apiKey: string },
  ) => Promise<{ verdict: "clean" | "violation"; confidence: number; reasons: string[] }>;
}

declare module "hono" {
  interface ContextVariableMap {
    deps: Deps;
    userId: string;
  }
}
