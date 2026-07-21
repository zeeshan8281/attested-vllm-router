import { readFileSync } from "node:fs";

const MARKER = "«REDACTED»";

// Secrets shorter than this are too short to redact safely: a 1-3 char substring
// would match huge amounts of ordinary text and mangle traces. Real API keys are long.
const MIN_REDACT_SECRET_LEN = 4;

export function redact(text, secrets) {
  let out = text;
  for (const s of secrets) {
    if (!s || typeof s !== "string" || s.length < MIN_REDACT_SECRET_LEN) continue; // skip empty/too-short
    out = out.split(s).join(MARKER);
  }
  return out;
}

// Key artifacts under traces-raw/<contentHash>/<runId>/<relpath-from-out-root>.
// The out root is inferred as the longest common leading path of `files`.
function relFrom(files, full) {
  // strip a leading "/out/<...>/" so the stored key is stable; use the path after
  // the trial marker if present, else the basename chain from the 2nd-last dir.
  const idx = full.indexOf("/trial-");
  if (idx >= 0) return full.slice(idx + 1); // "trial-0/result.json"
  return full.split("/").slice(-2).join("/");
}

export async function uploadTraces({ s3put, bucket, contentHash, runId, files, secrets, readFileImpl = (p) => readFileSync(p, "utf8") }) {
  const uploaded = [];
  for (const full of files) {
    const rel = relFrom(files, full);
    const key = `traces-raw/${contentHash}/${runId}/${rel}`;
    const body = redact(readFileImpl(full), secrets);
    await s3put(bucket, key, body);
    uploaded.push(key);
  }
  return uploaded;
}
