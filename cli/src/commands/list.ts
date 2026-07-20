import type { ArenaClient } from "../api/client";
import type { LeaderboardQuery } from "../api/types";
import type { Io } from "../index";

export async function list(deps: { client: ArenaClient; query: LeaderboardQuery; io: Io }): Promise<number> {
  const rows = await deps.client.list(deps.query);
  for (const r of rows) {
    deps.io.log(
      `${r.submissionId}  ${r.username}  ${r.model}  ${r.harness}@${r.harnessVersion}  ${r.variant}  score=${r.score ?? "-"}  cost=${r.costUsd ?? "-"}`,
    );
  }
  return 0;
}
