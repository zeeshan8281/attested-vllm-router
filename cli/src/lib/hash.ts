import { createHash } from "node:crypto";

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export function contentHash(
  instruction: string,
  skills: Record<string, string>,
  agents: Record<string, string>,
): string {
  const sorted = (m: Record<string, string>) => Object.keys(m).sort().map((k) => [k, m[k]]);
  return sha256Hex(JSON.stringify({ instruction, skills: sorted(skills), agents: sorted(agents) }));
}
