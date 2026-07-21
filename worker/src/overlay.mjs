import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

// Rebuild the submission dir Harbor mounts (PI_SUBMISSION_DIR) from the S3 overlay
// the API wrote (api/src/services/s3.ts). instruction.md -> AGENTS.md;
// skills/<n>.md -> skills/<n>/SKILL.md; agents/<n>.md -> agents/<n>.md.
export async function reconstructOverlay({ s3list, s3get, bucket, contentHash, destDir }) {
  const prefix = `overlays/${contentHash}/`;
  const keys = await s3list(bucket, prefix);
  const files = [];
  const root = resolve(destDir);
  const writeFile = (rel, body) => {
    const full = resolve(destDir, rel);
    if (full !== root && !full.startsWith(root + sep)) {
      throw new Error(`overlay path escapes destDir: ${rel}`);
    }
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
    files.push(full);
  };
  for (const key of keys) {
    const rel = key.slice(prefix.length);
    const body = await s3get(bucket, key);
    if (rel === "instruction.md") writeFile("AGENTS.md", body);
    else if (rel.startsWith("skills/") && rel.endsWith(".md")) {
      const name = rel.slice("skills/".length, -".md".length);
      writeFile(join("skills", name, "SKILL.md"), body);
    } else if (rel.startsWith("agents/") && rel.endsWith(".md")) {
      writeFile(join("agents", rel.slice("agents/".length)), body);
    }
  }
  return { dir: destDir, files: files.sort() };
}
