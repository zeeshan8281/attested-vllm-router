import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reconstructOverlay as defaultReconstruct } from "./overlay.mjs";
import { runJob as defaultRunJob } from "./evalCore.mjs";
import { markStarted as defaultMarkStarted, patchRun as defaultPatchRun, toRunPatch } from "./report.mjs";
import { uploadTraces as defaultUpload } from "./traces.mjs";
import { makeS3 } from "./s3.mjs";

// Recursively list every file under `dir` (absolute paths). Harbor writes its run
// outputs (trial-*/…/result.json, pi transcripts) under outRoot; these are the run
// transcripts uploadTraces must package. Missing/empty dir → [].
export function listFilesRecursive(dir, readdir = readdirSync) {
  const out = [];
  let entries;
  try { entries = readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full, readdir));
    else out.push(full);
  }
  return out.sort();
}

// Default seams reach the real API + AWS; tests inject fakes.
function defaultSeams(env) {
  const s3 = makeS3({ region: env.AWS_REGION });
  return {
    getSubmission: async (id) => {
      // GET /benchmark/:id returns primaryModelName, tasks[{id,name}], contentHash
      // (added in Task 1b) and models[{role,providerModelId,name}] (name = OpenRouter
      // slug, providerModelId = the UUID FK the PATCH needs), so one fetch is sufficient.
      const meta = await fetch(`${env.ARENA_API_BASE}/benchmark/${id}`).then((r) => r.json());
      if (!meta.primaryModelName) throw new Error(`submission ${id}: GET /benchmark/:id missing primaryModelName (API not migrated to Task 1b?)`);
      return { model: meta.primaryModelName, tasks: meta.tasks ?? [], contentHash: meta.contentHash, models: meta.models ?? [] };
    },
    markStarted: (args) => defaultMarkStarted(args),
    reconstructOverlay: (args) => defaultReconstruct({ ...args, s3list: s3.list, s3get: s3.get }),
    loadConfig: () => import("../../competition/scoring/config.mjs").then((m) => m.loadConfig()),
    runJob: defaultRunJob,
    uploadTraces: (args) => defaultUpload({ ...args, s3put: s3.put }),
    patchRun: defaultPatchRun,
    listFilesRecursive,
  };
}

export async function handleJob(env, job, seams) {
  const s = seams ?? defaultSeams(env);
  const { submissionId, runId } = job;

  await s.markStarted({ apiBase: env.ARENA_API_BASE, secret: env.INTERNAL_API_SECRET, runId });

  const sub = await s.getSubmission(submissionId);
  const taskIdByName = Object.fromEntries((sub.tasks ?? []).map((t) => [t.name, t.id]));
  // slug (provider_model.name) → provider_model.id UUID, so toRunPatch can translate the
  // OpenRouter slugs aggregateModelCosts emits into the FK the PATCH requires (CRITICAL-1).
  const modelIdByName = Object.fromEntries((sub.models ?? []).map((m) => [m.name, m.providerModelId]));

  const config = await s.loadConfig();
  const submissionDir = mkdtempSync(join(tmpdir(), `sub-${runId}-`));
  const outRoot = mkdtempSync(join(tmpdir(), `out-${runId}-`));

  // content_hash for the overlay comes straight from the submission (Task 1b guarantees
  // sub.contentHash from GET /benchmark/:id; A7 drops the dead config.contentHash fallback).
  const contentHash = sub.contentHash;
  const { files: overlayFiles } = await s.reconstructOverlay({
    bucket: env.OVERLAY_BUCKET, contentHash, destDir: submissionDir,
  });

  const runResult = await s.runJob({ config, submissionDir, model: sub.model, outRoot });

  // Redact the management key AND the per-run capped inference key (surfaced non-persisted
  // on runResult.__cappedKey) from every uploaded artifact, so a key written into a transcript
  // never egresses to S3 (secret-egress FU-1).
  const secrets = [env.OPENROUTER_MANAGEMENT_KEY, runResult.__cappedKey].filter(Boolean);
  // Upload both the overlay inputs AND the Harbor run outputs (transcripts, result.json)
  // written under outRoot — the run transcripts were previously never collected (IMPORTANT-2).
  const outRootFiles = (s.listFilesRecursive ?? listFilesRecursive)(outRoot);
  await s.uploadTraces({
    bucket: env.TRACES_RAW_BUCKET, contentHash, runId,
    files: [...overlayFiles, ...outRootFiles], secrets,
  });

  const body = toRunPatch(runResult, { taskIdByName, modelIdByName });
  await s.patchRun({ apiBase: env.ARENA_API_BASE, secret: env.INTERNAL_API_SECRET, runId, body });
}
