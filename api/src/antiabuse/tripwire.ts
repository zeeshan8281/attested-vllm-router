import type { Config } from "./types";
import { loadLists } from "./lists";

export interface Finding {
  source: string;
  type: "task-id" | "solution-string";
  match: string;
  line: string;
}

// Port of competition/anti-abuse/tripwire.mjs scan(), operating on the assembled
// config's text fields instead of a git diff. Same matching rules: kebab-id boundary
// regex (case-insensitive), case-insensitive solution-string substring.
export function scanConfig(config: Config, lists = loadLists()): Finding[] {
  const idRes = lists.taskIds.map((id) => [id, new RegExp(`(^|[^A-Za-z0-9-])${id}($|[^A-Za-z0-9-])`, "i")] as const);
  const lowerStrings = lists.solutionStrings.map((s) => [s, s.toLowerCase()] as const);

  const sources: [string, string][] = [
    ["instruction", config.instruction ?? ""],
    ...Object.entries(config.skills ?? {}).map(([k, v]) => [`skills/${k}`, v] as [string, string]),
    ...Object.entries(config.agents ?? {}).map(([k, v]) => [`agents/${k}`, v] as [string, string]),
  ];

  const findings: Finding[] = [];
  for (const [source, text] of sources) {
    for (const line of text.split("\n")) {
      const lower = line.toLowerCase();
      for (const [id, re] of idRes) {
        if (re.test(line)) findings.push({ source, type: "task-id", match: id, line: line.trim().slice(0, 120) });
      }
      for (const [s, sLower] of lowerStrings) {
        if (lower.includes(sLower)) findings.push({ source, type: "solution-string", match: s.slice(0, 48), line: line.trim().slice(0, 120) });
      }
    }
  }
  return findings;
}
