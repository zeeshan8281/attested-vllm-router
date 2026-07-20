import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "./db/schema";
import type { OverlayStore } from "./services/s3";
import type { JobQueue } from "./services/sqs";
import type { Env } from "./env";

export interface Deps {
  db: NodePgDatabase<typeof schema>;
  overlays: OverlayStore;
  queue: JobQueue;
  env: Env;
}

declare module "hono" {
  interface ContextVariableMap {
    deps: Deps;
    userId: string;
  }
}
