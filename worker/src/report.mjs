// Map the competition/ run-result object (buildRunResult, results.mjs) into the API's
// PATCH /internal/runs/:id body (api/src/routes/internal.ts) and send it.

// The median trial's pass_vector drives per-task results. For single-trial ranked
// runs (full/baseline, D14) trial[0] IS the run; pick trial[0] as the representative.
function representativeTrial(runResult) {
  return runResult.trials?.[0] ?? { pass_vector: {} };
}

export function toRunPatch(runResult, { taskIdByName, modelIdByName = {} }) {
  const voided = Boolean(runResult.validity?.voided);
  const reason = voided
    ? (typeof runResult.validity.void_reason === "string"
        ? runResult.validity.void_reason
        : JSON.stringify(runResult.validity.void_reason))
    : undefined;

  const trial = representativeTrial(runResult);
  const taskResults = [];
  for (const [name, passed] of Object.entries(trial.pass_vector ?? {})) {
    const taskId = taskIdByName[name];
    if (!taskId) continue; // unknown task name → skip (API rejects unknown taskIds)
    taskResults.push({ taskId, score: passed ? "1" : "0" });
  }

  // Per-model breakdown (WS-A 3b). aggregateModelCosts keys each entry by the OpenRouter
  // slug (provider_model_id = g.model), but the API's benchmark_result_model_cost.provider_model_id
  // is a UUID FK to provider_model.id. Translate slug → UUID via modelIdByName (from GET
  // /benchmark/:id models[].name↔providerModelId). SKIP any slug we can't map — sending an
  // unmappable id would 500 the PATCH (FK violation) and DLQ the whole run (mirror the
  // unknown-task skip above).
  const modelCosts = [];
  for (const m of runResult.model_costs ?? []) {
    const providerModelId = modelIdByName[m.provider_model_id];
    if (!providerModelId) {
      console.warn(`[worker] modelCosts: no providerModelId for model "${m.provider_model_id}"; skipping its cost row`);
      continue;
    }
    modelCosts.push({
      providerModelId,
      costUsd: String(m.cost_usd),
      inputTokens: m.input_tokens,
      outputTokens: m.output_tokens,
      cacheReadTokens: m.cache_read_tokens,
    });
  }

  return {
    completed: true,
    result: {
      score: runResult.median_pass_count,
      costUsd: String(runResult.median_billed_usd),
      error: reason,
    },
    taskResults,
    // Omit the key entirely when there are no mappable model costs (void/failed reads, or
    // every slug unmapped) — the API field is optional; keep the body minimal.
    ...(modelCosts.length ? { modelCosts } : {}),
  };
}

export async function patchRun({ apiBase, secret, runId, body, fetchImpl = fetch }) {
  const res = await fetchImpl(`${apiBase}/internal/runs/${runId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-internal-secret": secret },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`PATCH /internal/runs/${runId} -> ${res.status}`);
}

export async function markStarted({ apiBase, secret, runId, fetchImpl = fetch }) {
  await patchRun({ apiBase, secret, runId, body: { started: true }, fetchImpl });
}
