import type { ArenaClient } from "../api/client";
import type { Io } from "../index";

export async function status(deps: { client: ArenaClient; id: string; io: Io }): Promise<number> {
  const d = await deps.client.detail(deps.id);
  deps.io.log(`${d.state}  ${d.tasksDone}/${d.tasksTotal}`);
  return 0;
}
