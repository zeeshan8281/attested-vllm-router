import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { contentHash } from "@harness-arena/shared";

export class AssembleError extends Error {}

export interface AssembledConfig {
  instruction: string;
  skills: Record<string, string>;
  agents: Record<string, string>;
  content_hash: string;
}

const MAX_BYTES = 1024 * 1024;
const MAX_FILES = 200;

export function assemble(repoRoot: string): AssembledConfig {
  const agentsMd = join(repoRoot, "AGENTS.md");
  if (!existsSync(agentsMd)) throw new AssembleError("AGENTS.md not found in template repo");
  const instruction = readFileSync(agentsMd, "utf8");

  const skills: Record<string, string> = {};
  const skillsDir = join(repoRoot, "skills");
  if (existsSync(skillsDir)) {
    for (const name of readdirSync(skillsDir)) {
      const sub = join(skillsDir, name);
      if (!statSync(sub).isDirectory()) continue;
      const skillMd = join(sub, "SKILL.md");
      if (!existsSync(skillMd)) throw new AssembleError(`skills/${name}/ has no SKILL.md`);
      skills[name] = readFileSync(skillMd, "utf8");
    }
  }

  const agents: Record<string, string> = {};
  const agentsDir = join(repoRoot, "agents");
  if (existsSync(agentsDir)) {
    for (const file of readdirSync(agentsDir)) {
      if (!file.endsWith(".md")) continue;
      agents[file.slice(0, -3)] = readFileSync(join(agentsDir, file), "utf8");
    }
  }

  const fileCount = 1 + Object.keys(skills).length + Object.keys(agents).length;
  if (fileCount > MAX_FILES) throw new AssembleError(`overlay exceeds ${MAX_FILES} files (${fileCount})`);
  const bytes =
    Buffer.byteLength(instruction) +
    Object.values(skills).reduce((n, s) => n + Buffer.byteLength(s), 0) +
    Object.values(agents).reduce((n, s) => n + Buffer.byteLength(s), 0);
  if (bytes > MAX_BYTES) throw new AssembleError(`overlay exceeds 1 MB (${bytes} bytes)`);

  return { instruction, skills, agents, content_hash: contentHash(instruction, skills, agents) };
}
