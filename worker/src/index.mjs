// Arena benchmark worker: SQS consumer that runs a submission via the competition/
// eval core and reports results to the API. Wired in later tasks.
export function requiredEnv() {
  return ["ARENA_API_BASE", "INTERNAL_API_SECRET", "OPENROUTER_MANAGEMENT_KEY", "OVERLAY_BUCKET", "TRACES_RAW_BUCKET", "QUEUE_URL", "AWS_REGION"];
}

export function loadWorkerEnv(source = process.env) {
  const missing = requiredEnv().filter((k) => !source[k]);
  if (missing.length) throw new Error(`worker missing env: ${missing.join(", ")}`);
  return Object.fromEntries(requiredEnv().map((k) => [k, source[k]]));
}

async function main() {
  const env = loadWorkerEnv();
  const { runLoop } = await import("./queue.mjs");
  await runLoop(env);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
