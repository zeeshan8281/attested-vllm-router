import type { ArenaClient } from "../api/client";
import type { Io } from "../index";

export async function show(deps: { client: ArenaClient; id: string; io: Io }): Promise<number> {
  const d = await deps.client.detail(deps.id);
  deps.io.log(`${d.id}  state=${d.state}  ${d.tasksDone}/${d.tasksTotal}`);
  if (d.result) {
    deps.io.log(
      `  score=${d.result.score ?? "-"}  durationMs=${d.result.durationMs ?? "-"}  costUsd=${d.result.costUsd ?? "-"}${d.result.error ? `  error=${d.result.error}` : ""}`,
    );
  }
  return 0;
}
