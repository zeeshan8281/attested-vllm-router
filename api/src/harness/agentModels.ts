export type AgentModelRef = { agentName: string; model: string };
export type AgentModelParser = (agents: Record<string, string>) => AgentModelRef[];

// Minimal, dependency-free frontmatter model extractor: reads the first
// `---` fenced block and returns the `model:` value if present.
function frontmatterModel(body: string): string | null {
  const trimmed = body.replace(/^\uFEFF/, "");
  if (!trimmed.startsWith("---")) return null;
  const end = trimmed.indexOf("\n---", 3);
  if (end === -1) return null;
  const block = trimmed.slice(3, end);
  for (const line of block.split("\n")) {
    const m = line.match(/^\s*model\s*:\s*(.+?)\s*$/);
    if (m) return m[1].replace(/^["']|["']$/g, "");
  }
  return null;
}

export const parseOpencodeAgentModels: AgentModelParser = (agents) => {
  const refs: AgentModelRef[] = [];
  for (const [agentName, body] of Object.entries(agents)) {
    const model = frontmatterModel(body);
    if (model) refs.push({ agentName, model });
  }
  return refs;
};

const noopParser: AgentModelParser = () => [];

export const agentModelParsers: Record<string, AgentModelParser> = {
  opencode: parseOpencodeAgentModels,
};

export function getAgentModelParser(harnessName: string): AgentModelParser {
  return agentModelParsers[harnessName] ?? noopParser;
}
